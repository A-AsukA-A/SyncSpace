import React, { useMemo } from 'react';

const GREEK_AND_SYMBOLS: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ϵ',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  varpi: 'ϖ',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'ϕ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  nabla: '∇',
  partial: '∂',
  infty: '∞',
  sum: '∑',
  prod: '∏',
  int: '∫',
  iint: '∬',
  oint: '∮',
  lim: 'lim',
  log: 'log',
  ln: 'ln',
  exp: 'exp',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  tanh: 'tanh',
  sinh: 'sinh',
  cosh: 'cosh',
  sec: 'sec',
  csc: 'csc',
  cot: 'cot',
  arcsin: 'arcsin',
  arccos: 'arccos',
  arctan: 'arctan',
  gcd: 'gcd',
  mod: 'mod',
  max: 'max',
  min: 'min',
  sup: 'sup',
  inf: 'inf',
  det: 'det',
  dim: 'dim',
  ker: 'ker',
  Pr: 'Pr',
  arg: 'arg',
  argmax: 'arg max',
  argmin: 'arg min',
  softmax: 'softmax',
  sigmoid: 'sigmoid',
  ReLU: 'ReLU',
  approx: '≈',
  neq: '≠',
  ne: '≠',
  le: '≤',
  leq: '≤',
  ge: '≥',
  geq: '≥',
  ll: '≪',
  gg: '≫',
  pm: '±',
  mp: '∓',
  times: '×',
  div: '÷',
  cdot: '·',
  circ: '∘',
  oplus: '⊕',
  otimes: '⊗',
  odot: '⊙',
  star: '⋆',
  ast: '∗',
  bullet: '•',
  dagger: '†',
  setminus: '∖',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  implies: '⇒',
  impliedby: '⇐',
  longrightarrow: '⟶',
  longleftarrow: '⟵',
  longleftrightarrow: '⟷',
  uparrow: '↑',
  downarrow: '↓',
  nearrow: '↗',
  searrow: '↘',
  iff: '⇔',
  mapsto: '↦',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  supset: '⊃',
  supseteq: '⊇',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  varnothing: '∅',
  forall: '∀',
  exists: '∃',
  propto: '∝',
  equiv: '≡',
  sim: '∼',
  simeq: '≃',
  cong: '≅',
  top: '⊤',
  bot: '⊥',
  perp: '⊥',
  parallel: '∥',
  mid: '∣',
  vert: '|',
  Vert: '‖',
  langle: '⟨',
  rangle: '⟩',
  lfloor: '⌊',
  rfloor: '⌋',
  lceil: '⌈',
  rceil: '⌉',
  angle: '∠',
  triangle: '△',
  because: '∵',
  therefore: '∴',
  neg: '¬',
  lnot: '¬',
  land: '∧',
  wedge: '∧',
  lor: '∨',
  vee: '∨',
  degree: '°',
  dots: '…',
  ldots: '…',
  cdots: '⋯',
  vdots: '⋮',
  ell: 'ℓ',
  hbar: 'ℏ',
  Re: 'ℜ',
  Im: 'ℑ',
  prime: '′',
};

const BIG_OPERATORS = new Set([
  'sum',
  'prod',
  'int',
  'iint',
  'oint',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'argmax',
  'argmin',
]);

const TEXT_FUNC_NAMES = new Set([
  'lim',
  'log',
  'ln',
  'exp',
  'sin',
  'cos',
  'tan',
  'tanh',
  'sinh',
  'cosh',
  'sec',
  'csc',
  'cot',
  'arcsin',
  'arccos',
  'arctan',
  'gcd',
  'mod',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'dim',
  'ker',
  'Pr',
  'arg',
  'argmax',
  'argmin',
  'softmax',
  'sigmoid',
  'ReLU',
]);

const BLACKBOARD_BOLD_MAP: Record<string, string> = {
  R: 'ℝ',
  N: 'ℕ',
  Z: 'ℤ',
  Q: 'ℚ',
  C: 'ℂ',
  E: '𝔼',
  P: 'ℙ',
  F: '𝔽',
  H: 'ℍ',
  I: '𝕀',
  K: '𝕂',
};

