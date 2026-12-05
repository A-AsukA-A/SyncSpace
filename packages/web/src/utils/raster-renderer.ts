import {
  resolveColor,
  type BoardElement,
  type BoardState,
  type Point,
  type RasterLayerElement,
  type RasterOp,
  type Rect,
} from '@syncspace/protocol';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Deterministic pseudo-random so raster textures never flicker on re-render!
function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function interpolatePoints(points: Point[], stepPx: number): Point[] {
  if (points.length <= 1) return points;
  const out: Point[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(1, stepPx)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        p: a.p !== undefined && b.p !== undefined ? a.p + (b.p - a.p) * t : a.p ?? 0.7,
      });
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Renders a single native RasterOp onto a Canvas2D context using authentic pixel/texture techniques:
 * - pencil: graphite stipple grain
 * - marker: crisp smooth round-cap stroke
 * - highlighter: luminous translucent multiply flat tip
 * - airbrush: soft radial particle aerosol mist
 * - watercolor: wet-edge layered translucent pigment washes
 * - chalk: dry textured pastel grain
 * - grad: smooth linear / radial pigment gradient
 * - heat: multi-stop thermal / attention density map
 * - fill: scanline flood fill directly on ImageData pixels
 * - erase: destination-out true pixel eraser
 */
export function renderRasterOp(ctx: CanvasRenderingContext2D, op: RasterOp, seedBase = 17): void {
  ctx.save();

  switch (op.kind) {
    case 'brush': {
      const token = resolveColor(op.color, 'blue');
      const pts = op.points;
      if (pts.length === 0) break;

      if (op.brush === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = op.width;
        ctx.strokeStyle = 'rgba(0,0,0,1)';
        strokeSmoothPath(ctx, pts);
        break;
      }

      if (op.brush === 'marker') {
        ctx.globalAlpha = op.alpha;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = op.width;
        ctx.strokeStyle = token.hex;
        strokeSmoothPath(ctx, pts);
        break;
      }

      if (op.brush === 'highlighter') {
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = Math.min(0.45, op.alpha);
        ctx.lineCap = 'butt';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(14, op.width * 1.4);
        ctx.strokeStyle = token.hex;
        strokeSmoothPath(ctx, pts);
        break;
      }

      if (op.brush === 'airbrush') {
        const dense = interpolatePoints(pts, Math.max(3, op.width * 0.25));
        const r = Math.max(8, op.width * 1.15);
        for (const p of dense) {
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          g.addColorStop(0, hexToRgba(token.hex, op.alpha * 0.28));
          g.addColorStop(0.55, hexToRgba(token.hex, op.alpha * 0.1));
          g.addColorStop(1, hexToRgba(token.hex, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      if (op.brush === 'watercolor') {
        const rand = seededRand(seedBase + Math.round(pts[0].x * 13 + pts[0].y * 7));
        const dense = interpolatePoints(pts, Math.max(5, op.width * 0.35));
        ctx.globalCompositeOperation = 'multiply';
        for (const p of dense) {
          const rad = op.width * (0.65 + rand() * 0.55);
          const ox = (rand() - 0.5) * op.width * 0.32;
          const oy = (rand() - 0.5) * op.width * 0.32;
          const g = ctx.createRadialGradient(p.x + ox, p.y + oy, rad * 0.12, p.x + ox, p.y + oy, rad);
          g.addColorStop(0, hexToRgba(token.hex, op.alpha * 0.16));
          g.addColorStop(0.76, hexToRgba(token.hex, op.alpha * 0.24)); // wet pigment edge
          g.addColorStop(1, hexToRgba(token.hex, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x + ox, p.y + oy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      // Pencil / Chalk organic micro-grain texture
      const rand = seededRand(seedBase + Math.round(pts[0].x * 11 + pts[0].y * 19));
      const dense = interpolatePoints(pts, op.brush === 'chalk' ? 2.5 : 1.6);
      const spread = op.brush === 'chalk' ? op.width * 0.65 : op.width * 0.38;
      const grainsPerStep = op.brush === 'chalk' ? 14 : 6;
      ctx.fillStyle = token.hex;

      for (const p of dense) {
        for (let g = 0; g < grainsPerStep; g++) {
          const angle = rand() * Math.PI * 2;
          const dist = rand() * spread;
          const gx = p.x + Math.cos(angle) * dist;
          const gy = p.y + Math.sin(angle) * dist;
          const size = op.brush === 'chalk' ? 1.1 + rand() * 1.9 : 0.7 + rand() * 1.1;
          ctx.globalAlpha = op.alpha * (0.25 + rand() * 0.55);
          ctx.fillRect(gx, gy, size, size);
        }
      }
      break;
    }

    case 'grad': {
      const c1 = resolveColor(op.c1, 'blue').hex;
      const c2 = resolveColor(op.c2, 'violet').hex;
      ctx.globalAlpha = op.alpha;
      let grad: CanvasGradient;
      if (op.mode === 'radial') {
        const radius = Math.max(80, Math.hypot(op.x2 - op.x1, op.y2 - op.y1) || 220);
        grad = ctx.createRadialGradient(op.x1, op.y1, 10, op.x1, op.y1, radius);
        grad.addColorStop(0, hexToRgba(c1, 0.9));
        grad.addColorStop(0.55, hexToRgba(c2, 0.45));
        grad.addColorStop(1, hexToRgba(c2, 0));
      } else {
        grad = ctx.createLinearGradient(op.x1, op.y1, op.x2, op.y2);
        grad.addColorStop(0, hexToRgba(c1, 0.85));
        grad.addColorStop(1, hexToRgba(c2, 0.15));
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      break;
    }

    case 'heat': {
      ctx.globalAlpha = op.alpha;
      for (const spot of op.spots) {
        const g = ctx.createRadialGradient(spot.x, spot.y, 0, spot.x, spot.y, spot.r);
        const v = Math.max(0.1, Math.min(1, spot.v));
        if (v > 0.72) {
          g.addColorStop(0, 'rgba(215, 0, 21, 0.56)');
          g.addColorStop(0.45, 'rgba(201, 90, 0, 0.28)');
          g.addColorStop(0.8, 'rgba(0, 113, 227, 0.10)');
          g.addColorStop(1, 'rgba(0, 113, 227, 0)');
        } else {
          g.addColorStop(0, 'rgba(0, 113, 227, 0.48)');
          g.addColorStop(0.55, 'rgba(11, 123, 158, 0.20)');
          g.addColorStop(1, 'rgba(11, 123, 158, 0)');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(spot.x, spot.y, spot.r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'erase': {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = op.width;
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      strokeSmoothPath(ctx, op.points);
      break;
    }

    case 'fill': {
      const token = resolveColor(op.color, 'blue');
      floodFillCanvas(ctx, Math.round(op.x), Math.round(op.y), token.hex, op.tolerance);
      break;
    }
  }

  ctx.restore();
}

function strokeSmoothPath(ctx: CanvasRenderingContext2D, pts: Point[]): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
    return;
  }
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function floodFillCanvas(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  hexColor: string,
  tolerance: number
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  if (startX < 0 || startY < 0 || startX >= w || startY >= h) return;

  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const idx0 = (startY * w + startX) * 4;
  const sr = data[idx0];
  const sg = data[idx0 + 1];
  const sb = data[idx0 + 2];
  const sa = data[idx0 + 3];

  const clean = hexColor.replace('#', '');
  const num = parseInt(clean.slice(0, 6), 16);
  const fr = (num >> 16) & 255;
  const fg = (num >> 8) & 255;
  const fb = num & 255;
  const fa = 200;

  if (Math.abs(sr - fr) < 4 && Math.abs(sg - fg) < 4 && Math.abs(sb - fb) < 4 && Math.abs(sa - fa) < 8) {
    return;
  }

  const stack = [startX, startY];
  const visited = new Uint8Array(w * h);
  let steps = 0;
  const maxSteps = w * h;

  while (stack.length > 0 && steps < maxSteps) {
    const y = stack.pop()!;
    const x = stack.pop()!;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const p = y * w + x;
    if (visited[p]) continue;
    visited[p] = 1;
    steps++;

    const i = p * 4;
    if (
      Math.abs(data[i] - sr) <= tolerance &&
      Math.abs(data[i + 1] - sg) <= tolerance &&
      Math.abs(data[i + 2] - sb) <= tolerance &&
      Math.abs(data[i + 3] - sa) <= tolerance
    ) {
      data[i] = fr;
      data[i + 1] = fg;
      data[i + 2] = fb;
      data[i + 3] = fa;
      stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
    }
  }

  ctx.putImageData(img, 0, 0);
}

export function renderRasterLayerToCanvas(canvas: HTMLCanvasElement, layer: RasterLayerElement): void {
  if (canvas.width !== Math.round(layer.w) || canvas.height !== Math.round(layer.h)) {
    canvas.width = Math.max(1, Math.round(layer.w));
    canvas.height = Math.max(1, Math.round(layer.h));
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  layer.ops.forEach((op, idx) => renderRasterOp(ctx, op, idx * 31 + 7));
}

/**
 * Composites a cropped Region of Interest (ROI) of the live board into a compact WebP dataUrl (<= 512px)
 * for lazy multimodal AI vision perception and MCP `board_peek`.
 */
export async function captureBoardRoi(state: BoardState, rect: Rect): Promise<string> {
  const maxDim = 512;
  const scale = Math.min(1, maxDim / Math.max(1, rect.w, rect.h));
  const outW = Math.max(64, Math.round(rect.w * scale));
  const outH = Math.max(64, Math.round(rect.h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.scale(scale, scale);
  ctx.translate(-rect.x, -rect.y);

  const elements = state.order
    .map((id) => state.elements[id])
    .filter((e): e is BoardElement => Boolean(e))
    .sort((a, b) => a.z - b.z);

  for (const el of elements) {
    if (el.type === 'raster') {
      const tmp = document.createElement('canvas');
      renderRasterLayerToCanvas(tmp, el);
      ctx.drawImage(tmp, el.x, el.y, el.w, el.h);
    } else if (el.type === 'image' && (el.dataUrl || el.blobHash)) {
      const src = el.dataUrl || `/api/blobs/${state.id}/${el.blobHash}`;
      try {
        const img = await loadImage(src);
        ctx.drawImage(img, el.x, el.y, el.w, el.h);
      } catch {
        // skip
      }
    } else if (el.type === 'box' || el.type === 'card' || el.type === 'frame' || el.type === 'step' || el.type === 'svg' || el.type === 'widget') {
      const c = resolveColor(el.color, 'slate');
      ctx.fillStyle = el.type === 'box' && el.fillStyle === 'solid' ? c.hex : el.type === 'svg' || el.type === 'widget' ? '#FFFFFF' : c.softBg;
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      roundRect(ctx, el.x, el.y, el.w, el.h, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1D1D1F';
      ctx.font = '600 14px -apple-system, system-ui, sans-serif';
      const title =
        el.type === 'box'
          ? el.label
          : el.type === 'svg'
          ? el.title || 'Illustration'
          : el.title;
      ctx.fillText(title.slice(0, 32), el.x + 14, el.y + 28);
    } else if (el.type === 'formula') {
      ctx.fillStyle = '#1D1D1F';
      ctx.font = '600 14px Georgia, serif';
      ctx.fillText(el.tex.slice(0, 48), el.x + 12, el.y + 28);
    } else if (el.type === 'text') {
      ctx.fillStyle = resolveColor(el.color, 'ink').text;
      ctx.font = '500 14px -apple-system, system-ui, sans-serif';
      ctx.fillText(el.text.slice(0, 48), el.x + 8, el.y + 22);
    } else if (el.type === 'path') {
      ctx.strokeStyle = resolveColor(el.color, 'ink').hex;
      ctx.lineWidth = el.strokeWidth;
      ctx.lineCap = 'round';
      ctx.save();
      ctx.translate(el.x, el.y);
      strokeSmoothPath(ctx, el.points);
      ctx.restore();
    } else if (el.type === 'annotation' && el.kind === 'circle') {
      ctx.strokeStyle = resolveColor(el.color, 'red').hex;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  return canvas.toDataURL('image/webp', 0.82);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
