import React, { useEffect, useRef, useState } from 'react';
import { resolveColor, type AICursorState, type EphemeralPointer } from '@syncspace/protocol';

export interface StreamTokenIndicator {
  active: boolean;
  targetId?: string;
  kind?: string;
  previewText?: string;
  tokenCount: number;
}

const INLINE_ORB_KINDS = new Set(['doc', 'step', 'text', 'formula']);

/**
 * Spring-interpolated Apple-fluid AI Live Cursor & Ephemeral Pointers.
 * Decomposes 2D motion into independent X and Y critically damped springs (damping ~ 1.0)
 * running on-demand only during motion, and renders a calm ChatGPT-style dark-ink breathing orb.
 */
export const AICursorOverlay: React.FC<{
  cursor: AICursorState;
  pointers: EphemeralPointer[];
  streamToken?: StreamTokenIndicator;
}> = ({ cursor, pointers, streamToken }) => {
  const [pos, setPos] = useState({ x: cursor.x, y: cursor.y });
  const [expiryTick, setExpiryTick] = useState(0);
  const simRef = useRef({
    x: cursor.x,
    y: cursor.y,
    vx: 0,
    vy: 0,
    tx: cursor.x,
    ty: cursor.y,
    visible: cursor.visible,
    rafId: 0,
  });

  // Schedule a clean re-render when the earliest active ephemeral pointer expires
  useEffect(() => {
    const now = Date.now();
    let earliest = Infinity;
    for (const p of pointers) {
      if (p.expiresAt > now && p.expiresAt < earliest) {
        earliest = p.expiresAt;
      }
    }
    if (!Number.isFinite(earliest)) return;
    const delay = Math.max(20, earliest - now + 25);
    const timer = setTimeout(() => {
      setExpiryTick((t) => t + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [pointers, expiryTick]);

  // Update spring target cleanly; snap without (0,0) streaking on false -> true transitions
  useEffect(() => {
    const s = simRef.current;
    const wasVisible = s.visible;
    s.visible = cursor.visible;
    s.tx = cursor.x;
    s.ty = cursor.y;

    if (!wasVisible && cursor.visible) {
      s.x = cursor.x;
      s.y = cursor.y;
      s.vx = 0;
      s.vy = 0;
      setPos({ x: cursor.x, y: cursor.y });
      return;
    }

    const needsMotion =
      Math.abs(s.tx - s.x) > 0.25 ||
      Math.abs(s.ty - s.y) > 0.25 ||
      Math.abs(s.vx) > 0.5 ||
      Math.abs(s.vy) > 0.5;

    if (!needsMotion || s.rafId) return;

    let last = performance.now();
    // Calmer critically damped spring: stiffness=135, damping=2*sqrt(135) ≈ 23.2
    const k = 135;
    const c = 23.2;

    const tick = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      const cur = simRef.current;

      const ax = (cur.tx - cur.x) * k - cur.vx * c;
      const ay = (cur.ty - cur.y) * k - cur.vy * c;
      cur.vx += ax * dt;
      cur.vy += ay * dt;
      cur.x += cur.vx * dt;
      cur.y += cur.vy * dt;

      const stillMoving =
        Math.abs(cur.tx - cur.x) > 0.25 ||
        Math.abs(cur.ty - cur.y) > 0.25 ||
        Math.abs(cur.vx) > 0.5 ||
        Math.abs(cur.vy) > 0.5;

      if (stillMoving) {
        setPos({ x: cur.x, y: cur.y });
        cur.rafId = requestAnimationFrame(tick);
      } else {
        cur.x = cur.tx;
        cur.y = cur.ty;
        cur.vx = 0;
        cur.vy = 0;
        cur.rafId = 0;
        setPos({ x: cur.tx, y: cur.ty });
      }
    };

    s.rafId = requestAnimationFrame(tick);
  }, [cursor.x, cursor.y, cursor.visible]);

  useEffect(() => {
    return () => {
      if (simRef.current.rafId) {
        cancelAnimationFrame(simRef.current.rafId);
        simRef.current.rafId = 0;
      }
    };
  }, []);

  const now = Date.now();
  const activePointers = pointers.filter((p) => p.expiresAt > now);
  const inlineOrbActive = Boolean(
    streamToken?.active && streamToken.targetId && (!streamToken.kind || INLINE_ORB_KINDS.has(streamToken.kind))
  );
  const showFloatingOrb = cursor.visible && !inlineOrbActive;

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        pointerEvents: 'none',
        zIndex: 60,
      }}
    >
      {/* Ephemeral AI Pointer Ripples */}
      {activePointers.map((ptr) => {
        const hex = resolveColor(ptr.color, 'blue').hex;
        return (
          <div
            key={ptr.id}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transform: `translate3d(${ptr.x}px, ${ptr.y}px, 0)`,
            }}
          >
            <div
              className="ptr-pulse-ring"
              style={{
                position: 'absolute',
                left: -13,
                top: -13,
                width: 26,
                height: 26,
                borderRadius: 999,
                border: `1.5px solid ${hex}`,
              }}
            />
            <div
              style={{
                position: 'absolute',
                left: -4.5,
                top: -4.5,
                width: 9,
                height: 9,
                borderRadius: 999,
                background: hex,
                boxShadow: '0 1px 4px rgba(0, 0, 0, 0.16)',
              }}
            />
            {ptr.label && (
              <div
                style={{
                  position: 'absolute',
                  left: 14,
                  top: -13,
                  whiteSpace: 'nowrap',
                  padding: '4px 10px',
                  borderRadius: 8,
                  background: 'rgba(255, 255, 255, 0.92)',
                  backdropFilter: 'blur(16px)',
                  border: '1px solid rgba(0, 0, 0, 0.08)',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.07)',
                  color: '#121317',
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                {ptr.label}
              </div>
            )}
          </div>
        );
      })}

      {/* ChatGPT-Style Breathing Dark-Ink Token Orb on Spring Cursor */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
          opacity: showFloatingOrb ? 1 : 0,
          transition: 'opacity 200ms cubic-bezier(0.23, 1, 0.32, 1)',
        }}
      >
        <div
          style={{
            position: 'relative',
            transform: 'translate(-6.25px, -6.25px)',
          }}
        >
          <div className="con-gpt-canvas-orb" data-streaming={streamToken?.active ? 'true' : 'false'} />
        </div>
        {cursor.label && (
          <div
            style={{
              position: 'absolute',
              left: 14,
              top: -11,
              whiteSpace: 'nowrap',
              padding: '3.5px 9px',
              borderRadius: 8,
              background: 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(16px)',
              border: '1px solid rgba(0, 0, 0, 0.08)',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.08)',
              fontSize: 11.5,
              fontWeight: 500,
              color: '#121317',
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            {cursor.label}
          </div>
        )}
      </div>
    </div>
  );
};
