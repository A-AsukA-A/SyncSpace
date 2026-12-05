import type { BoardElement, Rect } from '@syncspace/protocol';
import type { SnapGuideLine } from '../components/VectorOverlaySvg';

export type SnapGuide = SnapGuideLine;

export const STARTER_CHIPS = [
  '像老师上课一样讲清楚：什么是梯度下降与学习率',
  '画图拆解 Transformer Self-Attention 的核心直觉与公式',
  '拆解高并发系统的缓存架构与瓶颈',
];

export const SNAP_THRESHOLD = 6;

export function genId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
}

export function isSpatialElement(el: BoardElement): boolean {
  return (
    el.type !== 'connector' &&
    el.type !== 'path' &&
    el.type !== 'annotation' &&
    el.type !== 'raster'
  );
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

export function computeSnapGuides(
  moving: Rect,
  others: Rect[],
  stageW: number,
  stageH: number,
  disabled: boolean
): { snapDx: number; snapDy: number; guides: SnapGuideLine[] } {
  if (disabled) return { snapDx: 0, snapDy: 0, guides: [] };

  const movX = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const movY = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];

  type AxisCandidate = { target: number; spanStart: number; spanEnd: number };
  const xTargets: AxisCandidate[] = [
    { target: stageW / 2, spanStart: 0, spanEnd: stageH },
  ];
  const yTargets: AxisCandidate[] = [
    { target: stageH / 2, spanStart: 0, spanEnd: stageW },
  ];

  for (const r of others) {
    xTargets.push(
      { target: r.x, spanStart: r.y, spanEnd: r.y + r.h },
      { target: r.x + r.w / 2, spanStart: r.y, spanEnd: r.y + r.h },
      { target: r.x + r.w, spanStart: r.y, spanEnd: r.y + r.h }
    );
    yTargets.push(
      { target: r.y, spanStart: r.x, spanEnd: r.x + r.w },
      { target: r.y + r.h / 2, spanStart: r.x, spanEnd: r.x + r.w },
      { target: r.y + r.h, spanStart: r.x, spanEnd: r.x + r.w }
    );
  }

  let bestDx = 0;
  let bestXDist = SNAP_THRESHOLD + 0.001;
  for (const mx of movX) {
    for (const c of xTargets) {
      const diff = c.target - mx;
      const dist = Math.abs(diff);
      if (dist < bestXDist) {
        bestXDist = dist;
        bestDx = diff;
      }
    }
  }

  let bestDy = 0;
  let bestYDist = SNAP_THRESHOLD + 0.001;
  for (const my of movY) {
    for (const c of yTargets) {
      const diff = c.target - my;
      const dist = Math.abs(diff);
      if (dist < bestYDist) {
        bestYDist = dist;
        bestDy = diff;
      }
    }
  }

  const guides: SnapGuideLine[] = [];
  const snappedX = moving.x + (bestXDist <= SNAP_THRESHOLD ? bestDx : 0);
  const snappedY = moving.y + (bestYDist <= SNAP_THRESHOLD ? bestDy : 0);

  if (bestXDist <= SNAP_THRESHOLD) {
    const snappedMovX = [snappedX, snappedX + moving.w / 2, snappedX + moving.w];
    const seen = new Set<number>();
    for (const mx of snappedMovX) {
      for (const c of xTargets) {
        if (Math.abs(c.target - mx) < 0.75) {
          const rounded = Math.round(c.target * 2) / 2;
          if (!seen.has(rounded)) {
            seen.add(rounded);
            guides.push({
              orientation: 'v',
              position: c.target,
              start: Math.min(snappedY, c.spanStart) - 18,
              end: Math.max(snappedY + moving.h, c.spanEnd) + 18,
            });
          }
        }
      }
    }
  } else {
    bestDx = 0;
  }

  if (bestYDist <= SNAP_THRESHOLD) {
    const snappedMovY = [snappedY, snappedY + moving.h / 2, snappedY + moving.h];
    const seen = new Set<number>();
    for (const my of snappedMovY) {
      for (const c of yTargets) {
        if (Math.abs(c.target - my) < 0.75) {
          const rounded = Math.round(c.target * 2) / 2;
          if (!seen.has(rounded)) {
            seen.add(rounded);
            guides.push({
              orientation: 'h',
              position: c.target,
              start: Math.min(snappedX, c.spanStart) - 18,
              end: Math.max(snappedX + moving.w, c.spanEnd) + 18,
            });
          }
        }
      }
    }
  } else {
    bestDy = 0;
  }

  return { snapDx: bestDx, snapDy: bestDy, guides };
}
