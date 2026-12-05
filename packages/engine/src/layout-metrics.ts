import crypto from 'node:crypto';
import type { Rect, WidgetInteractiveState, WidgetSpec } from '@syncspace/protocol';

export function deepClone<T>(val: T): T {
  return structuredClone(val);
}

export function shortId(prefix: string): string {
  return `${prefix}${crypto.randomBytes(2).toString('hex')}`;
}

/**
 * Estimates visual pixel width accounting for full-width CJK glyphs (~15.5px) vs ASCII (~8.2px).
 */
export function estimateDisplayPx(text: string, fontSize = 14): number {
  const lines = text.split('\n');
  let maxUnits = 0;
  for (const line of lines) {
    let units = 0;
    for (const ch of line) {
      const code = ch.codePointAt(0) ?? 0;
      units += code > 0x2e7f ? 1.05 : 0.56;
    }
    if (units > maxUnits) maxUnits = units;
  }
  return Math.ceil(maxUnits * fontSize);
}

export function stripTexCommandOverhead(raw: string): string {
  return raw
    .replace(/\\(?:frac|dfrac|tfrac|sqrt|text|textrm|textsf|texttt|mathrm|mathbb|mathcal|mathbf|boldsymbol|bm|operatorname|hat|widehat|bar|overline|vec|overrightarrow|tilde|widetilde|dot|ddot|boxed|underline|left|right)\b/g, '')
    .replace(/\\[a-zA-Z]+/g, 'W')
    .replace(/[{}_^$]/g, '');
}

export function estimateTexVisualChars(tex: string): number {
  const rows = tex.split(/\\\\/).map((r) => stripTexCommandOverhead(r).trim());
  return Math.max(8, ...rows.map((r) => Math.max(1, estimateDisplayPx(r, 14) / 8)));
}

export function estimateFormulaHeight(tex: string, caption?: string): number {
  let h = 64;
  if (/\\(?:frac|dfrac|sum|int|iint|oint|prod|binom)\b/.test(tex)) {
    h += 28;
  }
  const extraRows = Math.min(4, (tex.match(/\\\\/g) ?? []).length);
  h += extraRows * 28;
  if (caption) h += 28;
  return snap8(Math.min(340, h));
}

export function estimateReplyHeight(markdown: string, w: number, hasTitle: boolean): number {
  const contentW = Math.max(240, w - 56);
  const lines = markdown.replace(/\n$/, '').split('\n');
  let bodyPx = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      bodyPx += 10;
    } else if (/^#{1,3}\s/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{1,3}\s+/, '');
      const wrapped = Math.max(1, Math.ceil(estimateDisplayPx(headingText, 17) / contentW));
      bodyPx += wrapped * 28 + 8;
    } else if (/^```/.test(trimmed)) {
      bodyPx += 14;
    } else {
      const wrapped = Math.max(1, Math.ceil(estimateDisplayPx(trimmed, 15) / contentW));
      bodyPx += wrapped * 24 + 4;
    }
  }
  const chromePx = hasTitle ? 72 : 44;
  return Math.min(640, Math.max(96, ceil8(bodyPx + chromePx)));
}

export const GRID_UNIT = 8;

export function snap8(v: number): number {
  return Math.round(v / GRID_UNIT) * GRID_UNIT;
}

export function ceil8(v: number): number {
  return Math.ceil(v / GRID_UNIT) * GRID_UNIT;
}

export function floor8(v: number): number {
  return Math.floor(v / GRID_UNIT) * GRID_UNIT;
}

export function rectsOverlapWithMargin(a: Rect, b: Rect, margin = 20): boolean {
  return !(
    a.x + a.w + margin <= b.x ||
    b.x + b.w + margin <= a.x ||
    a.y + a.h + margin <= b.y ||
    b.y + b.h + margin <= a.y
  );
}

export function createDefaultWidgetState(
  spec: WidgetSpec,
  existingState?: WidgetInteractiveState
): WidgetInteractiveState {
  if (spec.kind === 'plot') {
    const params: Record<string, number> = {};
    for (const p of spec.params) {
      const override = existingState?.params?.[p.name];
      const val =
        typeof override === 'number' && Number.isFinite(override)
          ? Math.min(p.max, Math.max(p.min, override))
          : p.defaultValue;
      params[p.name] = val;
    }
    return { params };
  }
  if (spec.kind === 'table') {
    return {
      sortKey: existingState?.sortKey ?? spec.defaultSortKey,
      sortDir: existingState?.sortDir ?? spec.defaultSortDir ?? 'asc',
      filterQuery: existingState?.filterQuery ?? '',
    };
  }
  const maxStep = Math.max(0, spec.steps.length - 1);
  const rawStep = typeof existingState?.stepIndex === 'number' ? Math.round(existingState.stepIndex) : 0;
  return {
    stepIndex: Math.max(0, Math.min(maxStep, rawStep)),
  };
}
