import {
  evaluateMathExpr,
  resolveColor,
  type BoardElement,
  type BoardState,
  type HistoryCard,
  type PlotWidgetSpec,
  type Point,
  type Rect,
  type SyncSpaceProjectFile,
  type TableWidgetSpec,
  type WidgetElement,
  type WidgetInteractiveState,
} from '@syncspace/protocol';
import { renderRasterLayerToCanvas } from './raster-renderer';
import { sanitizeSvgMarkup } from './svg-sanitize';

function getWidgetTableRows(
  spec: TableWidgetSpec,
  state: WidgetInteractiveState
): Array<Record<string, string | number | boolean>> {
  const q = (state.filterQuery ?? '').trim().toLowerCase();
  const filtered = q
    ? spec.rows.filter((row) =>
        spec.columns.some((col) =>
          String(row[col.key] ?? '')
            .toLowerCase()
            .includes(q)
        )
      )
    : [...spec.rows];

  const sortKey = state.sortKey ?? spec.defaultSortKey;
  if (!sortKey) return filtered;
  const col = spec.columns.find((c) => c.key === sortKey);
  const dir = (state.sortDir ?? spec.defaultSortDir) === 'desc' ? -1 : 1;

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
}

function sampleWidgetPlot(
  spec: PlotWidgetSpec,
  state: WidgetInteractiveState
): {
  params: Record<string, number>;
  series: Array<{ label: string; color: string; dashed: boolean; pts: Array<{ x: number; y: number } | null> }>;
  yMin: number;
  yMax: number;
} {
  const params: Record<string, number> = {};
  for (const p of spec.params) {
    params[p.name] = state.params?.[p.name] ?? p.defaultValue;
  }
  const palette = ['#3279F9', '#188038', '#D93025', '#8448B5', '#C95A08', '#0B7B9E'];
  const [xMin, xMax] = spec.xRange;
  const xSpan = Math.abs(xMax - xMin) < 1e-9 ? 1 : xMax - xMin;
  const SAMPLES = 90;
  let autoMinY = Infinity;
  let autoMaxY = -Infinity;

  const series = spec.curves.map((c, idx) => {
    const color = c.color?.startsWith('#') ? c.color : resolveColor(c.color, 'blue').hex || palette[idx % palette.length];
    const pts: Array<{ x: number; y: number } | null> = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const x = xMin + (xSpan * i) / SAMPLES;
      const y = evaluateMathExpr(c.expr, { x, ...params });
      if (!Number.isFinite(y) || Math.abs(y) > 1e6) {
        pts.push(null);
      } else {
        if (y < autoMinY) autoMinY = y;
        if (y > autoMaxY) autoMaxY = y;
        pts.push({ x, y });
      }
    }
    return {
      label: c.label || `f${idx + 1}`,
      color: c.color ? color : palette[idx % palette.length],
      dashed: Boolean(c.dashed),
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

  return { params, series, yMin, yMax };
}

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
  const title = (state.title || 'SyncSpace 讲义').trim();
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

      case 'widget': {
        const wTitle = el.title?.trim() || '交互组件';
        if (el.spec.kind === 'plot') {
          const lines: string[] = [`### ${wTitle}`];
          const params = el.spec.params
            .map((p) => `${p.label || p.name}=${el.state.params?.[p.name] ?? p.defaultValue}`)
            .join(', ');
          if (params) lines.push(`- 参数：${params}`);
          for (const c of el.spec.curves) {
            lines.push(`- 曲线 \`${c.label || 'y'}\`: \`${c.expr}\``);
          }
          if (el.spec.caption) lines.push(`*${el.spec.caption}*`);
          sections.push(lines.join('\n\n'));
        } else if (el.spec.kind === 'table') {
          const tblSpec = el.spec;
          const rows = getWidgetTableRows(tblSpec, el.state);
          const header = `| ${tblSpec.columns.map((c) => c.label).join(' | ')} |`;
          const sep = `| ${tblSpec.columns.map((c) => (c.align === 'right' || c.numeric ? '---:' : c.align === 'center' ? ':---:' : ':---')).join(' | ')} |`;
          const bodyRows = rows.map(
            (r) => `| ${tblSpec.columns.map((c) => String(r[c.key] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
          );
          const parts = [`### ${wTitle}`, [header, sep, ...bodyRows].join('\n')];
          if (tblSpec.caption) parts.push(`*${tblSpec.caption}*`);
          sections.push(parts.join('\n\n'));
        } else if (el.spec.kind === 'stepper') {
          const activeIdx = Math.max(0, Math.min(el.spec.steps.length - 1, el.state.stepIndex ?? 0));
          const stepLines = el.spec.steps.map((s, idx) => {
            const prefix = idx === activeIdx ? '**[当前]** ' : '';
            const num = s.label || String(idx + 1).padStart(2, '0');
            const hl = s.highlights?.length
              ? ` (${s.highlights.map((h) => `${h.key}=${h.value}`).join(', ')})`
              : '';
            const fml = s.formula ? ` — $${s.formula}$` : '';
            return `${idx + 1}. ${prefix}\`${num}\` **${s.title}**：${s.body}${fml}${hl}`;
          });
          sections.push(`### ${wTitle}\n\n${stepLines.join('\n')}`);
        }
        break;
      }

      case 'frame': {
        if (el.kind === 'doc' || el.kind === 'reply') {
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

function positionNestedSvg(svgMarkup: string, x: number, y: number, w: number, h: number): string {
  const pxX = Math.round(x * 100) / 100;
  const pxY = Math.round(y * 100) / 100;
  const pxW = Math.max(1, Math.round(w));
  const pxH = Math.max(1, Math.round(h));
  return svgMarkup.replace(/^<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const cleaned = attrs
      .replace(/\sx\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\sy\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\swidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\sheight\s*=\s*["'][^"']*["']/gi, '');
    return `<svg${cleaned} x="${pxX}" y="${pxY}" width="${pxW}" height="${pxH}">`;
  });
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function estimateTextPx(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    units += code > 0x2e7f ? 1.02 : 0.56;
  }
  return units * fontSize;
}

function wrapSvgTextLines(text: string, maxWidth: number, fontSize: number, maxLines?: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const candidate = current + ch;
      if (estimateTextPx(candidate, fontSize) > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch === ' ' ? '' : ch;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  if (maxLines !== undefined && lines.length > maxLines) {
    const sliced = lines.slice(0, maxLines);
    const last = sliced[maxLines - 1];
    if (last.length > 2) {
      sliced[maxLines - 1] = `${last.slice(0, -1)}…`;
    }
    return sliced;
  }
  return lines;
}

function renderSvgWrappedText(
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontSize: number,
  lineHeight: number,
  fill: string,
  opts?: { fontWeight?: number; fontFamily?: string; maxLines?: number; textAnchor?: 'start' | 'middle' }
): string {
  const lines = wrapSvgTextLines(text, maxWidth, fontSize, opts?.maxLines);
  if (lines.length === 0) return '';
  const weight = opts?.fontWeight ?? 400;
  const family = opts?.fontFamily ?? '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
  const anchor = opts?.textAnchor ?? 'start';
  const tspans = lines
    .map((line, i) => `<tspan x="${x}" y="${y + i * lineHeight}">${escapeXml(line || ' ')}</tspan>`)
    .join('');
  return `<text font-family="${escapeXml(family)}" font-size="${fontSize}" font-weight="${weight}" fill="${escapeXml(fill)}" text-anchor="${anchor}" dominant-baseline="hanging">${tspans}</text>`;
}

function computeBoardExportBounds(state: BoardState): {
  elements: BoardElement[];
  minX: number;
  minY: number;
  contentW: number;
  contentH: number;
  pad: number;
} {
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

  const pad = 48;
  const contentW = Math.max(320, Math.ceil(maxX - minX + pad * 2));
  const contentH = Math.max(240, Math.ceil(maxY - minY + pad * 2));
  return { elements, minX, minY, contentW, contentH, pad };
}

async function fetchAsDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  if (typeof fetch === 'undefined' || typeof FileReader === 'undefined') return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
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

async function renderBoardElementsToCanvas(
  ctx: CanvasRenderingContext2D,
  state: BoardState,
  elements: BoardElement[],
  apiBase = ''
): Promise<void> {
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
        const isReply = el.kind === 'reply';
        const isSheet = isDoc || isReply;
        ctx.beginPath();
        ctx.roundRect(el.x, el.y, el.w, el.h, isReply ? 20 : 24);
        ctx.fillStyle = isSheet ? '#FFFFFF' : 'rgba(248, 249, 252, 0.84)';
        ctx.fill();
        ctx.strokeStyle = isDoc ? 'rgba(33, 34, 38, 0.08)' : 'rgba(33, 34, 38, 0.065)';
        ctx.lineWidth = 1;
        ctx.stroke();

        if (isSheet) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(el.x, el.y, el.w, el.h, isReply ? 20 : 24);
          ctx.clip();

          const hasTitle = Boolean(el.title?.trim());
          let bodyTopOffset = 20;

          if (isDoc) {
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
            bodyTopOffset = 62;
          } else if (hasTitle) {
            ctx.fillStyle = '#0F1115';
            ctx.font = `600 16px ${fontDisplay}`;
            ctx.textBaseline = 'top';
            ctx.fillText(el.title, el.x + 24, el.y + 18, el.w - 48);
            bodyTopOffset = 48;
          }

          if (el.markdown) {
            ctx.fillStyle = '#242933';
            ctx.font = `400 ${isReply ? 14 : 13.5}px ${fontSans}`;
            ctx.textBaseline = 'top';
            const cleanBody = stripMarkdownDecorators(el.markdown);
            const padX = isReply ? 24 : 20;
            const maxLines = Math.max(1, Math.floor((el.h - bodyTopOffset - 14) / 22));
            drawWrappedText(ctx, cleanBody, el.x + padX, el.y + bodyTopOffset, el.w - padX * 2, 22, maxLines);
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

      case 'widget': {
        const wEl = el as WidgetElement;
        const token = resolveColor(wEl.color, 'blue');
        const kindBadge =
          wEl.widgetKind === 'plot' ? '参数曲线' : wEl.widgetKind === 'table' ? '数据表' : '步进推演';

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(wEl.x, wEl.y, wEl.w, wEl.h, 20);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.08)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        // Header bar
        ctx.fillStyle = '#F8F9FC';
        ctx.fillRect(wEl.x, wEl.y, wEl.w, 40);
        ctx.strokeStyle = 'rgba(33, 34, 38, 0.055)';
        ctx.beginPath();
        ctx.moveTo(wEl.x, wEl.y + 40);
        ctx.lineTo(wEl.x + wEl.w, wEl.y + 40);
        ctx.stroke();

        ctx.fillStyle = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
        ctx.beginPath();
        ctx.arc(wEl.x + 19, wEl.y + 20, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#242933';
        ctx.font = `600 13.5px ${fontSans}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(wEl.title, wEl.x + 29, wEl.y + 20, wEl.w - 110);

        ctx.font = `600 10.5px ${fontSans}`;
        const badgeW = Math.max(48, ctx.measureText(kindBadge).width + 14);
        ctx.beginPath();
        ctx.roundRect(wEl.x + wEl.w - badgeW - 14, wEl.y + 10, badgeW, 20, 999);
        ctx.fillStyle = '#F3F7FF';
        ctx.fill();
        ctx.fillStyle = '#1A5FD1';
        ctx.textAlign = 'center';
        ctx.fillText(kindBadge, wEl.x + wEl.w - badgeW / 2 - 14, wEl.y + 20);

        const bodyX = wEl.x + 14;
        const bodyY = wEl.y + 50;
        const bodyW = Math.max(80, wEl.w - 28);
        const bodyH = Math.max(60, wEl.h - 62);

        if (wEl.spec.kind === 'plot') {
          const { params, series, yMin, yMax } = sampleWidgetPlot(wEl.spec, wEl.state);
          const paramH = wEl.spec.params.length > 0 ? 34 : 0;
          const plotH = Math.max(60, bodyH - paramH - 8);
          ctx.beginPath();
          ctx.roundRect(bodyX, bodyY, bodyW, plotH, 10);
          ctx.fillStyle = '#F8F9FC';
          ctx.fill();
          ctx.strokeStyle = 'rgba(33, 34, 38, 0.06)';
          ctx.stroke();

          const [xMin, xMax] = wEl.spec.xRange;
          const xSpan = Math.abs(xMax - xMin) < 1e-9 ? 1 : xMax - xMin;
          const toX = (x: number) => bodyX + 12 + ((x - xMin) / xSpan) * (bodyW - 24);
          const toY = (y: number) => bodyY + plotH - 12 - ((y - yMin) / (yMax - yMin)) * (plotH - 24);

          ctx.save();
          ctx.beginPath();
          ctx.roundRect(bodyX, bodyY, bodyW, plotH, 10);
          ctx.clip();
          for (const s of series) {
            ctx.strokeStyle = s.color;
            ctx.lineWidth = 2;
            ctx.setLineDash(s.dashed ? [6, 4] : []);
            ctx.beginPath();
            let started = false;
            for (const pt of s.pts) {
              if (!pt) {
                started = false;
                continue;
              }
              const cx = toX(pt.x);
              const cy = toY(pt.y);
              if (!started) {
                ctx.moveTo(cx, cy);
                started = true;
              } else {
                ctx.lineTo(cx, cy);
              }
            }
            ctx.stroke();
          }
          ctx.setLineDash([]);
          ctx.restore();

          if (paramH > 0) {
            const pText = wEl.spec.params
              .map((p) => `${p.label || p.name}: ${params[p.name]}`)
              .join('  ·  ');
            ctx.fillStyle = '#45474D';
            ctx.font = `500 11.5px ${fontMono}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(pText, bodyX + 4, bodyY + plotH + 18, bodyW - 8);
          }
        } else if (wEl.spec.kind === 'table') {
          const rows = getWidgetTableRows(wEl.spec, wEl.state);
          const cols = wEl.spec.columns;
          const colW = bodyW / Math.max(1, cols.length);
          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(bodyX, bodyY, bodyW, 28);
          ctx.font = `600 11.5px ${fontSans}`;
          ctx.fillStyle = '#242933';
          ctx.textBaseline = 'middle';
          cols.forEach((c, idx) => {
            ctx.textAlign = c.align === 'right' || c.numeric ? 'right' : 'left';
            const tx = c.align === 'right' || c.numeric ? bodyX + (idx + 1) * colW - 8 : bodyX + idx * colW + 8;
            ctx.fillText(c.label, tx, bodyY + 14, colW - 14);
          });
          const maxRows = Math.max(1, Math.floor((bodyH - 30) / 26));
          rows.slice(0, maxRows).forEach((row, rIdx) => {
            const ry = bodyY + 28 + rIdx * 26;
            ctx.strokeStyle = 'rgba(33, 34, 38, 0.05)';
            ctx.beginPath();
            ctx.moveTo(bodyX, ry);
            ctx.lineTo(bodyX + bodyW, ry);
            ctx.stroke();
            ctx.font = `400 11.5px ${fontSans}`;
            ctx.fillStyle = '#242933';
            cols.forEach((c, cIdx) => {
              ctx.textAlign = c.align === 'right' || c.numeric ? 'right' : 'left';
              const tx =
                c.align === 'right' || c.numeric ? bodyX + (cIdx + 1) * colW - 8 : bodyX + cIdx * colW + 8;
              ctx.fillText(String(row[c.key] ?? ''), tx, ry + 13, colW - 14);
            });
          });
        } else if (wEl.spec.kind === 'stepper') {
          const activeIdx = Math.max(0, Math.min(wEl.spec.steps.length - 1, wEl.state.stepIndex ?? 0));
          const stage = wEl.spec.steps[activeIdx];
          if (stage) {
            ctx.fillStyle = '#3279F9';
            ctx.font = `600 11.5px ${fontMono}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const stepTag = `Step ${stage.label || activeIdx + 1} / ${wEl.spec.steps.length}`;
            ctx.fillText(stepTag, bodyX, bodyY);

            ctx.fillStyle = '#0F1115';
            ctx.font = `600 14.5px ${fontDisplay}`;
            ctx.fillText(stage.title, bodyX, bodyY + 20, bodyW);

            ctx.fillStyle = '#242933';
            ctx.font = `400 13px ${fontSans}`;
            const nextY = drawWrappedText(ctx, stage.body, bodyX, bodyY + 46, bodyW, 20, Math.max(2, Math.floor((bodyH - 76) / 20)));
            if (stage.formula) {
              ctx.fillStyle = '#121317';
              ctx.font = `italic 600 14px ${fontMath}`;
              ctx.fillText(formatFormulaForCanvas(stage.formula), bodyX, Math.min(bodyY + bodyH - 22, nextY + 8), bodyW);
            }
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
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.085)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        const isSvgThumb = Boolean(el.sourceUrl && /\.svg(?:\.png)?(?:\?|$)/i.test(el.sourceUrl));
        const isCutoutFormat = isSvgThumb || Boolean(el.blobHash && /\.(?:png|webp)$/i.test(el.blobHash));
        const captionBarH = el.caption ? 30 : 0;
        const imgBoxH = Math.max(48, el.h - captionBarH);
        const boxRatio = el.w / imgBoxH;

        let loadedImg: HTMLImageElement | null = null;
        if (src) {
          try {
            loadedImg = await loadImage(src);
          } catch {
            loadedImg = null;
          }
        }

        const iw = loadedImg?.naturalWidth || el.naturalW || 0;
        const ih = loadedImg?.naturalHeight || el.naturalH || 0;
        const natRatio = iw > 0 && ih > 0 ? iw / ih : null;
        const ratioDiff = natRatio ? Math.max(natRatio / boxRatio, boxRatio / natRatio) : 1;
        const useStudioContain =
          Boolean(src) && (isSvgThumb || (isCutoutFormat && ratioDiff > 1.15) || ratioDiff > 1.42);

        if (loadedImg) {
          const drawIw = Math.max(1, iw || el.w);
          const drawIh = Math.max(1, ih || el.h);
          if (useStudioContain) {
            ctx.fillStyle = '#F8F9FC';
            ctx.fillRect(el.x, el.y, el.w, imgBoxH);
            const availW = Math.max(1, el.w - 20);
            const availH = Math.max(1, imgBoxH - 16);
            const scaleContain = Math.min(availW / drawIw, availH / drawIh);
            const drawW = drawIw * scaleContain;
            const drawH = drawIh * scaleContain;
            const dx = el.x + 10 + (availW - drawW) / 2;
            const dy = el.y + 8 + (availH - drawH) / 2;
            ctx.drawImage(loadedImg, dx, dy, drawW, drawH);
          } else {
            const scaleCover = Math.max(el.w / drawIw, el.h / drawIh);
            const drawW = drawIw * scaleCover;
            const drawH = drawIh * scaleCover;
            const dx = el.x + (el.w - drawW) / 2;
            const dy = el.y + (el.h - drawH) * (natRatio && natRatio < 0.9 ? 0.2 : 0.5);
            ctx.drawImage(loadedImg, dx, dy, drawW, drawH);
          }
        } else {
          ctx.fillStyle = '#F8F9FC';
          ctx.fillRect(el.x, el.y, el.w, el.h);
          ctx.fillStyle = el.loadStatus === 'error' ? '#D93025' : '#717580';
          ctx.font = `500 12.5px ${fontSans}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            el.loadStatus === 'error' ? el.loadError || '图片加载失败' : el.caption || '图片',
            el.x + el.w / 2,
            el.y + el.h / 2,
            el.w - 24
          );
        }

        const revealMask = el.masks?.find((m) => m.mode === 'reveal');
        if (revealMask) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(el.x, el.y, el.w, el.h);
          ctx.roundRect(
            el.x + revealMask.x,
            el.y + revealMask.y,
            revealMask.w,
            revealMask.h,
            revealMask.r ?? 12
          );
          ctx.clip('evenodd');
          ctx.fillStyle = 'rgba(15, 23, 42, 0.44)';
          ctx.fillRect(el.x, el.y, el.w, el.h);
          ctx.restore();

          ctx.beginPath();
          ctx.roundRect(
            el.x + revealMask.x,
            el.y + revealMask.y,
            revealMask.w,
            revealMask.h,
            revealMask.r ?? 12
          );
          ctx.strokeStyle = '#0071E3';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        const dimMasks = el.masks?.filter((m) => m.mode === 'dim') ?? [];
        for (const dm of dimMasks) {
          ctx.beginPath();
          ctx.roundRect(el.x + dm.x, el.y + dm.y, dm.w, dm.h, dm.r ?? 10);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.5)';
          ctx.fill();
        }

        if (el.caption) {
          if (useStudioContain) {
            const barY = el.y + el.h - 30;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(el.x, barY, el.w, 30);
            ctx.strokeStyle = 'rgba(33, 34, 38, 0.06)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(el.x, barY);
            ctx.lineTo(el.x + el.w, barY);
            ctx.stroke();

            ctx.fillStyle = '#121317';
            ctx.font = `500 12px ${fontSans}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(el.caption, el.x + 10, barY + 15, el.w - 20);
          } else {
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
}

export async function exportBoardToPng(state: BoardState, apiBase = ''): Promise<boolean> {
  if (typeof document === 'undefined') return false;

  const { elements, minX, minY, contentW, contentH, pad: PAD } = computeBoardExportBounds(state);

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
  await renderBoardElementsToCanvas(ctx, state, elements, apiBase);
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

/**
 * Renders a faithful Canvas2D ROI screenshot (cards, steps, SVG figures, formulas, frames, connectors, images)
 * for multimodal perception (`board_peek` & post-turn visual self-check).
 */
export async function captureBoardRoiHighFidelity(
  state: BoardState,
  rect: Rect,
  apiBase = '',
  maxDim = 768
): Promise<string> {
  if (typeof document === 'undefined') return '';
  const safeW = Math.max(64, rect.w);
  const safeH = Math.max(64, rect.h);
  const scale = Math.min(1, maxDim / Math.max(safeW, safeH));
  const outW = Math.max(64, Math.round(safeW * scale));
  const outH = Math.max(64, Math.round(safeH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-rect.x, -rect.y);

  const elements = state.order
    .map((id) => state.elements[id])
    .filter((el): el is BoardElement => Boolean(el))
    .sort((a, b) => a.z - b.z);

  await renderBoardElementsToCanvas(ctx, state, elements, apiBase);
  ctx.restore();

  const webp = canvas.toDataURL('image/webp', 0.80);
  if (webp && webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/png');
}

// ---------- Standard SVG & .syncspace.json Project Export / Import ----------

function buildSmoothSvgPathD(pts: Point[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[0].x + 0.1} ${pts[0].y + 0.1}`;
  }
  const cmds: string[] = [`M ${pts[0].x} ${pts[0].y}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    cmds.push(`Q ${pts[i].x} ${pts[i].y} ${midX} ${midY}`);
  }
  const last = pts[pts.length - 1];
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(' ');
}

export async function exportBoardToSvg(state: BoardState, apiBase = ''): Promise<string> {
  const { elements, minX, minY, contentW, contentH, pad } = computeBoardExportBounds(state);
  const normalizedApiBase = apiBase.replace(/\/+$/, '');
  const fontSans = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
  const fontDisplay = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif';
  const fontMono = '"SF Mono", ui-monospace, Menlo, monospace';
  const fontMath = '"STIX Two Math", Georgia, "Times New Roman", serif';

  const defs: string[] = [
    `<marker id="syncspace-arrow" markerWidth="10" markerHeight="10" refX="7.5" refY="3.5" orient="auto" markerUnits="strokeWidth"><path d="M 0 0.5 L 8 3.5 L 0 6.5 z" fill="context-stroke"/></marker>`,
  ];
  const body: string[] = [];

  for (const el of elements) {
    const opacity = el.opacity ?? 1;
    const groupAttrs = opacity < 1 ? ` opacity="${opacity}"` : '';

    switch (el.type) {
      case 'raster': {
        if (typeof document !== 'undefined') {
          const tmp = document.createElement('canvas');
          renderRasterLayerToCanvas(tmp, el);
          const dataUrl = tmp.toDataURL('image/png');
          body.push(
            `<g${groupAttrs}><image href="${escapeXml(dataUrl)}" x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" preserveAspectRatio="none"/></g>`
          );
        }
        break;
      }

      case 'frame': {
        const isDoc = el.kind === 'doc';
        const isReply = el.kind === 'reply';
        const isSheet = isDoc || isReply;
        const r = isReply ? 20 : 24;
        const clipId = `clip_frame_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${r}"/></clipPath>`);
        const fill = isSheet ? '#FFFFFF' : 'rgba(248, 249, 252, 0.84)';
        const stroke = isDoc ? 'rgba(33, 34, 38, 0.08)' : 'rgba(33, 34, 38, 0.065)';
        const parts: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`,
        ];

        if (isSheet) {
          const inner: string[] = [];
          const hasTitle = Boolean(el.title?.trim());
          let bodyTopOffset = 20;
          if (isDoc) {
            inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="46" fill="#F8F9FC"/>`);
            inner.push(`<line x1="${el.x}" y1="${el.y + 46}" x2="${el.x + el.w}" y2="${el.y + 46}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`);
            inner.push(
              `<text x="${el.x + 20}" y="${el.y + 23}" font-family="${escapeXml(fontDisplay)}" font-size="15" font-weight="600" fill="#0F1115" dominant-baseline="central">${escapeXml(el.title || '文档')}</text>`
            );
            bodyTopOffset = 62;
          } else if (hasTitle) {
            inner.push(
              `<text x="${el.x + 24}" y="${el.y + 18}" font-family="${escapeXml(fontDisplay)}" font-size="16" font-weight="600" fill="#0F1115" dominant-baseline="hanging">${escapeXml(el.title)}</text>`
            );
            bodyTopOffset = 48;
          }
          if (el.markdown) {
            const padX = isReply ? 24 : 20;
            const fs = isReply ? 14 : 13.5;
            const maxLines = Math.max(1, Math.floor((el.h - bodyTopOffset - 14) / 22));
            inner.push(
              renderSvgWrappedText(
                stripMarkdownDecorators(el.markdown),
                el.x + padX,
                el.y + bodyTopOffset,
                el.w - padX * 2,
                fs,
                22,
                '#242933',
                { fontFamily: fontSans, maxLines }
              )
            );
          }
          parts.push(`<g clip-path="url(#${clipId})">${inner.join('')}</g>`);
        } else if (el.title) {
          parts.push(
            `<text x="${el.x + 16}" y="${el.y + 13}" font-family="${escapeXml(fontSans)}" font-size="11.5" font-weight="600" fill="#45474D" dominant-baseline="hanging">${escapeXml(el.title)}</text>`
          );
        }
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'box':
      case 'ellipse': {
        const token = resolveColor(el.color, 'ink');
        const isSolid = el.fillStyle === 'solid';
        const isNone = el.fillStyle === 'none';
        const radius = el.type === 'ellipse' ? Math.min(el.w, el.h) / 2 : el.radius ?? 16;
        const fill = isNone ? 'none' : isSolid ? token.hex : token.softBg;
        const stroke = isSolid
          ? 'rgba(255, 255, 255, 0.08)'
          : isNone
          ? 'rgba(33, 34, 38, 0.16)'
          : token.border;
        const textColor = isSolid ? '#FFFFFF' : '#121317';
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${el.strokeWidth || 1}"/>` +
            `<text x="${el.x + el.w / 2}" y="${el.y + el.h / 2}" font-family="${escapeXml(fontSans)}" font-size="15" font-weight="500" fill="${textColor}" text-anchor="middle" dominant-baseline="central">${escapeXml(el.label)}</text>` +
            `</g>`
        );
        break;
      }

      case 'card': {
        const token = resolveColor(el.color, 'slate');
        const clipId = `clip_card_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="20"/></clipPath>`);
        const inner: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="42" fill="#F8F9FC"/>`,
          `<line x1="${el.x}" y1="${el.y + 42}" x2="${el.x + el.w}" y2="${el.y + 42}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`,
          `<text x="${el.x + 18}" y="${el.y + 21}" font-family="${escapeXml(fontDisplay)}" font-size="15" font-weight="600" fill="#0F1115" dominant-baseline="central">${escapeXml(el.title)}</text>`,
        ];
        if (token.name !== 'ink' && token.name !== 'slate') {
          inner.push(`<circle cx="${el.x + el.w - 20}" cy="${el.y + 21}" r="3.2" fill="${token.hex}"/>`);
        }
        if (el.body) {
          const maxLines = Math.max(1, Math.floor((el.h - 62) / 21));
          inner.push(
            renderSvgWrappedText(
              stripMarkdownDecorators(el.body),
              el.x + 18,
              el.y + 54,
              el.w - 36,
              13.5,
              21,
              '#373C46',
              { fontFamily: fontSans, maxLines }
            )
          );
        }
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="20" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.075)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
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
        const labelText = el.indexLabel || '01';
        const badgeW = Math.max(30, Math.round(estimateTextPx(labelText, 12) + 18));
        const clipId = `clip_step_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14"/></clipPath>`);
        const inner: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="3" height="${el.h}" fill="${stripeColor}"/>`,
          `<rect x="${el.x + 18}" y="${el.y + 14}" width="${badgeW}" height="22" rx="11" fill="${badgeBg}"/>`,
          `<text x="${el.x + 18 + badgeW / 2}" y="${el.y + 25}" font-family="${escapeXml(fontMono)}" font-size="12" font-weight="600" fill="${badgeColor}" text-anchor="middle" dominant-baseline="central">${escapeXml(labelText)}</text>`,
          `<text x="${el.x + 26 + badgeW}" y="${el.y + 25}" font-family="${escapeXml(fontDisplay)}" font-size="16" font-weight="600" fill="#0F1115" dominant-baseline="central">${escapeXml(el.title)}</text>`,
        ];
        if (el.body) {
          const maxLines = Math.max(1, Math.floor((el.h - 56) / 21));
          inner.push(
            renderSvgWrappedText(
              stripMarkdownDecorators(el.body),
              el.x + 18,
              el.y + 46,
              el.w - 36,
              14,
              21,
              '#373C46',
              { fontFamily: fontSans, maxLines }
            )
          );
        }
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14" fill="#F8FAFC" stroke="rgba(18, 19, 23, 0.07)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'formula': {
        const readable = formatFormulaForCanvas(el.tex);
        const hasCaption = Boolean(el.caption?.trim());
        const eqY = hasCaption ? el.y + el.h * 0.38 : el.y + el.h / 2;
        const parts: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="18" fill="#F8F9FC" stroke="rgba(33, 34, 38, 0.065)" stroke-width="1"/>`,
          `<text x="${el.x + el.w / 2}" y="${eqY}" font-family="${escapeXml(fontMath)}" font-size="18" font-weight="600" font-style="italic" fill="#121317" text-anchor="middle" dominant-baseline="central">${escapeXml(readable)}</text>`,
        ];
        if (el.caption?.trim()) {
          parts.push(
            `<text x="${el.x + el.w / 2}" y="${el.y + el.h * 0.74}" font-family="${escapeXml(fontSans)}" font-size="13" fill="#4B505C" text-anchor="middle" dominant-baseline="central">${escapeXml(el.caption.trim())}</text>`
          );
        }
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'svg': {
        const token = resolveColor(el.color, 'slate');
        const clipId = `clip_svg_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="22"/></clipPath>`);
        const inner: string[] = [];
        let headerH = 0;
        if (el.title) {
          headerH = 40;
          const dotColor = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
          inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${headerH}" fill="#F8F9FC"/>`);
          inner.push(`<line x1="${el.x}" y1="${el.y + headerH}" x2="${el.x + el.w}" y2="${el.y + headerH}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`);
          inner.push(`<circle cx="${el.x + 19}" cy="${el.y + 20}" r="3" fill="${dotColor}"/>`);
          inner.push(
            `<text x="${el.x + 29}" y="${el.y + 20}" font-family="${escapeXml(fontSans)}" font-size="13.5" font-weight="600" fill="#242933" dominant-baseline="central">${escapeXml(el.title)}</text>`
          );
        }
        const plotW = Math.max(88, el.w - 24);
        const plotH = Math.max(64, el.h - headerH - 20);
        const sanitized = sanitizeSvgMarkup(el.markup, plotW, plotH);
        if (sanitized) {
          inner.push(positionNestedSvg(sanitized, el.x + 12, el.y + headerH + 10, plotW, plotH));
        }
        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="22" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.075)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'widget': {
        const wEl = el as WidgetElement;
        const token = resolveColor(wEl.color, 'blue');
        const dotColor = token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex;
        const kindBadge =
          wEl.widgetKind === 'plot' ? '参数曲线' : wEl.widgetKind === 'table' ? '数据表' : '步进推演';
        const clipId = `clip_widget_${escapeXml(wEl.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${wEl.x}" y="${wEl.y}" width="${wEl.w}" height="${wEl.h}" rx="20"/></clipPath>`);

        const inner: string[] = [
          `<rect x="${wEl.x}" y="${wEl.y}" width="${wEl.w}" height="40" fill="#F8F9FC"/>`,
          `<line x1="${wEl.x}" y1="${wEl.y + 40}" x2="${wEl.x + wEl.w}" y2="${wEl.y + 40}" stroke="rgba(33, 34, 38, 0.055)" stroke-width="1"/>`,
          `<circle cx="${wEl.x + 19}" cy="${wEl.y + 20}" r="3" fill="${dotColor}"/>`,
          `<text x="${wEl.x + 29}" y="${wEl.y + 20}" font-family="${escapeXml(fontSans)}" font-size="13.5" font-weight="600" fill="#242933" dominant-baseline="central">${escapeXml(wEl.title)}</text>`,
          `<rect x="${wEl.x + wEl.w - 72}" y="${wEl.y + 10}" width="58" height="20" rx="10" fill="#F3F7FF"/>`,
          `<text x="${wEl.x + wEl.w - 43}" y="${wEl.y + 20}" font-family="${escapeXml(fontSans)}" font-size="10.5" font-weight="600" fill="#1A5FD1" text-anchor="middle" dominant-baseline="central">${escapeXml(kindBadge)}</text>`,
        ];

        const bx = wEl.x + 14;
        const by = wEl.y + 50;
        const bw = Math.max(80, wEl.w - 28);
        const bh = Math.max(60, wEl.h - 62);

        if (wEl.spec.kind === 'plot') {
          const { params, series, yMin, yMax } = sampleWidgetPlot(wEl.spec, wEl.state);
          const paramH = wEl.spec.params.length > 0 ? 32 : 0;
          const ph = Math.max(60, bh - paramH - 8);
          inner.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${ph}" rx="10" fill="#F8F9FC" stroke="rgba(33, 34, 38, 0.06)"/>`);
          const [xMin, xMax] = wEl.spec.xRange;
          const xSpan = Math.abs(xMax - xMin) < 1e-9 ? 1 : xMax - xMin;
          const toX = (x: number) => bx + 12 + ((x - xMin) / xSpan) * (bw - 24);
          const toY = (y: number) => by + ph - 12 - ((y - yMin) / (yMax - yMin)) * (ph - 24);

          for (const s of series) {
            let cur: string[] = [];
            const flushSeg = () => {
              if (cur.length >= 2) {
                inner.push(
                  `<polyline points="${cur.join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${s.dashed ? ' stroke-dasharray="6 4"' : ''}/>`
                );
              }
              cur = [];
            };
            for (const pt of s.pts) {
              if (!pt) {
                flushSeg();
                continue;
              }
              const sy = toY(pt.y);
              if (sy < by - 200 || sy > by + ph + 200) {
                flushSeg();
                continue;
              }
              cur.push(`${toX(pt.x).toFixed(1)},${sy.toFixed(1)}`);
            }
            flushSeg();
          }
          if (paramH > 0) {
            const pText = wEl.spec.params.map((p) => `${p.label || p.name}=${params[p.name]}`).join(' · ');
            inner.push(
              `<text x="${bx + 4}" y="${by + ph + 18}" font-family="${escapeXml(fontMono)}" font-size="11.5" fill="#45474D" dominant-baseline="central">${escapeXml(pText)}</text>`
            );
          }
        } else if (wEl.spec.kind === 'table') {
          const rows = getWidgetTableRows(wEl.spec, wEl.state);
          const cols = wEl.spec.columns;
          const colW = bw / Math.max(1, cols.length);
          inner.push(`<rect x="${bx}" y="${by}" width="${bw}" height="28" fill="#F8F9FC"/>`);
          cols.forEach((c, idx) => {
            const isRight = c.align === 'right' || c.numeric;
            const tx = isRight ? bx + (idx + 1) * colW - 8 : bx + idx * colW + 8;
            inner.push(
              `<text x="${tx}" y="${by + 14}" font-family="${escapeXml(fontSans)}" font-size="11.5" font-weight="600" fill="#242933" text-anchor="${isRight ? 'end' : 'start'}" dominant-baseline="central">${escapeXml(c.label)}</text>`
            );
          });
          const maxRows = Math.max(1, Math.floor((bh - 30) / 26));
          rows.slice(0, maxRows).forEach((row, rIdx) => {
            const ry = by + 28 + rIdx * 26;
            inner.push(`<line x1="${bx}" y1="${ry}" x2="${bx + bw}" y2="${ry}" stroke="rgba(33, 34, 38, 0.05)" stroke-width="1"/>`);
            cols.forEach((c, cIdx) => {
              const isRight = c.align === 'right' || c.numeric;
              const tx = isRight ? bx + (cIdx + 1) * colW - 8 : bx + cIdx * colW + 8;
              inner.push(
                `<text x="${tx}" y="${ry + 13}" font-family="${escapeXml(fontSans)}" font-size="11.5" fill="#242933" text-anchor="${isRight ? 'end' : 'start'}" dominant-baseline="central">${escapeXml(String(row[c.key] ?? ''))}</text>`
              );
            });
          });
        } else if (wEl.spec.kind === 'stepper') {
          const activeIdx = Math.max(0, Math.min(wEl.spec.steps.length - 1, wEl.state.stepIndex ?? 0));
          const stage = wEl.spec.steps[activeIdx];
          if (stage) {
            const stepTag = `Step ${stage.label || activeIdx + 1} / ${wEl.spec.steps.length}`;
            inner.push(
              `<text x="${bx}" y="${by}" font-family="${escapeXml(fontMono)}" font-size="11.5" font-weight="600" fill="#3279F9" dominant-baseline="hanging">${escapeXml(stepTag)}</text>`
            );
            inner.push(
              `<text x="${bx}" y="${by + 20}" font-family="${escapeXml(fontDisplay)}" font-size="14.5" font-weight="600" fill="#0F1115" dominant-baseline="hanging">${escapeXml(stage.title)}</text>`
            );
            inner.push(
              renderSvgWrappedText(stage.body, bx, by + 46, bw, 13, 20, '#242933', {
                fontFamily: fontSans,
                maxLines: Math.max(2, Math.floor((bh - 70) / 20)),
              })
            );
          }
        }

        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${wEl.x}" y="${wEl.y}" width="${wEl.w}" height="${wEl.h}" rx="20" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.08)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'image': {
        const rawSrc =
          el.dataUrl ||
          (el.blobHash ? `${normalizedApiBase}/api/blobs/${state.id}/${el.blobHash}` : '');
        const inlinedSrc = rawSrc ? await fetchAsDataUrl(rawSrc) : null;
        const href = inlinedSrc || rawSrc;

        let iw = el.naturalW || 0;
        let ih = el.naturalH || 0;
        if ((!iw || !ih) && href && typeof Image !== 'undefined') {
          try {
            const img = await loadImage(href);
            iw = img.naturalWidth || iw;
            ih = img.naturalHeight || ih;
          } catch {
            // keep defaults
          }
        }

        const isSvgThumb = Boolean(el.sourceUrl && /\.svg(?:\.png)?(?:\?|$)/i.test(el.sourceUrl));
        const isCutoutFormat = isSvgThumb || Boolean(el.blobHash && /\.(?:png|webp)$/i.test(el.blobHash));
        const captionBarH = el.caption ? 30 : 0;
        const imgBoxH = Math.max(48, el.h - captionBarH);
        const boxRatio = el.w / imgBoxH;
        const natRatio = iw > 0 && ih > 0 ? iw / ih : null;
        const ratioDiff = natRatio ? Math.max(natRatio / boxRatio, boxRatio / natRatio) : 1;
        const useStudioContain =
          Boolean(href) && (isSvgThumb || (isCutoutFormat && ratioDiff > 1.15) || ratioDiff > 1.42);

        const clipId = `clip_img_${escapeXml(el.id)}`;
        defs.push(`<clipPath id="${clipId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14"/></clipPath>`);
        const inner: string[] = [];

        if (href) {
          if (useStudioContain) {
            inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${imgBoxH}" fill="#F8F9FC"/>`);
            inner.push(
              `<image href="${escapeXml(href)}" x="${el.x + 10}" y="${el.y + 8}" width="${Math.max(1, el.w - 20)}" height="${Math.max(1, imgBoxH - 16)}" preserveAspectRatio="xMidYMid meet"/>`
            );
          } else {
            inner.push(
              `<image href="${escapeXml(href)}" x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" preserveAspectRatio="xMidYMid slice"/>`
            );
          }
        } else {
          inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" fill="#F8F9FC"/>`);
          inner.push(
            `<text x="${el.x + el.w / 2}" y="${el.y + el.h / 2}" font-family="${escapeXml(fontSans)}" font-size="12.5" font-weight="500" fill="${el.loadStatus === 'error' ? '#D93025' : '#717580'}" text-anchor="middle" dominant-baseline="central">${escapeXml(el.loadStatus === 'error' ? el.loadError || '图片加载失败' : el.caption || '图片')}</text>`
          );
        }

        const revealMask = el.masks?.find((m) => m.mode === 'reveal');
        if (revealMask) {
          const maskId = `mask_reveal_${escapeXml(el.id)}`;
          defs.push(
            `<mask id="${maskId}"><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" fill="white"/><rect x="${el.x + revealMask.x}" y="${el.y + revealMask.y}" width="${revealMask.w}" height="${revealMask.h}" rx="${revealMask.r ?? 12}" fill="black"/></mask>`
          );
          inner.push(`<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" fill="rgba(15, 23, 42, 0.44)" mask="url(#${maskId})"/>`);
          inner.push(`<rect x="${el.x + revealMask.x}" y="${el.y + revealMask.y}" width="${revealMask.w}" height="${revealMask.h}" rx="${revealMask.r ?? 12}" fill="none" stroke="#0071E3" stroke-width="2"/>`);
        }
        for (const dm of el.masks?.filter((m) => m.mode === 'dim') ?? []) {
          inner.push(`<rect x="${el.x + dm.x}" y="${el.y + dm.y}" width="${dm.w}" height="${dm.h}" rx="${dm.r ?? 10}" fill="rgba(15, 23, 42, 0.5)"/>`);
        }

        if (el.caption) {
          if (useStudioContain) {
            const barY = el.y + el.h - 30;
            inner.push(`<rect x="${el.x}" y="${barY}" width="${el.w}" height="30" fill="#FFFFFF"/>`);
            inner.push(`<line x1="${el.x}" y1="${barY}" x2="${el.x + el.w}" y2="${barY}" stroke="rgba(33, 34, 38, 0.06)" stroke-width="1"/>`);
            inner.push(
              `<text x="${el.x + 10}" y="${barY + 15}" font-family="${escapeXml(fontSans)}" font-size="12" font-weight="500" fill="#121317" dominant-baseline="central">${escapeXml(el.caption)}</text>`
            );
          } else {
            const capW = Math.min(el.w - 20, Math.round(estimateTextPx(el.caption, 12) + 20));
            inner.push(`<rect x="${el.x + 10}" y="${el.y + el.h - 34}" width="${capW}" height="24" rx="8" fill="rgba(255, 255, 255, 0.92)" stroke="rgba(0, 0, 0, 0.08)" stroke-width="1"/>`);
            inner.push(
              `<text x="${el.x + 20}" y="${el.y + el.h - 22}" font-family="${escapeXml(fontSans)}" font-size="12" font-weight="500" fill="#121317" dominant-baseline="central">${escapeXml(el.caption)}</text>`
            );
          }
        }

        body.push(
          `<g${groupAttrs}>` +
            `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="14" fill="#FFFFFF" stroke="rgba(0, 0, 0, 0.085)" stroke-width="1"/>` +
            `<g clip-path="url(#${clipId})">${inner.join('')}</g>` +
            `</g>`
        );
        break;
      }

      case 'text': {
        const token = resolveColor(el.color, 'ink');
        const isPlain = el.variant === 'plain';
        const isPill = el.variant === 'pill';
        const isMargin = el.variant === 'margin';
        const bounds = getElementBounds(el);
        const parts: string[] = [];

        if (isMargin) {
          const marginBg = token.name === 'ink' || token.name === 'slate' ? '#F6F8FB' : token.softBg;
          const stripeFill = token.name === 'ink' ? '#3279F9' : token.hex;
          parts.push(`<rect x="${el.x}" y="${el.y}" width="${bounds.w}" height="${bounds.h}" rx="10" fill="${marginBg}"/>`);
          parts.push(`<rect x="${el.x}" y="${el.y}" width="3" height="${bounds.h}" fill="${stripeFill}"/>`);
        } else if (isPill) {
          const pillFill = token.name === 'ink' ? '#121317' : token.softBg;
          const pillStroke = token.name === 'ink' ? 'none' : token.border;
          parts.push(`<rect x="${el.x}" y="${el.y}" width="${bounds.w}" height="${Math.max(30, bounds.h)}" rx="999" fill="${pillFill}" stroke="${pillStroke}" stroke-width="1"/>`);
        } else if (!isPlain) {
          parts.push(`<rect x="${el.x}" y="${el.y}" width="${bounds.w}" height="${bounds.h}" rx="14" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.08)" stroke-width="1"/>`);
        }

        const fontSize = el.size === 'l' ? 34 : el.size === 's' ? 15 : isMargin ? 14 : isPill ? 13 : 15.5;
        const fontWeight = el.size === 'l' ? 700 : isPill ? 500 : 400;
        const textFill = isMargin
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
        const padX = isPlain ? 4 : isPill ? 14 : 15;
        const padY = isPlain ? 2 : isPill ? 7 : 11;
        parts.push(
          renderSvgWrappedText(
            stripMarkdownDecorators(el.text),
            el.x + padX,
            el.y + padY,
            bounds.w - padX * 2,
            fontSize,
            fontSize * 1.45,
            textFill,
            { fontWeight, fontFamily: el.size === 'l' ? fontDisplay : fontSans }
          )
        );
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'path': {
        const stroke = resolveColor(el.color, 'ink').hex;
        const d = buildSmoothSvgPathD(el.points);
        if (d) {
          body.push(
            `<g${groupAttrs} transform="translate(${el.x}, ${el.y})"><path d="${d}" fill="none" stroke="${stroke}" stroke-width="${el.strokeWidth || 2}" stroke-linecap="round" stroke-linejoin="round"/></g>`
          );
        }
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
        const dashAttr = el.lineStyle === 'dash' ? ` stroke-dasharray="6 5"` : '';
        const markerStart = el.bidirectional ? ` marker-start="url(#syncspace-arrow)"` : '';
        const parts: string[] = [
          `<line x1="${fx}" y1="${fy}" x2="${tx}" y2="${ty}" stroke="${token.hex}" stroke-width="1.8"${dashAttr} marker-end="url(#syncspace-arrow)"${markerStart}/>`,
        ];
        if (el.label) {
          const mx = (fx + tx) / 2;
          const my = (fy + ty) / 2;
          const lw = Math.round(estimateTextPx(el.label, 12) + 16);
          parts.push(`<rect x="${mx - lw / 2}" y="${my - 11}" width="${lw}" height="22" rx="11" fill="#FFFFFF" stroke="rgba(33, 34, 38, 0.10)" stroke-width="1"/>`);
          parts.push(
            `<text x="${mx}" y="${my}" font-family="${escapeXml(fontSans)}" font-size="12" font-weight="500" fill="#45474D" text-anchor="middle" dominant-baseline="central">${escapeXml(el.label)}</text>`
          );
        }
        body.push(`<g${groupAttrs}>${parts.join('')}</g>`);
        break;
      }

      case 'annotation': {
        const token = resolveColor(el.color, 'red');
        if (el.kind === 'circle') {
          body.push(
            `<ellipse${groupAttrs} cx="${el.x + el.w / 2}" cy="${el.y + el.h / 2}" rx="${el.w / 2}" ry="${el.h / 2}" fill="none" stroke="${token.hex}" stroke-width="2.5"/>`
          );
        } else if (el.kind === 'underline') {
          body.push(
            `<line${groupAttrs} x1="${el.x}" y1="${el.y + el.h}" x2="${el.x + el.w}" y2="${el.y + el.h}" stroke="${token.hex}" stroke-width="2.5" stroke-linecap="round"/>`
          );
        } else if (el.kind === 'highlight') {
          body.push(
            `<rect${groupAttrs} x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="8" fill="${token.softBg}"/>`
          );
        }
        break;
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${contentW} ${contentH}" width="${contentW}" height="${contentH}">` +
    `<defs>${defs.join('')}</defs>` +
    `<rect width="${contentW}" height="${contentH}" fill="#FFFFFF"/>` +
    `<g transform="translate(${pad - minX}, ${pad - minY})">${body.join('')}</g>` +
    `</svg>`
  );
}

