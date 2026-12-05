import type { Author, BoardElement, BoardState, FrameElement, PositionSpec, Rect } from '@syncspace/protocol';
import { getElementBounds } from './perception.js';
import { ceil8, floor8, rectsOverlapWithMargin, snap8 } from './layout-metrics.js';

export interface ResolvePositionOptions {
  avoidCollision?: boolean;
  ignoreId?: string;
  preferRightGutter?: boolean;
  margin?: number;
}

export function findOpenSpotNear(
  state: BoardState,
  startX: number,
  startY: number,
  w: number,
  h: number,
  margin = 20
): { x: number; y: number } {
  const existing = Object.values(state.elements)
    .filter(
      (e) =>
        e.type !== 'raster' &&
        e.type !== 'connector' &&
        e.type !== 'annotation' &&
        !(e.type === 'frame' && e.kind !== 'doc' && e.kind !== 'reply')
    )
    .map((e) => getElementBounds(e, state));

  const testRect: Rect = { x: snap8(startX), y: snap8(startY), w, h };
  if (!existing.some((r) => rectsOverlapWithMargin(r, testRect, margin))) {
    return { x: testRect.x, y: testRect.y };
  }

  // 8px-aligned grid scan inside focused stage
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 5; col++) {
      const cx = 64 + col * 240;
      const cy = 152 + row * 128;
      const candidate: Rect = { x: cx, y: cy, w, h };
      if (!existing.some((r) => rectsOverlapWithMargin(r, candidate, margin))) {
        return { x: cx, y: cy };
      }
    }
  }
  return { x: snap8(startX + 40), y: snap8(startY + 40) };
}

