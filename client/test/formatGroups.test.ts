// The groups the formats are listed under, in the format chip and File › Convert To (ui/formats.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONVERT_ORDER, FORMAT_GROUPS, FORMATS, PICTURE_CONVERT_ORDER, VECTOR_CONVERT_ORDER, convertGroups, convertTargets, formatAllows, formatGroup } from '../src/ui/formats.ts';

test('every format that can be converted to is in a group, so none falls under Popular by default', () => {
  const grouped = new Set(FORMAT_GROUPS.flatMap((g) => g.kinds));
  for (const kind of [...CONVERT_ORDER, ...PICTURE_CONVERT_ORDER, ...VECTOR_CONVERT_ORDER]) assert.ok(grouped.has(kind), `${kind} is in no group`);
});

test('each group heading appears once in the list of formats', () => {
  for (const from of ['docx', 'md', 'pdf', 'png', 'svg', 'eml', 'ipynb'] as const) {
    const headings = convertTargets(from).map(formatGroup).filter((g, i, all) => i === 0 || g !== all[i - 1]);
    assert.equal(new Set(headings).size, headings.length, `${from}: ${headings.join(', ')}`);
  }
});

test('an email message and a notebook are listed with the documents', () => {
  assert.equal(formatGroup('eml'), 'documents');
  assert.equal(formatGroup('ipynb'), 'documents');
});

test('Markdown takes comments, which it keeps as CriticMarkup', () => {
  assert.ok(formatAllows(FORMATS.md, { kind: 'insertComment' }));
  assert.ok(!formatAllows(FORMATS.txt, { kind: 'insertComment' }));
});

test('every kind of file has Version History, Trash and Options, whatever its editor (QA 6.04)', () => {
  for (const kind of ['docx', 'md', 'txt', 'largetext', 'xlsx', 'csv', 'pptx', 'png', 'svg', 'pdf'] as const) {
    for (const name of ['versionHistory', 'trash', 'options', 'searchAll'] as const) {
      assert.ok(formatAllows(FORMATS[kind], { kind: 'dialog', name }), `${kind} lacks ${name}`);
    }
  }
});

test('pictures, drawings and the text editor offer no page views, ruler, page gaps or formatting marks (QA 6.15)', () => {
  const pageCommands = [{ kind: 'viewMode', mode: 'print' }, { kind: 'toggleGrid' }, { kind: 'toggleRuler' }, { kind: 'toggleCollapsePages' }, { kind: 'toggleFormattingMarks' }] as const;
  for (const kind of ['png', 'svg', 'largetext'] as const) for (const action of pageCommands) assert.ok(!formatAllows(FORMATS[kind], action), `${kind}: ${action.kind}`);
  for (const kind of ['docx', 'md', 'pdf'] as const) for (const action of pageCommands) assert.ok(formatAllows(FORMATS[kind], action), `${kind}: ${action.kind}`);
  // Nothing can be typed into them, so Insert › Date and Time and Symbol have nothing to do.
  for (const kind of ['png', 'svg', 'pdf'] as const) assert.ok(!formatAllows(FORMATS[kind], { kind: 'insertText', text: '' }), kind);
});

test('Next and Previous Heading and Table only where the format has them (QA 6.15)', () => {
  const jump = (to: 'heading' | 'table') => ({ kind: 'jump', to, backward: false }) as const;
  for (const kind of ['largetext', 'txt'] as const) {
    assert.ok(!formatAllows(FORMATS[kind], jump('table')), kind);
    assert.ok(!formatAllows(FORMATS[kind], jump('heading')), kind);
  }
  assert.ok(formatAllows(FORMATS.md, jump('heading')));
  assert.ok(formatAllows(FORMATS.md, jump('table')));
  assert.ok(formatAllows(FORMATS.docx, jump('table')));
  assert.ok(!formatAllows(FORMATS.opml, jump('table')));
});

test('a workbook and a deck offer none of a document’s views, rulers or formatting marks, which their editors do not show (4.14)', () => {
  for (const kind of ['xlsx', 'csv', 'pptx'] as const) {
    for (const action of [{ kind: 'viewMode', mode: 'flow' }, { kind: 'toggleGrid' }, { kind: 'toggleRuler' }, { kind: 'toggleCollapsePages' }, { kind: 'toggleFormattingMarks' }] as const) {
      assert.equal(formatAllows(FORMATS[kind], action), false, `${kind} ${action.kind}`);
    }
    assert.ok(formatAllows(FORMATS[kind], { kind: 'zoomBy', factor: 1.25 } as never), `${kind} still zooms`);
  }
  assert.ok(formatAllows(FORMATS.docx, { kind: 'toggleRuler' }));
  assert.ok(formatAllows(FORMATS.docx, { kind: 'viewMode', mode: 'flow' }));
});

test('convertGroups splits the formats to switch to into their groups, in the same order as convertTargets', () => {
  for (const from of ['docx', 'md', 'png', 'svg', 'largetext'] as const) {
    const groups = convertGroups(from);
    assert.deepEqual(
      groups.flatMap((g) => g.kinds),
      convertTargets(from),
      from,
    );
    for (const g of groups) for (const kind of g.kinds) assert.equal(formatGroup(kind), g.group, `${from}: ${kind}`);
    assert.equal(new Set(groups.map((g) => g.group)).size, groups.length, `${from}: a heading twice`);
  }
});
