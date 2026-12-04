import type {
  BoardElement,
  BoardState,
  Point,
  Rect,
  UserActionEvent,
} from '@syncspace/protocol';

export function getElementBounds(el: BoardElement, state?: BoardState): Rect {
  if (el.type === 'connector' && state) {
    const a = state.elements[el.fromId];
    const b = state.elements[el.toId];
    if (a && b) {
      const minX = Math.min(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxX = Math.max(a.x + a.w, b.x + b.w);
      const maxY = Math.max(a.y + a.h, b.y + b.h);
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
  }
  if (el.type === 'annotation' && el.targetId && state?.elements[el.targetId]) {
    const t = state.elements[el.targetId];
    return { x: t.x - 14, y: t.y - 14, w: t.w + 28, h: t.h + 28 };
  }
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return !(
    a.x + a.w < b.x ||
    b.x + b.w < a.x ||
    a.y + a.h < b.y ||
    b.y + b.h < a.y
  );
}

export function pointInRect(p: Point, r: Rect, pad = 0): boolean {
  return (
    p.x >= r.x - pad &&
    p.x <= r.x + r.w + pad &&
    p.y >= r.y - pad &&
    p.y <= r.y + r.h + pad
  );
}

/**
 * Classifies a user freehand stroke locally (zero vision tokens!) into:
 * - Closed circle/lasso encircling target element IDs
 * - Connecting arrow from element A to element B
 * - Underline beneath a target element
 * - Or unmapped freehand sketch (flagged needsVisionRoi = true for lazy ROI cropping)
 */
export function analyzeFreehandStroke(
  points: Point[],
  originX: number,
  originY: number,
  state: BoardState,
  strokeElementId: string
): Omit<UserActionEvent, 'id' | 'timestamp'> {
  const absPts = points.map((p) => ({ x: originX + p.x, y: originY + p.y }));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of absPts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const bounds: Rect = {
    x: minX,
    y: minY,
    w: Math.max(12, maxX - minX),
    h: Math.max(12, maxY - minY),
  };

  const first = absPts[0];
  const last = absPts[absPts.length - 1];
  const endDist = Math.hypot(last.x - first.x, last.y - first.y);
  const diag = Math.hypot(bounds.w, bounds.h);

  const candidates = Object.values(state.elements).filter(
    (el) => el.id !== strokeElementId && el.type !== 'raster' && el.type !== 'connector'
  );

  // 1. Closed loop / circle detection
  const isClosedLoop = absPts.length >= 6 && diag > 24 && endDist < Math.max(48, diag * 0.42);
  if (isClosedLoop) {
    const hitIds = candidates
      .filter((el) => {
        const b = getElementBounds(el, state);
        const center = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        return pointInRect(center, bounds, 12) || rectsIntersect(b, bounds);
      })
      .map((el) => el.id);

    if (hitIds.length > 0) {
      return {
        kind: 'circle',
        summary: `用户圈选了元素 [${hitIds.join(', ')}]`,
        elementIds: [strokeElementId],
        targetIds: hitIds,
        bounds,
        needsVisionRoi: false,
      };
    }
  }

  // 2. Connector / pointing stroke between two elements
  if (absPts.length >= 2 && endDist > 40) {
    const startHit = candidates.find((el) => pointInRect(first, getElementBounds(el, state), 28));
    const endHit = candidates.find(
      (el) => el.id !== startHit?.id && pointInRect(last, getElementBounds(el, state), 28)
    );
    if (startHit && endHit) {
      return {
        kind: 'arrow',
        summary: `用户手绘连线从 ${startHit.id} 指向 ${endHit.id}`,
        elementIds: [strokeElementId],
        targetIds: [startHit.id, endHit.id],
        bounds,
        needsVisionRoi: false,
      };
    }
    if (endHit && !startHit) {
      return {
        kind: 'circle',
        summary: `用户画线指向元素 ${endHit.id}`,
        elementIds: [strokeElementId],
        targetIds: [endHit.id],
        bounds,
        needsVisionRoi: false,
      };
    }
  }

  // 3. Unmapped freehand sketch -> flag lazy ROI crop if multimodal model is connected
  const nearbyIds = candidates
    .filter((el) => rectsIntersect(getElementBounds(el, state), {
      x: bounds.x - 40,
      y: bounds.y - 40,
      w: bounds.w + 80,
      h: bounds.h + 80,
    }))
    .map((el) => el.id);

  return {
    kind: 'freehand',
    summary: nearbyIds.length
      ? `用户在 [${nearbyIds.join(', ')}] 附近手绘了草图 (@${Math.round(bounds.x)},${Math.round(bounds.y)})`
      : `用户在画板 (@${Math.round(bounds.x)},${Math.round(bounds.y)}) 手绘了草图`,
    elementIds: [strokeElementId],
    targetIds: nearbyIds.length ? nearbyIds : undefined,
    bounds,
    needsVisionRoi: true,
  };
}
