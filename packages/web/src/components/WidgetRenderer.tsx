import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, RotateCcw, Search } from 'lucide-react';
import {
  evaluateMathExpr,
  resolveColor,
  type PlotWidgetSpec,
  type StepperWidgetSpec,
  type TableWidgetSpec,
  type WidgetElement,
  type WidgetInteractiveState,
} from '@syncspace/protocol';
import { InlineRichText } from '../utils/markdown';
import { MathFormula } from '../utils/math-render';

interface WidgetRendererProps {
  element: WidgetElement;
  onStateCommit: (el: WidgetElement, nextState: WidgetInteractiveState) => void;
  interactive?: boolean;
}

const DEFAULT_PLOT_PALETTE = ['#3279F9', '#188038', '#D93025', '#8448B5', '#C95A08', '#0B7B9E'];

function resolveCurveHex(color: string | undefined, idx: number): string {
  if (!color) return DEFAULT_PLOT_PALETTE[idx % DEFAULT_PLOT_PALETTE.length];
  if (color.startsWith('#')) return color;
  return resolveColor(color, 'blue').hex;
}

function formatTick(v: number): string {
  if (!Number.isFinite(v)) return '';
  if (Math.abs(v) < 1e-9) return '0';
  if (Math.abs(v) >= 1000 || (Math.abs(v) > 0 && Math.abs(v) < 0.01)) {
    return v.toExponential(1);
  }
  return Number(v.toFixed(2)).toString();
}

// ---------- 1. Parametric Math / Physics Plot ----------