const CALLIGRAPHIC_MAP: Record<string, string> = {
  A: '𝒜',
  B: 'ℬ',
  C: '𝒞',
  D: '𝒟',
  E: 'ℰ',
  F: 'ℱ',
  G: '𝒢',
  H: 'ℋ',
  I: 'ℐ',
  J: '𝒥',
  K: '𝒦',
  L: 'ℒ',
  M: 'ℳ',
  N: '𝒩',
  O: '𝒪',
  P: '𝒫',
  Q: '𝒬',
  R: 'ℛ',
  S: '𝒮',
  T: '𝒯',
  U: '𝒰',
  V: '𝒱',
  W: '𝒲',
  X: '𝒳',
  Y: '𝒴',
  Z: '𝒵',
};

const IGNORED_NOOP_COMMANDS = new Set([
  'displaystyle',
  'textstyle',
  'scriptstyle',
  'scriptscriptstyle',
  'limits',
  'nolimits',
  'nonumber',
]);

const SIZE_DELIM_COMMANDS = new Set([
  'big',
  'Big',
  'bigg',
  'Bigg',
  'bigl',
  'bigr',
  'Bigl',
  'Bigr',
  'biggl',
  'biggr',
]);

const DELIM_SYMBOL_COMMANDS: Record<string, string> = {
  '{': '{',
  '}': '}',
  '|': '‖',
  Vert: '‖',
  vert: '|',
  langle: '⟨',
  rangle: '⟩',
  lfloor: '⌊',
  rfloor: '⌋',
  lceil: '⌈',
  rceil: '⌉',
  backslash: '\\',
};

const ALIGNED_ENVS = new Set([
  'aligned',
  'align',
  'align*',
  'gather',
  'gather*',
  'eqnarray',
]);

function preserveTextSpaces(txt: string): string {
  return txt
    .replace(/^ +/, (m) => '\u00A0'.repeat(m.length))
    .replace(/ +$/, (m) => '\u00A0'.repeat(m.length))
    .replace(/ {2,}/g, (m) => ` ${'\u00A0'.repeat(m.length - 1)}`);
}

function splitTopLevelRows(body: string): string[] {
  const useDoubleBackslash = body.includes('\\\\');
  const rows: string[] = [];
  let braceDepth = 0;
  let envDepth = 0;
  let start = 0;
  let i = 0;

  while (i < body.length) {
    if (body.startsWith('\\begin{', i)) {
      envDepth++;
      i += 7;
      continue;
    }
    if (body.startsWith('\\end{', i)) {
      envDepth = Math.max(0, envDepth - 1);
      i += 5;
      continue;
    }
    const ch = body[i];
    if (ch === '\\' && i + 1 < body.length) {
      const next = body[i + 1];
      if (braceDepth === 0 && envDepth === 0) {
        if (useDoubleBackslash && next === '\\') {
          rows.push(body.slice(start, i));
          i += 2;
          // Skip optional LaTeX row spacing like \\[6pt]
          const rest = body.slice(i);
          const optMatch = rest.match(/^\s*\[[^\]]*\]/);
          if (optMatch) {
            i += optMatch[0].length;
          }
          start = i;
          continue;
        }
        if (!useDoubleBackslash && next === '\n') {
          rows.push(body.slice(start, i));
          i += 2;
          start = i;
          continue;
        }
      }
      i += 2;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    i++;
  }
  rows.push(body.slice(start));
  return rows.map((r) => r.trim()).filter(Boolean);
}

