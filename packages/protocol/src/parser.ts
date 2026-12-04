import type {
  BoardOp,
  Point,
  PositionSpec,
  RasterBrushKind,
  RasterOp,
} from './types.js';

/**
 * Tokenizes a single SyncDSL line respecting double-quoted strings with escaped quotes.
 */
function tokenizeLine(line: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = line.length;

  while (i < n) {
    while (i < n && /\s/.test(line[i])) i++;
    if (i >= n) break;

    if (line[i] === '"') {
      i++;
      let buf = '';
      while (i < n) {
        if (line[i] === '\\' && i + 1 < n) {
          const next = line[i + 1];
          if (next === '"') {
            buf += '"';
          } else if (next === '\\') {
            buf += '\\';
          } else if (next === 'n') {
            const rest = line.slice(i + 1);
            if (/^(?:nabla|neq|ne(?![a-zA-Z])|nu(?![a-zA-Z])|notin|neg(?![a-zA-Z])|norm|not(?![a-zA-Z])|nearrow|nwarrow|nolimits|natural|nless|ngtr|nleq|ngeq|nsubseteq|nmid)/.test(rest)) {
              buf += '\\n';
            } else {
              buf += '\n';
            }
          } else if (next === 't') {
            const rest = line.slice(i + 1);
            if (/^(?:theta|tau(?![a-zA-Z])|times|to(?![a-zA-Z])|top(?![a-zA-Z])|tilde|text|textrm|textbf|textit|texttt|tfrac|textstyle|tan|tanh|triangle|therefore|thickspace|thinspace|twoheadrightarrow)/.test(rest)) {
              buf += '\\t';
            } else {
              buf += '\t';
            }
          } else {
            buf += '\\' + next;
          }
          i += 2;
        } else if (line[i] === '"') {
          i++;
          break;
        } else {
          buf += line[i++];
        }
      }
      tokens.push(`"${buf}"`);
    } else {
      let start = i;
      while (i < n && !/\s/.test(line[i])) i++;
      tokens.push(line.slice(start, i));
    }
  }
  return tokens;
}

function unquote(tok?: string): string {
  if (!tok) return '';
  if (tok.startsWith('"') && tok.endsWith('"') && tok.length >= 2) {
    return tok.slice(1, -1);
  }
  return tok;
}

function isQuoted(tok?: string): boolean {
  return Boolean(tok && tok.startsWith('"') && tok.endsWith('"'));
}

export function parsePosition(tok?: string): PositionSpec {
  if (!tok || !tok.startsWith('@')) return { kind: 'auto' };
  const raw = tok.slice(1).trim().replace(/^\((.*)\)$/, '$1').trim();

  // @in:f1
  const inMatch = raw.match(/^in:([A-Za-z0-9_-]+)$/);
  if (inMatch) {
    return { kind: 'in', refId: inMatch[1] };
  }

  // @right:a1 or @below:a1+30 or @left:b2-20
  const relMatch = raw.match(/^(right|left|below|above|near):([A-Za-z0-9_-]+)([+-]\d+(?:\.\d+)?)?$/);
  if (relMatch) {
    return {
      kind: 'rel',
      dir: relMatch[1] as PositionSpec['dir'],
      refId: relMatch[2],
      gap: relMatch[3] ? Number(relMatch[3]) : undefined,
    };
  }

  // @120,240 or @(120, 240)
  const absMatch = raw.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (absMatch) {
    return {
      kind: 'abs',
      x: Number(absMatch[1]),
      y: Number(absMatch[2]),
    };
  }

  return { kind: 'auto' };
}

function parsePoints(raw: string): Point[] {
  const cleaned = unquote(raw).trim();
  if (!cleaned) return [];
  const pts: Point[] = [];
  const parts = cleaned.split(/\s+/);
  for (const part of parts) {
    const nums = part.split(',').map(Number);
    if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
      const pt: Point = { x: nums[0], y: nums[1] };
      if (nums.length >= 3 && Number.isFinite(nums[2])) pt.p = nums[2];
      pts.push(pt);
    }
  }
  return pts;
}

