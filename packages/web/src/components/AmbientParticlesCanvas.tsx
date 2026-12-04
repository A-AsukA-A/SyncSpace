import React, { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  thickness: number;
  angle: number;
  color: string;
  alpha: number;
}

const PARTICLE_COLORS = ['#3279F9', '#5E9BFF', '#A6C8FF'];

/**
 * Ambient kinetic cobalt micro-dash particle field inspired by antigravity.google.
 * Runs only while the stage is empty and active (`active === true`), halting RAF cleanly
 * when elements materialize or when `prefers-reduced-motion: reduce` is enabled.
 */
export const AmbientParticlesCanvas: React.FC<{ active: boolean }> = ({ active }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const mouse = { x: -9999, y: -9999, active: false };

    const initParticles = (w: number, h: number): Particle[] => {
      const count = Math.max(36, Math.min(86, Math.round((w * h) / 17200)));
      const list: Particle[] = [];
      for (let i = 0; i < count; i++) {
        const angle = (Math.random() - 0.5) * Math.PI * 0.9;
        const speed = 0.16 + Math.random() * 0.28;
        list.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: Math.cos(angle) * speed * (Math.random() > 0.5 ? 1 : -1),
          vy: (Math.random() - 0.5) * 0.22 - 0.08,
          len: 5 + Math.random() * 3,
          thickness: 1.6 + Math.random() * 0.5,
          angle: Math.atan2((Math.random() - 0.5) * 0.6, Math.cos(angle)),
          color: PARTICLE_COLORS[i % PARTICLE_COLORS.length],
          alpha: 0.36 + Math.random() * 0.44,
        });
      }
      return list;
    };

    let particles = initParticles(width, height);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      particles = initParticles(width, height);
    };

    resize();

    const drawFrame = (animate: boolean) => {
      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        if (animate) {
          p.x += p.vx;
          p.y += p.vy;

          if (mouse.active) {
            const dx = p.x - mouse.x;
            const dy = p.y - mouse.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < 130) {
              const force = ((130 - dist) / 130) * 0.9;
              p.x += (dx / dist) * force;
              p.y += (dy / dist) * force;
            }
          }

          if (p.x < -20) p.x = width + 18;
          else if (p.x > width + 20) p.x = -18;
          if (p.y < -20) p.y = height + 18;
          else if (p.y > height + 20) p.y = -18;
        }

        const dirAngle = Math.atan2(p.vy, p.vx) || p.angle;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(dirAngle);
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        const r = p.thickness / 2;
        ctx.roundRect(-p.len / 2, -r, p.len, p.thickness, r);
        ctx.fill();
        ctx.restore();
      }
    };

    if (reducedMotion) {
      drawFrame(false);
      window.addEventListener('resize', resize);
      return () => {
        window.removeEventListener('resize', resize);
      };
    }

    const onPointerMove = (e: PointerEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    };
    const onPointerLeave = () => {
      mouse.active = false;
    };

    const tick = () => {
      drawFrame(true);
      rafId = requestAnimationFrame(tick);
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [active]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 2,
        opacity: active ? 1 : 0,
        transition: 'opacity 420ms var(--ease-out)',
      }}
    />
  );
};
