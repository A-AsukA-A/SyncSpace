/**
 * Safe, zero-eval pure-TypeScript mathematical expression evaluator for interactive Plot widgets.
 * Supports arithmetic, right-associative exponentiation (`^`), parentheses, constants (`pi`, `e`),
 * caller-supplied numeric variables, and a strict whitelist of math functions.
 */

const MAX_EXPR_LENGTH = 256;
const MAX_DEPTH = 32;

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  sinh: (x) => Math.sinh(x),
  cosh: (x) => Math.cosh(x),
  tanh: (x) => Math.tanh(x),
  exp: (x) => Math.exp(x),
  log: (x) => Math.log(x),
  ln: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  sign: (x) => Math.sign(x),
  sigmoid: (x) => 1 / (1 + Math.exp(-x)),
  relu: (x) => Math.max(0, x),
  min: (...args) => (args.length > 0 ? Math.min(...args) : Number.NaN),
  max: (...args) => (args.length > 0 ? Math.max(...args) : Number.NaN),
  pow: (a, b) => Math.pow(a, b),
  clamp: (v, lo, hi) => Math.min(Math.max(v, lo), hi),
};

function tokenizeMath(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const n = expr.length;

  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma' });
      i++;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }

    // Numeric literal (digits, optional decimal, optional scientific notation e.g. 1e-4)
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < n && /[0-9]/.test(expr[i + 1]))) {
      const rest = expr.slice(i);
      const numMatch = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
      if (!numMatch) return null;
      const val = Number(numMatch[0]);
      if (!Number.isFinite(val)) return null;
      tokens.push({ kind: 'num', value: val });
      i += numMatch[0].length;
      continue;
    }

    // Identifier
    if (/[A-Za-z_]/.test(ch)) {
      const rest = expr.slice(i);
      const idMatch = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (!idMatch) return null;
      tokens.push({ kind: 'ident', value: idMatch[0] });
      i += idMatch[0].length;
      continue;
    }

    return null;
  }

  return tokens;
}

/**
 * Evaluates a mathematical expression string safely against numeric variables.
 * Returns `Number.NaN` on syntax errors, unknown identifiers, or non-finite outputs.
 */
export function evaluateMathExpr(expr: string, vars: Record<string, number> = {}): number {
  if (typeof expr !== 'string') return Number.NaN;
  const trimmed = expr.trim();
  if (!trimmed || trimmed.length > MAX_EXPR_LENGTH) return Number.NaN;

  const tokens = tokenizeMath(trimmed);
  if (!tokens || tokens.length === 0) return Number.NaN;

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  const parseExpr = (depth: number): number => {
    if (depth > MAX_DEPTH) return Number.NaN;
    let left = parseTerm(depth + 1);
    while (true) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseTerm(depth + 1);
        left = tok.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (depth: number): number => {
    if (depth > MAX_DEPTH) return Number.NaN;
    let left = parsePower(depth + 1);
    while (true) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parsePower(depth + 1);
        left = tok.value === '*' ? left * right : left / right;
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (depth: number): number => {
    if (depth > MAX_DEPTH) return Number.NaN;
    const base = parseUnary(depth + 1);
    const tok = peek();
    if (tok?.kind === 'op' && tok.value === '^') {
      consume();
      const exponent = parsePower(depth + 1); // right-associative
      return Math.pow(base, exponent);
    }
    return base;
  };

  const parseUnary = (depth: number): number => {
    if (depth > MAX_DEPTH) return Number.NaN;
    const tok = peek();
    if (tok?.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const val = parseUnary(depth + 1);
      return tok.value === '-' ? -val : val;
    }
    return parsePrimary(depth + 1);
  };

  const parsePrimary = (depth: number): number => {
    if (depth > MAX_DEPTH) return Number.NaN;
    const tok = consume();
    if (!tok) return Number.NaN;

    if (tok.kind === 'num') {
      return tok.value;
    }

    if (tok.kind === 'lparen') {
      const val = parseExpr(depth + 1);
      const close = consume();
      if (close?.kind !== 'rparen') return Number.NaN;
      return val;
    }

    if (tok.kind === 'ident') {
      const next = peek();
      if (next?.kind === 'lparen') {
        consume(); // '('
        const args: number[] = [];
        if (peek()?.kind !== 'rparen') {
          while (true) {
            args.push(parseExpr(depth + 1));
            if (peek()?.kind === 'comma') {
              consume();
            } else {
              break;
            }
          }
        }
        const close = consume();
        if (close?.kind !== 'rparen') return Number.NaN;
        const lowerFn = tok.value.toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(FUNCTIONS, lowerFn)) return Number.NaN;
        return FUNCTIONS[lowerFn](...args);
      }

      if (Object.prototype.hasOwnProperty.call(vars, tok.value)) {
        const v = vars[tok.value];
        return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN;
      }
      const lower = tok.value.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) {
        return CONSTANTS[lower];
      }
      return Number.NaN;
    }

    return Number.NaN;
  };

  try {
    const result = parseExpr(0);
    if (pos !== tokens.length) return Number.NaN;
    return Number.isFinite(result) ? result : Number.NaN;
  } catch {
    return Number.NaN;
  }
}