export async function downloadSvgFile(state: BoardState, apiBase = ''): Promise<boolean> {
  const svgMarkup = await exportBoardToSvg(state, apiBase);
  const filename = `${sanitizeFilename(state.title)}.svg`;
  if (typeof document === 'undefined') return false;
  const sandboxed = isSandboxedContext();
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const ok = triggerBlobDownload(blob, filename);
  if ((!ok || sandboxed) && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(svgMarkup).catch(() => {});
  }
  return ok;
}

export async function exportBoardToProjectJson(
  state: BoardState,
  history: HistoryCard[],
  apiBase = ''
): Promise<SyncSpaceProjectFile> {
  const normalizedApiBase = apiBase.replace(/\/+$/, '');
  const elements: Record<string, BoardElement> = {};

  for (const id of state.order) {
    const srcEl = state.elements[id];
    if (!srcEl) continue;
    const cloned = structuredClone(srcEl);
    if (cloned.type === 'image' && !cloned.dataUrl && cloned.blobHash) {
      const inlined = await fetchAsDataUrl(`${normalizedApiBase}/api/blobs/${state.id}/${cloned.blobHash}`);
      if (inlined) {
        cloned.dataUrl = inlined;
      }
    }
    elements[id] = cloned;
  }

  return {
    format: 'syncspace-board',
    schemaVersion: 1,
    exportedAt: Date.now(),
    board: {
      title: state.title,
      stageRect: structuredClone(state.stageRect),
      elements,
      order: [...state.order],
    },
    history: structuredClone(history),
  };
}