const PlotWidgetView: React.FC<{
  element: WidgetElement;
  spec: PlotWidgetSpec;
  onStateCommit: (el: WidgetElement, nextState: WidgetInteractiveState) => void;
  interactive?: boolean;
}> = ({ element, spec, onStateCommit, interactive = true }) => {
  const defaultParams = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of spec.params) {
      out[p.name] = element.state.params?.[p.name] ?? p.defaultValue;
    }
    return out;
  }, [spec.params, element.state.params]);

  const [localParams, setLocalParams] = useState<Record<string, number>>(defaultParams);
  const localParamsRef = useRef<Record<string, number>>(defaultParams);

  useEffect(() => {
    setLocalParams(defaultParams);
    localParamsRef.current = defaultParams;
  }, [defaultParams]);

  const commitParams = useCallback(
    (nextParams: Record<string, number>) => {
      const changed = Object.keys(defaultParams).some(
        (k) => defaultParams[k] !== nextParams[k]
      ) || Object.keys(nextParams).some((k) => defaultParams[k] !== nextParams[k]);
      if (!changed) return;
      onStateCommit(element, { ...element.state, params: nextParams });
    },
    [defaultParams, element, onStateCommit]
  );

  const handleReset = () => {
    const reset: Record<string, number> = {};
    for (const p of spec.params) reset[p.name] = p.defaultValue;
    localParamsRef.current = reset;
    setLocalParams(reset);
    commitParams(reset);
  };

  const plotW = 480;
  const plotH = spec.params.length > 2 ? 196 : 220;
  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const innerW = plotW - padL - padR;
  const innerH = plotH - padT - padB;

  const [xMin, xMax] = spec.xRange;
  const SAMPLES = 140;

  const sampled = useMemo(() => {
    const xs: number[] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      xs.push(xMin + ((xMax - xMin) * i) / SAMPLES);
    }

    let autoMinY = Infinity;
    let autoMaxY = -Infinity;

    const series = spec.curves.map((curve, idx) => {
      const pts: Array<{ x: number; y: number } | null> = xs.map((x) => {
        const y = evaluateMathExpr(curve.expr, { x, ...localParams });
        if (!Number.isFinite(y) || Math.abs(y) > 1e6) return null;
        if (y < autoMinY) autoMinY = y;
        if (y > autoMaxY) autoMaxY = y;
        return { x, y };
      });
      return {
        label: curve.label || `f${idx + 1}`,
        color: resolveCurveHex(curve.color, idx),
        dashed: Boolean(curve.dashed),
        pts,
      };
    });

    let yMin = spec.yRange?.[0] ?? autoMinY;
    let yMax = spec.yRange?.[1] ?? autoMaxY;
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
      yMin = -1;
      yMax = 1;
    } else if (Math.abs(yMax - yMin) < 1e-6) {
      yMin -= 1;
      yMax += 1;
    } else if (!spec.yRange) {
      const span = yMax - yMin;
      yMin -= span * 0.1;
      yMax += span * 0.1;
    }

    let markerPt: { x: number; y: number; label?: string; color: string } | null = null;
    if (spec.marker) {
      const mx = evaluateMathExpr(spec.marker.xExpr, localParams);
      const my = evaluateMathExpr(spec.marker.yExpr, { x: mx, ...localParams });
      if (Number.isFinite(mx) && Number.isFinite(my)) {
        markerPt = {
          x: mx,
          y: my,
          label: spec.marker.label,
          color: resolveCurveHex(spec.marker.color, 0),
        };
      }
    }

    return { series, yMin, yMax, markerPt };
  }, [spec.curves, spec.yRange, spec.marker, xMin, xMax, localParams]);

  const xSpan = Math.abs(xMax - xMin) < 1e-9 ? 1 : xMax - xMin;
  const toSvgX = (x: number) => padL + ((x - xMin) / xSpan) * innerW;
  const toSvgY = (y: number) =>
    padT + innerH - ((y - sampled.yMin) / (sampled.yMax - sampled.yMin)) * innerH;

  const zeroX = xMin <= 0 && xMax >= 0 ? toSvgX(0) : null;
  const zeroY = sampled.yMin <= 0 && sampled.yMax >= 0 ? toSvgY(0) : null;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        padding: '10px 14px 12px',
        gap: 10,
      }}
    >
      {/* Plot Canvas */}
      <div style={{ flex: 1, minHeight: 120, position: 'relative' }}>
        <svg
          viewBox={`0 0 ${plotW} ${plotH}`}
          preserveAspectRatio="xMidYMid meet"
          style={{ width: '100%', height: '100%', display: 'block' }}
        >
          <rect
            x={padL}
            y={padT}
            width={innerW}
            height={innerH}
            rx={10}
            fill="#F8F9FC"
            stroke="rgba(33, 34, 38, 0.06)"
          />
          {/* Subtle Gridlines */}
          {[0.25, 0.5, 0.75].map((t) => {
            const gx = padL + innerW * t;
            const gy = padT + innerH * t;
            return (
              <g key={t}>
                <line
                  x1={gx}
                  y1={padT}
                  x2={gx}
                  y2={padT + innerH}
                  stroke="rgba(33, 34, 38, 0.055)"
                  strokeWidth={1}
                />
                <line
                  x1={padL}
                  y1={gy}
                  x2={padL + innerW}
                  y2={gy}
                  stroke="rgba(33, 34, 38, 0.055)"
                  strokeWidth={1}
                />
              </g>
            );
          })}

          {/* Axes at 0 */}
          {zeroX !== null && (
            <line
              x1={zeroX}
              y1={padT}
              x2={zeroX}
              y2={padT + innerH}
              stroke="rgba(33, 34, 38, 0.20)"
              strokeWidth={1.1}
            />
          )}
          {zeroY !== null && (
            <line
              x1={padL}
              y1={zeroY}
              x2={padL + innerW}
              y2={zeroY}
              stroke="rgba(33, 34, 38, 0.20)"
              strokeWidth={1.1}
            />
          )}

          {/* Axis Ticks */}
          <text x={padL - 5} y={padT + 8} fontSize={10} fill="#717580" textAnchor="end">
            {formatTick(sampled.yMax)}
          </text>
          <text x={padL - 5} y={padT + innerH} fontSize={10} fill="#717580" textAnchor="end">
            {formatTick(sampled.yMin)}
          </text>
          <text x={padL} y={plotH - 6} fontSize={10} fill="#717580" textAnchor="start">
            {formatTick(xMin)}
          </text>
          <text x={padL + innerW} y={plotH - 6} fontSize={10} fill="#717580" textAnchor="end">
            {formatTick(xMax)}
          </text>
          {spec.xLabel && (
            <text x={padL + innerW / 2} y={plotH - 6} fontSize={10.5} fill="#45474D" textAnchor="middle">
              {spec.xLabel}
            </text>
          )}

          {/* Curves */}
          <defs>
            <clipPath id={`plot-clip-${element.id}`}>
              <rect x={padL} y={padT} width={innerW} height={innerH} rx={10} />
            </clipPath>
          </defs>
          <g clipPath={`url(#plot-clip-${element.id})`}>
            {sampled.series.map((s, idx) => {
              const segments: string[] = [];
              let currentPts: string[] = [];
              for (const pt of s.pts) {
                if (!pt) {
                  if (currentPts.length >= 2) segments.push(currentPts.join(' '));
                  currentPts = [];
                  continue;
                }
                const sx = toSvgX(pt.x);
                const sy = toSvgY(pt.y);
                if (sy < padT - 400 || sy > padT + innerH + 400) {
                  if (currentPts.length >= 2) segments.push(currentPts.join(' '));
                  currentPts = [];
                  continue;
                }
                currentPts.push(`${sx.toFixed(1)},${sy.toFixed(1)}`);
              }
              if (currentPts.length >= 2) segments.push(currentPts.join(' '));

              return segments.map((pointsAttr, segIdx) => (
                <polyline
                  key={`${idx}-${segIdx}`}
                  points={pointsAttr}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={s.dashed ? '6 4' : undefined}
                />
              ));
            })}

            {/* Evaluated Marker */}
            {sampled.markerPt &&
              sampled.markerPt.x >= xMin &&
              sampled.markerPt.x <= xMax &&
              sampled.markerPt.y >= sampled.yMin &&
              sampled.markerPt.y <= sampled.yMax && (
                <g>
                  <circle
                    cx={toSvgX(sampled.markerPt.x)}
                    cy={toSvgY(sampled.markerPt.y)}
                    r={6.5}
                    fill="#FFFFFF"
                    stroke={sampled.markerPt.color}
                    strokeWidth={2}
                  />
                  <circle
                    cx={toSvgX(sampled.markerPt.x)}
                    cy={toSvgY(sampled.markerPt.y)}
                    r={3}
                    fill={sampled.markerPt.color}
                  />
                  {sampled.markerPt.label && (
                    <text
                      x={Math.min(padL + innerW - 6, toSvgX(sampled.markerPt.x) + 10)}
                      y={Math.max(padT + 14, toSvgY(sampled.markerPt.y) - 8)}
                      fontSize={10.5}
                      fontWeight={600}
                      fill="#121317"
                    >
                      {sampled.markerPt.label}
                    </text>
                  )}
                </g>
              )}
          </g>
        </svg>

        {/* Compact Curve Legend */}
        {sampled.series.length > 0 && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              right: 14,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              pointerEvents: 'none',
            }}
          >
            {sampled.series.map((s, idx) => (
              <span
                key={idx}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 10.5,
                  fontWeight: 500,
                  color: '#242933',
                  background: 'rgba(255, 255, 255, 0.90)',
                  border: '1px solid rgba(33, 34, 38, 0.08)',
                  borderRadius: 999,
                  padding: '2px 7px',
                }}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 999,
                    background: s.color,
                  }}
                />
                {s.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Sliders */}
      {spec.params.length > 0 && (
        <div
          data-scrollable="true"
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '8px 10px',
            borderRadius: 12,
            background: '#F8F9FC',
            border: '1px solid rgba(33, 34, 38, 0.06)',
            maxHeight: 124,
            overflowY: 'auto',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: '#717580' }}>交互参数</span>
            <button
              type="button"
              className="con-btn"
              disabled={!interactive}
              onClick={handleReset}
              title="重置参数"
              style={{ padding: '2px 6px', fontSize: 10.5, borderRadius: 6, color: '#45474D' }}
            >
              <RotateCcw size={10.5} />
              重置
            </button>
          </div>
          {spec.params.map((p) => {
            const val = localParams[p.name] ?? p.defaultValue;
            const step = p.step ?? (p.max - p.min) / 100;
            return (
              <label
                key={p.name}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(64px, 92px) 1fr 48px',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 11.5,
                }}
              >
                <span
                  title={p.label || p.name}
                  style={{
                    color: '#242933',
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {p.label || p.name}
                </span>
                <input
                  type="range"
                  min={p.min}
                  max={p.max}
                  step={step}
                  value={val}
                  disabled={!interactive}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    const next = { ...localParamsRef.current, [p.name]: nextVal };
                    localParamsRef.current = next;
                    setLocalParams(next);
                  }}
                  onPointerUp={() => commitParams(localParamsRef.current)}
                  onKeyUp={() => commitParams(localParamsRef.current)}
                  onBlur={() => commitParams(localParamsRef.current)}
                  style={{ width: '100%', accentColor: '#3279F9', cursor: 'pointer' }}
                />
                <span
                  style={{
                    textAlign: 'right',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    color: '#121317',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatTick(val)}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {spec.caption && (
        <div style={{ fontSize: 11.5, color: '#717580', lineHeight: 1.4 }}>{spec.caption}</div>
      )}
    </div>
  );
};

// ---------- 2. Sortable & Filterable Comparison Table ----------

const TableWidgetView: React.FC<{
  element: WidgetElement;
  spec: TableWidgetSpec;
  onStateCommit: (el: WidgetElement, nextState: WidgetInteractiveState) => void;
  interactive?: boolean;
}> = ({ element, spec, onStateCommit, interactive = true }) => {
  const [filterText, setFilterText] = useState(element.state.filterQuery ?? '');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setFilterText(element.state.filterQuery ?? '');
  }, [element.state.filterQuery]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const sortKey = element.state.sortKey ?? spec.defaultSortKey;
  const sortDir = element.state.sortDir ?? spec.defaultSortDir ?? 'asc';

  const processedRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? spec.rows.filter((row) =>
          spec.columns.some((col) =>
            String(row[col.key] ?? '')
              .toLowerCase()
              .includes(q)
          )
        )
      : [...spec.rows];

    if (!sortKey) return filtered;

    const col = spec.columns.find((c) => c.key === sortKey);
    const dir = sortDir === 'desc' ? -1 : 1;

    return filtered.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const an = typeof av === 'number' ? av : Number(av);
      const bn = typeof bv === 'number' ? bv : Number(bv);
      if (
        (col?.numeric || (av !== '' && bv !== '' && av !== undefined && bv !== undefined)) &&
        Number.isFinite(an) &&
        Number.isFinite(bn)
      ) {
        return (an - bn) * dir;
      }
      return String(av ?? '').localeCompare(String(bv ?? ''), 'zh-CN') * dir;
    });
  }, [spec.rows, spec.columns, filterText, sortKey, sortDir]);

  const handleSort = (colKey: string) => {
    if (!interactive) return;
    const nextDir: 'asc' | 'desc' =
      sortKey === colKey ? (sortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    onStateCommit(element, {
      ...element.state,
      sortKey: colKey,
      sortDir: nextDir,
      filterQuery: filterText,
    });
  };

  const handleFilterChange = (val: string) => {
    setFilterText(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      onStateCommit(element, {
        ...element.state,
        filterQuery: val,
      });
    }, 260);
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        padding: '10px 14px 12px',
        gap: 8,
      }}
    >
      {spec.searchable !== false && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={12.5}
              color="#717580"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
            />
            <input
              value={filterText}
              disabled={!interactive}
              onChange={(e) => handleFilterChange(e.target.value)}
              placeholder="筛选关键词..."
              className="con-input"
              style={{ padding: '5px 10px 5px 28px', fontSize: 12, borderRadius: 9 }}
            />
          </div>
          <span style={{ fontSize: 11, color: '#717580', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
            {processedRows.length}/{spec.rows.length} 行
          </span>
        </div>
      )}

      <div
        data-scrollable="true"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          borderRadius: 12,
          border: '1px solid rgba(33, 34, 38, 0.07)',
          background: '#FFFFFF',
        }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr style={{ background: '#F8F9FC', position: 'sticky', top: 0, zIndex: 1 }}>
              {spec.columns.map((col) => {
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    onClick={() => handleSort(col.key)}
                    style={{
                      textAlign: col.align ?? (col.numeric ? 'right' : 'left'),
                      padding: '8px 10px',
                      fontWeight: 600,
                      color: isSorted ? '#1A5FD1' : '#242933',
                      borderBottom: '1px solid rgba(33, 34, 38, 0.07)',
                      cursor: interactive ? 'pointer' : 'default',
                      userSelect: 'none',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <span>{col.label}</span>
                      {isSorted &&
                        (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {processedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={spec.columns.length}
                  style={{ padding: '20px 10px', textAlign: 'center', color: '#717580', fontSize: 12 }}
                >
                  无匹配数据
                </td>
              </tr>
            ) : (
              processedRows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  style={{
                    borderBottom:
                      rIdx < processedRows.length - 1
                        ? '1px solid rgba(33, 34, 38, 0.05)'
                        : undefined,
                  }}
                >
                  {spec.columns.map((col) => (
                    <td
                      key={col.key}
                      style={{
                        textAlign: col.align ?? (col.numeric ? 'right' : 'left'),
                        padding: '7px 10px',
                        color: '#242933',
                        fontVariantNumeric: col.numeric ? 'tabular-nums' : undefined,
                      }}
                    >
                      {String(row[col.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {spec.caption && (
        <div style={{ fontSize: 11.5, color: '#717580', lineHeight: 1.4 }}>{spec.caption}</div>
      )}
    </div>
  );
};

// ---------- 3. Step-Through State Machine / Algorithm Stepper ----------

const StepperWidgetView: React.FC<{
  element: WidgetElement;
  spec: StepperWidgetSpec;
  onStateCommit: (el: WidgetElement, nextState: WidgetInteractiveState) => void;
  interactive?: boolean;
}> = ({ element, spec, onStateCommit, interactive = true }) => {
  const maxStep = Math.max(0, spec.steps.length - 1);
  const currentIdx = Math.max(0, Math.min(maxStep, element.state.stepIndex ?? 0));
  const stage = spec.steps[currentIdx];

  const goToStep = (idx: number) => {
    if (!interactive) return;
    const clamped = Math.max(0, Math.min(maxStep, idx));
    onStateCommit(element, { ...element.state, stepIndex: clamped });
  };

  if (!stage) return null;

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        padding: '10px 14px 12px',
        gap: 10,
      }}
    >
      {/* Step Pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, flexShrink: 0 }}>
        {spec.steps.map((s, idx) => {
          const active = idx === currentIdx;
          const label = s.label || String(idx + 1).padStart(2, '0');
          return (
            <button
              key={idx}
              type="button"
              disabled={!interactive}
              className="con-btn"
              onClick={() => goToStep(idx)}
              style={{
                padding: '3px 9px',
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 600,
                fontFamily: 'var(--font-mono)',
                background: active ? '#3279F9' : '#EFF2F7',
                color: active ? '#FFFFFF' : '#45474D',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Active Stage Content */}
      <div
        data-scrollable="true"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          borderRadius: 12,
          padding: '12px 14px',
          background: '#F8F9FC',
          border: '1px solid rgba(33, 34, 38, 0.06)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 14.5, fontWeight: 600, color: '#0F1115' }}>
          <InlineRichText text={stage.title} />
        </div>
        {stage.body && (
          <div style={{ fontSize: 13, color: '#242933', lineHeight: 1.55 }}>
            <InlineRichText text={stage.body} />
          </div>
        )}
        {stage.formula && (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: 10,
              background: '#FFFFFF',
              border: '1px solid rgba(33, 34, 38, 0.06)',
              overflowX: 'auto',
            }}
          >
            <MathFormula tex={stage.formula} display />
          </div>
        )}
        {stage.highlights && stage.highlights.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            {stage.highlights.map((h, hIdx) => (
              <span
                key={hIdx}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '3px 9px',
                  borderRadius: 8,
                  background: '#FFFFFF',
                  border: '1px solid rgba(50, 121, 249, 0.20)',
                  fontSize: 11.5,
                  fontFamily: 'var(--font-mono)',
                }}
              >
                <span style={{ color: '#717580' }}>{h.key}:</span>
                <span style={{ color: '#1A5FD1', fontWeight: 600 }}>{h.value}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Navigation Footer */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="con-btn"
            disabled={!interactive || currentIdx <= 0}
            onClick={() => goToStep(currentIdx - 1)}
            style={{
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              background: '#F8F9FC',
              border: '1px solid rgba(33, 34, 38, 0.08)',
              color: '#121317',
            }}
          >
            <ChevronLeft size={13} />
            上一步
          </button>
          <button
            type="button"
            className="con-btn"
            disabled={!interactive || currentIdx >= maxStep}
            onClick={() => goToStep(currentIdx + 1)}
            style={{
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              background: currentIdx < maxStep ? '#3279F9' : '#F8F9FC',
              color: currentIdx < maxStep ? '#FFFFFF' : '#717580',
            }}
          >
            下一步
            <ChevronRight size={13} />
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11.5, color: '#717580', fontVariantNumeric: 'tabular-nums' }}>
            {currentIdx + 1} / {spec.steps.length}
          </span>
          <button
            type="button"
            className="con-btn"
            disabled={!interactive || currentIdx === 0}
            onClick={() => goToStep(0)}
            title="回到第 1 步"
            style={{ padding: '4px 6px', borderRadius: 7, fontSize: 11, color: '#45474D' }}
          >
            <RotateCcw size={11.5} />
          </button>
        </div>
      </div>
    </div>
  );
};

export const WidgetRenderer: React.FC<WidgetRendererProps> = ({
  element,
  onStateCommit,
  interactive = true,
}) => {
  if (element.spec.kind === 'plot') {
    return (
      <PlotWidgetView
        element={element}
        spec={element.spec}
        onStateCommit={onStateCommit}
        interactive={interactive}
      />
    );
  }
  if (element.spec.kind === 'table') {
    return (
      <TableWidgetView
        element={element}
        spec={element.spec}
        onStateCommit={onStateCommit}
        interactive={interactive}
      />
    );
  }
  return (
    <StepperWidgetView
      element={element}
      spec={element.spec}
      onStateCommit={onStateCommit}
      interactive={interactive}
    />
  );
};