export function resolveBoardPosition(
  state: BoardState,
  pos: PositionSpec,
  w: number,
  h: number,
  opts?: ResolvePositionOptions
): { x: number; y: number; parentFrameId?: string } {
  const margin = opts?.margin ?? 20;

  interface Obstacle {
    rect: Rect;
    isPlainText: boolean;
    isHeaderPlain: boolean;
  }

  const getObstacles = (): Obstacle[] =>
    Object.values(state.elements)
      .filter(
        (e) =>
          e.id !== opts?.ignoreId &&
          e.type !== 'raster' &&
          e.type !== 'connector' &&
          e.type !== 'annotation' &&
          e.type !== 'path' &&
          !(e.type === 'frame' && e.kind !== 'doc' && e.kind !== 'reply')
      )
      .map((e) => ({
        rect: getElementBounds(e, state),
        isPlainText: e.type === 'text' && e.variant === 'plain',
        isHeaderPlain: e.type === 'text' && e.variant === 'plain' && e.y < 120,
      }));

  const obstacleMargin = (o: Obstacle): number => (o.isPlainText ? Math.min(margin, 12) : margin);

  const maybeAvoid = (
    x: number,
    y: number,
    snapExact = false,
    preferredDir?: 'right' | 'left' | 'below' | 'above'
  ): { x: number; y: number } => {
    const baseX = snapExact ? snap8(x) : x;
    const baseY = snapExact ? snap8(y) : y;
    if (!opts?.avoidCollision) return { x: baseX, y: baseY };

    const obstacles = getObstacles();
    const candidate: Rect = { x: baseX, y: baseY, w, h };
    const collides = (r: Rect) => obstacles.some((o) => rectsOverlapWithMargin(r, o.rect, obstacleMargin(o)));
    const findBlocker = (r: Rect) => obstacles.find((o) => rectsOverlapWithMargin(r, o.rect, obstacleMargin(o)));
    const hit = findBlocker(candidate);
    if (!hit) return { x: baseX, y: baseY };

    if (opts.preferRightGutter && obstacles.length > 0) {
      const sameBand = obstacles.filter((o) => {
        const m = obstacleMargin(o);
        return !(o.rect.y + o.rect.h + m <= baseY || baseY + h + m <= o.rect.y);
      });
      if (sameBand.length > 0) {
        const maxVisualRight = Math.max(...sameBand.map((o) => o.rect.x + o.rect.w));
        const gutterX = ceil8(Math.max(baseX, maxVisualRight + 32));
        const gutterY = snap8(Math.max(48, baseY));
        if (!collides({ x: gutterX, y: gutterY, w, h })) {
          return { x: gutterX, y: gutterY };
        }
      }
    }

    const slideDown = (sx: number, sy: number): [number, number] | null => {
      let curY = snap8(sy);
      for (let hop = 0; hop < 6; hop++) {
        const blocker = findBlocker({ x: sx, y: curY, w, h });
        if (!blocker) return [sx, curY];
        curY = ceil8(blocker.rect.y + blocker.rect.h + obstacleMargin(blocker));
      }
      return null;
    };

    const slideRight = (sx: number, sy: number): [number, number] | null => {
      let curX = snap8(sx);
      for (let hop = 0; hop < 6; hop++) {
        const blocker = findBlocker({ x: curX, y: sy, w, h });
        if (!blocker) return [curX, sy];
        curX = ceil8(blocker.rect.x + blocker.rect.w + obstacleMargin(blocker));
      }
      return null;
    };

    const slideLeft = (sx: number, sy: number): [number, number] | null => {
      let curX = snap8(sx);
      for (let hop = 0; hop < 6; hop++) {
        const blocker = findBlocker({ x: curX, y: sy, w, h });
        if (!blocker) return [curX, sy];
        const nextX = floor8(blocker.rect.x - w - obstacleMargin(blocker));
        if (nextX < 48) return null;
        curX = nextX;
      }
      return null;
    };

    const slideUp = (sx: number, sy: number): [number, number] | null => {
      let curY = snap8(sy);
      for (let hop = 0; hop < 6; hop++) {
        const blocker = findBlocker({ x: sx, y: curY, w, h });
        if (!blocker) return [sx, curY];
        const nextY = floor8(blocker.rect.y - h - obstacleMargin(blocker));
        if (nextY < 48) return null;
        curY = nextY;
      }
      return null;
    };

    const hitRect = hit.rect;
    const hitMargin = obstacleMargin(hit);
    const overlapY = Math.min(baseY + h, hitRect.y + hitRect.h) - Math.max(baseY, hitRect.y);
    const minH = Math.min(hitRect.h, h);
    const sameBandY = overlapY >= minH * 0.5;
    const horizontallyContained = baseX >= hitRect.x && baseX + w <= hitRect.x + hitRect.w;
    const dxRight = hitRect.x + hitRect.w + hitMargin - baseX;
    const dyDown = hitRect.y + hitRect.h + hitMargin - baseY;
    const horizontalRight =
      preferredDir === 'right' ||
      (!preferredDir &&
        !hit.isHeaderPlain &&
        sameBandY &&
        baseX >= hitRect.x + hitRect.w * 0.25 &&
        !(horizontallyContained && baseY > hitRect.y && dxRight > dyDown * 1.5));

    const candidates: Array<[number, number] | null> =
      preferredDir === 'right' || horizontalRight
        ? [slideRight(baseX, baseY), slideDown(baseX, baseY)]
        : preferredDir === 'left'
        ? [slideLeft(baseX, baseY), slideDown(baseX, baseY)]
        : preferredDir === 'above'
        ? [slideUp(baseX, baseY), slideRight(baseX, baseY)]
        : [slideDown(baseX, baseY), slideRight(baseX, baseY)];

    for (const candidatePos of candidates) {
      if (candidatePos && !collides({ x: candidatePos[0], y: candidatePos[1], w, h })) {
        return { x: candidatePos[0], y: candidatePos[1] };
      }
    }

    // Directional 8px-aligned nudges keeping intended axis priority
    const stepY = snap8(Math.max(80, h + 32));
    const stepX = snap8(Math.max(112, w + 40));
    const nudges: Array<[number, number]> =
      preferredDir === 'right' || preferredDir === 'left' || horizontalRight
        ? [
            [stepX, 0],
            [stepX * 2, 0],
            [-stepX, 0],
            [0, stepY],
            [stepX, stepY],
            [0, -stepY],
            [-stepX, stepY],
          ]
        : [
            [0, stepY],
            [stepX, 0],
            [0, -stepY],
            [-stepX, 0],
            [0, stepY * 2],
            [stepX, stepY],
            [-stepX, stepY],
          ];
    for (const [dx, dy] of nudges) {
      const nx = snap8(Math.max(48, baseX + dx));
      const ny = snap8(Math.max(48, baseY + dy));
      if (!collides({ x: nx, y: ny, w, h })) {
        return { x: nx, y: ny };
      }
    }
    return findOpenSpotNear(state, snap8(baseX), snap8(baseY), w, h, margin);
  };

  if (pos.kind === 'abs' && pos.x !== undefined && pos.y !== undefined) {
    return maybeAvoid(pos.x, pos.y, false);
  }

  if (pos.kind === 'in' && pos.refId && state.elements[pos.refId]) {
    const frame = state.elements[pos.refId];
    const children = Object.values(state.elements).filter((e) => e.parentFrameId === pos.refId);
    const offsetY = children.reduce((acc, c) => Math.max(acc, c.y + c.h - frame.y), 40);
    const childX = snap8(frame.x + 20);
    const childY = snap8(frame.y + offsetY + 16);
    const neededW = snap8(20 + w + 20);
    const neededH = snap8(childY + h - frame.y + 24);
    if (neededW > frame.w) frame.w = neededW;
    if (neededH > frame.h) frame.h = neededH;
    return {
      x: childX,
      y: childY,
      parentFrameId: pos.refId,
    };
  }

  if (pos.kind === 'rel' && pos.refId && state.elements[pos.refId]) {
    const ref = getElementBounds(state.elements[pos.refId], state);
    const gap = pos.gap ?? 64;
    let rx = ref.x;
    let ry = ref.y;
    switch (pos.dir) {
      case 'right':
        rx = snap8(ref.x + ref.w + gap);
        ry = snap8(ref.y + (ref.h - h) / 2);
        return maybeAvoid(rx, ry, true, 'right');
      case 'left':
        rx = snap8(ref.x - w - gap);
        ry = snap8(ref.y + (ref.h - h) / 2);
        return maybeAvoid(rx, ry, true, 'left');
      case 'below':
        rx = snap8(ref.x);
        ry = snap8(ref.y + ref.h + gap);
        return maybeAvoid(rx, ry, true, 'below');
      case 'above':
        rx = snap8(ref.x);
        ry = snap8(ref.y - h - gap);
        return maybeAvoid(rx, ry, true, 'above');
      case 'near':
      default:
        return findOpenSpotNear(state, snap8(ref.x + ref.w + 48), snap8(ref.y), w, h, margin);
    }
  }

  // Auto placement on the focused stage avoiding overlaps
  return findOpenSpotNear(state, 64, 152, w, h, margin);
}

