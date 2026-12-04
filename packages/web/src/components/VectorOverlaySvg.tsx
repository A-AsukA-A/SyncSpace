import React from 'react';
import {
  resolveColor,
  type AnnotationElement,
  type BoardElement,
  type BoardState,
  type ConnectorElement,
  type PathElement,
  type Point,
  type Rect,
} from '@syncspace/protocol';

export interface SnapGuideLine {
  orientation: 'v' | 'h';
  position: number;
  start: number;
  end: number;
}

export interface LiveStrokePreview {
  points: Point[];
  color: string;
  width: number;
  dashed?: boolean;
}

export interface DragOffsetOverride {
  ids: Set<string>;
  dx: number;
  dy: number;
}

type Side = 'left' | 'right' | 'top' | 'bottom';

const MARKER_PALETTE = [
  'slate',
  'blue',
  'indigo',
  'violet',
  'pink',
  'red',
  'orange',
  'amber',
  'emerald',
  'green',
  'teal',
  'cyan',
  'ink',
];

function measureSvgLabelPx(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += (ch.codePointAt(0) ?? 0) > 0x2e7f ? 11.4 : 6.4;
  }
  return Math.max(44, Math.ceil(units + 18));
}

function buildSmoothSvgPath(pts: Point[], ox = 0, oy = 0, closed = false): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${ox + pts[0].x} ${oy + pts[0].y}`;
  let d = `M ${(ox + pts[0].x).toFixed(1)} ${(oy + pts[0].y).toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const cx = ox + pts[i].x;
    const cy = oy + pts[i].y;
    const mx = (cx + ox + pts[i + 1].x) / 2;
    const my = (cy + oy + pts[i + 1].y) / 2;
    d += ` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${(ox + last.x).toFixed(1)} ${(oy + last.y).toFixed(1)}`;
  if (closed) d += ' Z';
  return d;
}

/**
 * Generates a refined, tight organic loop around a target rect for `cir` annotations.
 */
function buildOrganicCirclePath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = Math.max(20, w / 2 + 8);
  const ry = Math.max(18, h / 2 + 7);
  const steps = 28;
  const pts: Point[] = [];
  for (let i = 0; i <= steps + 2; i++) {
    const t = (i / steps) * Math.PI * 2 - 0.32;
    const wobble = 1 + Math.sin(t * 3.0) * 0.02 + Math.cos(t * 2.2) * 0.015;
    const spiral = i > steps ? 1.03 : 1;
    pts.push({
      x: cx + Math.cos(t) * rx * wobble * spiral,
      y: cy + Math.sin(t) * ry * wobble * spiral,
    });
  }
  return buildSmoothSvgPath(pts);
}

function getEffectiveBox(el: BoardElement, dragOffsets?: DragOffsetOverride | null): Rect {
  if (dragOffsets && dragOffsets.ids.has(el.id)) {
    return { x: el.x + dragOffsets.dx, y: el.y + dragOffsets.dy, w: el.w, h: el.h };
  }
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

function chooseSides(from: Rect, to: Rect): { fromSide: Side; toSide: Side; horizontal: boolean } {
  const fcx = from.x + from.w / 2;
  const fcy = from.y + from.h / 2;
  const tcx = to.x + to.w / 2;
  const tcy = to.y + to.h / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: 'right', toSide: 'left', horizontal: true }
      : { fromSide: 'left', toSide: 'right', horizontal: true };
  }
  return dy >= 0
    ? { fromSide: 'bottom', toSide: 'top', horizontal: false }
    : { fromSide: 'top', toSide: 'bottom', horizontal: false };
}

function getDistributedAnchor(
  box: Rect,
  side: Side,
  slotIdx: number,
  totalSlots: number,
  outset: number
): Point {
  const t = totalSlots <= 1 ? 0.5 : 0.2 + (0.6 * slotIdx) / (totalSlots - 1);
  switch (side) {
    case 'right':
      return { x: box.x + box.w + outset, y: box.y + box.h * t };
    case 'left':
      return { x: box.x - outset, y: box.y + box.h * t };
    case 'bottom':
      return { x: box.x + box.w * t, y: box.y + box.h + outset };
    case 'top':
      return { x: box.x + box.w * t, y: box.y - outset };
  }
}

