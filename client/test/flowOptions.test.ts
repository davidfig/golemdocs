// Flow view's options (src/ui/flowOptions.ts) and the outline panel's headings (src/ui/outlineHeadings.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SYNCED_KEYS } from '../src/settingsSync.ts';
import { FLOW_DEFAULTS, FLOW_KEY, flowOptions, lineCharacters, LINE_LENGTHS, OUTLINE_KEY, parseFlowOptions, setFlowOption, TYPEWRITER_POSITIONS, typewriterFraction } from '../src/ui/flowOptions.ts';
import { headingAt, sameHeadings } from '../src/ui/outlineHeadings.ts';

test('Flow options follow the account', () => {
  assert.ok(SYNCED_KEYS.includes(FLOW_KEY));
});

test('with nothing kept, Flow fills the window and shows page breaks, with the writing modes off', () => {
  assert.deepEqual(parseFlowOptions(null), FLOW_DEFAULTS);
  assert.equal(FLOW_DEFAULTS.lineLength, 'full');
  assert.equal(FLOW_DEFAULTS.pageBreaks, true);
  assert.equal(FLOW_DEFAULTS.focus, false);
  assert.equal(FLOW_DEFAULTS.typewriter, false);
  assert.equal(FLOW_DEFAULTS.typewriterAt, 'middle');
  assert.equal(FLOW_DEFAULTS.outline, false);
});

test('a kept choice is read; a missing, unknown or unreadable one takes its default', () => {
  assert.deepEqual(parseFlowOptions('{"lineLength":"wide","focus":true}'), { ...FLOW_DEFAULTS, lineLength: 'wide', focus: true });
  assert.deepEqual(parseFlowOptions('{"lineLength":"huge","pageBreaks":"yes"}'), FLOW_DEFAULTS);
  assert.deepEqual(parseFlowOptions('not json'), FLOW_DEFAULTS);
  assert.deepEqual(parseFlowOptions('[1,2]'), FLOW_DEFAULTS);
});

test('the typewriter line is kept where chosen, from near the top down to the middle', () => {
  assert.equal(parseFlowOptions('{"typewriter":true,"typewriterAt":"top"}').typewriterAt, 'top');
  assert.equal(parseFlowOptions('{"typewriterAt":"bottom"}').typewriterAt, 'middle', 'an unknown place takes the middle');
  const fractions = TYPEWRITER_POSITIONS.map(typewriterFraction);
  assert.deepEqual(fractions, [...fractions].sort((a, b) => a - b), 'listed top to middle');
  assert.equal(typewriterFraction('middle'), 0.5);
  assert.ok(typewriterFraction('top') > 0 && typewriterFraction('top') < 0.25, 'near the top, with a few lines still showing above');
});

test('line lengths get shorter to longer, and Full Width has no cap', () => {
  const caps = LINE_LENGTHS.map(lineCharacters);
  assert.equal(caps.at(-1), null);
  const numbers = caps.slice(0, -1) as number[];
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b));
});

test('the heading a paragraph is under is the last at or before it', () => {
  const headings = [
    { level: 1, text: 'One', paragraph: 2 },
    { level: 2, text: 'Two', paragraph: 5 },
    { level: 1, text: 'Three', paragraph: 9 },
  ];
  assert.equal(headingAt(headings, 0), -1, 'before the first heading');
  assert.equal(headingAt(headings, 2), 0);
  assert.equal(headingAt(headings, 7), 1);
  assert.equal(headingAt(headings, 9), 2);
  assert.equal(headingAt(headings, 100), 2);
  assert.equal(headingAt([], 3), -1);
});

test('the outline is built again only when its headings change', () => {
  const a = [{ level: 1, text: 'One', paragraph: 0 }];
  assert.ok(sameHeadings(a, [{ level: 1, text: 'One', paragraph: 0 }]));
  assert.ok(!sameHeadings(a, [{ level: 2, text: 'One', paragraph: 0 }]));
  assert.ok(!sameHeadings(a, [{ level: 1, text: 'One!', paragraph: 0 }]));
  assert.ok(!sameHeadings(a, [{ level: 1, text: 'One', paragraph: 1 }]));
  assert.ok(!sameHeadings(a, []));
});

test('whether the outline is open stays on this device; the other choices follow the account', () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  setFlowOption('outline', true);
  setFlowOption('focus', true);
  assert.equal(flowOptions().outline, true);
  assert.equal(store.get(OUTLINE_KEY), '1');
  assert.ok(!SYNCED_KEYS.includes(OUTLINE_KEY));
  const synced = JSON.parse(store.get(FLOW_KEY)!) as Record<string, unknown>;
  assert.equal(synced.focus, true);
  assert.ok(!('outline' in synced));
});

test('keeping the caret still across is off until chosen', () => {
  assert.equal(FLOW_DEFAULTS.typewriterCaret, false);
  assert.equal(parseFlowOptions('{"typewriterCaret":true}').typewriterCaret, true);
  assert.equal(parseFlowOptions('{"typewriterCaret":"yes"}').typewriterCaret, false);
});
