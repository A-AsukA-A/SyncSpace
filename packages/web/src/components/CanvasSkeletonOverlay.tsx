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

  const dissolved = newElements.length > 0;
  const wantVisible = Boolean(active && phase !== 'reviewing' && state && !dissolved);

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

  // ---------- Mode A: Fresh-stage Neutral Thinking Placeholder (no forced 2-column bias) ----------
  if (isEmptyAtTurnStart) {
    return (
      <div
        aria-hidden="true"
        className="con-skeleton-zone con-skeleton-surface"
        data-dissolved={!wantVisible ? 'true' : 'false'}
        style={{
          position: 'absolute',
          left: 360,
          top: 56,
          width: 720,
          borderRadius: 20,
          padding: '18px 24px 22px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          pointerEvents: 'none',
          zIndex: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="con-gpt-orb" />
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: '#45474D',
              letterSpacing: 0,
            }}
          >
            {phase === 'thinking' ? statusMessage || '正在思考…' : '正在生成…'}
          </span>
        </div>
        <div className="con-skeleton-bar" style={{ width: '88%', height: 13, borderRadius: 6 }} />
        <div className="con-skeleton-bar" style={{ width: '74%', height: 13, borderRadius: 6 }} />
        <div className="con-skeleton-bar" style={{ width: '56%', height: 13, borderRadius: 6 }} />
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
