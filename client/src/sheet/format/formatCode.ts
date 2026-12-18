// Format › Format Cells (⌘1): a number format as the dialog's choices (a category, its decimal places, thousands
// separator, currency symbol, how negatives look, or one of its listed types) and back to Excel's en-US code. A code
// the choices cannot make is a Custom one, kept as it is.

import { numberFormat } from './numberFormat.ts';

export const CATEGORIES = ['general', 'number', 'currency', 'accounting', 'date', 'time', 'percent', 'fraction', 'scientific', 'text', 'custom'] as const;
export type FormatCategory = (typeof CATEGORIES)[number];

/** The currency symbols offered ('' for none). */
export const SYMBOLS = ['$', '€', '£', '¥', ''] as const;

/** How negative numbers look: -1,234.10; 1,234.10 in red; (1,234.10); (1,234.10) in red. */
export const NEGATIVES = [0, 1, 2, 3] as const;
export type Negative = (typeof NEGATIVES)[number];

/** The types the Date, Time and Fraction categories list. */
export const TYPES = {
  date: ['m/d/yyyy', 'dddd, mmmm d, yyyy', 'm/d/yy', 'mm/dd/yy', 'yyyy-mm-dd', 'd-mmm', 'd-mmm-yy', 'mmm-yy', 'mmmm d, yyyy', 'm/d/yyyy h:mm'],
  time: ['h:mm AM/PM', 'h:mm:ss AM/PM', 'h:mm', 'h:mm:ss', '[h]:mm:ss', 'mm:ss.0'],
  fraction: ['# ?/?', '# ??/??', '# ???/???', '# ?/2', '# ?/4', '# ?/8', '# ??/16', '# ?/10', '# ??/100'],
} as const satisfies Partial<Record<FormatCategory, readonly string[]>>;

/** The most decimal places Excel allows. */
export const MAX_DECIMALS = 30;

export interface FormatChoice {
  category: FormatCategory;
  /** Number, Currency, Accounting, Percentage, Scientific. */
  decimals: number;
  /** Number: a comma between thousands. */
  thousands: boolean;
  /** Currency, Accounting. */
  symbol: string;
  /** Number, Currency. */
  negative: Negative;
  /** Date, Time, Fraction: the code picked from TYPES. */
  type: string;
  /** Custom: the code itself. */
  custom: string;
}

const places = (decimals: number): string => (decimals > 0 ? '.' + '0'.repeat(Math.min(decimals, MAX_DECIMALS)) : '');
const quoted = (symbol: string): string => (symbol ? `"${symbol}"` : '');

/** A positive part and its negative look, as one code. */
function withNegative(base: string, negative: Negative): string {
  switch (negative) {
    case 0:
      return base;
    case 1:
      return `${base};[Red]${base}`;
    case 2:
      return `${base}_);\\(${base}\\)`;
    case 3:
      return `${base}_);[Red]\\(${base}\\)`;
  }
}

/** The code a choice makes. */
export function formatCode(choice: FormatChoice): string {
  const { decimals } = choice;
  switch (choice.category) {
    case 'general':
      return 'General';
    case 'number':
      return withNegative((choice.thousands ? '#,##0' : '0') + places(decimals), choice.negative);
    case 'currency':
      return withNegative(quoted(choice.symbol) + '#,##0' + places(decimals), choice.negative);
    case 'accounting': {
      const sym = choice.symbol ? quoted(choice.symbol) + '* ' : '* ';
      const n = '#,##0' + places(decimals);
      const zero = '"-"' + '?'.repeat(Math.min(decimals, MAX_DECIMALS));
      return `_(${sym}${n}_);_(${sym}\\(${n}\\);_(${sym}${zero}_);_(@_)`;
    }
    case 'percent':
      return '0' + places(decimals) + '%';
    case 'scientific':
      return '0' + places(decimals) + 'E+00';
    case 'text':
      return '@';
    case 'date':
    case 'time':
    case 'fraction':
      return choice.type;
    case 'custom':
      return choice.custom.trim() || 'General';
  }
}

/**
 * A code written the one way formatCode writes it, so codes from files compare equal to ours: `\$`, a bare `$` and
 * `[$€-409]` become a quoted symbol, `\(` and `\)` plain parentheses, `[RED]` `[Red]`.
 */
export function normalizeCode(code: string): string {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"') {
      const end = code.indexOf('"', i + 1);
      const stop = end < 0 ? code.length : end;
      out += `"${code.slice(i + 1, stop)}"`;
      i = stop;
    } else if (c === '\\' && i + 1 < code.length) {
      const next = code[++i];
      out += next === '(' || next === ')' || next === '-' || next === ' ' ? next : `"${next}"`;
    } else if (c === '[') {
      const end = code.indexOf(']', i);
      const inside = code.slice(i + 1, end < 0 ? code.length : end);
      i = end < 0 ? code.length : end;
      // A currency or locale tag: its symbol, if it has one.
      if (inside.startsWith('$')) {
        const symbol = inside.slice(1).split('-')[0];
        if (symbol) out += `"${symbol}"`;
      } else if (/^red$/i.test(inside)) out += '[Red]';
      else out += `[${inside}]`;
    } else if (c === '$' || c === '€' || c === '£' || c === '¥') {
      out += `"${c}"`;
    } else out += c;
  }
  // Two quoted runs side by side are one.
  return out.replace(/""/g, '');
}

const DEFAULT: FormatChoice = { category: 'general', decimals: 2, thousands: false, symbol: '$', negative: 0, type: '', custom: 'General' };

/** Every code the choices of a category can make, with the choice that makes it (a few decimal places: files rarely use more). */
function* candidates(): Generator<FormatChoice> {
  for (let decimals = 0; decimals <= 10; decimals++) {
    for (const negative of NEGATIVES) {
      for (const thousands of [true, false]) yield { ...DEFAULT, category: 'number', decimals, thousands, negative };
      for (const symbol of SYMBOLS) yield { ...DEFAULT, category: 'currency', decimals, symbol, negative };
    }
    for (const symbol of SYMBOLS) yield { ...DEFAULT, category: 'accounting', decimals, symbol };
    yield { ...DEFAULT, category: 'percent', decimals };
    yield { ...DEFAULT, category: 'scientific', decimals };
  }
  for (const category of ['date', 'time', 'fraction'] as const) for (const type of TYPES[category]) yield { ...DEFAULT, category, type };
}

let known: Map<string, FormatChoice> | null = null;

/** The choices that make a code, or Custom with the code when none do. */
export function describeCode(code: string): FormatChoice {
  if (!code || code === 'General') return { ...DEFAULT };
  if (code === '@') return { ...DEFAULT, category: 'text' };
  if (!known) {
    known = new Map();
    for (const choice of candidates()) {
      const key = normalizeCode(formatCode(choice));
      if (!known.has(key)) known.set(key, choice);
    }
  }
  const found = known.get(normalizeCode(code));
  if (found) return { ...found, custom: code };
  // Not one of ours: a custom code, starting from what it shows best.
  const custom: FormatChoice = { ...DEFAULT, category: 'custom', custom: code };
  return numberFormat(code).isDate ? { ...custom, type: '' } : custom;
}

/** A category's choices as it opens: what `from` had that it shares, and its own defaults. */
export function switchCategory(from: FormatChoice, category: FormatCategory): FormatChoice {
  const next: FormatChoice = { ...from, category };
  if (category === 'date' || category === 'time' || category === 'fraction') {
    const types: readonly string[] = TYPES[category];
    if (!types.includes(next.type)) next.type = types[0];
  }
  if (category === 'custom') next.custom = formatCode(from);
  return next;
}
