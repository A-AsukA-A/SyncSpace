import {
  evaluateMathExpr,
  resolveColor,
  type BoardElement,
  type BoardState,
  type PlotWidgetSpec,
  type Point,
  type Rect,
  type TableWidgetSpec,
  type WidgetInteractiveState,
} from '@syncspace/protocol';

export function getWidgetTableRows(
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

export function sampleWidgetPlot(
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

export function sanitizeFilename(name: string, fallback = 'syncspace'): string {
  const cleaned = (name || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || fallback;
}

export function isSandboxedContext(): boolean {
  try {
    return typeof window !== 'undefined' && (window.self !== window.top || window.origin === 'null');
  } catch {
    return true;
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    return true;
  } catch {
    return false;
  }
}

export function sortElementsReadingOrder(elements: BoardElement[]): BoardElement[] {
  return [...elements].sort((a, b) => {
    const rowBandA = Math.round(a.y / 60);
    const rowBandB = Math.round(b.y / 60);
    if (rowBandA !== rowBandB) return rowBandA - rowBandB;
    return a.x - b.x;
  });
}

export const FORMULA_SYMBOL_REPLACEMENTS: Array<[RegExp, string]> = [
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

export function formatFormulaForCanvas(tex: string): string {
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

export function getElementBounds(el: BoardElement): Rect {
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

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export function setSvgExplicitSize(svgMarkup: string, w: number, h: number): string {
  const pxW = Math.max(1, Math.round(w));
  const pxH = Math.max(1, Math.round(h));
  return svgMarkup.replace(/^<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const cleaned = attrs
      .replace(/\swidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\sheight\s*=\s*["'][^"']*["']/gi, '');
    return `<svg${cleaned} width="${pxW}" height="${pxH}">`;
  });
}

export function positionNestedSvg(svgMarkup: string, x: number, y: number, w: number, h: number): string {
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

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function estimateTextPx(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    units += code > 0x2e7f ? 1.02 : 0.56;
  }
  return units * fontSize;
}

export function wrapSvgTextLines(text: string, maxWidth: number, fontSize: number, maxLines?: number): string[] {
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

export function renderSvgWrappedText(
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

export function computeBoardExportBounds(state: BoardState): {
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

export async function fetchAsDataUrl(url: string): Promise<string | null> {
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

export function stripMarkdownDecorators(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, inner: string) => formatFormulaForCanvas(inner))
    .replace(/\$([^$\n]+)\$/g, (_m, inner: string) => formatFormulaForCanvas(inner));
}

export function buildSmoothSvgPathD(pts: Point[]): string {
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
