import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterMatches } from '../src/ui/searchFilter.ts';

test('a search matches any part of the label, in any case', () => {
  assert.ok(filterMatches('Markdown (.md)', 'mark'));
  assert.ok(filterMatches('Markdown (.md)', 'DOWN'));
  assert.ok(filterMatches('Markdown (.md)', '.md'));
  assert.ok(!filterMatches('Markdown (.md)', 'docx'));
});

test('an empty search, or only spaces, matches everything', () => {
  assert.ok(filterMatches('Word Document (.docx)', ''));
  assert.ok(filterMatches('Word Document (.docx)', '   '));
});

test('accents are ignored on either side', () => {
  assert.ok(filterMatches('Présentation (.odp)', 'presentation'));
  assert.ok(filterMatches('Presentation (.odp)', 'présentation'));
});
