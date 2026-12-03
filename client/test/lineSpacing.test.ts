import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineSpacingLabel } from '../src/ui/lineSpacing.ts';

test('line spacing labels keep their decimal: 1.0, not "1."', () => {
  assert.deepEqual([1, 1.15, 1.5, 2, 2.5, 3].map((n) => lineSpacingLabel(n, 'en')), ['1.0', '1.15', '1.5', '2.0', '2.5', '3.0']);
  assert.equal(lineSpacingLabel(1.15, 'de'), '1,15', 'in the language’s own form');
});
