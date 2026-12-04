const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'marker',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'pattern',
  'filter',
  'fegaussianblur',
  'fedropshadow',
  'title',
]);

const ALLOWED_ATTRS = new Set([
  'viewbox',
  'width',
  'height',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'pathlength',
  'opacity',
  'transform',
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'dx',
  'dy',
  'fx',
  'fy',
  'points',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'marker-start',
  'marker-end',
  'markerwidth',
  'markerheight',
  'refx',
  'refy',
  'orient',
  'id',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'patternunits',
  'clip-path',
  'filter',
  'stddeviation',
  'flood-color',
  'flood-opacity',
  'in',
  'result',
  'preserveaspectratio',
  'xmlns',
]);

function escapeBareAmpersands(raw: string): string {
  return raw.replace(/&(?!#?[a-zA-Z0-9]+;)/g, '&amp;');
}

function inferFragmentViewBox(raw: string, fallbackW: number, fallbackH: number): { w: number; h: number } {
  const firstTag = raw.match(/^\s*<rect\b([^>]*)>/i);
  if (firstTag) {
    const attrs = firstTag[1];
    const wMatch = attrs.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)["']/i);
    const hMatch = attrs.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)["']/i);
    const wVal = wMatch ? Number(wMatch[1]) : 0;
    const hVal = hMatch ? Number(hMatch[1]) : 0;
    if (wVal >= 120 && hVal >= 80) {
      return { w: Math.round(wVal), h: Math.round(hVal) };
    }
  }
  return { w: fallbackW, h: fallbackH };
}

function normalizeStreamingSvgMarkup(raw: string, w: number, h: number): { markup: string; vbW: number; vbH: number } {
  const trimmed = escapeBareAmpersands(raw.trim());
  if (!trimmed) return { markup: '', vbW: w, vbH: h };

  let normalized = trimmed;
  let vbW = w;
  let vbH = h;

  if (!/^<svg[\s>]/i.test(normalized)) {
    const inferred = inferFragmentViewBox(normalized, w, h);
    vbW = inferred.w;
    vbH = inferred.h;
    normalized = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}" fill="none">${normalized}`;
  } else if (!/\bxmlns\s*=/i.test(normalized.slice(0, 220))) {
    normalized = normalized.replace(/^<svg(\s|>)/i, '<svg xmlns="http://www.w3.org/2000/svg"$1');
  }

  if (!/<\/svg>\s*$/i.test(normalized)) {
    // Strip an incomplete trailing open tag if mid-stream (e.g. `<path d="M 10`)
    normalized = normalized.replace(/<[^>]*$/, '');
    normalized = `${normalized}</svg>`;
  }
  return { markup: normalized, vbW, vbH };
}

function isUnsafeAttrValue(val: string): boolean {
  if (/javascript:|data:|https?:/i.test(val)) return true;
  if (/url\s*\(/i.test(val) && !/^url\(\s*#[A-Za-z0-9_-]+\s*\)$/i.test(val)) return true;
  return false;
}

function sanitizeNode(node: Element): void {
  const children = Array.from(node.children);
  for (const child of children) {
    const tag = child.tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      child.remove();
      continue;
    }
    for (const attr of Array.from(child.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith('on') || !ALLOWED_ATTRS.has(name) || isUnsafeAttrValue(val)) {
        child.removeAttribute(attr.name);
      }
    }
    sanitizeNode(child);
  }
}

export function sanitizeSvgMarkup(raw: string, w: number, h: number): string {
  const { markup, vbW, vbH } = normalizeStreamingSvgMarkup(raw, w, h);
  if (!markup || typeof DOMParser === 'undefined') return '';

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(markup, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
      return '';
    }
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') return '';

    for (const attr of Array.from(root.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith('on') || !ALLOWED_ATTRS.has(name) || isUnsafeAttrValue(val)) {
        root.removeAttribute(attr.name);
      }
    }
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    if (!root.getAttribute('viewBox')) {
      root.setAttribute('viewBox', `0 0 ${vbW} ${vbH}`);
    }
    if (!root.getAttribute('preserveAspectRatio')) {
      root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    }
    root.setAttribute('width', '100%');
    root.setAttribute('height', '100%');

    sanitizeNode(root);
    return new XMLSerializer().serializeToString(root);
  } catch {
    return '';
  }
}
