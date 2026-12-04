import {
  resolveColor,
  type BoardElement,
  type BoardState,
  type Point,
  type Rect,
} from '@syncspace/protocol';
import { renderRasterLayerToCanvas } from './raster-renderer';
import { sanitizeSvgMarkup } from './svg-sanitize';

function sanitizeFilename(name: string, fallback = 'syncspace'): string {
  const cleaned = (name || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || fallback;
}

function isSandboxedContext(): boolean {
  if (typeof window === 'undefined') return true;
  if (window.origin === 'null' || window.location.protocol === 'about:') return true;
  try {
    const frame = window.frameElement;
    if (frame && frame.hasAttribute('sandbox')) {
      const tokens = (frame.getAttribute('sandbox') || '').split(/\s+/);
      if (!tokens.includes('allow-downloads')) return true;
    }
  } catch {
    return true;
  }
  return false;
}

function triggerBlobDownload(blob: Blob, filename: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

function sortElementsReadingOrder(elements: BoardElement[]): BoardElement[] {
  const ROW_BUCKET = 40;
  return [...elements].sort((a, b) => {
    const ra = Math.floor(a.y / ROW_BUCKET);
    const rb = Math.floor(b.y / ROW_BUCKET);
    if (ra !== rb) return ra - rb;
    if (Math.abs(a.x - b.x) > 8) return a.x - b.x;
    return a.y - b.y || a.z - b.z;
  });
}

export function exportBoardToMarkdown(state: BoardState): string {
  const title = (state.title || 'Con Board 讲义').trim();
  const sections: string[] = [`# ${title}`];

  const ordered = sortElementsReadingOrder(
    state.order
      .map((id) => state.elements[id])
      .filter((el): el is BoardElement => Boolean(el))
  );

  for (const el of ordered) {
    switch (el.type) {
      case 'text': {
        const content = el.text.trim();
        if (!content) break;
        if (el.size === 'l' && el.variant === 'plain') {
          if (content !== title) {
            sections.push(`# ${content}`);
          }
        } else if (el.variant === 'margin' || el.variant === 'callout') {
          sections.push(`> ${content.replace(/\n/g, '\n> ')}`);
        } else if (el.variant === 'pill') {
          sections.push(`**${content}**`);
        } else {
          sections.push(content);
        }
        break;
      }

      case 'formula': {
        const tex = el.tex.trim();
        if (!tex) break;
        const block = `$$\n${tex}\n$$`;
        const caption = el.caption?.trim();
        sections.push(caption ? `${block}\n\n*${caption}*` : block);
        break;
      }

      case 'step': {
        const heading = `### ${el.indexLabel ? `${el.indexLabel} · ` : ''}${el.title.trim()}`;
        const body = el.body.trim();
        sections.push(body ? `${heading}\n\n${body}` : heading);
        break;
      }

      case 'card': {
        const heading = `### ${el.title.trim()}`;
        const body = el.body.trim();
        sections.push(body ? `${heading}\n\n${body}` : heading);
        break;
      }

      case 'box':
      case 'ellipse': {
        const label = el.label.trim();
        if (label) {
          sections.push(`- **${label}**`);
        }
        break;
      }

      case 'image': {
        const caption = el.caption?.trim() || el.query?.trim();
        if (el.sourceUrl && /^https?:\/\//i.test(el.sourceUrl)) {
          const alt = caption || 'Image';
          sections.push(
            caption ? `![${alt}](${el.sourceUrl})\n\n*${caption}*` : `![${alt}](${el.sourceUrl})`
          );
        } else if (caption) {
          sections.push(`> [图片] ${caption}`);
        }
        break;
      }

      case 'svg': {
        const figTitle = el.title?.trim();
        if (figTitle) {
          sections.push(`> [图示] ${figTitle}`);
        }
        break;
      }

      case 'frame': {
        if (el.kind === 'doc') {
          const parts: string[] = [];
          if (el.title?.trim()) {
            parts.push(`## ${el.title.trim()}`);
          }
          if (el.markdown?.trim()) {
            parts.push(el.markdown.trim());
          }
          if (parts.length > 0) {
            sections.push(parts.join('\n\n'));
          }
        } else if (el.title?.trim()) {
          sections.push(`## ${el.title.trim()}`);
        }
        break;
      }

      default:
        break;
    }
  }

  return `${sections.join('\n\n')}\n`;
}

export function downloadMarkdownFile(state: BoardState): void {
  const md = exportBoardToMarkdown(state);
  const filename = `${sanitizeFilename(state.title)}.md`;
  const copyFallback = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(md).catch(() => {});
    }
  };

  if (typeof document === 'undefined') {
    copyFallback();
    return;
  }

  const sandboxed = isSandboxedContext();
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const triggered = triggerBlobDownload(blob, filename);
  if (!triggered || sandboxed) {
    copyFallback();
  }
}