interface ParsedMods {
  pos?: PositionSpec;
  color?: string;
  kv: Record<string, string>;
  flags: Set<string>;
  extraStrings: string[];
}

function parseModifiers(tokens: string[]): ParsedMods {
  const mods: ParsedMods = {
    kv: {},
    flags: new Set<string>(),
    extraStrings: [],
  };
  for (const tok of tokens) {
    if (isQuoted(tok)) {
      mods.extraStrings.push(unquote(tok));
    } else if (tok.startsWith('@')) {
      mods.pos = parsePosition(tok);
    } else if (tok.startsWith('#')) {
      mods.color = tok.slice(1);
    } else if (tok.includes('=')) {
      const idx = tok.indexOf('=');
      const k = tok.slice(0, idx).toLowerCase();
      const v = tok.slice(idx + 1);
      mods.kv[k] = unquote(v);
    } else {
      mods.flags.add(tok.toLowerCase());
    }
  }
  return mods;
}

function parseNum(v?: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v.replace(/px$/i, ''));
  return Number.isFinite(n) ? n : undefined;
}

function parseTtlMs(v?: string): number | undefined {
  if (!v) return undefined;
  const sMatch = v.match(/^(\d+(?:\.\d+)?)s$/i);
  if (sMatch) return Math.round(Number(sMatch[1]) * 1000);
  const msMatch = v.match(/^(\d+)ms$/i);
  if (msMatch) return Number(msMatch[1]);
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function normalizeSyncDslLine(rawLine: string): string {
  let line = rawLine.trim();
  // Strip accidental markdown list bullets like "- box b1 ..."
  line = line.replace(/^[-*•]\s+(?=(?:t|text|card|frame|doc|box|rect|ell|ellipse|oval|path|pen|formula|eq|math|svg|sketch|step|img|image|->|<->|arr|arrow|cir|circle|ul|hl|ptr|point|focus|rlayer|raster|brush|grad|heat|fill|erase|mask|crop|m|move|s|style|txt|rm|del|layout|snap|arch|archive)\b)/i, '');
  // Normalize LLM coordinate variants outside quotes: "@ (120, 240)" / "@(120, 240)" -> "@120,240"
  let out = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && inQuotes && i + 1 < line.length) {
      out += ch + line[i + 1];
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      out += ch;
      continue;
    }
    if (!inQuotes && ch === '@') {
      const rest = line.slice(i);
      const parenMatch = rest.match(/^@\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/);
      if (parenMatch) {
        out += `@${parenMatch[1]},${parenMatch[2]}`;
        i += parenMatch[0].length - 1;
        continue;
      }
      const spaceAfterAt = rest.match(/^@\s+(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
      if (spaceAfterAt) {
        out += `@${spaceAfterAt[1]},${spaceAfterAt[2]}`;
        i += spaceAfterAt[0].length - 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function parseSingleLine(rawLine: string): BoardOp | null {
  const line = normalizeSyncDslLine(rawLine);
  if (!line || line.startsWith('//') || line.startsWith('#') || line.startsWith('```')) {
    return null;
  }

  const tokens = tokenizeLine(line);
  if (tokens.length === 0) return null;

  const cmd = tokens[0].toLowerCase();

  // Infix arrow shorthand LLMs naturally produce: `<from> -> <to> ["label"] [style=dash] [#color]`
  if (tokens.length >= 3 && (tokens[1] === '->' || tokens[1] === '<->')) {
    const fromId = tokens[0];
    const arrowTok = tokens[1];
    const toId = tokens[2];
    const mods = parseModifiers(tokens.slice(3));
    const lineStyle = (mods.kv.style === 'dash' || mods.flags.has('dash') ? 'dash' : 'solid') as
      | 'solid'
      | 'dash';
    return {
      op: 'connect',
      id: mods.kv.id,
      fromId,
      toId,
      label: mods.extraStrings[0],
      lineStyle,
      color: mods.color,
      bidirectional: arrowTok === '<->',
    };
  }

  // t <id> "<text>" [@pos] [#color] [sz=s|m|l] [v=plain|pill|callout|margin]
  if (cmd === 't' || cmd === 'text') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const text = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    const sz = mods.kv.sz as 's' | 'm' | 'l' | undefined;
    const variant = (mods.kv.v || mods.kv.variant) as 'plain' | 'pill' | 'callout' | 'margin' | undefined;
    return {
      op: 'text',
      id,
      text,
      pos: mods.pos ?? { kind: 'auto' },
      color: mods.color,
      size: sz && ['s', 'm', 'l'].includes(sz) ? sz : 'm',
      variant: variant && ['plain', 'pill', 'callout', 'margin'].includes(variant) ? variant : 'callout',
      anchorId: mods.kv.anchor,
    };
  }

  // formula <id> "<tex>" [@pos] [#color] ["caption"] [w=380]
  if (cmd === 'formula' || cmd === 'eq' || cmd === 'math') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const tex = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    return {
      op: 'formula',
      id,
      tex,
      caption: mods.extraStrings[0],
      pos: mods.pos ?? { kind: 'auto' },
      color: mods.color,
      w: parseNum(mods.kv.w),
    };
  }

  // step <id> ["01"] "<title>" "<body>" [@pos] [w=344] [#color]
  if (cmd === 'step') {
    if (tokens.length < 4) return null;
    const id = tokens[1];
    const first = unquote(tokens[2]);
    const second = unquote(tokens[3]);
    let indexLabel = '•';
    let title = first;
    let body = second;
    let modStart = 4;
    if (tokens[4] && isQuoted(tokens[4])) {
      indexLabel = first;
      title = second;
      body = unquote(tokens[4]);
      modStart = 5;
    }
    const mods = parseModifiers(tokens.slice(modStart));
    return {
      op: 'step',
      id,
      indexLabel,
      title,
      body,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      color: mods.color,
    };
  }

  // inline svg <id> ["title"] "<svg>...</svg>" [@pos] [w=460] [h=264] [#color]
  if (cmd === 'svg' || cmd === 'sketch') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    if (mods.extraStrings.length === 0) return null;
    const hasTitle = mods.extraStrings.length >= 2;
    const title = hasTitle ? mods.extraStrings[0] : undefined;
    const markup = hasTitle ? mods.extraStrings[1] : mods.extraStrings[0];
    return {
      op: 'svg',
      id,
      title,
      markup,
      append: false,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      h: parseNum(mods.kv.h),
      color: mods.color,
    };
  }

  // card <id> "<title>" "<body_md>" [@pos] [w=260] [#color]
  if (cmd === 'card') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const title = unquote(tokens[2]);
    let body = '';
    let modStart = 3;
    if (tokens[3] && isQuoted(tokens[3])) {
      body = unquote(tokens[3]);
      modStart = 4;
    }
    const mods = parseModifiers(tokens.slice(modStart));
    return {
      op: 'card',
      id,
      title,
      body,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      color: mods.color,
    };
  }

  // frame <id> "<title>" [@pos] [w=480] [h=360] [kind=doc|stage|group] [#color]
  if (cmd === 'frame') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const title = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    const kind = (mods.kv.kind || (mods.flags.has('doc') ? 'doc' : undefined)) as
      | 'doc'
      | 'stage'
      | 'group'
      | undefined;
    return {
      op: 'frame',
      id,
      title,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      h: parseNum(mods.kv.h),
      kind: kind && ['doc', 'stage', 'group'].includes(kind) ? kind : 'group',
      color: mods.color,
    };
  }

  // inline single-line doc: doc <frame_id> "markdown..." or doc <frame_id> +"append"
  if (cmd === 'doc') {
    if (tokens.length < 3) return null;
    const target = tokens[1];
    const rest = tokens.slice(2);
    const frameMod = rest.find((t) => t.startsWith('@in:'));
    const frameId = frameMod ? frameMod.slice(4) : target;
    const textTok = rest.find((t) => isQuoted(t) || t.startsWith('+"'));
    if (!textTok) return null;
    const append = textTok.startsWith('+');
    const markdown = unquote(append ? textTok.slice(1) : textTok);
    return {
      op: 'doc',
      id: target,
      frameId,
      markdown,
      append,
    };
  }

  // box <id> "<label>" [@pos] [w=160] [h=64] [#color] [fill=soft|solid|none]
  if (cmd === 'box' || cmd === 'rect') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const label = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    const fill = mods.kv.fill as 'soft' | 'solid' | 'none' | undefined;
    return {
      op: 'box',
      id,
      label,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      h: parseNum(mods.kv.h),
      color: mods.color,
      fillStyle: fill && ['soft', 'solid', 'none'].includes(fill) ? fill : 'soft',
    };
  }

  // ell <id> "<label>" [@pos] [w=120] [h=72] [#color] [fill=soft|solid|none]
  if (cmd === 'ell' || cmd === 'ellipse' || cmd === 'oval') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const label = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    const fill = mods.kv.fill as 'soft' | 'solid' | 'none' | undefined;
    return {
      op: 'ellipse',
      id,
      label,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      h: parseNum(mods.kv.h),
      color: mods.color,
      fillStyle: fill && ['soft', 'solid', 'none'].includes(fill) ? fill : 'soft',
    };
  }

  // path <id> @x,y "0,0 40,-15 80,5" [#color] [w=2] [smooth] [closed]
  if (cmd === 'path' || cmd === 'pen') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    const pointsStr = mods.extraStrings[0] ?? '';
    const points = parsePoints(pointsStr);
    if (points.length < 2) return null;
    return {
      op: 'path',
      id,
      pos: mods.pos ?? { kind: 'abs', x: 0, y: 0 },
      points,
      color: mods.color,
      strokeWidth: parseNum(mods.kv.w) ?? 2.5,
      smooth: mods.flags.has('smooth') || !mods.flags.has('sharp'),
      closed: mods.flags.has('closed'),
    };
  }

  // -> <from> <to> ["label"] [style=solid|dash] [#color] [id=e1]
  // <-> <from> <to> ["label"] ...
  if (cmd === '->' || cmd === '<->' || cmd === 'arr' || cmd === 'arrow') {
    if (tokens.length < 3) return null;
    const fromId = tokens[1];
    const toId = tokens[2];
    const mods = parseModifiers(tokens.slice(3));
    const lineStyle = (mods.kv.style === 'dash' || mods.flags.has('dash') ? 'dash' : 'solid') as
      | 'solid'
      | 'dash';
    return {
      op: 'connect',
      id: mods.kv.id,
      fromId,
      toId,
      label: mods.extraStrings[0],
      lineStyle,
      color: mods.color,
      bidirectional: cmd === '<->',
    };
  }

  // cir <target_id|@x,y,r> [#color] ["label"]
  // ul <target_id> [#color]
  // hl <target_id> [#color]
  if (cmd === 'cir' || cmd === 'circle' || cmd === 'ul' || cmd === 'hl') {
    if (tokens.length < 2) return null;
    const kind =
      cmd === 'ul' ? 'underline' : cmd === 'hl' ? 'highlight' : 'circle';
    const targetTok = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    let targetId: string | undefined;
    let pos: PositionSpec | undefined = mods.pos;
    let radius = parseNum(mods.kv.r);

    if (targetTok.startsWith('@')) {
      const m3 = targetTok.slice(1).match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?$/);
      if (m3) {
        pos = { kind: 'abs', x: Number(m3[1]), y: Number(m3[2]) };
        if (m3[3]) radius = Number(m3[3]);
      } else {
        pos = parsePosition(targetTok);
      }
    } else {
      targetId = targetTok;
    }

    return {
      op: 'annotate',
      id: mods.kv.id,
      kind,
      targetId,
      pos,
      radius,
      color: mods.color ?? (kind === 'highlight' ? 'yellow' : kind === 'underline' ? 'amber' : 'red'),
      label: mods.extraStrings[0],
    };
  }

  // ptr <target_id|@x,y> ["label"] [ttl=4s] [#color]
  if (cmd === 'ptr' || cmd === 'point') {
    if (tokens.length < 2) return null;
    const targetTok = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    return {
      op: 'pointer',
      targetId: targetTok.startsWith('@') ? undefined : targetTok,
      pos: targetTok.startsWith('@') ? parsePosition(targetTok) : mods.pos,
      label: mods.extraStrings[0],
      ttlMs: parseTtlMs(mods.kv.ttl) ?? 4500,
      color: mods.color ?? 'blue',
    };
  }

  // focus <target_id>
  if (cmd === 'focus') {
    if (tokens.length < 2) return null;
    return { op: 'focus', targetId: tokens[1] };
  }

  // rlayer <id> [@pos] [w=480] [h=320] [z=below|above]
  if (cmd === 'rlayer' || cmd === 'raster') {
    if (tokens.length < 2) return null;
    const id = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    return {
      op: 'rlayer',
      id,
      pos: mods.pos ?? { kind: 'abs', x: 80, y: 80 },
      w: parseNum(mods.kv.w) ?? 560,
      h: parseNum(mods.kv.h) ?? 380,
      layerPosition: mods.kv.z === 'above' ? 'above' : 'below',
    };
  }

  // brush <rid> <kind> #color [w=12] [a=0.7] "x1,y1 x2,y2 ..."
  if (cmd === 'brush') {
    if (tokens.length < 4) return null;
    const layerId = tokens[1];
    const brushKind = tokens[2].toLowerCase() as RasterBrushKind;
    const validBrushes: RasterBrushKind[] = [
      'pencil',
      'marker',
      'highlighter',
      'airbrush',
      'watercolor',
      'chalk',
      'eraser',
    ];
    const mods = parseModifiers(tokens.slice(3));
    const points = parsePoints(mods.extraStrings[0] ?? '');
    if (points.length < 1) return null;
    const rasterOp: RasterOp = {
      kind: 'brush',
      brush: validBrushes.includes(brushKind) ? brushKind : 'marker',
      color: mods.color ?? 'blue',
      width: parseNum(mods.kv.w) ?? 12,
      alpha: parseNum(mods.kv.a) ?? (brushKind === 'highlighter' ? 0.35 : brushKind === 'watercolor' ? 0.45 : 0.85),
      points,
    };
    return { op: 'raster_op', layerId, rasterOp };
  }

  // grad <rid> linear|radial @x1,y1->@x2,y2 #c1->#c2 [a=0.5]
  if (cmd === 'grad') {
    if (tokens.length < 5) return null;
    const layerId = tokens[1];
    const mode = tokens[2] === 'radial' ? 'radial' : 'linear';
    const coordMatch = tokens[3].match(
      /^@?(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)->@?(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/
    );
    const colorMatch = tokens[4].match(/^#?([A-Za-z0-9]+)->#?([A-Za-z0-9]+)$/);
    if (!coordMatch || !colorMatch) return null;
    const mods = parseModifiers(tokens.slice(5));
    return {
      op: 'raster_op',
      layerId,
      rasterOp: {
        kind: 'grad',
        mode,
        x1: Number(coordMatch[1]),
        y1: Number(coordMatch[2]),
        x2: Number(coordMatch[3]),
        y2: Number(coordMatch[4]),
        c1: colorMatch[1],
        c2: colorMatch[2],
        alpha: parseNum(mods.kv.a) ?? 0.45,
      },
    };
  }

  // heat <rid> "x,y,r,v x,y,r,v" [a=0.6]
  if (cmd === 'heat') {
    if (tokens.length < 3) return null;
    const layerId = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    const rawSpots = (mods.extraStrings[0] ?? tokens.slice(2).join(' ')).trim();
    const spots: Array<{ x: number; y: number; r: number; v: number }> = [];
    for (const part of rawSpots.split(/\s+/)) {
      if (part.includes('=')) continue;
      const clean = part.replace(/^[([ ]+|[)\] ]+$/g, '');
      const nums = clean.split(',').map(Number);
      if (nums.length >= 3 && nums.every((n) => Number.isFinite(n))) {
        spots.push({
          x: nums[0],
          y: nums[1],
          r: nums[2],
          v: nums[3] ?? 0.8,
        });
      }
    }
    if (spots.length === 0) return null;
    return {
      op: 'raster_op',
      layerId,
      rasterOp: {
        kind: 'heat',
        spots,
        alpha: parseNum(mods.kv.a) ?? 0.55,
      },
    };
  }

  // fill <rid> @x,y #color [tol=20]
  if (cmd === 'fill') {
    if (tokens.length < 4) return null;
    const layerId = tokens[1];
    const pos = parsePosition(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    if (pos.kind !== 'abs') return null;
    return {
      op: 'raster_op',
      layerId,
      rasterOp: {
        kind: 'fill',
        x: pos.x ?? 0,
        y: pos.y ?? 0,
        color: mods.color ?? 'blue',
        tolerance: parseNum(mods.kv.tol) ?? 24,
      },
    };
  }

  // erase <rid> [w=24] "x1,y1 x2,y2 ..."
  if (cmd === 'erase') {
    if (tokens.length < 3) return null;
    const layerId = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    const points = parsePoints(mods.extraStrings[0] ?? '');
    if (points.length === 0) return null;
    return {
      op: 'raster_op',
      layerId,
      rasterOp: {
        kind: 'erase',
        width: parseNum(mods.kv.w) ?? 24,
        points,
      },
    };
  }

  // mask <img_id> reveal|dim @x,y,w,h [r=12]
  if (cmd === 'mask') {
    if (tokens.length < 4) return null;
    const imageId = tokens[1];
    const mode = tokens[2] === 'dim' ? 'dim' : 'reveal';
    const rectMatch = tokens[3].replace(/^@/, '').match(/^(\d+),(\d+),(\d+),(\d+)$/);
    if (!rectMatch) return null;
    const mods = parseModifiers(tokens.slice(4));
    return {
      op: 'mask',
      imageId,
      mask: {
        mode,
        x: Number(rectMatch[1]),
        y: Number(rectMatch[2]),
        w: Number(rectMatch[3]),
        h: Number(rectMatch[4]),
        r: parseNum(mods.kv.r) ?? 12,
      },
    };
  }

  // img <id> "<url_or_wiki_query>" @<pos> [w=240] [h=180] ["<caption>"] [#color]
  if (cmd === 'img' || cmd === 'image') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const src = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    return {
      op: 'image',
      id,
      src,
      pos: mods.pos ?? { kind: 'auto' },
      w: parseNum(mods.kv.w),
      h: parseNum(mods.kv.h),
      caption: mods.extraStrings[0],
      color: mods.color,
    };
  }

  // crop <img_id> @x,y,w,h
  if (cmd === 'crop') {
    if (tokens.length < 3) return null;
    const imageId = tokens[1];
    const rectMatch = tokens[2].replace(/^@/, '').match(/^(\d+),(\d+),(\d+),(\d+)$/);
    if (!rectMatch) return null;
    return {
      op: 'crop',
      imageId,
      rect: {
        x: Number(rectMatch[1]),
        y: Number(rectMatch[2]),
        w: Number(rectMatch[3]),
        h: Number(rectMatch[4]),
      },
    };
  }

  // m <id> @pos
  if (cmd === 'm' || cmd === 'move') {
    if (tokens.length < 3) return null;
    return {
      op: 'move',
      id: tokens[1],
      pos: parsePosition(tokens[2]),
    };
  }

  // s <id> [#color] [opacity=0.5] [w=200] [h=120]
  if (cmd === 's' || cmd === 'style') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const mods = parseModifiers(tokens.slice(2));
    return {
      op: 'style',
      id,
      color: mods.color,
      opacity: parseNum(mods.kv.opacity ?? mods.kv.a),
      w: parseNum(mods.kv.w),
      h: parseNum(mods.kv.h),
    };
  }

  // txt <id> "new text" OR txt <id> +"append"
  if (cmd === 'txt') {
    if (tokens.length < 3) return null;
    const id = tokens[1];
    const rawVal = tokens[2];
    const append = rawVal.startsWith('+');
    const text = unquote(append ? rawVal.slice(1) : rawVal);
    return { op: 'txt', id, text, append };
  }

  // rm <id1> [id2 ...]
  if (cmd === 'rm' || cmd === 'del') {
    if (tokens.length < 2) return null;
    const ids = tokens
      .slice(1)
      .flatMap((t) => t.split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) return null;
    return { op: 'remove', ids };
  }

  // layout <id1,id2,...> row|col|grid|tree [gap=24]
  if (cmd === 'layout') {
    if (tokens.length < 3) return null;
    const ids = tokens[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const mode = tokens[2].toLowerCase() as 'row' | 'col' | 'grid' | 'tree';
    const mods = parseModifiers(tokens.slice(3));
    return {
      op: 'layout',
      ids,
      mode: ['row', 'col', 'grid', 'tree'].includes(mode) ? mode : 'row',
      gap: parseNum(mods.kv.gap) ?? 28,
    };
  }

  // snap "<title>" ["summary"] [tags=a,b]
  if (cmd === 'snap') {
    if (tokens.length < 2) return null;
    const title = unquote(tokens[1]);
    const mods = parseModifiers(tokens.slice(2));
    return {
      op: 'snap',
      title,
      summary: mods.extraStrings[0],
      tags: mods.kv.tags
        ? mods.kv.tags.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined,
    };
  }

  // arch <id1,id2|frame_id> "<title>" ["summary"] [keep|clear]
  if (cmd === 'arch' || cmd === 'archive') {
    if (tokens.length < 3) return null;
    const ids = tokens[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const title = unquote(tokens[2]);
    const mods = parseModifiers(tokens.slice(3));
    const clear = !mods.flags.has('keep');
    return {
      op: 'archive',
      ids,
      title,
      summary: mods.extraStrings[0],
      clear,
    };
  }

  return null;
}

/**
 * Incremental streaming SyncDSL parser.
 * Feed arbitrary LLM token chunks; yields complete BoardOps immediately as lines finish,
 * streams sub-line tokens inside `doc <id> <<< ... >>>` live,
 * and streams multi-line `svg <id> ... <<< ... >>>` blocks shape-by-shape!
 */
export class StreamingDSLParser {
  private buffer = '';
  private activeDoc: {
    id: string;
    frameId: string;
    started: boolean;
    append: boolean;
    midLine: boolean;
  } | null = null;
  private activeSvg: {
    id: string;
    title?: string;
    pos: PositionSpec;
    w?: number;
    h?: number;
    color?: string;
    started: boolean;
    append: boolean;
  } | null = null;

  feed(chunk: string): BoardOp[] {
    this.buffer += chunk;
    const ops: BoardOp[] = [];

    let newlineIdx = this.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newlineIdx + 1);
      const emitted = this.processLine(line);
      if (emitted) ops.push(emitted);
      newlineIdx = this.buffer.indexOf('\n');
    }

    // True sub-line token streaming inside activeDoc blocks (drives live ChatGPT-style orb!)
    if (this.activeDoc && this.buffer.length > 0) {
      const raw = this.buffer.replace(/\r$/, '');
      const trimmed = raw.trim();
      const couldBeFence =
        !this.activeDoc.midLine &&
        (trimmed === '' ||
          ((trimmed.startsWith('>') || (!this.activeDoc.started && trimmed.startsWith('<'))) &&
            trimmed.length <= 3));
      if (!couldBeFence) {
        const isFirstChunk = !this.activeDoc.started && !this.activeDoc.append;
        this.activeDoc.started = true;
        this.activeDoc.midLine = true;
        this.buffer = '';
        ops.push({
          op: 'doc',
          id: this.activeDoc.id,
          frameId: this.activeDoc.frameId,
          markdown: raw,
          append: !isFirstChunk,
        });
      }
    }

    return ops;
  }

  flush(): BoardOp[] {
    const ops: BoardOp[] = [];
    if (this.buffer.trim().length > 0) {
      const emitted = this.processLine(this.buffer.replace(/\r$/, ''));
      if (emitted) ops.push(emitted);
    }
    this.buffer = '';
    this.activeDoc = null;
    this.activeSvg = null;
    return ops;
  }

  private processLine(line: string): BoardOp | null {
    const trimmed = line.trim();

    if (this.activeDoc) {
      if (!this.activeDoc.midLine && trimmed === '>>>') {
        this.activeDoc = null;
        return null;
      }
      if (!this.activeDoc.midLine && !this.activeDoc.started && trimmed === '<<<') {
        this.activeDoc.started = true;
        return null;
      }
      const wasMidLine = this.activeDoc.midLine;
      const isFirstChunk = !wasMidLine && !this.activeDoc.started && !this.activeDoc.append;
      this.activeDoc.started = true;
      this.activeDoc.midLine = false;
      return {
        op: 'doc',
        id: this.activeDoc.id,
        frameId: this.activeDoc.frameId,
        markdown: `${line}\n`,
        append: wasMidLine || !isFirstChunk,
      };
    }

    if (this.activeSvg) {
      if (trimmed === '>>>') {
        this.activeSvg = null;
        return null;
      }
      if (!this.activeSvg.started && trimmed === '<<<') {
        this.activeSvg.started = true;
        return null;
      }
      const append = this.activeSvg.started || this.activeSvg.append;
      this.activeSvg.started = true;
      return {
        op: 'svg',
        id: this.activeSvg.id,
        title: this.activeSvg.title,
        markup: `${line}\n`,
        append,
        pos: this.activeSvg.pos,
        w: this.activeSvg.w,
        h: this.activeSvg.h,
        color: this.activeSvg.color,
      };
    }

    // Check if entering a multi-line doc block:
    //   doc f1 <<<
    //   doc d1 @in:f1 <<<
    //   doc f1 +<<<
    //   doc f1 (followed by <<< on next line)
    const docBlockMatch = trimmed.match(
      /^doc\s+([A-Za-z0-9_-]+)(?:\s+@in:([A-Za-z0-9_-]+))?(?:\s+(\+?<<<))?$/i
    );
    if (docBlockMatch) {
      const id = docBlockMatch[1];
      const frameId = docBlockMatch[2] || id;
      const marker = docBlockMatch[3];
      const append = marker === '+<<<';
      this.activeDoc = {
        id,
        frameId,
        started: Boolean(marker),
        append,
        midLine: false,
      };
      if (!append) {
        return {
          op: 'doc',
          id,
          frameId,
          markdown: '',
          append: false,
        };
      }
      return null;
    }

    // Check if entering a multi-line svg / sketch block:
    //   svg fig1 ["Title"] [@64,144] [w=460] [h=264] [#color] <<<
    const normalized = normalizeSyncDslLine(line);
    const svgTokens = tokenizeLine(normalized);
    if (
      svgTokens.length >= 3 &&
      (svgTokens[0].toLowerCase() === 'svg' || svgTokens[0].toLowerCase() === 'sketch') &&
      (svgTokens[svgTokens.length - 1] === '<<<' || svgTokens[svgTokens.length - 1] === '+<<<')
    ) {
      const id = svgTokens[1];
      const append = svgTokens[svgTokens.length - 1] === '+<<<';
      const mods = parseModifiers(svgTokens.slice(2, -1));
      this.activeSvg = {
        id,
        title: mods.extraStrings[0],
        pos: mods.pos ?? { kind: 'auto' },
        w: parseNum(mods.kv.w),
        h: parseNum(mods.kv.h),
        color: mods.color,
        started: false,
        append,
      };
      return null;
    }

    return parseSingleLine(line);
  }
}

export function parseSyncDSL(text: string): BoardOp[] {
  const parser = new StreamingDSLParser();
  const ops = parser.feed(text);
  return ops.concat(parser.flush());
}
