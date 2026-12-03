// The keys of the Insert Equation dialog: structures (a fraction, a root, a sum...) and symbol
// sets, each inserting LaTeX at the caret. A structure marks where the caret goes with `§`; if
// text is selected, it goes there instead.

import { SYMBOLS } from '@golemdocs/docx';
import type { MessageKey } from '../i18n/index.ts';

export interface PaletteKey {
  /** What the key shows. */
  label: string;
  /** LaTeX to insert. */
  insert: string;
  /** The command it inserts, for the tooltip. */
  tip: string;
  /** What a screen reader calls it: a structure's name ("Fraction"); a symbol key is named by its character, which screen readers read by name. */
  name?: MessageKey;
}

export type PaletteId = 'structures' | 'greek' | 'operators' | 'relations' | 'arrows';

const structure = (id: string, label: string, insert: string, tip: string): PaletteKey => ({ label, insert, tip, name: `math.key.${id}` as MessageKey });

const STRUCTURES: PaletteKey[] = [
  structure('frac', 'a⁄b', '\\frac{§}{}', '\\frac'),
  structure('sup', 'xⁿ', '^{§}', '^'),
  structure('sub', 'xₙ', '_{§}', '_'),
  structure('subsup', 'xₙⁿ', '_{§}^{}', '_ ^'),
  structure('sqrt', '√', '\\sqrt{§}', '\\sqrt'),
  structure('root', 'ⁿ√', '\\sqrt[§]{}', '\\sqrt[n]'),
  structure('sum', '∑', '\\sum_{§}^{}', '\\sum'),
  structure('prod', '∏', '\\prod_{§}^{}', '\\prod'),
  structure('int', '∫', '\\int_{§}^{}', '\\int'),
  structure('oint', '∮', '\\oint_{§}', '\\oint'),
  structure('lim', 'lim', '\\lim_{§}', '\\lim'),
  structure('parens', '(  )', '\\left(§\\right)', '\\left( \\right)'),
  structure('brackets', '[  ]', '\\left[§\\right]', '\\left[ \\right]'),
  structure('braces', '{  }', '\\left\\{§\\right\\}', '\\left\\{ \\right\\}'),
  structure('abs', '|  |', '\\left|§\\right|', '\\left| \\right|'),
  structure('angle', '⟨  ⟩', '\\left\\langle §\\right\\rangle', '\\langle \\rangle'),
  structure('binom', '(ⁿₖ)', '\\binom{§}{}', '\\binom'),
  structure('hat', 'x̂', '\\hat{§}', '\\hat'),
  structure('bar', 'x̄', '\\overline{§}', '\\overline'),
  structure('vec', 'x→', '\\vec{§}', '\\vec'),
  structure('matrix', '▦', '\\begin{pmatrix} § & \\\\ & \\end{pmatrix}', 'pmatrix'),
  structure('cases', '{ ▤', '\\begin{cases} § & \\\\ & \\end{cases}', 'cases'),
  structure('aligned', 'a=b', '\\begin{aligned} § &= \\\\ &= \\end{aligned}', 'aligned'),
];

const symbols = (names: string): PaletteKey[] =>
  names
    .split(' ')
    .filter((name) => SYMBOLS[name] !== undefined)
    .map((name) => ({ label: SYMBOLS[name], insert: `\\${name} `, tip: `\\${name}` }));

export const PALETTE: Record<PaletteId, PaletteKey[]> = {
  structures: STRUCTURES,
  greek: symbols(
    'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega',
  ),
  operators: symbols('pm mp times div cdot ast star circ bullet oplus otimes cap cup wedge vee setminus infty partial nabla forall exists neg emptyset ldots cdots vdots ddots'),
  relations: symbols('leq geq neq approx equiv sim simeq cong propto ll gg subset supset subseteq supseteq in notin ni perp parallel mid'),
  arrows: symbols('leftarrow rightarrow leftrightarrow Leftarrow Rightarrow Leftrightarrow uparrow downarrow mapsto longrightarrow hookrightarrow implies iff'),
};

export const PALETTE_TABS: PaletteId[] = ['structures', 'greek', 'operators', 'relations', 'arrows'];

/** Text with a key's LaTeX put in over the selection [from, to), and where the caret goes. */
export function insertKey(value: string, from: number, to: number, key: PaletteKey): { value: string; caret: number } {
  const selected = value.slice(from, to);
  const at = key.insert.indexOf('§');
  const insert = key.insert.replace('§', selected);
  return {
    value: value.slice(0, from) + insert + value.slice(to),
    caret: from + (at < 0 ? insert.length : at + selected.length),
  };
}