// ---------- High-DPI Offscreen PNG Snapshot ----------

const FORMULA_SYMBOL_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\epsilon\b/g, 'ε'],
  [/\\varepsilon\b/g, 'ε'],
  [/\\theta\b/g, 'θ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\sigma\b/g, 'σ'],
  [/\\phi\b/g, 'φ'],
  [/\\omega\b/g, 'ω'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\Omega\b/g, 'Ω'],
  [/\\nabla\b/g, '∇'],
  [/\\partial\b/g, '∂'],
  [/\\infty\b/g, '∞'],
  [/\\sum\b/g, '∑'],
  [/\\prod\b/g, '∏'],
  [/\\int\b/g, '∫'],
  [/\\approx\b/g, '≈'],
  [/\\neq\b/g, '≠'],
  [/\\leq?\b/g, '≤'],
  [/\\geq?\b/g, '≥'],
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\pm\b/g, '±'],
  [/\\to\b|\\rightarrow\b/g, '→'],
  [/\\leftarrow\b/g, '←'],
  [/\\Rightarrow\b|\\implies\b/g, '⇒'],
  [/\\in\b/g, '∈'],
  [/\\forall\b/g, '∀'],
  [/\\exists\b/g, '∃'],
  [/\\sqrt\{([^}]+)\}/g, '√($1)'],
  [/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)'],
  [/\\text\{([^}]*)\}/g, '$1'],
  [/\\mathrm\{([^}]*)\}/g, '$1'],
  [/\\mathbf\{([^}]*)\}/g, '$1'],
  [/\\mathbb\{([^}]*)\}/g, '$1'],
  [/\\left|\\right/g, ''],
];

