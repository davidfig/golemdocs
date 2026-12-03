// Insert › Date and Time follows the interface language (QA 6.08).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateTimeChoices } from '../src/ui/dateTimeChoices.ts';

const day = new Date(2026, 11, 3, 7, 26);

test('the dates and time are written in the interface language', () => {
  const ja = dateTimeChoices(day, 'ja');
  assert.match(ja[0], /2026年12月3日/);
  assert.match(ja[1], /木曜日/);
  const de = dateTimeChoices(day, 'de');
  assert.match(de[0], /3\. Dezember 2026/);
  assert.equal(de[4], '07:26');
  assert.match(dateTimeChoices(day, 'en')[0], /December 3, 2026/);
});

test('the ISO date is the local day, the same in every language', () => {
  assert.equal(dateTimeChoices(day, 'ja')[3], '2026-12-03');
  assert.equal(dateTimeChoices(new Date(2026, 0, 1, 23, 59), 'en')[3], '2026-01-01');
});