export async function downloadProjectJsonFile(
  state: BoardState,
  history: HistoryCard[],
  apiBase = ''
): Promise<boolean> {
  const project = await exportBoardToProjectJson(state, history, apiBase);
  const jsonText = `${JSON.stringify(project, null, 2)}\n`;
  const filename = `${sanitizeFilename(state.title)}.syncspace.json`;
  if (typeof document === 'undefined') return false;
  const sandboxed = isSandboxedContext();
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const ok = triggerBlobDownload(blob, filename);
  if ((!ok || sandboxed) && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(jsonText).catch(() => {});
  }
  return ok;
}

export function parseSyncSpaceProjectFile(rawText: string): SyncSpaceProjectFile | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    if (
      parsed.format === 'syncspace-board' &&
      parsed.schemaVersion === 1 &&
      parsed.board &&
      typeof parsed.board === 'object' &&
      !Array.isArray(parsed.board)
    ) {
      const board = parsed.board as Record<string, unknown>;
      if (
        typeof board.elements === 'object' &&
        board.elements !== null &&
        !Array.isArray(board.elements) &&
        Array.isArray(board.order)
      ) {
        return {
          format: 'syncspace-board',
          schemaVersion: 1,
          exportedAt: typeof parsed.exportedAt === 'number' ? parsed.exportedAt : Date.now(),
          board: {
            title: typeof board.title === 'string' && board.title.trim() ? board.title.trim() : '导入的看板',
            stageRect:
              board.stageRect && typeof board.stageRect === 'object'
                ? (board.stageRect as Rect)
                : { x: 0, y: 0, w: 1440, h: 900 },
            elements: board.elements as Record<string, BoardElement>,
            order: board.order.filter((id): id is string => typeof id === 'string'),
          },
          history: Array.isArray(parsed.history) ? (parsed.history as HistoryCard[]) : undefined,
        };
      }
    }

    // Legacy raw BoardState JSON fallback
    if (
      typeof parsed.elements === 'object' &&
      parsed.elements !== null &&
      !Array.isArray(parsed.elements) &&
      Array.isArray(parsed.order) &&
      typeof parsed.title === 'string'
    ) {
      return {
        format: 'syncspace-board',
        schemaVersion: 1,
        exportedAt: Date.now(),
        board: {
          title: parsed.title.trim() || '导入的看板',
          stageRect:
            parsed.stageRect && typeof parsed.stageRect === 'object'
              ? (parsed.stageRect as Rect)
              : { x: 0, y: 0, w: 1440, h: 900 },
          elements: parsed.elements as Record<string, BoardElement>,
          order: parsed.order.filter((id): id is string => typeof id === 'string'),
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}
