import crypto from 'node:crypto';
import type {
  AnnotationElement,
  Author,
  BoardElement,
  BoardOp,
  BoardState,
  BoxElement,
  CardElement,
  ConnectorElement,
  EllipseElement,
  FormulaElement,
  FrameElement,
  HistoryCard,
  ImageElement,
  PathElement,
  PositionSpec,
  RasterLayerElement,
  RasterOp,
  Rect,
  StepElement,
  SvgElement,
  SyncSpaceProjectFile,
  TextElement,
  UserActionEvent,
  WidgetElement,
  WidgetInteractiveState,
  WidgetSpec,
} from '@syncspace/protocol';
import { getElementBounds, rectsIntersect } from './perception.js';
import type { BoardStore } from './storage.js';

export interface ApplyResult {
  applied: BoardOp[];
  skippedLockedIds: string[];
  createdIds: string[];
  historyAdded: HistoryCard[];
  focusTargetId?: string;
  cursorTarget?: { x: number; y: number; label?: string; accent?: string };
}

function deepClone<T>(val: T): T {
  return structuredClone(val);
}

function shortId(prefix: string): string {
  return `${prefix}${crypto.randomBytes(2).toString('hex')}`;
}

/**
 * Estimates visual pixel width accounting for full-width CJK glyphs (~15.5px) vs ASCII (~8.2px).
 */
function estimateDisplayPx(text: string, fontSize = 14): number {
  const lines = text.split('\n');
  let maxUnits = 0;
  for (const line of lines) {
    let units = 0;
    for (const ch of line) {
      const code = ch.codePointAt(0) ?? 0;
      units += code > 0x2e7f ? 1.05 : 0.56;
    }
    if (units > maxUnits) maxUnits = units;
  }
  return Math.ceil(maxUnits * fontSize);
}

function stripTexCommandOverhead(raw: string): string {
  return raw
    .replace(/\\(?:frac|dfrac|tfrac|sqrt|text|textrm|textsf|texttt|mathrm|mathbb|mathcal|mathbf|boldsymbol|bm|operatorname|hat|widehat|bar|overline|vec|overrightarrow|tilde|widetilde|dot|ddot|boxed|underline|left|right)\b/g, '')
    .replace(/\\[a-zA-Z]+/g, 'W')
    .replace(/[{}_^$]/g, '');
}

function estimateTexVisualChars(tex: string): number {
  const rows = tex.split(/\\\\/).map((r) => stripTexCommandOverhead(r).trim());
  return Math.max(8, ...rows.map((r) => Math.max(1, estimateDisplayPx(r, 14) / 8)));
}

function estimateFormulaHeight(tex: string, caption?: string): number {
  let h = 64;
  if (/\\(?:frac|dfrac|sum|int|iint|oint|prod|binom)\b/.test(tex)) {
    h += 28;
  }
  const extraRows = Math.min(4, (tex.match(/\\\\/g) ?? []).length);
  h += extraRows * 28;
  if (caption) h += 28;
  return snap8(Math.min(340, h));
}

