// Edit › Find in a PDF shown as its pages: matching a page's characters (src/layout/pdfAnnotator.ts, pageMatches).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileSearch } from '@golemdocs/editor/pattern';
import type { PdfCharacter } from '../src/formats/pdfText.ts';
import { pageMatches } from '../src/layout/pdfAnnotator.ts';

/** One character per letter, the lines given in order. */
function chars(...lines: string[]): PdfCharacter[] {
  return lines.flatMap((text, line) => [...text].map((c, i) => ({ text: c, x0: i, x1: i + 1, top: line, bottom: line + 1, line, user: [0, 0, 0, 0] as [number, number, number, number] })));
}

const search = (text: string, options: { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean } = {}) => compileSearch({ text, caseSensitive: false, wholeWord: false, regex: false, ...options })!;

test('every match on the page, as its first and last characters', () => {
  const page = chars('the lazy dog', 'a lazy cat');
  assert.deepEqual(pageMatches(page, search('lazy'), false), [
    { start: 4, end: 7 },
    { start: 14, end: 17 },
  ]);
});

test('a match may run over the end of a line, which reads as a space', () => {
  const page = chars('quick brown fox', 'jumps over');
  const [m] = pageMatches(page, search('fox jumps'), false);
  assert.deepEqual(m, { start: 12, end: 19 });
});

test('case, whole words and expressions are as in a document', () => {
  const page = chars('Lazy lazybones');
  assert.equal(pageMatches(page, search('lazy', { caseSensitive: true }), false).length, 1);
  assert.equal(pageMatches(page, search('lazy'), true).length, 1);
  assert.deepEqual(pageMatches(page, search('l\\w+s', { regex: true }), false), [{ start: 5, end: 13 }]);
});
