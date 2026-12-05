import type { BoardElement, BoardOp, BoardState, Rect } from '@syncspace/protocol';

export interface SelfCheckEligibilityParams {
  enabled: boolean;
  totalOpsApplied: number;
  visualOpsCount: number;
  hasComplexVisual: boolean;
  hasOnlyReply: boolean;
  hasRoiCallback: boolean;
  boardElementCount: number;
}

/**
 * Determines whether a completed AI turn warrants a single post-turn visual self-check pass.
 * Skips pure conversational replies, disabled settings, or trivial 1-node turns.
 */
export function shouldRunVisualSelfCheck(params: SelfCheckEligibilityParams): boolean {
  if (!params.enabled || !params.hasRoiCallback || params.hasOnlyReply || params.totalOpsApplied <= 0) {
    return false;
  }
  if (params.visualOpsCount >= 3) {
    return true;
  }
  return params.hasComplexVisual && params.boardElementCount >= 2 && params.totalOpsApplied >= 2;
}

function getSafeSpatialBounds(el: BoardElement): Rect {
  if (el.type === 'text') {
    const estW = Math.max(
      el.w || 0,
      Math.min(el.size === 'l' ? 860 : 520, Math.max(120, el.text.length * (el.size === 'l' ? 24 : 11)))
    );
    const estH = Math.max(el.h || 0, el.size === 'l' ? 52 : 36);
    return { x: el.x, y: el.y, w: estW, h: estH };
  }
  return {
    x: el.x,
    y: el.y,
    w: Math.max(40, el.w || 160),
    h: Math.max(32, el.h || 48),
  };
}

/**
 * Computes the padded union bounding box across all non-connector spatial elements on the board.
 */
export function computeBoardContentBounds(state: BoardState, pad = 48): Rect | null {
  const spatial = state.order
    .map((id) => state.elements[id])
    .filter((el): el is BoardElement => Boolean(el) && el.type !== 'connector');

  if (spatial.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of spatial) {
    const b = getSafeSpatialBounds(el);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const x = Math.max(0, Math.floor(minX - pad));
  const y = Math.max(0, Math.floor(minY - pad));
  const w = Math.max(240, Math.ceil(maxX + pad - x));
  const h = Math.max(180, Math.ceil(maxY + pad - y));

  return { x, y, w, h };
}

/**
 * Filters visual self-check repair ops to bounded incremental layout fixes (`move`, `style`, `layout`, `remove`),
 * strictly excluding any element currently soft-locked by the human user.
 */
export function filterBoundedRepairOps(
  ops: BoardOp[],
  lockedByHuman: Set<string>,
  maxOps = 12
): BoardOp[] {
  const filtered: BoardOp[] = [];

  for (const op of ops) {
    if (filtered.length >= maxOps) break;

    if (op.op === 'move' || op.op === 'style') {
      if (!lockedByHuman.has(op.id)) {
        filtered.push(op);
      }
      continue;
    }

    if (op.op === 'remove') {
      const unlockedIds = op.ids.filter((id) => !lockedByHuman.has(id));
      if (unlockedIds.length > 0) {
        filtered.push({ ...op, ids: unlockedIds });
      }
      continue;
    }

    if (op.op === 'layout') {
      const unlockedIds = op.ids.filter((id) => !lockedByHuman.has(id));
      if (unlockedIds.length >= 2) {
        filtered.push({ ...op, ids: unlockedIds });
      }
      continue;
    }
  }

  return filtered;
}
