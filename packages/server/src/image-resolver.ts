export interface WikiMediaSrcsetEntry {
  src?: string;
  scale?: string;
}

export interface WikiMediaItem {
  title?: string;
  type?: string;
  leadImage?: boolean;
  showInGallery?: boolean;
  caption?: {
    text?: string;
    html?: string;
  };
  srcset?: WikiMediaSrcsetEntry[];
}

const UNRECOGNIZABLE_VECTOR_RE =
  /(?:vector|mockup|outline|silhouette|diagram|schematic|template|wordmark|icon|blank)[^/]*\.svg(?:\.png)?(?:\?|$)|_\(\d{4}\)\.svg(?:\.png)?(?:\?|$)/i;

const BOILERPLATE_WIKI_FILE_RE =
  /(?:commons-logo|ambox|question_book|semi-protection|symbol_|oojs_ui|edit-ltr|telephone_icon|padlock|crystal_clear|flag_of_)/i;

const CLEAR_PRODUCT_VIEW_RE =
  /\b(?:rear|back|camera|titanium|ultramarine|orange|blue|silver|pink|green|black|white|gold|series|lineup|colors?)\b/i;

const LOW_SIGNAL_MEDIA_RE =
  /\b(?:packaging|box|macro|magnif|screenshot|wordmark|logo|icon|symbol|diagram)\b/i;

export function isUnrecognizableVectorThumb(urlOrTitle: string): boolean {
  return UNRECOGNIZABLE_VECTOR_RE.test(urlOrTitle);
}

export function isBoilerplateWikiFile(title: string): boolean {
  return BOILERPLATE_WIKI_FILE_RE.test(title);
}

function normalizeWikiThumbUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed;
}

function extractWidthFromThumbUrl(url: string): number {
  const m = url.match(/\/(\d+)px-/);
  return m ? Number(m[1]) : 0;
}

function pickPreferredSrcsetUrl(srcset?: WikiMediaSrcsetEntry[]): { url: string; width: number } | null {
  if (!srcset || srcset.length === 0) return null;
  const entries = srcset
    .map((entry) => {
      const url = entry.src ? normalizeWikiThumbUrl(entry.src) : '';
      return { url, width: extractWidthFromThumbUrl(url) };
    })
    .filter((e) => e.url.length > 0);
  if (entries.length === 0) return null;

  const inRange = entries.filter((e) => e.width >= 300 && e.width <= 1000);
  if (inRange.length > 0) {
    inRange.sort((a, b) => Math.abs(a.width - 500) - Math.abs(b.width - 500));
    return inRange[0];
  }

  entries.sort((a, b) => b.width - a.width);
  return entries[0];
}

function tokenizeQuery(query: string): string[] {
  const matches = query.toLowerCase().match(/[a-z0-9]{2,}/g);
  return matches ? [...new Set(matches)] : [];
}

export function pickBestWikiMediaItem(items: WikiMediaItem[], query: string): string | null {
  const queryTokens = tokenizeQuery(query);
  let bestUrl: string | null = null;
  let bestScore = -Infinity;

  items.forEach((item, idx) => {
    if (item.type !== 'image') return;
    const title = item.title || '';
    if (!title || isBoilerplateWikiFile(title)) return;
    if (/\.(?:svg|webm|ogv|mp4|pdf|tif|tiff)(?:\?|$)/i.test(title)) return;

    const picked = pickPreferredSrcsetUrl(item.srcset);
    if (!picked) return;
    if (isUnrecognizableVectorThumb(title) || isUnrecognizableVectorThumb(picked.url)) return;

    const haystack = `${title} ${item.caption?.text ?? ''}`.toLowerCase();
    let score = 0;

    for (const tok of queryTokens) {
      if (haystack.includes(tok)) score += 30;
    }
    if (CLEAR_PRODUCT_VIEW_RE.test(haystack)) score += 45;
    if (LOW_SIGNAL_MEDIA_RE.test(haystack)) score -= 25;

    if (picked.width >= 400) score += 15;
    else if (picked.width >= 220) score += 5;

    score -= idx * 2;

    if (score > bestScore) {
      bestScore = score;
      bestUrl = picked.url;
    }
  });

  return bestUrl;
}