export const VectorOverlaySvg: React.FC<{
  state: BoardState;
  zoom?: number;
  liveStroke?: LiveStrokePreview | null;
  dragOffsets?: DragOffsetOverride | null;
  snapGuides?: SnapGuideLine[];
  marqueeRect?: Rect | null;
}> = ({ state, zoom = 1, liveStroke, dragOffsets, snapGuides, marqueeRect }) => {
  const elements = state.order
    .map((id) => state.elements[id])
    .filter((e): e is BoardElement => Boolean(e));

  const connectors = elements.filter((e): e is ConnectorElement => e.type === 'connector');
  const paths = elements.filter((e): e is PathElement => e.type === 'path');
  const annotations = elements.filter((e): e is AnnotationElement => e.type === 'annotation');

  const hairline = Math.max(0.5, 1 / Math.max(0.25, zoom));

  // Precompute multi-port anchor distribution per (nodeId, side) sorted by peer coordinate so edges never cross
  type PortRef = { edgeId: string; peerCoord: number };
  const portBuckets = new Map<string, PortRef[]>();
  const resolvedEndpoints = new Map<
    string,
    { from: Rect; to: Rect; fromSide: Side; toSide: Side; horizontal: boolean }
  >();

  for (const edge of connectors) {
    const fromEl = state.elements[edge.fromId];
    const toEl = state.elements[edge.toId];
    if (!fromEl || !toEl) continue;
    const from = getEffectiveBox(fromEl, dragOffsets);
    const to = getEffectiveBox(toEl, dragOffsets);
    const { fromSide, toSide, horizontal } = chooseSides(from, to);
    resolvedEndpoints.set(edge.id, { from, to, fromSide, toSide, horizontal });

    const fromKey = `${edge.fromId}:${fromSide}`;
    const toKey = `${edge.toId}:${toSide}`;
    const toPeerCoord =
      fromSide === 'left' || fromSide === 'right' ? to.y + to.h / 2 : to.x + to.w / 2;
    const fromPeerCoord =
      toSide === 'left' || toSide === 'right' ? from.y + from.h / 2 : from.x + from.w / 2;

    if (!portBuckets.has(fromKey)) portBuckets.set(fromKey, []);
    portBuckets.get(fromKey)!.push({ edgeId: edge.id, peerCoord: toPeerCoord });

    if (!portBuckets.has(toKey)) portBuckets.set(toKey, []);
    portBuckets.get(toKey)!.push({ edgeId: edge.id, peerCoord: fromPeerCoord });
  }

  for (const list of portBuckets.values()) {
    list.sort((a, b) => a.peerCoord - b.peerCoord || a.edgeId.localeCompare(b.edgeId));
  }

  return (
    <svg
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        overflow: 'visible',
        pointerEvents: 'none',
        zIndex: 52,
      }}
    >
      <defs>
        {MARKER_PALETTE.map((name) => {
          const c = name === 'slate' ? '#9AA0A6' : resolveColor(name).hex;
          return (
            <marker
              key={name}
              id={`arrow-${name}`}
              viewBox="0 0 10 10"
              refX="8.2"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path
                d="M 2 1.8 L 8 5 L 2 8.2"
                fill="none"
                stroke={c}
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </marker>
          );
        })}
      </defs>

      {/* Precision Graphite Connectors with Multi-Port Distribution */}
      {connectors.map((edge) => {
        const ep = resolvedEndpoints.get(edge.id);
        if (!ep) return null;
        const { from, to, fromSide, toSide, horizontal } = ep;

        const fromList = portBuckets.get(`${edge.fromId}:${fromSide}`) ?? [];
        const toList = portBuckets.get(`${edge.toId}:${toSide}`) ?? [];
        const fromIdx = Math.max(0, fromList.findIndex((p) => p.edgeId === edge.id));
        const toIdx = Math.max(0, toList.findIndex((p) => p.edgeId === edge.id));

        const p1 = getDistributedAnchor(from, fromSide, fromIdx, fromList.length, edge.bidirectional ? 4 : 2);
        const p2 = getDistributedAnchor(to, toSide, toIdx, toList.length, 4);

        const x1 = p1.x;
        const y1 = p1.y;
        const x2 = p2.x;
        const y2 = p2.y;
        const dx = x2 - x1;
        const dy = y2 - y1;

        const isStraight =
          (horizontal && Math.abs(dy) <= 6) || (!horizontal && Math.abs(dx) <= 6);

        let d: string;
        let midX: number;
        let midY: number;

        if (isStraight) {
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
          midX = (x1 + x2) / 2;
          midY = (y1 + y2) / 2;
        } else {
          const bend = Math.min(68, Math.hypot(dx, dy) * 0.34);
          const c1x = horizontal ? x1 + Math.sign(dx) * bend : x1;
          const c1y = horizontal ? y1 : y1 + Math.sign(dy) * bend;
          const c2x = horizontal ? x2 - Math.sign(dx) * bend : x2;
          const c2y = horizontal ? y2 : y2 - Math.sign(dy) * bend;
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
          // Exact cubic Bézier midpoint at t = 0.5
          midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
          midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
        }

        const token = resolveColor(edge.color, 'slate');
        const hex = token.name === 'slate' ? '#9AA0A6' : token.hex;
        const markerName = MARKER_PALETTE.includes(token.name) ? token.name : 'slate';

        return (
          <g key={edge.id}>
            <path
              d={d}
              pathLength={edge.lineStyle === 'dash' ? undefined : 1}
              className={edge.lineStyle === 'dash' ? 'svg-fade-in' : 'svg-stroke-draw'}
              fill="none"
              stroke={hex}
              strokeWidth={1.5}
              strokeDasharray={edge.lineStyle === 'dash' ? '5 4' : undefined}
              strokeLinecap="round"
              markerEnd={`url(#arrow-${markerName})`}
              markerStart={edge.bidirectional ? `url(#arrow-${markerName})` : undefined}
              opacity={0.85}
            />
            {!edge.bidirectional && (
              <circle cx={x1} cy={y1} r={2.3} fill={hex} opacity={0.75} />
            )}
            {edge.label && (() => {
              const pillW = measureSvgLabelPx(edge.label);
              return (
                <g transform={`translate(${midX.toFixed(1)}, ${midY.toFixed(1)})`}>
                  <rect
                    x={-pillW / 2}
                    y={-11}
                    width={pillW}
                    height={22}
                    rx={11}
                    fill="#FFFFFF"
                    stroke="rgba(33, 34, 38, 0.09)"
                    strokeWidth={1}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#121317"
                    fontSize={11}
                    fontWeight={500}
                    style={{ fontFamily: 'var(--font-sans)' }}
                  >
                    {edge.label}
                  </text>
                </g>
              );
            })()}
          </g>
        );
      })}

      {/* Freehand Vector Paths */}
      {paths.map((p) => {
        const hex = resolveColor(p.color, 'ink').hex;
        return (
          <path
            key={p.id}
            d={buildSmoothSvgPath(p.points, p.x, p.y, p.closed)}
            pathLength={p.author === 'ai' ? 1 : undefined}
            fill={p.closed ? `${hex}10` : 'none'}
            stroke={hex}
            strokeWidth={p.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={p.opacity}
            className={p.author === 'ai' ? 'svg-stroke-draw' : undefined}
          />
        );
      })}

      {/* Editorial Circles, Underlines & Highlights */}
      {annotations.map((an) => {
        const hex = resolveColor(an.color, an.kind === 'highlight' ? 'yellow' : 'blue').hex;
        const targetEl = an.targetId ? state.elements[an.targetId] : undefined;
        const box = targetEl ? getEffectiveBox(targetEl, dragOffsets) : { x: an.x, y: an.y, w: an.w, h: an.h };

        if (an.kind === 'highlight') {
          return (
            <rect
              key={an.id}
              x={box.x - 4}
              y={box.y - 3}
              width={box.w + 8}
              height={box.h + 6}
              rx={10}
              fill={hex}
              opacity={0.14}
            />
          );
        }

        if (an.kind === 'underline') {
          const y = box.y + box.h + 5;
          const d = `M ${box.x} ${y} Q ${box.x + box.w * 0.35} ${y + 3}, ${box.x + box.w * 0.65} ${y - 1.5} T ${box.x + box.w} ${y + 1}`;
          return (
            <path
              key={an.id}
              d={d}
              pathLength={1}
              fill="none"
              stroke={hex}
              strokeWidth={2}
              strokeLinecap="round"
              className="svg-stroke-draw"
            />
          );
        }

        const isLargeContainer = box.w > 240 || box.h > 140;
        const d = isLargeContainer ? '' : buildOrganicCirclePath(box.x, box.y, box.w, box.h);
        return (
          <g key={an.id}>
            {isLargeContainer ? (
              <rect
                x={box.x - 5}
                y={box.y - 5}
                width={box.w + 10}
                height={box.h + 10}
                rx={24}
                fill="none"
                stroke={hex}
                strokeWidth={2}
                strokeDasharray="7 5"
                opacity={0.82}
                className="svg-fade-in"
              />
            ) : (
              <path
                d={d}
                pathLength={1}
                fill="none"
                stroke={hex}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.78}
                className="svg-stroke-draw"
              />
            )}
            {an.label && (() => {
              const pillW = Math.max(64, measureSvgLabelPx(an.label) + 18);
              const pillX = isLargeContainer ? box.x + box.w - pillW / 2 - 12 : box.x + box.w / 2;
              const pillY = isLargeContainer ? box.y - 2 : box.y - 19;
              return (
                <g transform={`translate(${pillX}, ${pillY})`}>
                  <rect
                    x={-pillW / 2}
                    y={-12}
                    width={pillW}
                    height={24}
                    rx={12}
                    fill="#121317"
                  />
                  <circle cx={-pillW / 2 + 12} cy={0} r={3} fill={hex} />
                  <text
                    x={5}
                    y={0}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#FFFFFF"
                    fontSize={11.5}
                    fontWeight={500}
                    style={{ fontFamily: 'var(--font-sans)' }}
                  >
                    {an.label}
                  </text>
                </g>
              );
            })()}
          </g>
        );
      })}

      {/* Active Human Stroke Preview */}
      {liveStroke && liveStroke.points.length > 1 && (
        <path
          d={buildSmoothSvgPath(liveStroke.points)}
          fill="none"
          stroke={resolveColor(liveStroke.color, 'blue').hex}
          strokeWidth={liveStroke.width}
          strokeDasharray={liveStroke.dashed ? '6 4' : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.9}
        />
      )}

      {/* Smart Hairline Alignment Snap Guides (1px #0071E3) */}
      {snapGuides &&
        snapGuides.map((g, idx) =>
          g.orientation === 'v' ? (
            <line
              key={`snap-v-${idx}`}
              x1={g.position}
              y1={g.start}
              x2={g.position}
              y2={g.end}
              stroke="#0071E3"
              strokeWidth={hairline}
              opacity={0.85}
            />
          ) : (
            <line
              key={`snap-h-${idx}`}
              x1={g.start}
              y1={g.position}
              x2={g.end}
              y2={g.position}
              stroke="#0071E3"
              strokeWidth={hairline}
              opacity={0.85}
            />
          )
        )}

      {/* Translucent Apple System Blue Marquee Selection Box (Shift + Left-drag) */}
      {marqueeRect && (marqueeRect.w > 2 || marqueeRect.h > 2) && (
        <rect
          x={marqueeRect.x}
          y={marqueeRect.y}
          width={marqueeRect.w}
          height={marqueeRect.h}
          rx={6 / Math.max(0.4, zoom)}
          fill="rgba(0, 113, 227, 0.07)"
          stroke="rgba(0, 113, 227, 0.65)"
          strokeWidth={hairline}
        />
      )}
    </svg>
  );
};