function formatFormulaForCanvas(tex: string): string {
  let s = tex
    .trim()
    .replace(/^\$\$|\$\$$/g, '')
    .replace(/^\$|\$$/g, '')
    .trim();
  for (const [pattern, rep] of FORMULA_SYMBOL_REPLACEMENTS) {
    s = s.replace(pattern, rep);
  }
  return s.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

function getElementBounds(el: BoardElement): Rect {
  if (el.type === 'text') {
    const estW = Math.max(el.w || 0, Math.min(el.size === 'l' ? 860 : 520, Math.max(120, el.text.length * (el.size === 'l' ? 24 : 11))));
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function setSvgExplicitSize(svgMarkup: string, w: number, h: number): string {
  const pxW = Math.max(1, Math.round(w));
  const pxH = Math.max(1, Math.round(h));
  return svgMarkup.replace(/^<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const cleaned = attrs
      .replace(/\swidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\sheight\s*=\s*["'][^"']*["']/gi, '');
    return `<svg${cleaned} width="${pxW}" height="${pxH}">`;
  });
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.split('\n');
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const candidate = current + ch;
      if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch === ' ' ? '' : ch;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines?: number
): number {
  const lines = wrapTextLines(ctx, text, maxWidth);
  const limit = maxLines !== undefined ? Math.min(lines.length, maxLines) : lines.length;
  for (let i = 0; i < limit; i++) {
    let line = lines[i];
    if (i === limit - 1 && lines.length > limit && line.length > 2) {
      line = `${line.slice(0, -1)}…`;
    }
    ctx.fillText(line, x, y + i * lineHeight);
  }
  return y + limit * lineHeight;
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

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  size = 8
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - size * Math.cos(angle - Math.PI / 6), toY - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(toX - size * Math.cos(angle + Math.PI / 6), toY - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

function stripMarkdownDecorators(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, inner: string) => formatFormulaForCanvas(inner))
    .replace(/\$([^$\n]+)\$/g, (_m, inner: string) => formatFormulaForCanvas(inner));
}

export async function exportBoardToPng(state: BoardState, apiBase = ''): Promise<boolean> {
  if (typeof document === 'undefined') return false;

  const elements = state.order
    .map((id) => state.elements[id])
    .filter((el): el is BoardElement => Boolean(el))
    .sort((a, b) => a.z - b.z);

  const boundsList = elements
    .filter((el) => el.type !== 'connector')
    .map((el) => getElementBounds(el));

  let minX = state.stageRect?.x ?? 0;
  let minY = state.stageRect?.y ?? 0;
  let maxX = minX + (state.stageRect?.w ?? 1440);
  let maxY = minY + (state.stageRect?.h ?? 900);

  if (boundsList.length > 0) {
    minX = Math.min(...boundsList.map((b) => b.x));
    minY = Math.min(...boundsList.map((b) => b.y));
    maxX = Math.max(...boundsList.map((b) => b.x + b.w));
    maxY = Math.max(...boundsList.map((b) => b.y + b.h));
  }

  const PAD = 48;
  const contentW = Math.max(320, Math.ceil(maxX - minX + PAD * 2));
  const contentH = Math.max(240, Math.ceil(maxY - minY + PAD * 2));

  const maxDim = 8192;
  const scale = Math.min(2, maxDim / Math.max(contentW, contentH));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(contentW * scale));
  canvas.height = Math.max(1, Math.round(contentH * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // White studio background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(PAD - minX, PAD - minY);

  const fontSans = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
  const fontDisplay = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif';
  const fontMono = '"SF Mono", ui-monospace, Menlo, monospace';
  const fontMath = '"STIX Two Math", Georgia, "Times New Roman", serif';
  const normalizedApiBase = apiBase.replace(/\/+$/, '');

  for (const el of elements) {
    ctx.save();
    ctx.globalAlpha = el.opacity ?? 1;

    switch (el.type) {
      case 'raster': {
        const tmp = document.createElement('canvas');
        renderRasterLayerToCanvas(tmp, el);
        ctx.drawImage(tmp, el.x, el.y, el.w, el.h);
        break;
      }

      case 'frame': {
        const isDoc = el.kind === 'doc';
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 24);
        ctx.fillStyle = isDoc ? '#FFFFFF' : 'rgba(248, 249, 252, 0.84)';
        ctx.fill();
        ctx.strokeStyle = isDoc ? 'rgba(33, 34, 38, 0.08)' : 'rgba(33, 34, 38, 0.065)';
        ctx.lineWidth = 1;
        ctx.stroke();

        if (isDoc) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, el.w, el.h, 24);
          ctx.clip();

          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(el.x, el.y, el.w, 46);
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
          ctx.beginPath();
          ctx.moveTo(el.x, el.y + 46);
          ctx.lineTo(el.x + el.w, el.y + 46);
          ctx.stroke();

          ctx.fillStyle = '#0F1115';
          ctx.font = `600 15px ${fontDisplay}`;
          ctx.textBaseline = 'middle';
          ctx.fillText(el.title || '文档', el.x + 20, el.y + 23, el.w - 40);

          if (el.markdown) {
            ctx.fillStyle = '#242933';
            ctx.font = `400 13.5px ${fontSans}`;
            ctx.textBaseline = 'top';
            const cleanBody = stripMarkdownDecorators(el.markdown);
            const maxLines = Math.max(1, Math.floor((el.h - 76) / 22));
            drawWrappedText(ctx, cleanBody, el.x + 20, el.y + 62, el.w - 40, 22, maxLines);
          }
          ctx.restore();
        } else if (el.title) {
          ctx.fillStyle = '#45474D';
          ctx.font = `600 11.5px ${fontSans}`;
          ctx.textBaseline = 'top';
          ctx.fillText(el.title, el.x + 16, el.y + 13, el.w - 32);
        }
        break;
      }

      case 'box':
      case 'ellipse': {
        const token = resolveColor(el.color, 'ink');
        const isSolid = el.fillStyle === 'solid';
        const isNone = el.fillStyle === 'none';
        const radius = el.type === 'ellipse' ? Math.min(el.w, el.h) / 2 : el.radius ?? 16;

        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, radius);
        if (!isNone) {
          ctx.fillStyle = isSolid ? token.hex : token.softBg;
          ctx.fill();
        }
        ctx.strokeStyle = isSolid
          ? 'rgba(255, 255, 255, 0.08)'
          : isNone
          ? 'rgba(33, 34, 38, 0.16)'
          : token.border;
        ctx.lineWidth = el.strokeWidth || 1;
        ctx.stroke();

        ctx.fillStyle = isSolid ? '#FFFFFF' : '#121317';
        ctx.font = `500 15px ${fontSans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(el.label, el.x + el.w / 2, el.y + el.h / 2, el.w - 28);
        break;
      }

      case 'card': {
        const token = resolveColor(el.color, 'slate');
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 20);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.075)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        ctx.fillStyle = '#F8F9FC';
        ctx.fillRect(el.x, el.y, el.w, 42);
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
        ctx.beginPath();
        ctx.moveTo(el.x, el.y + 42);
        ctx.lineTo(el.x + el.w, el.y + 42);
        ctx.stroke();

        ctx.fillStyle = '#0F1115';
        ctx.font = `600 15px ${fontDisplay}`;
        ctx.textBaseline = 'middle';
        ctx.fillText(el.title, el.x + 18, el.y + 21, el.w - 48);

        if (token.name !== 'ink' && token.name !== 'slate') {
          ctx.fillStyle = token.hex;
          ctx.beginPath();
          ctx.arc(el.x + el.w - 20, el.y + 21, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }

        if (el.body) {
          ctx.fillStyle = '#373C46';
          ctx.font = `400 13.5px ${fontSans}`;
          ctx.textBaseline = 'top';
          const cleanBody = stripMarkdownDecorators(el.body);
          const maxLines = Math.max(1, Math.floor((el.h - 62) / 21));
          drawWrappedText(ctx, cleanBody, el.x + 18, el.y + 54, el.w - 36, 21, maxLines);
        }
        ctx.restore();
        break;
      }

      case 'step': {
        const token = resolveColor(el.color, 'ink');
        const isNeutral = token.name === 'ink' || token.name === 'slate';
        const stripeColor = isNeutral ? '#3279F9' : token.hex;
        const badgeBg =
          token.name === 'ink'
            ? '#121317'
            : token.name === 'blue'
            ? '#3279F9'
            : token.name === 'slate'
            ? '#EFF2F7'
            : token.softBg;
        const badgeColor =
          token.name === 'ink' || token.name === 'blue'
            ? '#FFFFFF'
            : token.name === 'slate'
            ? '#121317'
            : token.text;

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 14);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = 'rgba(18, 19, 23, 0.07)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        ctx.fillStyle = stripeColor;
        ctx.fillRect(el.x, el.y, 3, el.h);

        // Step index badge
        ctx.font = `600 12px ${fontMono}`;
        const labelText = el.indexLabel || '01';
        const badgeW = Math.max(30, ctx.measureText(labelText).width + 18);
        ctx.beginPath();
        ctx.roundRect(el.x + 18, el.y + 14, badgeW, 22, 999);
        ctx.fillStyle = badgeBg;
        ctx.fill();

        ctx.fillStyle = badgeColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, el.x + 18 + badgeW / 2, el.y + 25);

        ctx.fillStyle = '#0F1115';
        ctx.font = `600 16px ${fontDisplay}`;
        ctx.textAlign = 'left';
        ctx.fillText(el.title, el.x + 26 + badgeW, el.y + 25, el.w - badgeW - 44);

        if (el.body) {
          ctx.fillStyle = '#373C46';
          ctx.font = `400 14px ${fontSans}`;
          ctx.textBaseline = 'top';
          const cleanBody = stripMarkdownDecorators(el.body);
          const maxLines = Math.max(1, Math.floor((el.h - 56) / 21));
          drawWrappedText(ctx, cleanBody, el.x + 18, el.y + 46, el.w - 36, 21, maxLines);
        }
        ctx.restore();
        break;
      }

      case 'formula': {
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 18);
        ctx.fillStyle = '#F8F9FC';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.065)';
        ctx.lineWidth = 1;
        ctx.stroke();

        const readable = formatFormulaForCanvas(el.tex);
        const hasCaption = Boolean(el.caption?.trim());
        ctx.fillStyle = '#121317';
        ctx.font = `italic 600 18px ${fontMath}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const eqY = hasCaption ? el.y + el.h * 0.38 : el.y + el.h / 2;
        ctx.fillText(readable, el.x + el.w / 2, eqY, el.w - 40);

        if (el.caption?.trim()) {
          ctx.fillStyle = '#4B505C';
          ctx.font = `400 13px ${fontSans}`;
          ctx.fillText(el.caption.trim(), el.x + el.w / 2, el.y + el.h * 0.74, el.w - 40);
        }
        break;
      }

      case 'svg': {
        const token = resolveColor(el.color, 'slate');
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 22);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.075)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        let headerH = 0;
        if (el.title) {
          headerH = 40;
          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(el.x, el.y, el.w, headerH);
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
          ctx.beginPath();
          ctx.moveTo(el.x, el.y + headerH);
          ctx.lineTo(el.x + el.w, el.y + headerH);
          ctx.stroke();

          ctx.fillStyle = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
          ctx.beginPath();
          ctx.arc(el.x + 19, el.y + 20, 3, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#242933';
          ctx.font = `600 13.5px ${fontSans}`;
          ctx.textBaseline = 'middle';
          ctx.fillText(el.title, el.x + 29, el.y + 20, el.w - 46);
        }

        const plotW = Math.max(88, el.w - 24);
        const plotH = Math.max(64, el.h - headerH - 20);
        const sanitized = sanitizeSvgMarkup(el.markup, plotW, plotH);
        if (sanitized) {
          const sizedSvg = setSvgExplicitSize(sanitized, plotW, plotH);
          const svgBlob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
          const svgUrl = URL.createObjectURL(svgBlob);
          try {
            const svgImg = await loadImage(svgUrl);
            ctx.drawImage(svgImg, el.x + 12, el.y + headerH + 10, plotW, plotH);
          } catch {
            // Skip failed SVG rasterization without aborting export
          } finally {
            URL.revokeObjectURL(svgUrl);
          }
        }
        ctx.restore();
        break;
      }

      case 'image': {
        const src =
          el.dataUrl ||
          (el.blobHash ? `${normalizedApiBase}/api/blobs/${state.id}/${el.blobHash}` : '');

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, 14);
        ctx.fillStyle = '#F8F9FC';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.085)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        let drewImage = false;
        if (src) {
          try {
            const img = await loadImage(src);
            const iw = img.naturalWidth || el.naturalW || el.w;
            const ih = img.naturalHeight || el.naturalH || el.h;
            const scaleCover = Math.max(el.w / Math.max(1, iw), el.h / Math.max(1, ih));
            const drawW = iw * scaleCover;
            const drawH = ih * scaleCover;
            const dx = el.x + (el.w - drawW) / 2;
            const dy = el.y + (el.h - drawH) * 0.2;
            ctx.drawImage(img, dx, dy, drawW, drawH);
            drewImage = true;
          } catch {
            // Fallback placeholder below
          }
        }

        if (!drewImage) {
          ctx.fillStyle = '#717580';
          ctx.font = `500 12.5px ${fontSans}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(el.caption || '图片', el.x + el.w / 2, el.y + el.h / 2, el.w - 24);
        }

        if (el.caption) {
          ctx.font = `500 12px ${fontSans}`;
          const capW = Math.min(el.w - 20, ctx.measureText(el.caption).width + 20);
          ctx.beginPath();
          ctx.roundRect(el.x + 10, el.y + el.h - 34, capW, 24, 8);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
          ctx.stroke();

          ctx.fillStyle = '#121317';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(el.caption, el.x + 20, el.y + el.h - 22, capW - 20);
        }
        ctx.restore();
        break;
      }

      case 'text': {
        const token = resolveColor(el.color, 'ink');
        const isPlain = el.variant === 'plain';
        const isPill = el.variant === 'pill';
        const isMargin = el.variant === 'margin';
        const bounds = getElementBounds(el);

        if (isMargin) {
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, bounds.w, bounds.h, [0, 12, 12, 0]);
          ctx.fillStyle = token.name === 'ink' || token.name === 'slate' ? '#F6F8FB' : token.softBg;
          ctx.fill();
          ctx.fillStyle = token.name === 'ink' ? '#3279F9' : token.hex;
          ctx.fillRect(el.x, el.y, 3, bounds.h);
        } else if (isPill) {
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, bounds.w, Math.max(30, bounds.h), 999);
          ctx.fillStyle = token.name === 'ink' ? '#121317' : token.softBg;
          ctx.fill();
          if (token.name !== 'ink') {
            ctx.strokeStyle = token.border;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        } else if (!isPlain) {
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, bounds.w, bounds.h, 14);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.08)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        const fontSize = el.size === 'l' ? 34 : el.size === 's' ? 15 : isMargin ? 14 : isPill ? 13 : 15.5;
        const fontWeight = el.size === 'l' ? 700 : isPill ? 500 : 400;
        ctx.font = `${fontWeight} ${fontSize}px ${el.size === 'l' ? fontDisplay : fontSans}`;
        ctx.fillStyle = isMargin
          ? token.name === 'ink' || token.name === 'slate'
            ? '#373C46'
            : token.text
          : isPlain
          ? token.name === 'slate'
            ? '#525763'
            : token.name === 'ink'
            ? '#0F1115'
            : token.text
          : isPill
          ? token.name === 'ink'
            ? '#FFFFFF'
            : token.text
          : '#0F1115';
        ctx.textBaseline = 'top';
        const padX = isPlain ? 4 : isPill ? 14 : 15;
        const padY = isPlain ? 2 : isPill ? 7 : 11;
        drawWrappedText(ctx, stripMarkdownDecorators(el.text), el.x + padX, el.y + padY, bounds.w - padX * 2, fontSize * 1.45);
        break;
      }

      case 'path': {
        ctx.strokeStyle = resolveColor(el.color, 'ink').hex;
        ctx.lineWidth = el.strokeWidth || 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.translate(el.x, el.y);
        strokeSmoothPath(ctx, el.points);
        break;
      }

      case 'connector': {
        const fromEl = state.elements[el.fromId];
        const toEl = state.elements[el.toId];
        if (!fromEl || !toEl) break;
        const fb = getElementBounds(fromEl);
        const tb = getElementBounds(toEl);
        const fx = fb.x + fb.w / 2;
        const fy = fb.y + fb.h / 2;
        const tx = tb.x + tb.w / 2;
        const ty = tb.y + tb.h / 2;
        const token = resolveColor(el.color, 'slate');

        ctx.strokeStyle = token.hex;
        ctx.fillStyle = token.hex;
        ctx.lineWidth = 1.8;
        if (el.lineStyle === 'dash') {
          ctx.setLineDash([6, 5]);
        }
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        drawArrowHead(ctx, fx, fy, tx, ty, 8);
        if (el.bidirectional) {
          drawArrowHead(ctx, tx, ty, fx, fy, 8);
        }
        if (el.label) {
          const mx = (fx + tx) / 2;
          const my = (fy + ty) / 2;
          ctx.font = `500 12px ${fontSans}`;
          const lw = ctx.measureText(el.label).width + 14;
          ctx.beginPath();
          ctx.roundRect(mx - lw / 2, my - 11, lw, 22, 999);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.10)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#45474D';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(el.label, mx, my);
        }
        break;
      }

      case 'annotation': {
        const token = resolveColor(el.color, 'red');
        ctx.strokeStyle = token.hex;
        ctx.lineWidth = 2.5;
        if (el.kind === 'circle') {
          ctx.beginPath();
          ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (el.kind === 'underline') {
          ctx.beginPath();
          ctx.moveTo(el.x, el.y + el.h);
          ctx.lineTo(el.x + el.w, el.y + el.h);
          ctx.stroke();
        } else if (el.kind === 'highlight') {
          ctx.fillStyle = token.softBg;
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, el.w, el.h, 8);
          ctx.fill();
        }
        break;
      }
    }

    ctx.restore();
  }

  ctx.restore();

  return await new Promise<boolean>((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(false);
          return;
        }
        const ok = triggerBlobDownload(blob, `${sanitizeFilename(state.title)}.png`);
        resolve(ok);
      }, 'image/png');
    } catch {
      resolve(false);
    }
  });
}
