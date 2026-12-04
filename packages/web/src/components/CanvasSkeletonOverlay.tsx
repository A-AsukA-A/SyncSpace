import React, { useEffect, useState } from 'react';
import type { AIStatusPhase, BoardState } from '@syncspace/protocol';

interface CanvasSkeletonOverlayProps {
  active: boolean;
  phase: AIStatusPhase;
  isEmptyAtTurnStart: boolean;
  newIdsInTurn: Set<string>;
  state: BoardState | null;
  anchorElementId?: string | null;
  statusMessage?: string;
}

/**
 * Apple-paper live spatial skeleton placeholders shown immediately when AI begins
 * thinking or replanning, dissolving gracefully sub-zone by sub-zone as real elements materialize.
 */
export const CanvasSkeletonOverlay: React.FC<CanvasSkeletonOverlayProps> = ({
  active,
  phase,
  isEmptyAtTurnStart,
  newIdsInTurn,
  state,
  anchorElementId,
  statusMessage,
}) => {
  const [rendered, setRendered] = useState(active);

  const newElements = state
    ? Array.from(newIdsInTurn)
        .map((id) => state.elements[id])
        .filter((el) => Boolean(el))
    : [];

  const hasTitle = newElements.some((el) => el.x < 920 && el.y < 126);
  const hasFigure = newElements.some(
    (el) =>
      el.x < 590 &&
      el.y >= 126 &&
      (el.type === 'svg' || el.type === 'box' || el.type === 'card' || (el.type === 'frame' && el.kind === 'group'))
  );
  const hasFormula = newElements.some(
    (el) =>
      el.type === 'formula' ||
      (el.x < 590 && el.y >= 420 && el.type !== 'connector' && el.type !== 'annotation' && !(el.type === 'frame' && el.kind === 'doc'))
  );
  const hasDoc = newElements.some((el) => (el.type === 'frame' && el.kind === 'doc') || el.x >= 590);

  const modeADissolved = hasTitle && hasFigure && hasFormula && hasDoc;
  const modeBDissolved = !isEmptyAtTurnStart && newElements.length > 0;
  const wantVisible = Boolean(active && state && !(isEmptyAtTurnStart ? modeADissolved : modeBDissolved));

  useEffect(() => {
    if (wantVisible) {
      setRendered(true);
      return;
    }
    if (!rendered) return;
    const timer = setTimeout(() => setRendered(false), 260);
    return () => clearTimeout(timer);
  }, [rendered, wantVisible]);

  if (!rendered || !state) return null;

  // ---------- Mode A: Fresh-stage Multi-Zone Editorial Skeleton ----------
  if (isEmptyAtTurnStart) {
    return (
      <div
        aria-hidden="true"
        className="con-skeleton-zone"
        data-dissolved={!wantVisible ? 'true' : 'false'}
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 8,
        }}
      >
        {/* Zone 1: Editorial Title Band Skeleton */}
        <div
          className="con-skeleton-zone"
          data-dissolved={hasTitle ? 'true' : 'false'}
          style={{
            position: 'absolute',
            left: 64,
            top: 40,
            width: 560,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="con-gpt-orb" />
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 500,
                color: '#45474D',
                letterSpacing: 0,
              }}
            >
              {phase === 'thinking' ? statusMessage || '正在构思板书结构…' : '正在落笔生成…'}
            </span>
          </div>
          <div className="con-skeleton-bar" style={{ width: '68%', height: 28, borderRadius: 8 }} />
          <div className="con-skeleton-bar" style={{ width: '54%', height: 14, borderRadius: 6 }} />
        </div>

        {/* Zone 2: Balanced 2-Column Editorial Stage Skeleton (x=64..1136, y>=136) */}
        <div
          style={{
            position: 'absolute',
            left: 64,
            top: 136,
            width: 1072,
            display: 'flex',
            gap: 32,
            alignItems: 'flex-start',
          }}
        >
          {/* Left Visual + Formula Column */}
          <div style={{ width: 520, display: 'flex', flexDirection: 'column', gap: 20 }}>
            {/* Zone 2A: Figure / Diagram Placeholder with Subtle Diffused Pastel Aura */}
            <div style={{ position: 'relative' }}>
              <div
                className="con-aura-glow"
                style={{
                  borderRadius: 22,
                  opacity: hasFigure ? 0 : 0.34,
                }}
              />
              <div
                className="con-skeleton-zone con-skeleton-surface"
                data-dissolved={hasFigure ? 'true' : 'false'}
                style={{
                  width: 520,
                  height: 340,
                  borderRadius: 22,
                  padding: 20,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div className="con-skeleton-bar" style={{ width: 164, height: 12, borderRadius: 9999 }} />
                {/* Subtle geometric ghost sketch */}
                <svg width="480" height="190" viewBox="0 0 480 190" fill="none" style={{ opacity: 0.45 }}>
                  <line x1="28" y1="164" x2="452" y2="164" stroke="#CDD4DC" strokeWidth="1.2" />
                  <line x1="28" y1="164" x2="28" y2="16" stroke="#CDD4DC" strokeWidth="1.2" />
                  <path
                    d="M 52 34 Q 240 200 428 34"
                    stroke="#B2BBC5"
                    strokeWidth="2"
                    strokeDasharray="5 5"
                    fill="none"
                  />
                  <circle cx="152" cy="118" r="4" fill="#3279F9" opacity="0.45" />
                  <circle cx="240" cy="119" r="4" fill="#188038" opacity="0.45" />
                </svg>
                <div style={{ display: 'flex', gap: 12 }}>
                  <div className="con-skeleton-bar" style={{ width: 92, height: 10, borderRadius: 9999 }} />
                  <div className="con-skeleton-bar" style={{ width: 104, height: 10, borderRadius: 9999 }} />
                </div>
              </div>
            </div>

            {/* Zone 2B: Ghost Formula / Note Plaque Placeholder */}
            <div
              className="con-skeleton-zone"
              data-dissolved={hasFormula ? 'true' : 'false'}
              style={{
                padding: '18px 24px',
                borderRadius: 18,
                background: '#F8F9FC',
                border: '1px solid rgba(33, 34, 38, 0.055)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <div className="con-skeleton-bar" style={{ width: 268, height: 22, borderRadius: 8 }} />
              <div className="con-skeleton-bar" style={{ width: 196, height: 12, borderRadius: 9999 }} />
            </div>
          </div>

          {/* Zone 3: Right Editorial Lesson Sheet Skeleton */}
          <div
            className="con-skeleton-zone con-skeleton-surface"
            data-dissolved={hasDoc ? 'true' : 'false'}
            style={{
              width: 520,
              height: 520,
              borderRadius: 24,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid rgba(33, 34, 38, 0.055)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: '#F8F9FC',
              }}
            >
              <div className="con-skeleton-bar" style={{ width: 15, height: 15, borderRadius: 4 }} />
              <div className="con-skeleton-bar" style={{ width: 180, height: 14, borderRadius: 6 }} />
            </div>
            <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 15 }}>
              <div className="con-skeleton-bar" style={{ width: '58%', height: 18, borderRadius: 6 }} />
              <div className="con-skeleton-bar" style={{ width: '94%', height: 12, borderRadius: 5 }} />
              <div className="con-skeleton-bar" style={{ width: '88%', height: 12, borderRadius: 5 }} />
              <div className="con-skeleton-bar" style={{ width: '72%', height: 12, borderRadius: 5 }} />
              <div style={{ height: 10 }} />
              <div className="con-skeleton-bar" style={{ width: '46%', height: 15, borderRadius: 6 }} />
              <div className="con-skeleton-bar" style={{ width: '90%', height: 12, borderRadius: 5 }} />
              <div className="con-skeleton-bar" style={{ width: '82%', height: 12, borderRadius: 5 }} />
              <div className="con-skeleton-bar" style={{ width: '64%', height: 12, borderRadius: 5 }} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Mode B: Incremental Follow-up / Mid-Flight Contextual Skeleton ----------
  let sx = 64;
  let sy = 440;
  const anchor = anchorElementId ? state.elements[anchorElementId] : null;
  if (anchor) {
    sx = Math.min(540, anchor.x);
    sy = anchor.y + anchor.h + 32;
  } else {
    const visualEls = state.order
      .map((id) => state.elements[id])
      .filter(
        (el) =>
          Boolean(el) &&
          el.x < 840 &&
          el.type !== 'connector' &&
          el.type !== 'annotation' &&
          el.type !== 'raster'
      );
    if (visualEls.length > 0) {
      const maxBottom = Math.max(...visualEls.map((el) => el.y + el.h));
      sy = Math.min(720, maxBottom + 32);
    }
  }

  return (
    <div
      aria-hidden="true"
      className="con-skeleton-zone con-skeleton-surface"
      data-dissolved={!wantVisible ? 'true' : 'false'}
      style={{
        position: 'absolute',
        left: sx,
        top: sy,
        width: 336,
        borderRadius: 20,
        padding: '15px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        pointerEvents: 'none',
        zIndex: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="con-gpt-orb" />
        <span style={{ fontSize: 12, fontWeight: 500, color: '#45474D' }}>
          {phase === 'replanning' ? '吸收新想法，顺势延展…' : statusMessage || '正在补充板书…'}
        </span>
      </div>
      <div className="con-skeleton-bar" style={{ width: '82%', height: 12, borderRadius: 9999 }} />
      <div className="con-skeleton-bar" style={{ width: '64%', height: 11, borderRadius: 9999 }} />
    </div>
  );
};