function estimateReplyHeight(markdown: string, w: number, hasTitle: boolean): number {
  const contentW = Math.max(240, w - 56);
  const lines = markdown.replace(/\n$/, '').split('\n');
  let bodyPx = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      bodyPx += 10;
    } else if (/^#{1,3}\s/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{1,3}\s+/, '');
      const wrapped = Math.max(1, Math.ceil(estimateDisplayPx(headingText, 17) / contentW));
      bodyPx += wrapped * 28 + 8;
    } else if (/^```/.test(trimmed)) {
      bodyPx += 14;
    } else {
      const wrapped = Math.max(1, Math.ceil(estimateDisplayPx(trimmed, 15) / contentW));
      bodyPx += wrapped * 24 + 4;
    }
  }
  const chromePx = hasTitle ? 72 : 44;
  return Math.min(640, Math.max(96, ceil8(bodyPx + chromePx)));
}

const GRID_UNIT = 8;

function snap8(v: number): number {
  return Math.round(v / GRID_UNIT) * GRID_UNIT;
}

function ceil8(v: number): number {
  return Math.ceil(v / GRID_UNIT) * GRID_UNIT;
}

function createDefaultWidgetState(
  spec: WidgetSpec,
  existingState?: WidgetInteractiveState
): WidgetInteractiveState {
  if (spec.kind === 'plot') {
    const params: Record<string, number> = {};
    for (const p of spec.params) {
      const override = existingState?.params?.[p.name];
      const val =
        typeof override === 'number' && Number.isFinite(override)
          ? Math.min(p.max, Math.max(p.min, override))
          : p.defaultValue;
      params[p.name] = val;
    }
    return { params };
  }
  if (spec.kind === 'table') {
    return {
      sortKey: existingState?.sortKey ?? spec.defaultSortKey,
      sortDir: existingState?.sortDir ?? spec.defaultSortDir ?? 'asc',
      filterQuery: existingState?.filterQuery ?? '',
    };
  }
  const maxStep = Math.max(0, spec.steps.length - 1);
  const rawStep = typeof existingState?.stepIndex === 'number' ? Math.round(existingState.stepIndex) : 0;
  return {
    stepIndex: Math.max(0, Math.min(maxStep, rawStep)),
  };
}

function floor8(v: number): number {
  return Math.floor(v / GRID_UNIT) * GRID_UNIT;
}

function rectsOverlapWithMargin(a: Rect, b: Rect, margin = 20): boolean {
  return !(
    a.x + a.w + margin <= b.x ||
    b.x + b.w + margin <= a.x ||
    a.y + a.h + margin <= b.y ||
    b.y + b.h + margin <= a.y
  );
}

export class BoardEngine {
  state: BoardState;
  history: HistoryCard[] = [];
  recentActions: UserActionEvent[] = [];

  private undoStack: BoardState[] = [];
  private redoStack: BoardState[] = [];
  private batchSnapshots = new Map<string, BoardState>();
  private store?: BoardStore;
  private persistTimer?: ReturnType<typeof setTimeout>;

  constructor(initialState?: BoardState, store?: BoardStore) {
    this.store = store;
    this.state = initialState ?? BoardEngine.createEmptyState('default', '新思考看板');
  }

  static createEmptyState(id: string, title: string): BoardState {
    const now = Date.now();
    return {
      id,
      title,
      version: 1,
      createdAt: now,
      updatedAt: now,
      stageRect: { x: 0, y: 0, w: 1440, h: 900 },
      elements: {},
      order: [],
      pointers: [],
      locks: {},
      lastBatchIds: [],
    };
  }

  static async loadOrCreate(store: BoardStore, boardId = 'default', title = '实时协同看板'): Promise<BoardEngine> {
    await store.ensureInit();
    const existing = await store.loadBoardState(boardId);
    const engine = new BoardEngine(existing ?? BoardEngine.createEmptyState(boardId, title), store);
    engine.history = await store.loadHistory(boardId);
    if (!existing) {
      await store.saveBoardState(engine.state);
    }
    return engine;
  }

  static async importFromProject(
    store: BoardStore,
    project: SyncSpaceProjectFile,
    boardId?: string
  ): Promise<BoardEngine> {
    await store.ensureInit();
    const id = boardId || `b_${crypto.randomBytes(3).toString('hex')}`;
    const cleanTitle = (project.board?.title || '导入的看板').trim().slice(0, 80) || '导入的看板';
    const rawStage = project.board?.stageRect;
    const stageRect: Rect =
      rawStage &&
      Number.isFinite(rawStage.x) &&
      Number.isFinite(rawStage.y) &&
      Number.isFinite(rawStage.w) &&
      Number.isFinite(rawStage.h)
        ? { x: rawStage.x, y: rawStage.y, w: Math.max(320, rawStage.w), h: Math.max(240, rawStage.h) }
        : { x: 0, y: 0, w: 1440, h: 900 };

    const elements: Record<string, BoardElement> = {};
    const rawElements = project.board?.elements ?? {};
    for (const [key, candidate] of Object.entries(rawElements)) {
      if (!candidate || typeof candidate !== 'object') continue;
      const el = deepClone(candidate) as BoardElement;
      if (typeof el.id !== 'string' || !el.id || typeof el.type !== 'string') continue;

      if (el.type === 'image') {
        if (typeof el.dataUrl === 'string' && el.dataUrl.startsWith('data:')) {
          const blobHash = await store.putDataUrlBlob(id, el.dataUrl);
          el.blobHash = blobHash;
          el.loadStatus = 'ready';
          delete el.dataUrl;
        } else if (el.blobHash) {
          const existingBlob = await store.getBlobPath(id, el.blobHash);
          if (!existingBlob) {
            delete el.blobHash;
            if (!el.sourceUrl) {
              el.loadStatus = 'error';
              el.loadError = '导入文件中缺少图片数据';
            }
          }
        }
      }

      elements[el.id || key] = el;
    }

    const order: string[] = [];
    const seen = new Set<string>();
    for (const itemId of project.board?.order ?? []) {
      if (typeof itemId === 'string' && elements[itemId] && !seen.has(itemId)) {
        seen.add(itemId);
        order.push(itemId);
      }
    }
    for (const key of Object.keys(elements)) {
      if (!seen.has(key)) {
        seen.add(key);
        order.push(key);
      }
    }

    const now = Date.now();
    const state: BoardState = {
      id,
      title: cleanTitle,
      version: 1,
      createdAt: now,
      updatedAt: now,
      stageRect,
      elements,
      order,
      pointers: [],
      locks: {},
      lastBatchIds: [],
    };
    await store.saveBoardState(state);

    if (Array.isArray(project.history)) {
      const oldestFirst = [...project.history].reverse();
      for (const item of oldestFirst) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !Array.isArray(item.elements)) {
          continue;
        }
        const card: HistoryCard = {
          ...deepClone(item),
          boardId: id,
        };
        await store.appendHistoryCard(id, card);
      }
    }

    return BoardEngine.loadOrCreate(store, id, cleanTitle);
  }

  getLockedIdsBy(author: Author): string[] {
    return Object.entries(this.state.locks)
      .filter(([, who]) => who === author)
      .map(([id]) => id);
  }

  lock(ids: string[], author: Author): void {
    for (const id of ids) {
      this.state.locks[id] = author;
    }
  }

  unlock(ids: string[]): void {
    for (const id of ids) {
      delete this.state.locks[id];
    }
  }

  recordUserAction(action: Omit<UserActionEvent, 'id' | 'timestamp'>): UserActionEvent {
    const ev: UserActionEvent = {
      ...action,
      id: shortId('act_'),
      timestamp: Date.now(),
    };
    this.recentActions.push(ev);
    if (this.recentActions.length > 20) {
      this.recentActions = this.recentActions.slice(-20);
    }
    return ev;
  }

  consumeRecentActions(): UserActionEvent[] {
    const copy = [...this.recentActions];
    this.recentActions = [];
    return copy;
  }

  private pushUndoSnapshot(): void {
    const snap = deepClone(this.state);
    snap.pointers = [];
    this.undoStack.push(snap);
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }

  beginAiBatch(batchId: string): void {
    if (!this.batchSnapshots.has(batchId)) {
      const snap = deepClone(this.state);
      snap.pointers = [];
      this.batchSnapshots.set(batchId, snap);
      this.state.lastBatchIds.push(batchId);
      if (this.state.lastBatchIds.length > 20) {
        const old = this.state.lastBatchIds.shift();
        if (old) this.batchSnapshots.delete(old);
      }
    }
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(deepClone(this.state));
    this.state = prev;
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(deepClone(this.state));
    this.state = next;
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return true;
  }

  undoLastAiBatch(): boolean {
    const lastBatchId = this.state.lastBatchIds.pop();
    if (!lastBatchId) return false;
    const snap = this.batchSnapshots.get(lastBatchId);
    this.batchSnapshots.delete(lastBatchId);
    if (!snap) return false;
    this.pushUndoSnapshot();
    this.state = snap;
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return true;
  }

  upsertElement(el: BoardElement, pushUndo = true): BoardElement {
    if (pushUndo) this.pushUndoSnapshot();
    const exists = Boolean(this.state.elements[el.id]);
    const now = Date.now();
    const normalized: BoardElement = {
      ...el,
      updatedAt: now,
      createdAt: el.createdAt || now,
    };
    this.state.elements[el.id] = normalized;
    if (!exists) {
      this.state.order.push(el.id);
    }
    this.state.version += 1;
    this.state.updatedAt = now;
    this.schedulePersist();
    return normalized;
  }

  deleteElements(ids: string[], author: Author): string[] {
    const removed: string[] = [];
    const targetSet = new Set(ids);
    const toDelete = ids.filter((id) => {
      if (!this.state.elements[id]) return false;
      if (author === 'ai' && this.state.locks[id] === 'human') return false;
      return true;
    });
    if (toDelete.length === 0) return [];
    this.pushUndoSnapshot();

    for (const id of toDelete) {
      delete this.state.elements[id];
      removed.push(id);
    }
    // Also clean orphan connectors pointing to deleted elements
    for (const el of Object.values(this.state.elements)) {
      if (el.type === 'connector' && (targetSet.has(el.fromId) || targetSet.has(el.toId))) {
        delete this.state.elements[el.id];
        removed.push(el.id);
      }
    }
    const removedSet = new Set(removed);
    this.state.order = this.state.order.filter((id) => !removedSet.has(id));
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return removed;
  }

  pruneExpiredPointers(): void {
    const now = Date.now();
    this.state.pointers = this.state.pointers.filter((p) => p.expiresAt > now);
  }

  clearBoard(author: Author = 'human'): boolean {
    if (this.state.order.length === 0) return false;
    this.pushUndoSnapshot();
    this.state.elements = {};
    this.state.order = [];
    this.state.pointers = [];
    this.state.locks = {};
    this.state.lastBatchIds = [];
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    void author;
    return true;
  }

  /**
   * Snaps spatial elements onto the 8px grid, keeps the top header band (y < 120 plain texts)
   * clean, resolves vertical collisions in column order with 20px breathing margin using tight
   * downward slides, refits enclosing group frames, and clears the right doc gutter.
   */
  tidyLayout(): boolean {
    if (this.state.order.length === 0) return false;

    const beforeRects = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const el of Object.values(this.state.elements)) {
      beforeRects.set(el.id, { x: el.x, y: el.y, w: el.w, h: el.h });
    }

    this.pushUndoSnapshot();
    const now = Date.now();

    for (const el of Object.values(this.state.elements)) {
      if (el.type === 'frame') {
        el.x = Math.max(0, snap8(el.x));
        el.y = Math.max(0, snap8(el.y));
        el.w = snap8(el.w);
        el.h = snap8(el.h);
      }
    }

    const orderIndex = new Map<string, number>();
    this.state.order.forEach((id, idx) => orderIndex.set(id, idx));

    const spatial = this.state.order
      .map((id) => this.state.elements[id])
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

    this.refitEnclosingGroupFrames(spatial, 'human');
    this.ensureDocGutterClear('human');

    let moved = false;
    for (const el of Object.values(this.state.elements)) {
      const prev = beforeRects.get(el.id);
      if (prev && (prev.x !== el.x || prev.y !== el.y || prev.w !== el.w || prev.h !== el.h)) {
        el.updatedAt = now;
        moved = true;
      }
    }

    if (!moved) {
      this.undoStack.pop();
      return false;
    }

    this.state.version += 1;
    this.state.updatedAt = now;
    this.schedulePersist();
    return true;
  }

  /**
   * Resolves absolute, relative (@right:a1), in-frame (@in:f1), or auto non-overlapping position.
   * Enforces an 8px spatial grid and a strict breathing margin for AI-created elements.
   */
  resolvePosition(
    pos: PositionSpec,
    w: number,
    h: number,
    opts?: { avoidCollision?: boolean; ignoreId?: string; preferRightGutter?: boolean; margin?: number }
  ): { x: number; y: number; parentFrameId?: string } {
    const margin = opts?.margin ?? 20;

    interface Obstacle {
      rect: Rect;
      isPlainText: boolean;
      isHeaderPlain: boolean;
    }

    const getObstacles = (): Obstacle[] =>
      Object.values(this.state.elements)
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
          rect: getElementBounds(e, this.state),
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

      for (const pos of candidates) {
        if (pos && !collides({ x: pos[0], y: pos[1], w, h })) {
          return { x: pos[0], y: pos[1] };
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
      return this.findOpenSpotNear(snap8(baseX), snap8(baseY), w, h, margin);
    };

    if (pos.kind === 'abs' && pos.x !== undefined && pos.y !== undefined) {
      return maybeAvoid(pos.x, pos.y, false);
    }

    if (pos.kind === 'in' && pos.refId && this.state.elements[pos.refId]) {
      const frame = this.state.elements[pos.refId];
      const children = Object.values(this.state.elements).filter(
        (e) => e.parentFrameId === pos.refId
      );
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

    if (pos.kind === 'rel' && pos.refId && this.state.elements[pos.refId]) {
      const ref = getElementBounds(this.state.elements[pos.refId], this.state);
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
          return this.findOpenSpotNear(snap8(ref.x + ref.w + 48), snap8(ref.y), w, h, margin);
      }
    }

    // Auto placement on the focused stage avoiding overlaps
    return this.findOpenSpotNear(64, 152, w, h, margin);
  }

  private findOpenSpotNear(
    startX: number,
    startY: number,
    w: number,
    h: number,
    margin = 20
  ): { x: number; y: number } {
    const existing = Object.values(this.state.elements)
      .filter(
        (e) =>
          e.type !== 'raster' &&
          e.type !== 'connector' &&
          e.type !== 'annotation' &&
          !(e.type === 'frame' && e.kind !== 'doc' && e.kind !== 'reply')
      )
      .map((e) => getElementBounds(e, this.state));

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

  applyOps(ops: BoardOp[], author: Author, batchId?: string): ApplyResult {
    const result: ApplyResult = {
      applied: [],
      skippedLockedIds: [],
      createdIds: [],
      historyAdded: [],
    };
    if (ops.length === 0) return result;

    if (author === 'ai' && batchId) {
      this.beginAiBatch(batchId);
    } else if (author === 'human') {
      this.pushUndoSnapshot();
    }

    const now = Date.now();
    this.pruneExpiredPointers();

    for (const op of ops) {
      const targetId = this.getMutatedId(op);
      if (author === 'ai' && targetId && this.state.locks[targetId] === 'human') {
        result.skippedLockedIds.push(targetId);
        continue;
      }

      switch (op.op) {
        case 'text': {
          const isNew = !this.state.elements[op.id];
          const fontSize = op.size === 'l' ? 34 : op.size === 's' ? 15 : 15.5;
          const maxW = op.size === 'l' ? 860 : 520;
          const padH = op.variant === 'plain' ? 8 : op.variant === 'margin' ? 32 : 32;
          const contentW = estimateDisplayPx(op.text, fontSize);
          const w = snap8(Math.min(maxW, Math.max(88, contentW + padH)));
          const wrapCols = Math.max(120, maxW - padH);
          let wrappedLines = 0;
          for (const ln of op.text.split('\n')) {
            const plain = stripTexCommandOverhead(ln);
            wrappedLines += Math.max(1, Math.ceil(estimateDisplayPx(plain, fontSize) / wrapCols));
          }
          const lineH = op.size === 'l' ? 44 : op.size === 's' ? 24 : 26;
          const padV = op.variant === 'plain' ? 4 : op.variant === 'margin' ? 22 : 20;
          const h = snap8(padV + wrappedLines * lineH);
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew && op.variant !== 'plain',
            ignoreId: op.id,
          });
          const el: TextElement = {
            id: op.id,
            type: 'text',
            text: op.text,
            size: op.size ?? 'm',
            variant: op.variant ?? 'callout',
            anchorId: op.anchorId,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 20,
            color: op.color ?? 'ink',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: '写标注', accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'formula': {
          const isNew = !this.state.elements[op.id];
          const visualChars = estimateTexVisualChars(op.tex);
          const captionW = op.caption ? estimateDisplayPx(op.caption, 14) + 40 : 0;
          const isLeftColumn = op.pos.kind === 'abs' && (op.pos.x ?? 0) <= 120;
          const autoMaxW = isLeftColumn ? 520 : 620;
          const w = op.w ?? snap8(Math.min(autoMaxW, Math.max(220, visualChars * 11.5 + 48, captionW)));
          const h = estimateFormulaHeight(op.tex, op.caption);
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const el: FormulaElement = {
            id: op.id,
            type: 'formula',
            tex: op.tex,
            caption: op.caption,
            display: 'block',
            x: p.x,
            y: p.y,
            w,
            h,
            z: 15,
            color: op.color ?? 'ink',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: '板书公式', accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'svg': {
          const existing = this.state.elements[op.id];
          if (existing?.type === 'svg' && op.append) {
            existing.markup = `${existing.markup}${op.markup}`;
            existing.updatedAt = now;
            result.cursorTarget = {
              x: existing.x + existing.w / 2,
              y: existing.y + existing.h / 2,
              label: existing.title ? `绘制 · ${existing.title}` : '绘制板书图示',
              accent: existing.color,
            };
            result.applied.push(op);
            break;
          }
          const isNew = !existing;
          const w = op.w ?? 520;
          const headerH = op.title ? 40 : 0;
          const h = snap8((op.h ?? 300) + headerH);
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const el: SvgElement = {
            id: op.id,
            type: 'svg',
            title: op.title,
            markup: op.markup,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 13,
            color: op.color ?? 'slate',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = {
            x: el.x + el.w / 2,
            y: el.y + el.h / 2,
            label: op.title ? `绘制 · ${op.title}` : '绘制板书图示',
            accent: el.color,
          };
          result.applied.push(op);
          break;
        }

        case 'step': {
          const isNew = !this.state.elements[op.id];
          const w = op.w ?? 340;
          const rawLines = op.body.split('\n');
          let wrappedLines = 0;
          const innerW = Math.max(140, w - 38);
          for (const ln of rawLines) {
            const cleaned = ln.replace(/\$([^$]+)\$/g, (_, m: string) => stripTexCommandOverhead(m));
            wrappedLines += Math.max(1, Math.ceil(estimateDisplayPx(cleaned, 14.5) / innerW));
          }
          const h = snap8(Math.min(380, Math.max(104, 64 + wrappedLines * 25)));
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const el: StepElement = {
            id: op.id,
            type: 'step',
            indexLabel: op.indexLabel,
            title: op.title,
            body: op.body,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 14,
            color: op.color ?? 'slate',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + 24, label: op.title, accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'widget': {
          const existing = this.state.elements[op.id];
          const isNew = !existing;
          const defaultW = op.widgetKind === 'table' ? 560 : 520;
          const defaultH =
            op.widgetKind === 'plot' ? 384 : op.widgetKind === 'table' ? 340 : 312;
          const w = snap8(Math.max(280, op.w ?? (existing?.w || defaultW)));
          const h = snap8(Math.max(200, op.h ?? (existing?.h || defaultH)));
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const existingState = existing?.type === 'widget' ? existing.state : undefined;
          const el: WidgetElement = {
            id: op.id,
            type: 'widget',
            title: op.title,
            widgetKind: op.widgetKind,
            spec: deepClone(op.spec),
            state: createDefaultWidgetState(op.spec, op.state ?? existingState),
            x: p.x,
            y: p.y,
            w,
            h,
            z: 13,
            color: op.color ?? 'blue',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = {
            x: el.x + el.w / 2,
            y: el.y + 24,
            label: op.title,
            accent: el.color,
          };
          result.applied.push(op);
          break;
        }

        case 'card': {
          const isNew = !this.state.elements[op.id];
          const w = op.w ?? 296;
          const rawLines = op.body.split('\n');
          let wrappedLines = 0;
          const innerW = Math.max(120, w - 36);
          const charsPerLine = Math.max(12, Math.floor(innerW / 14));
          for (const ln of rawLines) {
            const headingExtra = /^\s*#{1,3}\s/.test(ln) ? 1 : 0;
            wrappedLines += Math.max(1, Math.ceil(estimateDisplayPx(ln, 13) / innerW)) + headingExtra;
          }
          const h = snap8(
            Math.min(420, Math.max(104, 72 + Math.max(wrappedLines, Math.ceil(op.body.length / charsPerLine)) * 22))
          );
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const el: CardElement = {
            id: op.id,
            type: 'card',
            title: op.title,
            body: op.body,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 14,
            color: op.color ?? 'slate',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + 24, label: op.title, accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'widget': {
          const existing = this.state.elements[op.id];
          const isNew = !existing;
          const defaultW = op.widgetKind === 'table' ? 560 : 520;
          const defaultH =
            op.widgetKind === 'plot' ? 384 : op.widgetKind === 'table' ? 340 : 312;
          const w = snap8(Math.max(280, op.w ?? (existing?.w || defaultW)));
          const h = snap8(Math.max(200, op.h ?? (existing?.h || defaultH)));
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const existingState = existing?.type === 'widget' ? existing.state : undefined;
          const el: WidgetElement = {
            id: op.id,
            type: 'widget',
            title: op.title,
            widgetKind: op.widgetKind,
            spec: deepClone(op.spec),
            state: createDefaultWidgetState(op.spec, op.state ?? existingState),
            x: p.x,
            y: p.y,
            w,
            h,
            z: 13,
            color: op.color ?? 'blue',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = {
            x: el.x + el.w / 2,
            y: el.y + 24,
            label: op.title,
            accent: el.color,
          };
          result.applied.push(op);
          break;
        }

        case 'frame': {
          const isNew = !this.state.elements[op.id];
          const kind = op.kind ?? 'group';
          const isDoc = kind === 'doc';
          const isReply = kind === 'reply';
          const w = op.w ?? (isReply ? 720 : isDoc ? 480 : 520);
          const h = op.h ?? (isReply ? 160 : isDoc ? 680 : 320);

          let effectivePos = op.pos;
          if (isReply && isNew && op.pos.kind === 'auto') {
            const obstacles = Object.values(this.state.elements)
              .filter(
                (e) =>
                  e.id !== op.id &&
                  e.type !== 'raster' &&
                  e.type !== 'connector' &&
                  e.type !== 'annotation' &&
                  e.type !== 'path' &&
                  !(e.type === 'frame' && e.kind !== 'doc' && e.kind !== 'reply')
              )
              .map((e) => getElementBounds(e, this.state));

            let replyX = snap8((this.state.stageRect.w - w) / 2);
            for (let i = this.state.order.length - 1; i >= 0; i--) {
              const prev = this.state.elements[this.state.order[i]];
              if (prev?.type === 'frame' && prev.kind === 'reply') {
                replyX = snap8(prev.x);
                break;
              }
            }

            effectivePos =
              obstacles.length === 0
                ? { kind: 'abs', x: replyX, y: 56 }
                : {
                    kind: 'abs',
                    x: replyX,
                    y: ceil8(Math.max(...obstacles.map((r) => r.y + r.h)) + 24),
                  };
          }

          const p = this.resolvePosition(effectivePos, w, h, {
            avoidCollision: author === 'ai' && isNew && (isDoc || isReply),
            ignoreId: op.id,
            preferRightGutter: isDoc,
            margin: 24,
          });
          const existing = this.state.elements[op.id];
          const el: FrameElement = {
            id: op.id,
            type: 'frame',
            title: op.title,
            kind,
            markdown: existing?.type === 'frame' ? existing.markdown : '',
            x: p.x,
            y: p.y,
            w,
            h,
            z: isDoc || isReply ? 16 : 2,
            color: op.color ?? 'slate',
            opacity: 1,
            author,
            batchId,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = {
            x: el.x + el.w / 2,
            y: el.y + 28,
            label: isReply ? '回复中' : isDoc ? '展开文档' : op.title,
            accent: el.color,
          };
          result.applied.push(op);
          break;
        }

        case 'doc': {
          const targetFrameId = op.frameId || op.id;
          let frame = this.state.elements[targetFrameId];
          if (!frame || frame.type !== 'frame') {
            const p = this.resolvePosition({ kind: 'abs', x: 896, y: 56 }, 480, 680, {
              avoidCollision: true,
              ignoreId: targetFrameId,
              preferRightGutter: true,
              margin: 24,
            });
            frame = {
              id: targetFrameId,
              type: 'frame',
              title: '详细说明',
              kind: 'doc',
              markdown: '',
              x: p.x,
              y: p.y,
              w: 480,
              h: 680,
              z: 16,
              color: 'slate',
              opacity: 1,
              author,
              batchId,
              createdAt: now,
              updatedAt: now,
            };
            this.putElement(frame);
            result.createdIds.push(frame.id);
          }
          if (frame.kind !== 'reply') {
            frame.kind = 'doc';
          }
          frame.markdown = op.append ? `${frame.markdown ?? ''}${op.markdown}` : op.markdown;
          if (frame.kind === 'reply') {
            frame.h = estimateReplyHeight(frame.markdown, frame.w, Boolean(frame.title?.trim()));
          }
          frame.updatedAt = now;
          result.cursorTarget = {
            x: frame.x + frame.w - 36,
            y: frame.y + Math.min(frame.h - 24, 64 + (frame.markdown.split('\n').length * 18)),
            label: frame.kind === 'reply' ? '回复中' : '流式整理中',
            accent: frame.color,
          };
          result.applied.push(op);
          break;
        }

        case 'box': {
          const isNew = !this.state.elements[op.id];
          const textPx = estimateDisplayPx(op.label, 14) + 44;
          const w = op.w
            ? Math.max(op.w, Math.min(280, textPx))
            : snap8(Math.max(152, Math.min(256, textPx)));
          const extraLines = Math.max(1, Math.ceil((textPx - 32) / Math.max(112, w - 32)));
          const h = op.h ?? (extraLines > 1 ? snap8(32 + extraLines * 22) : 56);
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const el: BoxElement = {
            id: op.id,
            type: 'box',
            label: op.label,
            fillStyle: op.fillStyle ?? 'soft',
            strokeWidth: 1,
            radius: 12,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 12,
            color: op.color ?? 'ink',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: op.label, accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'ellipse': {
          const isNew = !this.state.elements[op.id];
          const textPx = estimateDisplayPx(op.label, 14) + 52;
          const w = op.w
            ? Math.max(op.w, Math.min(260, textPx))
            : snap8(Math.max(144, Math.min(240, textPx)));
          const h = op.h ?? 56;
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const el: EllipseElement = {
            id: op.id,
            type: 'ellipse',
            label: op.label,
            fillStyle: op.fillStyle ?? 'soft',
            strokeWidth: 1,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 12,
            color: op.color ?? 'slate',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: op.label, accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'path': {
          let maxX = 1;
          let maxY = 1;
          let minX = 0;
          let minY = 0;
          for (const pt of op.points) {
            if (pt.x < minX) minX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y > maxY) maxY = pt.y;
          }
          const p = this.resolvePosition(op.pos, Math.max(20, maxX - minX), Math.max(20, maxY - minY));
          const el: PathElement = {
            id: op.id,
            type: 'path',
            points: op.points,
            strokeWidth: op.strokeWidth ?? 2.5,
            smooth: op.smooth ?? true,
            closed: op.closed ?? false,
            x: p.x,
            y: p.y,
            w: Math.max(12, maxX - minX),
            h: Math.max(12, maxY - minY),
            z: 22,
            color: op.color ?? 'ink',
            opacity: 1,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          const last = op.points[op.points.length - 1];
          result.cursorTarget = { x: el.x + last.x, y: el.y + last.y, label: '绘制线条', accent: el.color };
          result.applied.push(op);
          break;
        }

        case 'connect': {
          const id = op.id ?? `e_${op.fromId}_${op.toId}`;
          const from = this.state.elements[op.fromId];
          const to = this.state.elements[op.toId];
          const el: ConnectorElement = {
            id,
            type: 'connector',
            fromId: op.fromId,
            toId: op.toId,
            label: op.label,
            lineStyle: op.lineStyle ?? 'solid',
            bidirectional: op.bidirectional ?? false,
            x: from?.x ?? 0,
            y: from?.y ?? 0,
            w: 10,
            h: 10,
            z: 8,
            color: op.color ?? 'slate',
            opacity: 1,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          if (from && to) {
            result.cursorTarget = {
              x: (from.x + from.w / 2 + to.x + to.w / 2) / 2,
              y: (from.y + from.h / 2 + to.y + to.h / 2) / 2,
              label: op.label || '连线',
              accent: el.color,
            };
          }
          result.applied.push(op);
          break;
        }

        case 'annotate': {
          const id = op.id ?? shortId('an_');
          let x = 200;
          let y = 200;
          let w = (op.radius ?? 44) * 2;
          let h = (op.radius ?? 44) * 2;
          if (op.targetId && this.state.elements[op.targetId]) {
            const tb = getElementBounds(this.state.elements[op.targetId], this.state);
            x = tb.x - 12;
            y = tb.y - 12;
            w = tb.w + 24;
            h = tb.h + 24;
          } else if (op.pos) {
            const p = this.resolvePosition(op.pos, w, h);
            x = p.x - w / 2;
            y = p.y - h / 2;
          }
          const el: AnnotationElement = {
            id,
            type: 'annotation',
            kind: op.kind,
            targetId: op.targetId,
            label: op.label,
            radius: op.radius,
            x,
            y,
            w,
            h,
            z: 30,
            color: op.color ?? 'red',
            opacity: 1,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = {
            x: el.x + el.w / 2,
            y: el.y + el.h / 2,
            label: op.label || '圈出重点',
            accent: el.color,
          };
          result.applied.push(op);
          break;
        }

        case 'pointer': {
          let x = 400;
          let y = 300;
          if (op.targetId && this.state.elements[op.targetId]) {
            const tb = getElementBounds(this.state.elements[op.targetId], this.state);
            x = tb.x + tb.w / 2;
            y = tb.y + tb.h / 2;
          } else if (op.pos) {
            const p = this.resolvePosition(op.pos, 24, 24);
            x = p.x;
            y = p.y;
          }
          this.state.pointers.push({
            id: shortId('ptr_'),
            x,
            y,
            targetId: op.targetId,
            label: op.label,
            color: op.color ?? 'blue',
            expiresAt: now + (op.ttlMs ?? 4500),
          });
          result.cursorTarget = { x, y, label: op.label || '看这里', accent: op.color ?? 'blue' };
          result.applied.push(op);
          break;
        }

        case 'focus': {
          result.focusTargetId = op.targetId;
          result.applied.push(op);
          break;
        }

        case 'rlayer': {
          const existing = this.state.elements[op.id];
          if (existing?.type === 'raster') {
            existing.updatedAt = now;
            result.applied.push(op);
            break;
          }
          const w = op.w ?? 640;
          const h = op.h ?? 420;
          const p = this.resolvePosition(op.pos, w, h);
          const el: RasterLayerElement = {
            id: op.id,
            type: 'raster',
            ops: [],
            layerPosition: op.layerPosition ?? 'below',
            x: p.x,
            y: p.y,
            w,
            h,
            z: op.layerPosition === 'above' ? 26 : 1,
            color: 'blue',
            opacity: 1,
            author,
            batchId,
            createdAt: now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: '创建位图画层', accent: 'violet' };
          result.applied.push(op);
          break;
        }

        case 'raster_op': {
          let layer = this.state.elements[op.layerId];
          if (!layer || layer.type !== 'raster') {
            layer = {
              id: op.layerId,
              type: 'raster',
              ops: [],
              layerPosition: 'below',
              x: 40,
              y: 40,
              w: 1360,
              h: 820,
              z: 1,
              color: 'blue',
              opacity: 1,
              author,
              batchId,
              createdAt: now,
              updatedAt: now,
            };
            this.putElement(layer);
            result.createdIds.push(layer.id);
          }
          layer.ops.push(op.rasterOp);
          layer.updatedAt = now;

          const curPt = this.getRasterOpCursor(op.rasterOp, layer);
          if (curPt) {
            result.cursorTarget = {
              x: curPt.x,
              y: curPt.y,
              label: op.rasterOp.kind === 'heat' ? '绘制热力图' : op.rasterOp.kind === 'grad' ? '渲染渐变' : '笔刷绘制',
              accent: op.rasterOp.kind === 'brush' ? op.rasterOp.color : 'pink',
            };
          }
          result.applied.push(op);
          break;
        }

        case 'image': {
          const existing = this.state.elements[op.id];
          const isNew = !existing;
          const w = snap8(op.w ?? 220);
          const h = snap8(op.h ?? 180);
          const p = this.resolvePosition(op.pos, w, h, {
            avoidCollision: author === 'ai' && isNew,
            ignoreId: op.id,
          });
          const isHttp = /^https?:\/\//i.test(op.src);
          const sourceUrl = isHttp ? op.src : undefined;
          const query = isHttp ? undefined : op.src;
          const sameSource =
            existing?.type === 'image' &&
            existing.sourceUrl === sourceUrl &&
            existing.query === query;
          const el: ImageElement = {
            id: op.id,
            type: 'image',
            blobHash: sameSource && existing?.type === 'image' ? existing.blobHash : undefined,
            dataUrl: sameSource && existing?.type === 'image' ? existing.dataUrl : undefined,
            sourceUrl,
            query,
            loadStatus: sameSource && existing?.type === 'image' ? existing.loadStatus : 'loading',
            loadError: undefined,
            naturalW: w,
            naturalH: h,
            caption: op.caption ?? (existing?.type === 'image' ? existing.caption : undefined),
            masks: existing?.type === 'image' ? existing.masks : undefined,
            crop: existing?.type === 'image' ? existing.crop : undefined,
            x: p.x,
            y: p.y,
            w,
            h,
            z: 14,
            color: op.color ?? 'slate',
            opacity: 1,
            parentFrameId: p.parentFrameId,
            author,
            batchId,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          this.putElement(el);
          result.createdIds.push(el.id);
          result.cursorTarget = {
            x: el.x + el.w / 2,
            y: el.y + el.h / 2,
            label: op.caption || '加载图片',
            accent: el.color,
          };
          result.applied.push(op);
          break;
        }

        case 'mask': {
          const img = this.state.elements[op.imageId];
          if (img?.type === 'image') {
            img.masks = [...(img.masks ?? []), op.mask];
            img.updatedAt = now;
            result.cursorTarget = {
              x: img.x + op.mask.x + op.mask.w / 2,
              y: img.y + op.mask.y + op.mask.h / 2,
              label: '聚光标注图片',
              accent: 'amber',
            };
            result.applied.push(op);
          }
          break;
        }

        case 'crop': {
          const img = this.state.elements[op.imageId];
          if (img?.type === 'image') {
            img.crop = op.rect;
            img.updatedAt = now;
            result.applied.push(op);
          }
          break;
        }

        case 'move': {
          const el = this.state.elements[op.id];
          if (el) {
            const p = this.resolvePosition(op.pos, el.w, el.h);
            el.x = p.x;
            el.y = p.y;
            if (p.parentFrameId) el.parentFrameId = p.parentFrameId;
            el.updatedAt = now;
            result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: '微调位置', accent: el.color };
            result.applied.push(op);
          }
          break;
        }

        case 'style': {
          const el = this.state.elements[op.id];
          if (el) {
            if (op.color !== undefined) el.color = op.color;
            if (op.opacity !== undefined) el.opacity = op.opacity;
            if (op.w !== undefined) el.w = op.w;
            if (op.h !== undefined) el.h = op.h;
            el.updatedAt = now;
            result.applied.push(op);
          }
          break;
        }

        case 'txt': {
          const el = this.state.elements[op.id];
          if (el) {
            if (el.type === 'text') {
              el.text = op.append ? `${el.text}${op.text}` : op.text;
              el.w = Math.min(380, Math.max(el.w, el.text.length * 13 + 32));
            } else if (el.type === 'box' || el.type === 'ellipse') {
              el.label = op.append ? `${el.label}${op.text}` : op.text;
            } else if (el.type === 'card') {
              el.body = op.append ? `${el.body}\n${op.text}` : op.text;
            } else if (el.type === 'frame') {
              el.markdown = op.append ? `${el.markdown ?? ''}${op.text}` : op.text;
            }
            el.updatedAt = now;
            result.cursorTarget = { x: el.x + el.w / 2, y: el.y + el.h / 2, label: '更新文字', accent: el.color };
            result.applied.push(op);
          }
          break;
        }

        case 'remove': {
          const removed = this.deleteElements(op.ids, author);
          if (removed.length > 0) result.applied.push(op);
          break;
        }

        case 'layout': {
          const items = op.ids
            .map((id) => this.state.elements[id])
            .filter((e): e is BoardElement => Boolean(e) && !(author === 'ai' && this.state.locks[e.id] === 'human'));
          if (items.length > 1) {
            const startX = snap8(items[0].x);
            const startY = snap8(items[0].y);
            if (op.mode === 'row') {
              const gap = op.gap ?? 48;
              const allCompact = items.every((i) => i.type === 'box' || i.type === 'ellipse');
              const centerY = items[0].y + items[0].h / 2;
              let cx = startX;
              for (const item of items) {
                item.x = snap8(cx);
                item.y = allCompact ? snap8(centerY - item.h / 2) : startY;
                cx = snap8(cx + item.w + gap);
                item.updatedAt = now;
              }
            } else if (op.mode === 'col') {
              const gap = op.gap ?? 32;
              const allCompact = items.every((i) => i.type === 'box' || i.type === 'ellipse');
              const centerX = items[0].x + items[0].w / 2;
              let cy = startY;
              for (const item of items) {
                item.x = allCompact ? snap8(centerX - item.w / 2) : startX;
                item.y = snap8(cy);
                cy = snap8(cy + item.h + gap);
                item.updatedAt = now;
              }
            } else if (op.mode === 'grid') {
              const gap = op.gap ?? 24;
              const cols = items.length <= 2 ? items.length : items.length <= 4 ? 2 : 3;
              const colW = snap8(Math.max(...items.map((i) => i.w)));
              const rowsCount = Math.ceil(items.length / cols);
              const rowMaxH: number[] = Array.from({ length: rowsCount }, () => 0);
              items.forEach((item, idx) => {
                const r = Math.floor(idx / cols);
                if (item.h > rowMaxH[r]) rowMaxH[r] = item.h;
              });
              const rowTop: number[] = [];
              let curY = startY;
              for (let r = 0; r < rowsCount; r++) {
                rowTop.push(snap8(curY));
                curY = snap8(curY + rowMaxH[r] + gap);
              }
              items.forEach((item, idx) => {
                const r = Math.floor(idx / cols);
                const c = idx % cols;
                item.x = snap8(startX + c * (colW + gap));
                item.y = rowTop[r];
                item.updatedAt = now;
              });
            } else if (op.mode === 'tree') {
              const idSet = new Set(items.map((i) => i.id));
              const itemById = new Map(items.map((i) => [i.id, i]));
              const childrenMap = new Map<string, string[]>();
              const inDegree = new Map<string, number>();
              for (const id of idSet) {
                childrenMap.set(id, []);
                inDegree.set(id, 0);
              }
              for (const el of Object.values(this.state.elements)) {
                if (el.type === 'connector' && idSet.has(el.fromId) && idSet.has(el.toId) && el.fromId !== el.toId) {
                  childrenMap.get(el.fromId)!.push(el.toId);
                  inDegree.set(el.toId, (inDegree.get(el.toId) ?? 0) + 1);
                }
              }
              const roots = items.filter((i) => (inDegree.get(i.id) ?? 0) === 0).map((i) => i.id);
              if (roots.length === 0) roots.push(items[0].id);

              const depthMap = new Map<string, number>();
              const queue: Array<{ id: string; depth: number }> = [];
              for (const rId of roots) {
                depthMap.set(rId, 0);
                queue.push({ id: rId, depth: 0 });
              }
              while (queue.length > 0) {
                const { id, depth } = queue.shift()!;
                for (const childId of childrenMap.get(id) ?? []) {
                  if (!depthMap.has(childId)) {
                    depthMap.set(childId, depth + 1);
                    queue.push({ id: childId, depth: depth + 1 });
                  }
                }
              }
              for (const item of items) {
                if (!depthMap.has(item.id)) depthMap.set(item.id, 0);
              }

              const layers = new Map<number, BoardElement[]>();
              for (const item of items) {
                const d = depthMap.get(item.id) ?? 0;
                const bucket = layers.get(d);
                if (bucket) bucket.push(item);
                else layers.set(d, [item]);
              }

              const sortedDepths = Array.from(layers.keys()).sort((a, b) => a - b);
              const siblingGap = Math.max(24, snap8(op.gap ?? 40));
              const layerGap = Math.max(56, snap8((op.gap ?? 40) * 1.6));
              const rowWidths = sortedDepths.map((d) => {
                const rowItems = layers.get(d)!;
                return (
                  rowItems.reduce((sum, it) => sum + it.w, 0) + Math.max(0, rowItems.length - 1) * siblingGap
                );
              });
              const maxRowW = Math.max(0, ...rowWidths);
              const treeCenterX = snap8(Math.max(48 + maxRowW / 2, items[0].x + items[0].w / 2));
              let curY = startY;

              for (let idxDepth = 0; idxDepth < sortedDepths.length; idxDepth++) {
                const d = sortedDepths[idxDepth];
                const rowItems = layers.get(d)!;
                // Keep children ordered roughly by parent position when possible
                if (d > 0) {
                  rowItems.sort((a, b) => {
                    const pa = Object.values(this.state.elements).find(
                      (e) => e.type === 'connector' && e.toId === a.id && idSet.has(e.fromId)
                    );
                    const pb = Object.values(this.state.elements).find(
                      (e) => e.type === 'connector' && e.toId === b.id && idSet.has(e.fromId)
                    );
                    const ax = pa && pa.type === 'connector' ? (itemById.get(pa.fromId)?.x ?? a.x) : a.x;
                    const bx = pb && pb.type === 'connector' ? (itemById.get(pb.fromId)?.x ?? b.x) : b.x;
                    return ax - bx;
                  });
                }
                const totalW = rowWidths[idxDepth];
                const maxH = Math.max(...rowItems.map((it) => it.h));
                let cx = snap8(Math.max(48, treeCenterX - totalW / 2));
                for (const it of rowItems) {
                  it.x = snap8(cx);
                  it.y = snap8(curY + (maxH - it.h) / 2);
                  it.updatedAt = now;
                  cx = snap8(cx + it.w + siblingGap);
                }
                curY = snap8(curY + maxH + layerGap);
              }
            }
            this.refitEnclosingGroupFrames(items, author);
            if (author === 'ai') this.ensureDocGutterClear(author);
            result.applied.push(op);
          }
          break;
        }

        case 'snap': {
          const card = this.createHistoryCard({
            kind: 'full_board',
            title: op.title,
            summary: op.summary ?? 'AI 自动保存的阶段性里程碑快照',
            tags: op.tags ?? ['里程碑'],
            author,
            elements: this.state.order
              .map((id) => this.state.elements[id])
              .filter((e): e is BoardElement => Boolean(e)),
          });
          result.historyAdded.push(card);
          result.applied.push(op);
          break;
        }

        case 'archive': {
          const idSet = new Set(op.ids);
          // Include children inside archived frames & connectors strictly within archived set
          for (const el of Object.values(this.state.elements)) {
            if (el.parentFrameId && idSet.has(el.parentFrameId)) idSet.add(el.id);
          }
          for (const el of Object.values(this.state.elements)) {
            if (el.type === 'connector' && idSet.has(el.fromId) && idSet.has(el.toId)) {
              idSet.add(el.id);
            }
          }
          const archivedEls = this.state.order
            .filter((id) => idSet.has(id))
            .map((id) => this.state.elements[id])
            .filter((e): e is BoardElement => Boolean(e));

          if (archivedEls.length > 0) {
            const card = this.createHistoryCard({
              kind: 'snippet',
              title: op.title,
              summary: op.summary ?? `AI 自动归档的 ${archivedEls.length} 个元素片段`,
              tags: ['局部归档'],
              author,
              elements: archivedEls,
              archivedIds: archivedEls.map((e) => e.id),
            });
            result.historyAdded.push(card);
            if (op.clear) {
              this.deleteElements(
                archivedEls.map((e) => e.id),
                author
              );
            }
            result.applied.push(op);
          }
          break;
        }
      }
    }

    if (author === 'ai' && result.applied.length > 0) {
      const touchedEls = result.createdIds
        .map((id) => this.state.elements[id])
        .filter((e): e is BoardElement => Boolean(e));
      if (touchedEls.length > 0) {
        this.refitEnclosingGroupFrames(touchedEls, author);
      }
      this.ensureDocGutterClear(author);
    }

    if (result.applied.length > 0) {
      this.state.version += 1;
      this.state.updatedAt = now;
      this.schedulePersist();
      if (this.store) {
        void this.store.appendOpLog(this.state.id, {
          ts: now,
          author,
          batchId,
          ops: result.applied,
        });
      }
    }

    return result;
  }

  createHistoryCard(params: {
    kind: 'full_board' | 'snippet';
    title: string;
    summary: string;
    tags?: string[];
    author: Author;
    elements: BoardElement[];
    thumbnailDataUrl?: string;
    archivedIds?: string[];
  }): HistoryCard {
    const card: HistoryCard = {
      id: shortId('hist_'),
      boardId: this.state.id,
      kind: params.kind,
      title: params.title,
      summary: params.summary,
      tags: params.tags ?? [],
      author: params.author,
      createdAt: Date.now(),
      elementCount: params.elements.length,
      elements: deepClone(params.elements),
      thumbnailDataUrl: params.thumbnailDataUrl,
      archivedIds: params.archivedIds,
    };
    this.history.unshift(card);
    if (this.store) {
      void this.store.appendHistoryCard(this.state.id, card);
    }
    return card;
  }

  restoreHistoryCard(cardId: string): HistoryCard | null {
    const card = this.history.find((h) => h.id === cardId);
    if (!card) return null;
    this.pushUndoSnapshot();
    this.state.elements = {};
    this.state.order = [];
    for (const el of deepClone(card.elements)) {
      this.state.elements[el.id] = el;
      this.state.order.push(el.id);
    }
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return card;
  }

  pullHistorySnippet(cardId: string, offsetX = 48, offsetY = 48): BoardElement[] {
    const card = this.history.find((h) => h.id === cardId);
    if (!card) return [];
    this.pushUndoSnapshot();

    const idMap = new Map<string, string>();
    const cloned = deepClone(card.elements);

    for (const el of cloned) {
      const nextId = this.state.elements[el.id] ? `${el.id}_${shortId('')}` : el.id;
      idMap.set(el.id, nextId);
      el.id = nextId;
      el.x += offsetX;
      el.y += offsetY;
      el.updatedAt = Date.now();
    }
    for (const el of cloned) {
      if (el.parentFrameId && idMap.has(el.parentFrameId)) {
        el.parentFrameId = idMap.get(el.parentFrameId);
      }
      if (el.type === 'connector') {
        if (idMap.has(el.fromId)) el.fromId = idMap.get(el.fromId)!;
        if (idMap.has(el.toId)) el.toId = idMap.get(el.toId)!;
      }
      if (el.type === 'annotation' && el.targetId && idMap.has(el.targetId)) {
        el.targetId = idMap.get(el.targetId);
      }
      this.putElement(el);
    }

    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return cloned;
  }

  addRasterStroke(layerId: string, rasterOp: RasterOp, author: Author, createIfMissing = true): RasterLayerElement {
    let layer = this.state.elements[layerId];
    if (!layer || layer.type !== 'raster') {
      if (!createIfMissing) {
        throw new Error(`Raster layer ${layerId} not found`);
      }
      const now = Date.now();
      layer = {
        id: layerId,
        type: 'raster',
        ops: [],
        layerPosition: 'above',
        x: 0,
        y: 0,
        w: this.state.stageRect.w,
        h: this.state.stageRect.h,
        z: 26,
        color: 'blue',
        opacity: 1,
        author,
        createdAt: now,
        updatedAt: now,
      };
      this.putElement(layer);
    }
    this.pushUndoSnapshot();
    layer.ops.push(rasterOp);
    layer.updatedAt = Date.now();
    this.state.version += 1;
    this.state.updatedAt = Date.now();
    this.schedulePersist();
    return layer;
  }

  async addPastedImage(params: {
    dataUrl: string;
    x: number;
    y: number;
    w: number;
    h: number;
    naturalW: number;
    naturalH: number;
    caption?: string;
    author: Author;
  }): Promise<ImageElement> {
    this.pushUndoSnapshot();
    let blobHash: string | undefined;
    if (this.store) {
      blobHash = await this.store.putDataUrlBlob(this.state.id, params.dataUrl);
    }
    const now = Date.now();
    const el: ImageElement = {
      id: shortId('img_'),
      type: 'image',
      blobHash,
      dataUrl: params.dataUrl,
      naturalW: params.naturalW,
      naturalH: params.naturalH,
      caption: params.caption,
      x: params.x,
      y: params.y,
      w: params.w,
      h: params.h,
      z: 10,
      color: 'slate',
      opacity: 1,
      author: params.author,
      createdAt: now,
      updatedAt: now,
    };
    this.putElement(el);
    this.state.version += 1;
    this.state.updatedAt = now;
    this.schedulePersist();
    return el;
  }

  private putElement(el: BoardElement): void {
    const exists = Boolean(this.state.elements[el.id]);
    this.state.elements[el.id] = el;
    if (!exists) this.state.order.push(el.id);
  }

  private refitEnclosingGroupFrames(elements: BoardElement[], author: Author): void {
    const groupFrames = Object.values(this.state.elements).filter(
      (e): e is FrameElement =>
        e.type === 'frame' &&
        e.kind === 'group' &&
        !(author === 'ai' && this.state.locks[e.id] === 'human')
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

  private ensureDocGutterClear(author: Author): void {
    const docs = Object.values(this.state.elements).filter(
      (e): e is FrameElement =>
        e.type === 'frame' &&
        e.kind === 'doc' &&
        !(author === 'ai' && this.state.locks[e.id] === 'human')
    );
    if (docs.length === 0) return;

    const visualRects = Object.values(this.state.elements)
      .filter(
        (e) =>
          !(e.type === 'frame' && e.kind === 'doc') &&
          e.type !== 'connector' &&
          e.type !== 'raster' &&
          e.type !== 'annotation' &&
          e.type !== 'path' &&
          !(e.type === 'frame' && e.kind !== 'doc' && e.kind !== 'reply')
      )
      .map((e) => getElementBounds(e, this.state));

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

  private getMutatedId(op: BoardOp): string | undefined {
    switch (op.op) {
      case 'move':
      case 'style':
      case 'txt':
      case 'text':
      case 'formula':
      case 'svg':
      case 'step':
      case 'widget':
      case 'card':
      case 'frame':
      case 'box':
      case 'ellipse':
      case 'image':
      case 'path':
      case 'rlayer':
        return op.id;
      case 'doc':
        return op.frameId || op.id;
      case 'mask':
      case 'crop':
        return op.imageId;
      default:
        return undefined;
    }
  }

  private getRasterOpCursor(op: RasterOp, layer: RasterLayerElement): { x: number; y: number } | null {
    if (op.kind === 'brush' || op.kind === 'erase') {
      const last = op.points[op.points.length - 1];
      return last ? { x: layer.x + last.x, y: layer.y + last.y } : null;
    }
    if (op.kind === 'grad') {
      return { x: layer.x + (op.x1 + op.x2) / 2, y: layer.y + (op.y1 + op.y2) / 2 };
    }
    if (op.kind === 'heat' && op.spots[0]) {
      return { x: layer.x + op.spots[0].x, y: layer.y + op.spots[0].y };
    }
    if (op.kind === 'fill') {
      return { x: layer.x + op.x, y: layer.y + op.y };
    }
    return null;
  }

  setTitle(title: string): boolean {
    const clean = title.trim().slice(0, 80);
    if (!clean || this.state.title === clean) return false;
    this.state.title = clean;
    this.state.updatedAt = Date.now();
    this.state.version += 1;
    this.schedulePersist();
    return true;
  }

  cancelPendingPersist(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
  }

  private schedulePersist(): void {
    if (!this.store) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      void this.store?.saveBoardState(this.state);
    }, 250);
  }

  async flushPersist(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
    if (this.store) {
      await this.store.saveBoardState(this.state);
    }
  }
}