export function refitEnclosingGroupFrames(
  state: BoardState,
  elements: BoardElement[],
  author: Author
): void {
  const groupFrames = Object.values(state.elements).filter(
    (e): e is FrameElement =>
      e.type === 'frame' &&
      e.kind === 'group' &&
      !(author === 'ai' && state.locks[e.id] === 'human')
  );
  if (groupFrames.length === 0) return;

  for (const frame of groupFrames) {
    const members = elements.filter((el) => {
      if (
        el.id === frame.id ||
        el.type === 'connector' ||
        el.type === 'annotation' ||
        el.type === 'raster' ||
        (el.type === 'frame' && (el.kind === 'doc' || el.kind === 'reply'))
      ) {
        return false;
      }
      if (el.parentFrameId === frame.id) return true;
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      return cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h;
    });
    if (members.length === 0) continue;

    let minX = frame.x;
    let minY = frame.y;
    let maxX = frame.x + frame.w;
    let maxY = frame.y + frame.h;
    for (const m of members) {
      minX = Math.min(minX, snap8(m.x - 24));
      minY = Math.min(minY, snap8(m.y - 44));
      maxX = Math.max(maxX, snap8(m.x + m.w + 24));
      maxY = Math.max(maxY, snap8(m.y + m.h + 24));
    }
    frame.x = snap8(minX);
    frame.y = snap8(minY);
    frame.w = snap8(maxX - frame.x);
    frame.h = snap8(maxY - frame.y);
  }
}