function splitTopLevelCells(row: string): string[] {
  const cells: string[] = [];
  let braceDepth = 0;
  let envDepth = 0;
  let start = 0;
  let i = 0;

  while (i < row.length) {
    if (row.startsWith('\\begin{', i)) {
      envDepth++;
      i += 7;
      continue;
    }
    if (row.startsWith('\\end{', i)) {
      envDepth = Math.max(0, envDepth - 1);
      i += 5;
      continue;
    }
    const ch = row[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '&' && braceDepth === 0 && envDepth === 0) {
      cells.push(row.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  cells.push(row.slice(start));
  return cells;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeTexInput(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('$') && s.endsWith('$') && s.length > 2) {
    s = s.slice(1, -1).trim();
  } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length > 4) {
    s = s.slice(2, -2).trim();
  }

  // Collapse double-escaped commands like \\theta or \\frac outside \begin{...}...\end{...}
  const envRegex = /\\begin\{[^}]+\}[\s\S]*?(?:\\end\{[^}]+\}|$)/g;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = envRegex.exec(s)) !== null) {
    out += s.slice(last, match.index).replace(/\\\\([a-zA-Z{},:;!%_$&#])/g, '\\$1');
    out += match[0];
    last = envRegex.lastIndex;
  }
  out += s.slice(last).replace(/\\\\([a-zA-Z{},:;!%_$&#])/g, '\\$1');
  return out;
}

function isSafeCssColor(c: string): boolean {
  return /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{2,20})$/.test(c.trim());
}

class TexParser {
  private s: string;
  private i = 0;

  constructor(tex: string) {
    this.s = normalizeTexInput(tex);
  }

  parseAll(): string {
    const out: string[] = [];
    while (this.i < this.s.length) {
      const ch = this.s[this.i];
      if (ch === '}') {
        break;
      }
      out.push(this.parseAtomWithScripts());
    }
    return out.join('');
  }

  private skipSpace(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }

  private peekCommand(): string | null {
    let idx = this.i;
    while (idx < this.s.length && /\s/.test(this.s[idx])) idx++;
    if (this.s[idx] !== '\\') return null;
    idx++;
    let cmd = '';
    while (idx < this.s.length && /[a-zA-Z]/.test(this.s[idx])) {
      cmd += this.s[idx++];
    }
    return cmd || null;
  }

  private readDelimiter(): string {
    this.skipSpace();
    if (this.i >= this.s.length) return '';
    const ch = this.s[this.i];
    if (ch === '\\') {
      this.i++;
      if (this.i >= this.s.length) return '';
      const next = this.s[this.i];
      if (!/[a-zA-Z]/.test(next)) {
        this.i++;
        return DELIM_SYMBOL_COMMANDS[next] ?? next;
      }
      let cmd = '';
      while (this.i < this.s.length && /[a-zA-Z]/.test(this.s[this.i])) {
        cmd += this.s[this.i++];
      }
      return DELIM_SYMBOL_COMMANDS[cmd] ?? GREEK_AND_SYMBOLS[cmd] ?? cmd;
    }
    this.i++;
    return ch === '.' ? '' : ch;
  }

  private parseGroup(): string {
    this.skipSpace();
    if (this.i >= this.s.length) return '<mrow></mrow>';
    if (this.s[this.i] === '{') {
      this.i++;
      const inner: string[] = [];
      while (this.i < this.s.length && this.s[this.i] !== '}') {
        inner.push(this.parseAtomWithScripts());
      }
      if (this.s[this.i] === '}') this.i++;
      return `<mrow>${inner.join('')}</mrow>`;
    }
    return this.parsePrimary().ml;
  }

  private parseRawBracedText(): string {
    this.skipSpace();
    if (this.s[this.i] !== '{') return this.s[this.i++] ?? '';
    this.i++;
    let depth = 1;
    let buf = '';
    while (this.i < this.s.length && depth > 0) {
      const ch = this.s[this.i++];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      if (depth > 0) buf += ch;
    }
    return buf;
  }

  private parseAtomWithScripts(): string {
    this.skipSpace();
    if (this.i >= this.s.length || this.s[this.i] === '}') return '';

    const primary = this.parsePrimary();
    const base = primary.ml;
    let sub: string | null = null;
    let sup: string | null = null;
    let primeCount = 0;

    while (true) {
      this.skipSpace();
      if (this.i >= this.s.length) break;
      const ch = this.s[this.i];
      if (ch === '\'') {
        this.i++;
        primeCount++;
      } else if (ch === '_' && sub === null) {
        this.i++;
        sub = this.parseGroup();
      } else if (ch === '^' && sup === null) {
        this.i++;
        sup = this.parseGroup();
      } else {
        break;
      }
    }

    let primeNode: string | null = null;
    if (primeCount > 0) {
      const primeGlyph = primeCount === 1 ? '′' : primeCount === 2 ? '″' : primeCount === 3 ? '‴' : '′'.repeat(primeCount);
      primeNode = `<mo>${primeGlyph}</mo>`;
    }

    const effectiveSup = primeNode && sup ? `<mrow>${primeNode}${sup}</mrow>` : primeNode ?? sup;

    if (sub && effectiveSup) {
      return primary.isBigOp
        ? `<munderover>${base}${sub}${effectiveSup}</munderover>`
        : `<msubsup>${base}${sub}${effectiveSup}</msubsup>`;
    }
    if (sub) {
      return primary.isBigOp ? `<munder>${base}${sub}</munder>` : `<msub>${base}${sub}</msub>`;
    }
    if (effectiveSup) {
      return primary.isBigOp ? `<mover>${base}${effectiveSup}</mover>` : `<msup>${base}${effectiveSup}</msup>`;
    }
    return base;
  }

  private parsePrimary(): { ml: string; isBigOp?: boolean } {
    this.skipSpace();
    if (this.i >= this.s.length) return { ml: '' };

    const ch = this.s[this.i];

    if (ch === '{') {
      return { ml: this.parseGroup() };
    }

    if (ch === '\\') {
      this.i++;
      if (this.i >= this.s.length) return { ml: '' };

      // Escaped single-char symbol like \{ \} \% \_ \, \; \! \space
      const next = this.s[this.i];
      if (!/[a-zA-Z]/.test(next)) {
        this.i++;
        if (next === ',' || next === ':' || next === ';') {
          return { ml: '<mspace width="0.18em"/>' };
        }
        if (next === '!') {
          return { ml: '<mspace width="-0.1em"/>' };
        }
        if (next === ' ') {
          return { ml: '<mspace width="0.25em"/>' };
        }
        if (next === '|') {
          return { ml: '<mo>‖</mo>' };
        }
        return { ml: `<mo>${escapeXml(next)}</mo>` };
      }

      let cmd = '';
      while (this.i < this.s.length && /[a-zA-Z]/.test(this.s[this.i])) {
        cmd += this.s[this.i++];
      }

      if (IGNORED_NOOP_COMMANDS.has(cmd)) {
        return { ml: '' };
      }

      if (cmd === 'quad') return { ml: '<mspace width="1em"/>' };
      if (cmd === 'qquad') return { ml: '<mspace width="2em"/>' };
      if (cmd === 'thinspace') return { ml: '<mspace width="0.18em"/>' };
      if (cmd === 'enspace') return { ml: '<mspace width="0.5em"/>' };

      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const num = this.parseGroup();
        const den = this.parseGroup();
        return { ml: `<mfrac>${num}${den}</mfrac>` };
      }

      if (cmd === 'binom') {
        const top = this.parseGroup();
        const bottom = this.parseGroup();
        return {
          ml: `<mrow><mo stretchy="true">(</mo><mfrac linethickness="0">${top}${bottom}</mfrac><mo stretchy="true">)</mo></mrow>`,
        };
      }

      if (cmd === 'sqrt') {
        this.skipSpace();
        if (this.s[this.i] === '[') {
          this.i++;
          let idxBuf = '';
          while (this.i < this.s.length && this.s[this.i] !== ']') {
            idxBuf += this.s[this.i++];
          }
          if (this.s[this.i] === ']') this.i++;
          const body = this.parseGroup();
          const idxMl = new TexParser(idxBuf).parseAll();
          return { ml: `<mroot>${body}<mrow>${idxMl}</mrow></mroot>` };
        }
        return { ml: `<msqrt>${this.parseGroup()}</msqrt>` };
      }

      if (cmd === 'boxed') {
        const inner = this.parseGroup();
        return { ml: `<mrow class="con-math-boxed">${inner}</mrow>` };
      }

      if (cmd === 'color' || cmd === 'textcolor') {
        const rawColor = this.parseRawBracedText().trim();
        const body = this.parseGroup();
        if (isSafeCssColor(rawColor)) {
          return { ml: `<mstyle mathcolor="${escapeXml(rawColor)}">${body}</mstyle>` };
        }
        return { ml: body };
      }

      if (cmd === 'underline') {
        const inner = this.parseGroup();
        return { ml: `<munder accentunder="true">${inner}<mo>̲</mo></munder>` };
      }

      if (cmd === 'text' || cmd === 'textrm' || cmd === 'textsf' || cmd === 'texttt' || cmd === 'mathrm') {
        const txt = preserveTextSpaces(this.parseRawBracedText());
        return { ml: `<mtext>${escapeXml(txt)}</mtext>` };
      }

      if (cmd === 'operatorname') {
        const txt = this.parseRawBracedText();
        return { ml: `<mi mathvariant="normal">${escapeXml(txt)}</mi>` };
      }

      if (cmd === 'mathbb') {
        const txt = this.parseRawBracedText();
        const mapped = Array.from(txt)
          .map((c) => BLACKBOARD_BOLD_MAP[c] ?? c)
          .join('');
        return { ml: `<mi mathvariant="normal">${escapeXml(mapped)}</mi>` };
      }

      if (cmd === 'mathcal') {
        const txt = this.parseRawBracedText();
        const mapped = Array.from(txt)
          .map((c) => CALLIGRAPHIC_MAP[c] ?? c)
          .join('');
        return { ml: `<mi mathvariant="normal">${escapeXml(mapped)}</mi>` };
      }

      if (cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'bm') {
        const body = this.parseGroup();
        return { ml: `<mstyle class="con-math-bold" mathvariant="normal">${body}</mstyle>` };
      }

      if (
        cmd === 'dot' ||
        cmd === 'ddot' ||
        cmd === 'hat' ||
        cmd === 'widehat' ||
        cmd === 'bar' ||
        cmd === 'overline' ||
        cmd === 'vec' ||
        cmd === 'overrightarrow' ||
        cmd === 'tilde' ||
        cmd === 'widetilde'
      ) {
        const inner = this.parseGroup();
        const accentChar =
          cmd === 'dot'
            ? '˙'
            : cmd === 'ddot'
            ? '¨'
            : cmd === 'hat' || cmd === 'widehat'
            ? 'ˆ'
            : cmd === 'vec' || cmd === 'overrightarrow'
            ? '→'
            : cmd === 'tilde' || cmd === 'widetilde'
            ? '˜'
            : '¯';
        return { ml: `<mover accent="true">${inner}<mo>${accentChar}</mo></mover>` };
      }

      if (SIZE_DELIM_COMMANDS.has(cmd)) {
        const d = this.readDelimiter();
        return { ml: d ? `<mo stretchy="true">${escapeXml(d)}</mo>` : '' };
      }

      if (cmd === 'left') {
        const open = this.readDelimiter();
        const inner: string[] = [];
        let close = '';
        while (this.i < this.s.length) {
          if (this.s[this.i] === '}') break;
          if (this.peekCommand() === 'right') {
            this.skipSpace();
            this.i += '\\right'.length;
            close = this.readDelimiter();
            break;
          }
          inner.push(this.parseAtomWithScripts());
        }
        const openMl = open ? `<mo stretchy="true">${escapeXml(open)}</mo>` : '';
        const closeMl = close ? `<mo stretchy="true">${escapeXml(close)}</mo>` : '';
        return { ml: `<mrow>${openMl}${inner.join('')}${closeMl}</mrow>` };
      }

      if (cmd === 'right') {
        const close = this.readDelimiter();
        return { ml: close ? `<mo stretchy="true">${escapeXml(close)}</mo>` : '' };
      }

      if (cmd === 'begin') {
        const env = this.parseRawBracedText().trim();
        const endMarker = `\\end{${env}}`;
        const endIdx = this.s.indexOf(endMarker, this.i);
        const body = endIdx >= 0 ? this.s.slice(this.i, endIdx) : this.s.slice(this.i);
        this.i = endIdx >= 0 ? endIdx + endMarker.length : this.s.length;

        const parsedRows = splitTopLevelRows(body);

        if (ALIGNED_ENVS.has(env)) {
          const isGather = env === 'gather' || env === 'gather*';
          const isEqnarray = env === 'eqnarray';
          const rows = parsedRows
            .map((r) => {
              const cells = splitTopLevelCells(r)
                .map((cell, colIdx) => {
                  const align = isGather
                    ? 'center'
                    : isEqnarray
                    ? colIdx % 3 === 0
                      ? 'right'
                      : colIdx % 3 === 1
                      ? 'center'
                      : 'left'
                    : colIdx % 2 === 0
                    ? 'right'
                    : 'left';
                  return `<mtd columnalign="${align}" style="text-align: ${align};">${new TexParser(cell).parseAll()}</mtd>`;
                })
                .join('');
              return `<mtr>${cells}</mtr>`;
            })
            .join('');
          return {
            ml: `<mtable class="con-math-aligned" rowspacing="0.45em" columnspacing="0.22em"${
              isGather ? ' data-align="gather"' : ''
            }>${rows}</mtable>`,
          };
        }

        const rows = parsedRows
          .map((r) =>
            `<mtr>${splitTopLevelCells(r)
              .map((cell) => `<mtd>${new TexParser(cell).parseAll()}</mtd>`)
              .join('')}</mtr>`
          )
          .join('');
        const table = `<mtable>${rows}</mtable>`;
        if (env === 'bmatrix') return { ml: `<mrow><mo stretchy="true">[</mo>${table}<mo stretchy="true">]</mo></mrow>` };
        if (env === 'pmatrix') return { ml: `<mrow><mo stretchy="true">(</mo>${table}<mo stretchy="true">)</mo></mrow>` };
        if (env === 'vmatrix') return { ml: `<mrow><mo stretchy="true">|</mo>${table}<mo stretchy="true">|</mo></mrow>` };
        if (env === 'Vmatrix') return { ml: `<mrow><mo stretchy="true">‖</mo>${table}<mo stretchy="true">‖</mo></mrow>` };
        if (env === 'Bmatrix') return { ml: `<mrow><mo stretchy="true">{</mo>${table}<mo stretchy="true">}</mo></mrow>` };
        if (env === 'cases') return { ml: `<mrow><mo stretchy="true">{</mo>${table}</mrow>` };
        return { ml: table };
      }

      const sym = GREEK_AND_SYMBOLS[cmd];
      if (sym) {
        if (TEXT_FUNC_NAMES.has(cmd)) {
          return { ml: `<mi mathvariant="normal">${escapeXml(sym)}</mi>`, isBigOp: BIG_OPERATORS.has(cmd) };
        }
        const isIdent = /^[α-ωΑ-Ωa-zA-Zℓℏ]$/.test(sym);
        return {
          ml: isIdent ? `<mi>${sym}</mi>` : `<mo>${escapeXml(sym)}</mo>`,
          isBigOp: BIG_OPERATORS.has(cmd),
        };
      }

      return { ml: `<mi>${escapeXml(cmd)}</mi>` };
    }

    // Number
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (this.i < this.s.length && /[0-9.]/.test(this.s[this.i])) {
        num += this.s[this.i++];
      }
      return { ml: `<mn>${num}</mn>` };
    }

    // Latin letter
    if (/[a-zA-Z]/.test(ch)) {
      this.i++;
      return { ml: `<mi>${ch}</mi>` };
    }

    // CJK / non-ASCII text prose
    if ((ch.codePointAt(0) ?? 0) > 0x2e7f) {
      let textBuf = '';
      while (this.i < this.s.length && (this.s[this.i].codePointAt(0) ?? 0) > 0x2e7f) {
        textBuf += this.s[this.i++];
      }
      return { ml: `<mtext>${escapeXml(textBuf)}</mtext>` };
    }

    // Operators & punctuation
    this.i++;
    if (ch === '\'') return { ml: '<mo>′</mo>' };
    if (ch === '-') return { ml: '<mo>−</mo>' };
    if (ch === '*') return { ml: '<mo>·</mo>' };
    return { ml: `<mo>${escapeXml(ch)}</mo>` };
  }
}

export function texToMathML(tex: string, display = true): string {
  const inner = new TexParser(tex).parseAll();
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display ? 'block' : 'inline'}"><mrow>${inner}</mrow></math>`;
}

export const MathFormula: React.FC<{
  tex: string;
  display?: boolean;
  className?: string;
}> = ({ tex, display = true, className }) => {
  const mathml = useMemo(() => {
    try {
      return texToMathML(tex, display);
    } catch {
      return '';
    }
  }, [tex, display]);

  if (!mathml) {
    return (
      <code className={className} style={{ fontFamily: '"SF Mono", ui-monospace, monospace' }}>
        {tex}
      </code>
    );
  }

  return (
    <span
      className={`${display ? 'con-math-display' : 'con-math-inline'}${className ? ` ${className}` : ''}`}
      dangerouslySetInnerHTML={{ __html: mathml }}
    />
  );
};
