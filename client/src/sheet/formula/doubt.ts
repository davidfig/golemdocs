// Which formulas to calculate again in a file that a version before 0.71.3 saved, and which of those to leave with the
// result the file has (docs/spreadsheets.md, "Files with old results"). Those versions left old results in what they did not
// write; most of such a file is right, though, and often Excel's own, so only what they can have got wrong is calculated,
// and not where this engine may know less than the program that worked it out.

import { FUNCTIONS } from './functions/index.ts';
import { parseFormula } from './parser.ts';
import type { Node, RefPart, SheetName } from './parser.ts';

/** Whether old versions can have left a formula's result old: it reads another sheet, a name, a table or a range (which may have lost its last rows), or a cell that is gone. */
export function mayBeOld(node: Node): boolean {
  switch (node.t) {
    case 'area':
    case 'cols':
    case 'rows':
    case 'name':
    case 'struct':
      return true;
    case 'cell':
      return !!node.sheet;
    case 'err':
      return node.v.name === '#REF!';
    case 'postfix':
      return node.op === '#' || mayBeOld(node.x);
    case 'unary':
      return mayBeOld(node.x);
    case 'binary':
      return node.op === ':' || mayBeOld(node.a) || mayBeOld(node.b);
    case 'func':
      // (OFFSET and INDIRECT read what they do not name.)
      return !!FUNCTIONS.get(node.name)?.volatile || node.args.some(mayBeOld);
    case 'call':
      return true;
    default:
      return false;
  }
}

/** Functions whose result depends on more than the workbook's cells (the file's name, the time, the language Excel runs in, furigana, a pivot table's cache), or is not Excel's to the last digit. */
const ELSEWHERE = new Set([
  'CELL', 'INFO', 'PHONETIC', 'GETPIVOTDATA', 'NOW', 'TODAY', 'RAND', 'RANDBETWEEN', 'RANDARRAY',
  'DOLLAR', 'VALUE', 'DATEVALUE', 'TIMEVALUE', 'ASC', 'DBCS', 'JIS',
  'FORECAST.ETS', 'FORECAST.ETS.CONFINT', 'FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT',
]);

/** What a formula's names, tables and sheets are. */
export interface Known {
  /** What a name stands for in a formula on the sheet, or null. */
  name(name: string, sheet: SheetName | null): string | null;
  /** Whether a table is there ('' for the one the formula is in). */
  table(name: string): boolean;
  /** Whether all the sheets a reference is on are there, with their cells. */
  sheets(sheet: SheetName): boolean;
}

/** The names a formula gives its own values (LET's and LAMBDA's), in upper case. */
function declared(node: Node): Set<string> {
  const names = new Set<string>();
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    const n = value as Node;
    if (n.t === 'func' && (n.name === 'LET' || n.name === 'LAMBDA')) {
      n.args.slice(0, -1).forEach((a, i) => a.t === 'name' && !a.sheet && (n.name === 'LAMBDA' || i % 2 === 0) && names.add(a.name.toUpperCase()));
    }
    Object.values(value).forEach(walk);
  };
  walk(node);
  return names;
}

/** Where a part of a formula stands: `top`: not in a function's argument; `arg`: an argument taken as a range; `inner`: within one. */
type Place = 'top' | 'arg' | 'inner';

/**
 * Whether a formula may come out otherwise here than in Excel for a reason that is not in the cells. `plain`: it is not an
 * array formula. In a plain one Excel takes one cell of a range in some places and all of it in others; within the
 * arguments of functions this engine does not always take the same.
 */
export function doubtful(node: Node, plain: boolean, known: Known): boolean {
  const own = declared(node);
  const walk = (n: Node, place: Place, depth: number): boolean => {
    const several = plain && place === 'inner';
    const elsewhere = (sheet: SheetName | null): boolean => !!sheet && sheet.book === undefined && !known.sheets(sheet);
    // In a name, a reference that is not fixed moves with the cell in Excel.
    const loose = (...parts: RefPart[]): boolean => depth > 0 && parts.some((p) => !p.abs);
    const within = place === 'top' ? 'top' : 'inner';
    switch (n.t) {
      case 'cell':
        return elsewhere(n.sheet) || loose(n.row, n.col);
      case 'area':
        return several || elsewhere(n.sheet) || loose(n.r0, n.c0, n.r1, n.c1);
      case 'cols':
        return several || n.sheet?.book !== undefined || elsewhere(n.sheet) || loose(n.c0, n.c1);
      case 'rows':
        return several || n.sheet?.book !== undefined || elsewhere(n.sheet) || loose(n.r0, n.r1);
      case 'array':
        return several;
      case 'struct':
        return !known.table(n.table) || (several && !/@|#This Row/i.test(n.spec));
      case 'name': {
        if (!depth && !n.sheet && own.has(n.name.toUpperCase())) return several;
        if (depth > 8 || n.sheet?.book !== undefined || elsewhere(n.sheet)) return true;
        const text = known.name(n.name, n.sheet);
        if (text === null) return true;
        let def: Node;
        try {
          def = parseFormula(text);
        } catch {
          return true;
        }
        // Excel works a name out as an array formula: only one that is a reference or a value stands where it is.
        const simple = ['cell', 'area', 'cols', 'rows', 'num', 'str', 'bool', 'err', 'struct', 'name'].includes(def.t);
        return walk(def, simple ? place : 'inner', depth + 1);
      }
      case 'unary':
        // `@A1:A9` says which cell it takes.
        return walk(n.x, n.op === '@' ? 'arg' : within, depth);
      case 'postfix':
        return n.op === '#' ? several || walk(n.x, 'arg', depth) : walk(n.x, within, depth);
      case 'binary': {
        const reference = n.op === ':' || n.op === ',' || n.op === ' ';
        if (reference && several) return true;
        return walk(n.a, reference ? 'arg' : within, depth) || walk(n.b, reference ? 'arg' : within, depth);
      }
      case 'func': {
        if (n.name === 'LET' || n.name === 'LAMBDA') return n.args.some((a) => walk(a, 'inner', depth));
        const spec = FUNCTIONS.get(n.name);
        if (!spec || ELSEWHERE.has(n.name)) return true;
        // A format of letters (dates, `Standard`) is in the language of the Excel that wrote it.
        if (n.name === 'TEXT' && !(n.args[1]?.t === 'str' && !/[^\d#?.,%+\-() $€£]/.test(n.args[1].v))) return true;
        if (several && ['OFFSET', 'INDIRECT', 'INDEX'].includes(n.name)) return true;
        return n.args.some((a, i) => {
          const kind = spec.lazy ? 'value' : typeof spec.args === 'string' ? spec.args : spec.args[Math.min(i, spec.args.length - 1)];
          return walk(a, kind === 'value' ? within : 'arg', depth);
        });
      }
      // LAMBDA called where it is written.
      case 'call':
        return walk(n.fn, 'inner', depth) || n.args.some((a) => walk(a, 'inner', depth));
      default:
        return false;
    }
  };
  return walk(node, 'top', 0);
}