export function ensureDocGutterClear(state: BoardState, author: Author): void {
  const docs = Object.values(state.elements).filter(
    (e): e is FrameElement =>
      e.type === 'frame' &&
      e.kind === 'doc' &&
      !(author === 'ai' && state.locks[e.id] === 'human')
  );
  if (docs.length === 0) return;

  const visualRects = Object.values(state.elements)
    .filter(
      (e) =>
        !(e.type === 'frame' && e.kind === 'doc') &&
        e.type !== 'connector' &&
        e.type !== 'raster' &&
        e.type !== 'annotation' &&
        e.type !== 'path' &&
        !(e.type === 'frame' && e.kind !== 'doc' && e.kind !== 'reply')
    )
    .map((e) => getElementBounds(e, state));

  if (visualRects.length === 0) return;

  for (const doc of docs) {
    const docRect: Rect = { x: doc.x, y: doc.y, w: doc.w, h: doc.h };
    const bandVisuals = visualRects.filter(
      (r) => !(r.y + r.h + 24 <= docRect.y || docRect.y + docRect.h + 24 <= r.y)
    );
    if (bandVisuals.some((r) => rectsOverlapWithMargin(r, docRect, 24))) {
      const bandMaxRight = Math.max(...bandVisuals.map((r) => r.x + r.w));
      doc.x = ceil8(Math.max(doc.x, bandMaxRight + 32));
      doc.updatedAt = Date.now();
    }
  }
}

export function tidyBoardLayout(state: BoardState, now: number): boolean {
  if (state.order.length === 0) return false;

  const beforeRects = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const el of Object.values(state.elements)) {
    beforeRects.set(el.id, { x: el.x, y: el.y, w: el.w, h: el.h });
  }

  for (const el of Object.values(state.elements)) {
    if (el.type === 'frame') {
      el.x = Math.max(0, snap8(el.x));
      el.y = Math.max(0, snap8(el.y));
      el.w = snap8(el.w);
      el.h = snap8(el.h);
    }
  }

  const orderIndex = new Map<string, number>();
  state.order.forEach((id, idx) => orderIndex.set(id, idx));

  const spatial = state.order
    .map((id) => state.elements[id])
    .filter(
      (e): e is BoardElement =>
        Boolean(e) &&
        e.type !== 'connector' &&
        e.type !== 'annotation' &&
        e.type !== 'raster' &&
        e.type !== 'path' &&
        e.type !== 'frame'
    );

  const isTopHeaderPlain = (e: BoardElement): boolean =>
    e.type === 'text' && e.variant === 'plain' && e.y < 120;

  const headerTexts = spatial.filter(isTopHeaderPlain);
  const bodySpatial = spatial.filter((e) => !isTopHeaderPlain(e));

  headerTexts.sort((a, b) => a.y - b.y || a.x - b.x || (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
  const placed: Rect[] = [];
  for (const h of headerTexts) {
    h.x = Math.max(0, snap8(h.x));
    h.y = Math.max(0, snap8(h.y));
    const rect: Rect = { x: h.x, y: h.y, w: h.w, h: h.h };
    while (true) {
      const blocker = placed.find((p) => rectsOverlapWithMargin(rect, p, 8));
      if (!blocker) break;
      rect.y = ceil8(blocker.y + blocker.h + 8);
    }
    h.y = rect.y;
    placed.push({ x: h.x, y: h.y, w: h.w, h: h.h });
  }

  const bodyFloorY =
    placed.length > 0
      ? ceil8(Math.max(120, Math.max(...placed.map((r) => r.y + r.h)) + 20))
      : 0;

  bodySpatial.sort((a, b) => a.y - b.y || a.x - b.x || (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
  for (const el of bodySpatial) {
    el.x = Math.max(0, snap8(el.x));
    el.y = Math.max(bodyFloorY, snap8(el.y));
    const rect: Rect = { x: el.x, y: el.y, w: el.w, h: el.h };
    while (true) {
      const blocker = placed.find((p) => rectsOverlapWithMargin(rect, p, 20));
      if (!blocker) break;
      rect.y = ceil8(blocker.y + blocker.h + 20);
    }
    el.y = rect.y;
    placed.push({ x: el.x, y: el.y, w: el.w, h: el.h });
  }

  refitEnclosingGroupFrames(state, spatial, 'human');
  ensureDocGutterClear(state, 'human');

  let moved = false;
  for (const el of Object.values(state.elements)) {
    const prev = beforeRects.get(el.id);
    if (prev && (prev.x !== el.x || prev.y !== el.y || prev.w !== el.w || prev.h !== el.h)) {
      el.updatedAt = now;
      moved = true;
    }
  }
  return moved;
}
