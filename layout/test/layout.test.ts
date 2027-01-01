import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WordDocument, type Paragraph, type Run, type Table } from '@golemdocs/docx';
import { encodePage, FontSet, GLYPH_INSTANCE_BYTES, layoutDocument, reflowPieceWidth, setFormattingMarks, setReflow, setReflowWidth, type PageLayout } from '../src/index.ts';

// Uses the generated font metrics in client/public/fonts (run `pnpm fonts` first).
const FONT_DIR = path.resolve(import.meta.dirname, '../../client/public/fonts');
const hasFonts = existsSync(path.join(FONT_DIR, 'manifest.json'));
const skip = hasFonts ? {} : { skip: 'run `pnpm fonts` first' };
const fonts = hasFonts ? await FontSet.load(async (p) => JSON.parse(readFileSync(path.join(FONT_DIR, p), 'utf8'))) : null;

const run = (text: string, properties: Run['properties'] = {}): Run => ({
  kind: 'run',
  properties,
  content: [{ kind: 'text', text }],
  attrs: {},
});
const paragraph = (children: Paragraph['children'], properties: Paragraph['properties'] = {}): Paragraph => ({
  kind: 'paragraph',
  properties,
  children,
  attrs: {},
});
const LOREM =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore ' +
  'magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo.';

test('paragraphs wrap inside the margins and paginate', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = Array.from({ length: 80 }, () => paragraph([run(LOREM)]));
  const layout = await layoutDocument(doc, fonts!);
  assert.ok(layout.pages.length >= 4, `${layout.pages.length} pages`);
  const s = layout.sections[0];
  assert.equal(s.width, 612);
  for (const page of layout.pages) {
    for (const line of page.lines) {
      assert.ok(line.x >= s.left - 0.01 && line.x + line.width <= s.left + s.contentWidth + 0.01, 'line inside margins');
      assert.ok(line.y >= s.top - 0.01 && line.y + line.height <= s.height - s.bottom + 0.01, 'line inside margins');
    }
  }
  // Every non-space character becomes a glyph.
  const glyphs = layout.pages.reduce((n, p) => n + p.glyphCount, 0);
  assert.equal(glyphs, 80 * LOREM.replace(/ /g, '').length);
});

test('page number fields in footers', skip, async () => {
  const doc = await WordDocument.create();
  const footer = doc.addHeaderFooter('footer');
  footer.children = [
    paragraph([
      run('Page '),
      { kind: 'run', properties: {}, attrs: {}, content: [{ kind: 'fieldChar', type: 'begin', xml: { name: 'w:fldChar', attrs: {}, children: [] } }] },
      { kind: 'run', properties: {}, attrs: {}, content: [{ kind: 'instrText', text: ' PAGE ' }] },
      { kind: 'run', properties: {}, attrs: {}, content: [{ kind: 'fieldChar', type: 'separate', xml: { name: 'w:fldChar', attrs: {}, children: [] } }] },
      run('1'),
      { kind: 'run', properties: {}, attrs: {}, content: [{ kind: 'fieldChar', type: 'end', xml: { name: 'w:fldChar', attrs: {}, children: [] } }] },
    ]),
  ];
  doc.section.footers.push({ type: 'default', part: footer.part });
  doc.body = Array.from({ length: 3 }, (_, i) =>
    paragraph([run(`Page ${i + 1} body`)], i > 0 ? { pageBreakBefore: true } : {}),
  );
  const layout = await layoutDocument(doc, fonts!);
  assert.equal(layout.pages.length, 3);
  // The footer on page 3 shows "Page 3": its line covers 6 characters ("Page 3" minus the space).
  const footerLines = layout.pages[2].lines.filter((l) => l.paragraph === footer.children[0]);
  assert.equal(footerLines.length, 1);
  const glyphsOnPage3 = layout.pages[2].glyphCount;
  assert.equal(glyphsOnPage3, 'Page3body'.length + 'Page3'.length);
});

test('a tall table row splits across pages', skip, async () => {
  const doc = await WordDocument.create();
  const table: Table = {
    kind: 'table',
    properties: { style: 'TableGrid' },
    grid: [9360],
    rows: [
      {
        kind: 'row',
        properties: {},
        attrs: {},
        cells: [
          {
            kind: 'cell',
            properties: {},
            attrs: {},
            children: Array.from({ length: 120 }, (_, i) => paragraph([run(`Line ${i}`)])),
          },
        ],
      },
    ],
  };
  doc.body = [table, paragraph([run('After')])];
  const layout = await layoutDocument(doc, fonts!);
  assert.ok(layout.pages.length >= 3, `${layout.pages.length} pages`);
  const lines = layout.pages.flatMap((p) => p.lines);
  assert.equal(lines.length, 121, 'every line placed exactly once');
  for (const page of layout.pages) {
    for (const line of page.lines) assert.ok(line.y + line.height <= page.height - 72 + 0.01, 'row parts stay above the bottom margin');
  }
});

test('keep with next moves a heading to the next page', skip, async () => {
  const doc = await WordDocument.create();
  const filler = Array.from({ length: 40 }, () => paragraph([run('Filler')]));
  const heading = paragraph([run('Heading')], { style: 'Heading1' });
  doc.body = [...filler, heading, paragraph([run(LOREM)])];
  const layout = await layoutDocument(doc, fonts!);
  const headingPage = layout.pages.findIndex((p) => p.lines.some((l) => l.paragraph === heading));
  const bodyPage = layout.pages.findIndex((p) => p.lines.some((l) => l.paragraph === doc.body.at(-1)));
  assert.equal(headingPage, bodyPage, 'heading stays with the next paragraph');
});

test('streaming delivers every page in order, then header/footer overlays', skip, async () => {
  const doc = await WordDocument.create();
  const footer = doc.addHeaderFooter('footer');
  footer.children = [paragraph([run('Footer text')])];
  doc.section.footers.push({ type: 'default', part: footer.part });
  doc.body = Array.from({ length: 200 }, () => paragraph([run(LOREM)]));

  const whole = await layoutDocument(doc, fonts!);
  const streamed: number[] = [];
  const overlays: number[] = [];
  let slices = 0;
  const result = await layoutDocument(doc, fonts!, {
    onPage: (page) => {
      assert.equal(overlays.length, 0, 'bodies come before overlays');
      streamed.push(page.index);
    },
    onHeaderFooter: (page, overlay) => {
      assert.equal(overlay.glyphCount, 'Footertext'.length);
      overlays.push(page.index);
    },
    onSlice: () => {
      slices++;
    },
    sliceMs: 0,
  });
  const indices = whole.pages.map((p) => p.index);
  assert.deepEqual(streamed, indices);
  assert.deepEqual(overlays, indices);
  assert.ok(slices > 100, `${slices} slices`);
  assert.deepEqual(
    result.pages.map((p) => [p.glyphCount, p.lines.length]),
    whole.pages.map((p) => [p.glyphCount, p.lines.length]),
    'streamed pages end up identical',
  );
});

test('an aborted layout rejects', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = Array.from({ length: 200 }, () => paragraph([run(LOREM)]));
  const controller = new AbortController();
  await assert.rejects(
    layoutDocument(doc, fonts!, { onSlice: () => controller.abort(), sliceMs: 0, signal: controller.signal }),
    { name: 'AbortError' },
  );
});

test('encoded pages carry glyph instances as plain buffers', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = Array.from({ length: 60 }, () => paragraph([run(LOREM)]));
  const reference = await layoutDocument(doc, fonts!);
  const expected = reference.pages.map((p) =>
    [...p.glyphs.values()].map((list) => [list.x(0), list.y(0), list.size(0), list.glyph(0), list.color(0), list.count]),
  );

  const encoded: ReturnType<typeof encodePage>[] = [];
  await layoutDocument(doc, fonts!, { onPage: (page) => encoded.push(encodePage(page)), mergeOverlays: false });
  assert.equal(encoded.length, reference.pages.length);
  encoded.forEach(({ page, transferables }, i) => {
    // Everything that crosses is structured-cloneable, and buffers are listed for transfer.
    const clone = structuredClone(page, { transfer: transferables });
    assert.equal(clone.text.length, expected[i].length);
    clone.text.forEach((text, k) => {
      const f32 = new Float32Array(text.instances);
      const u16 = new Uint16Array(text.instances);
      const u32 = new Uint32Array(text.instances);
      assert.ok(text.instances.byteLength >= text.count * GLYPH_INSTANCE_BYTES);
      assert.deepEqual([f32[0], f32[1], f32[2], u16[6], u32[4], text.count], expected[i][k]);
    });
    assert.ok(clone.id > 0 && clone.index === i, 'pages carry their id and position');
  });
});

test('formatting marks add a ¶ per paragraph, a dot per space and an arrow per tab, and move nothing', skip, async () => {
  const doc = await WordDocument.create();
  const run = (content: Run['content']): Run => ({ kind: 'run', properties: {}, attrs: {}, content });
  doc.body = [
    { kind: 'paragraph', properties: {}, attrs: {}, children: [run([{ kind: 'text', text: 'one two three' }, { kind: 'tab' }, { kind: 'text', text: 'x' }])] },
    { kind: 'paragraph', properties: {}, attrs: {}, children: [] },
  ];
  const glyphs = (pages: PageLayout[]) => pages.flatMap((p) => [...p.glyphs.values()].map((l) => l.count)).reduce((a, b) => a + b, 0);
  const plain = await layoutDocument(doc, fonts!);
  setFormattingMarks(true);
  try {
    const marked = await layoutDocument(doc, fonts!);
    // Two spaces (·), one tab (→) and two paragraph marks (¶, one of them on an empty paragraph).
    assert.equal(glyphs(marked.pages) - glyphs(plain.pages), 5);
    // The text itself is where it was: the same lines at the same places.
    const places = (pages: PageLayout[]) => JSON.stringify(pages.flatMap((p) => p.lines.map((l) => [l.start, l.end, l.x, l.y, l.width])));
    assert.equal(places(marked.pages), places(plain.pages));
  } finally {
    setFormattingMarks(false);
  }
  assert.equal(glyphs((await layoutDocument(doc, fonts!)).pages), glyphs(plain.pages), 'off again: as it was');
});

test('reflow lays pages out at the window width, and off again restores the page size', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = [paragraph([run(LOREM.repeat(4))])];
  setReflowWidth(300);
  try {
    const { pages } = await layoutDocument(doc, fonts!);
    assert.ok(pages.every((p) => p.width === 300));
    assert.ok(pages.every((p) => p.lines.every((l) => l.x >= 24 && l.x + l.width <= 300 - 24 + 0.5)));
  } finally {
    setReflowWidth(null);
  }
  assert.equal((await layoutDocument(doc, fonts!)).pages[0].width, 612);
});

test('reflow ignores page breaks and leaves no margin at the cuts', skip, async () => {
  const doc = await WordDocument.create();
  const broken = paragraph([run('after the break')]);
  broken.properties = { pageBreakBefore: true };
  doc.body = [paragraph([run('before the break')]), broken];
  assert.equal((await layoutDocument(doc, fonts!)).pages.length, 2);
  setReflowWidth(300);
  try {
    const { pages } = await layoutDocument(doc, fonts!);
    assert.equal(pages.length, 1, 'no page break in Flow view');
  } finally {
    setReflowWidth(null);
  }
});

test('Flow pieces end where their text does, so no gap shows between them', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = Array.from({ length: 40 }, (_, i) => paragraph([run(`${i} ${LOREM}`)], { spacing: { after: 160 } }));
  setReflowWidth(300);
  try {
    const { pages } = await layoutDocument(doc, fonts!);
    assert.ok(pages.length > 2, 'cut into pieces');
    for (const page of pages.slice(0, -1)) {
      const end = Math.max(...page.lines.map((l) => l.y + l.height));
      // Below its last line, at most the space after a paragraph (8 pt) and before the next.
      assert.ok(page.height - end <= 8 + 0.5, `${page.height - end} pt below the text of piece ${page.index}`);
    }
  } finally {
    setReflowWidth(null);
  }
  assert.ok((await layoutDocument(doc, fonts!)).pages.every((p) => p.height === 792), 'pages keep their size outside Flow');
});

test('the space between two paragraphs is the same where a Flow piece ends between them', skip, async () => {
  const doc = await WordDocument.create();
  const spacing = { before: 60, after: 300 }; // 18 pt between two of them
  setReflowWidth(300);
  try {
    let cuts = 0;
    // Short paragraphs of many lengths, so that pieces end at every distance from the last line that fits.
    for (let size = 16; size <= 32; size++) {
      doc.body = Array.from({ length: 90 }, (_, i) => {
        const p = paragraph([run(`${i}`)], { spacing });
        if (p.children[0].kind === 'run') p.children[0].properties = { size };
        return p;
      });
      const { pages } = await layoutDocument(doc, fonts!);
      let top = 0;
      let last: number | null = null;
      for (const page of pages) {
        for (const [i, line] of page.lines.entries()) {
          if (last !== null) assert.ok(Math.abs(top + line.y - last - 18) < 0.01, `${top + line.y - last} pt between paragraphs at size ${size / 2}${i ? '' : ', where a piece ends'}`);
          if (last !== null && !i) cuts++;
          last = top + line.y + line.height;
        }
        top += page.height;
      }
    }
    assert.ok(cuts > 20, `${cuts} pieces end between paragraphs`);
  } finally {
    setReflowWidth(null);
  }
});

test('a table row cut in two in Flow stays clear of the piece after it', skip, async () => {
  const doc = await WordDocument.create();
  const cell = (text: string) => ({ kind: 'cell' as const, properties: {}, children: [paragraph([run(text)])], attrs: {} });
  const rows = Array.from({ length: 12 }, (_, i) => ({ kind: 'row' as const, properties: {}, attrs: {}, cells: [cell(LOREM.repeat(1 + (i % 4))), cell(`${i} ${LOREM}`)] }));
  doc.body = [paragraph([run('before')]), { kind: 'table', properties: {}, grid: [4680, 4680], rows, attrs: {} } as Table, paragraph([run('after')])];
  setReflowWidth(300);
  try {
    const { pages } = await layoutDocument(doc, fonts!);
    assert.ok(pages.length > 3, 'cut into pieces');
    for (const page of pages) {
      const end = Math.max(...page.lines.map((l) => l.y + l.height));
      assert.ok(page.height >= end - 0.01, `piece ${page.index} is ${page.height} pt tall, its text ${end}`);
      if (page !== pages.at(-1)) assert.ok(page.height - end < 12, `${page.height - end} pt below the text of piece ${page.index}`);
    }
  } finally {
    setReflowWidth(null);
  }
});

test('a Flow piece cut short still holds a picture or text box floating below its last line', skip, async () => {
  const { el } = await import('@golemdocs/docx');
  const doc = await WordDocument.create();
  const box = (top: number) => {
    const anchor = el('wp:anchor', { simplePos: 0, relativeHeight: 1, behindDoc: 0, allowOverlap: 1 }, [
      el('wp:simplePos', { x: 0, y: 0 }),
      el('wp:positionH', { relativeFrom: 'page' }, [el('wp:posOffset', {}, [String(100 * 12700)])]),
      el('wp:positionV', { relativeFrom: 'page' }, [el('wp:posOffset', {}, [String(top * 12700)])]),
      el('wp:extent', { cx: String(200 * 12700), cy: String(100 * 12700) }),
      el('wp:wrapNone'),
      el('wp:docPr', { id: 1, name: 'Box' }),
      el('a:graphic', {}, [el('a:graphicData', {}, [el('wps:wsp', {}, [el('wps:txbx', {}, [el('w:txbxContent')]), el('wps:bodyPr', {})])])]),
    ]);
    return { kind: 'drawing' as const, inline: false, width: 200 * 12700, height: 100 * 12700, xml: el('w:drawing', {}, [anchor]), textBox: [paragraph([run('Boxed')])] };
  };
  // A short paragraph with its box 500 pt down the page, then a picture too tall for what is left: the piece is cut after the
  // paragraph, above the box.
  const tall = { kind: 'drawing' as const, inline: true, width: 250 * 12700, height: 760 * 12700, image: 'tall.png', xml: el('w:drawing') };
  doc.body = [paragraph([run('Short'), { kind: 'run', properties: {}, content: [box(500)], attrs: {} }]), paragraph([{ kind: 'run', properties: {}, content: [tall], attrs: {} }])];
  setReflowWidth(300);
  try {
    const { pages } = await layoutDocument(doc, fonts!);
    assert.ok(pages.length >= 2, 'the picture goes on the next piece');
    assert.ok(pages[0].height >= 600, `the first piece is ${pages[0].height} pt tall: the box, down to 600 pt, is not cut off`);
  } finally {
    setReflowWidth(null);
  }
});

test('Flow caps a line at the chosen characters of body text: the pieces are the column and its sides', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = [paragraph([run(LOREM.repeat(4))])];
  setReflow({ width: 1200, measure: 70 });
  try {
    const { pages, sections } = await layoutDocument(doc, fonts!);
    const [section] = sections;
    // 70 characters of half an em each: the body text size it implies is an ordinary one.
    const body = section.contentWidth / 35;
    assert.ok(body >= 10 && body <= 12, `${section.contentWidth} wide`);
    assert.equal(pages[0].width, section.contentWidth + 48, 'as wide as the column and its sides, not the window');
    assert.equal(section.left, 24);
    assert.ok(pages[0].lines.every((l) => l.x >= section.left - 0.5 && l.x + l.width <= section.left + section.contentWidth + 0.5));
    // Any window wider than that lays the document out the same way: a zoom out needs no new layout.
    setReflow({ width: 2000 });
    assert.equal((await layoutDocument(doc, fonts!)).pages[0].width, pages[0].width);
    // A window narrower than the measure is filled, as before.
    setReflow({ width: 300 });
    const narrow = await layoutDocument(doc, fonts!);
    assert.equal(narrow.pages[0].width, 300);
    assert.equal(narrow.sections[0].left, 24);
  } finally {
    setReflow({ width: null, measure: null });
  }
});

test('reflowPieceWidth: the window without a measure, else at most the column and its sides', () => {
  setReflow({ width: null, measure: null });
  assert.equal(reflowPieceWidth(11), null);
  setReflow({ width: 500, measure: null });
  assert.equal(reflowPieceWidth(11), 500);
  setReflow({ width: 1000, measure: 60 });
  try {
    assert.equal(reflowPieceWidth(12), 360 + 48);
    assert.equal(reflowPieceWidth(24), 720 + 48, 'bigger body text, wider column');
    setReflow({ width: 400 });
    assert.equal(reflowPieceWidth(12), 400);
  } finally {
    setReflow({ width: null, measure: null });
  }
});

test('Flow with break rules draws a dashed rule where a page break falls, and stays one piece', skip, async () => {
  const doc = await WordDocument.create();
  const broken = paragraph([run('after the break')]);
  broken.properties = { pageBreakBefore: true };
  const inline = paragraph([{ kind: 'run', properties: {}, attrs: {}, content: [{ kind: 'text', text: 'Third' }, { kind: 'break', type: 'page' }, { kind: 'text', text: 'Fourth' }] }]);
  doc.body = [paragraph([run('before the break')]), broken, inline];
  const rules = (page: PageLayout) => page.foreground.count;
  setReflow({ width: 400 });
  let plain: PageLayout[];
  try {
    plain = (await layoutDocument(doc, fonts!)).pages;
    setReflow({ width: 400, breaks: true });
    const { pages } = await layoutDocument(doc, fonts!);
    assert.equal(pages.length, 1, 'still one piece');
    assert.ok(rules(pages[0]) > rules(plain[0]), 'dashes drawn');
    const y = (text: string) => pages[0].lines.find((l) => l.paragraph.children.some((c) => c.kind === 'run' && c.content.some((x) => x.kind === 'text' && x.text === text)))!.y;
    const plainY = (text: string) => plain[0].lines.find((l) => l.paragraph.children.some((c) => c.kind === 'run' && c.content.some((x) => x.kind === 'text' && x.text === text)))!.y;
    assert.ok(y('after the break') > plainY('after the break'), 'room is made for the rule');
    const third = pages[0].lines.filter((l) => l.paragraph === inline);
    assert.equal(third.length, 2, 'the paragraph with a break in it goes on in the same piece');
    assert.ok(third[1].y - (third[0].y + third[0].height) >= 17, 'with a rule between its lines');
  } finally {
    setReflow({ width: null, breaks: false });
  }
});

// --- Columns -----------------------------------------------------------------------------

const textParagraph = (text: string, extra: Paragraph['properties'] = {}): Paragraph => ({
  kind: 'paragraph',
  properties: extra,
  attrs: {},
  children: [{ kind: 'run', properties: {}, attrs: {}, content: [{ kind: 'text', text }] }],
});
const SENTENCE = 'The quick brown fox jumps over the lazy dog and keeps running through the field.';

test('a two-column section fills a column, then the next, then the next page', skip, async () => {
  const doc = await WordDocument.create();
  doc.body = Array.from({ length: 60 }, (_, i) => textParagraph(`${i}. ${SENTENCE}`));
  doc.section = { ...doc.section, columns: { num: 2, space: 720 } };
  const { pages, sections } = await layoutDocument(doc, fonts!);
  const [section] = sections;
  assert.equal(section.columns, 2);
  assert.equal(section.columnGap, 36);
  assert.equal(section.columnWidth, 216, '468pt of text, less the 36pt gap, over two');
  const first = pages[0].lines;
  const lefts = [...new Set(first.map((l) => l.column))].sort((a, b) => a - b);
  assert.deepEqual(lefts, [72, 324], 'lines start at the two columns');
  // The whole of the left column comes before the right one, both starting at the same height.
  const left = first.filter((l) => l.column === 72);
  const right = first.filter((l) => l.column === 324);
  assert.ok(left.length > 10 && right.length > 10);
  assert.equal(first.indexOf(right[0]), left.length, 'document order: the left column, then the right');
  assert.equal(left[0].y, right[0].y, 'the columns start level');
  assert.ok(right[0].y < left[left.length - 1].y, 'the right column starts back at the top');
  // Lines fit the column, not the page.
  assert.ok(first.every((l) => l.width <= 216 + 0.5));
  // More lines per page than one column would give: fewer pages than in a single column.
  const single = await WordDocument.create();
  single.body = Array.from({ length: 60 }, (_, i) => textParagraph(`${i}. ${SENTENCE}`));
  assert.ok(pages.length < (await layoutDocument(single, fonts!)).pages.length + 1);
});

test('a column break moves on to the next column, and a page break still starts a page', skip, async () => {
  const doc = await WordDocument.create();
  const run = (content: Run['content']): Run => ({ kind: 'run', properties: {}, attrs: {}, content });
  doc.body = [
    { kind: 'paragraph', properties: {}, attrs: {}, children: [run([{ kind: 'text', text: 'First' }, { kind: 'break', type: 'column' }, { kind: 'text', text: 'Second' }])] },
    { kind: 'paragraph', properties: {}, attrs: {}, children: [run([{ kind: 'text', text: 'Third' }, { kind: 'break', type: 'page' }, { kind: 'text', text: 'Fourth' }])] },
  ];
  doc.section = { ...doc.section, columns: { num: 2, space: 720 } };
  const { pages } = await layoutDocument(doc, fonts!);
  assert.equal(pages.length, 2, 'the page break began a second page');
  const on = (page: PageLayout) => page.lines.map((l) => [l.column, Math.round(l.y)]);
  // "First" ends the left column; "Second" and "Third" are at the top of the right; "Fourth" starts page 2 at the left.
  assert.deepEqual(on(pages[0]).map(([x]) => x), [72, 324, 324]);
  assert.equal(on(pages[0])[1][1], on(pages[0])[0][1], 'the right column starts level with the left');
  assert.deepEqual(on(pages[1]).map(([x]) => x), [72]);
});

test('with columns of a single column a column break is a page break', skip, async () => {
  const doc = await WordDocument.create();
  const run = (content: Run['content']): Run => ({ kind: 'run', properties: {}, attrs: {}, content });
  doc.body = [{ kind: 'paragraph', properties: {}, attrs: {}, children: [run([{ kind: 'text', text: 'A' }, { kind: 'break', type: 'column' }, { kind: 'text', text: 'B' }])] }];
  assert.equal((await layoutDocument(doc, fonts!)).pages.length, 2);
});

test('a line between the columns is drawn once per page, and only when asked for', skip, async () => {
  const make = async (sep: boolean) => {
    const doc = await WordDocument.create();
    doc.body = Array.from({ length: 60 }, (_, i) => textParagraph(`${i}. ${SENTENCE}`));
    doc.section = { ...doc.section, columns: { num: 3, space: 360, sep } };
    return (await layoutDocument(doc, fonts!)).pages;
  };
  const [without, withLine] = [await make(false), await make(true)];
  for (let p = 0; p < withLine.length; p++) assert.equal(withLine[p].foreground.count - without[p].foreground.count, 2, 'two lines between three columns');
});

test('a continuous section starts below the one before, in its own columns', skip, async () => {
  const doc = await WordDocument.create();
  const one = { ...doc.section, columns: { num: 1 } };
  doc.body = [
    textParagraph('A title long enough to run across the whole width of the page in one line', { section: { ...one } }),
    ...Array.from({ length: 8 }, (_, i) => textParagraph(`${i}. ${SENTENCE}`)),
  ];
  // The body's own (last) section: continuous, two columns.
  doc.section = { ...doc.section, type: 'continuous', columns: { num: 2, space: 720 } };
  const { pages } = await layoutDocument(doc, fonts!);
  assert.equal(pages.length, 1);
  const [title, ...rest] = pages[0].lines;
  assert.equal(title.column, 72);
  assert.ok(title.width > 216 && rest[0].y > title.y, 'the title is one line as wide as the page');
  assert.ok(rest.every((l) => l.y > title.y), 'the columns start below it');
  assert.ok(rest.every((l) => l.width <= 216 + 0.5), 'and are as narrow as columns');
});

test('an autofit table wider than its column narrows to it; a fixed one keeps its width', skip, async () => {
  const cell = (text: string) => ({ kind: 'cell' as const, properties: {}, attrs: {}, children: [textParagraph(text)] });
  const make = (layout?: 'fixed'): Table => ({ kind: 'table', properties: layout ? { layout } : {}, grid: [4680, 4680], rows: [{ kind: 'row', properties: {}, attrs: {}, cells: [cell('a'), cell('b')] }] });
  const widthOf = async (table: Table, columns: number) => {
    const doc = await WordDocument.create();
    doc.body = [table, textParagraph('after')];
    doc.section = { ...doc.section, columns: { num: columns, space: 720 } };
    const { pages } = await layoutDocument(doc, fonts!);
    const xs = pages[0].lines.filter((l) => paragraphTextOf(l.paragraph) === 'b').map((l) => l.column);
    return xs[0];
  };
  const paragraphTextOf = (p: Paragraph) => (p.children as Run[]).map((r) => r.content.map((c) => (c.kind === 'text' ? c.text : '')).join('')).join('');
  // The second cell starts half way across: at the middle of the page (72 + 234), or of the column (72 + 108).
  assert.ok(Math.abs((await widthOf(make(), 1)) - (72 + 234)) < 6);
  assert.ok(Math.abs((await widthOf(make(), 2)) - (72 + 108)) < 6, 'shrunk to the 216pt column');
  assert.ok((await widthOf(make('fixed'), 2)) > 72 + 200, 'a fixed table is left as it was');
});

test('a floating text box is drawn at its place on the page, apart from the text flow', skip, async () => {
  const { el } = await import('@golemdocs/docx');
  const doc = await WordDocument.create();
  const cx = String(200 * 12700);
  const cy = String(40 * 12700);
  const anchor = el('wp:anchor', { simplePos: 0, relativeHeight: 1, behindDoc: 0, allowOverlap: 1 }, [
    el('wp:simplePos', { x: 0, y: 0 }),
    el('wp:positionH', { relativeFrom: 'page' }, [el('wp:posOffset', {}, [String(100 * 12700)])]),
    el('wp:positionV', { relativeFrom: 'page' }, [el('wp:posOffset', {}, [String(300 * 12700)])]),
    el('wp:extent', { cx, cy }),
    el('wp:wrapNone'),
    el('wp:docPr', { id: 1, name: 'Box' }),
    el('a:graphic', {}, [el('a:graphicData', {}, [el('wps:wsp', {}, [el('wps:txbx', {}, [el('w:txbxContent')]), el('wps:bodyPr', { lIns: 0, tIns: 0, rIns: 0, bIns: 0 })])])]),
  ]);
  const drawing = { kind: 'drawing' as const, inline: false, width: 200 * 12700, height: 40 * 12700, xml: el('w:drawing', {}, [anchor]), textBox: [paragraph([run('Boxed')])] };
  doc.body = [paragraph([run('Body text'), { kind: 'run', properties: {}, content: [drawing], attrs: {} }])];
  const layout = await layoutDocument(doc, fonts!);
  const page = layout.pages[0];
  // Only the body's line is recorded; the box's glyphs are on the page too, 300pt down and 100pt across.
  assert.equal(page.lines.length, 1);
  let boxed = 0;
  for (const list of page.glyphs.values()) {
    for (let i = 0; i < list.count; i++) if (list.y(i) > 300 && list.y(i) < 340 && list.x(i) >= 100 && list.x(i) < 300) boxed++;
  }
  assert.equal(boxed, 5);
});

test('a tag (a link to tag:name) is drawn in the tag colour without the link underline, whichever way it was made', skip, async () => {
  const link = { underline: { val: 'single' }, color: { val: '0563C1' } };
  const first = async (children: Paragraph['children']) => {
    const doc = await WordDocument.create();
    doc.body = [paragraph(children)];
    const page = (await layoutDocument(doc, fonts!)).pages[0];
    const list = [...page.glyphs.values()][0];
    return { color: list.color(0), underlines: page.foreground.count };
  };
  const hyperlink = (url: string) => ({ kind: 'hyperlink' as const, url, children: [run('plan', link)], attrs: {} });
  const web = await first([hyperlink('https://example.com/')]);
  const tag = await first([hyperlink('tag:plan')]);
  const plainTag = await first([run('plan', { color: { val: '0F766E' } })]);
  assert.notEqual(tag.color, web.color);
  assert.equal(tag.color, plainTag.color, 'the tag colour');
  assert.equal(tag.underlines, 0, 'no underline');
  assert.equal(plainTag.underlines, 0);
  assert.ok(web.underlines > 0, 'a web link is underlined');
});

// --- Paragraph borders that join ----------------------------------------------------------------

const RED = 'FF0000';
const boxed = (text: string, extra: Paragraph['properties'] = {}): Paragraph =>
  paragraph([run(text)], {
    spacing: { after: 240 },
    borders: Object.fromEntries((['top', 'left', 'bottom', 'right'] as const).map((side) => [side, { val: 'single', sz: 8, space: 4, color: RED }])),
    ...extra,
  });

async function pagesOf(body: Paragraph[]) {
  const doc = await WordDocument.create();
  doc.body = body;
  return (await layoutDocument(doc, fonts!)).pages;
}

/** The border lines on a page: long flat ones and tall thin ones, top to bottom. */
function lines(page: { foreground: { count: number; rect(i: number): [number, number, number, number] } }) {
  const flat: number[] = [];
  const upright: [number, number][] = [];
  for (let i = 0; i < page.foreground.count; i++) {
    const [, y, w, h] = page.foreground.rect(i);
    if (w > 100 && h <= 2) flat.push(y);
    else if (w <= 2) upright.push([y, y + h]);
  }
  return { flat: flat.sort((a, b) => a - b), upright: upright.sort((a, b) => a[0] - b[0]) };
}

test('neighbouring paragraphs with the same borders share one box', skip, async () => {
  const [page] = await pagesOf([boxed('one'), boxed('two'), boxed('three')]);
  const { flat, upright } = lines(page);
  assert.equal(flat.length, 2, 'a line above the first and below the last');
  // The sides leave no gap from the top of the box to its bottom.
  const left = upright.filter((_, i) => i % 2 === 0);
  for (let i = 1; i < left.length; i++) assert.ok(left[i][0] <= left[i - 1][1] + 0.01, `a gap in the sides at ${left[i - 1][1]}`);
  assert.ok(left[0][0] < flat[1] && left[left.length - 1][1] > flat[0]);
});

test('different borders, or different indents, make separate boxes', skip, async () => {
  const other = { borders: { top: { val: 'single', sz: 12, space: 4, color: RED }, bottom: { val: 'single', sz: 12, space: 4, color: RED } } };
  assert.equal(lines((await pagesOf([boxed('one'), boxed('two', other)]))[0]).flat.length, 4);
  assert.equal(lines((await pagesOf([boxed('one'), boxed('two', { indent: { left: 720 } })]))[0]).flat.length, 4);
});

test('something between them ends the box', skip, async () => {
  assert.equal(lines((await pagesOf([boxed('one'), paragraph([run('plain')]), boxed('two')]))[0]).flat.length, 4);
});

test('a box broken by a page closes on the one page and opens on the next', skip, async () => {
  const body = Array.from({ length: 60 }, (_, i) => boxed(`line ${i}`));
  const pages = await pagesOf(body);
  assert.ok(pages.length > 1);
  for (const page of pages) assert.equal(lines(page).flat.length, 2);
});

test('rules made of empty paragraphs stay separate lines', skip, async () => {
  const rule = () => paragraph([], { spacing: { after: 240 }, borders: { bottom: { val: 'single', sz: 6, space: 1, color: RED } } });
  assert.equal(lines((await pagesOf([rule(), rule()]))[0]).flat.length, 2);
});

test('a line between paragraphs of a box is drawn in the gap', skip, async () => {
  const between = (text: string) => boxed(text, { borders: { top: { val: 'single', sz: 8, space: 4, color: RED }, bottom: { val: 'single', sz: 8, space: 4, color: RED }, between: { val: 'single', sz: 8, space: 4, color: RED } } });
  assert.equal(lines((await pagesOf([between('one'), between('two')]))[0]).flat.length, 3);
});

test('the same fill carries across the gap, a different one doesn’t', skip, async () => {
  const fill = (text: string, color: string) => paragraph([run(text)], { spacing: { after: 240 }, shading: { val: 'clear', fill: color } });
  const wide = (page: { background: { count: number; rect(i: number): [number, number, number, number] } }) => {
    const out: [number, number][] = [];
    for (let i = 0; i < page.background.count; i++) {
      const [, y, w, h] = page.background.rect(i);
      if (w > 100) out.push([y, y + h]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  };
  const same = wide((await pagesOf([fill('one', 'FFFF99'), fill('two', 'FFFF99')]))[0]);
  for (let i = 1; i < same.length; i++) assert.ok(same[i][0] <= same[i - 1][1] + 0.01, 'no gap in the fill');
  const different = wide((await pagesOf([fill('one', 'FFFF99'), fill('two', '99FFFF')]))[0]);
  assert.ok(different.some((r, i) => i > 0 && r[0] > different[i - 1][1] + 1), 'a gap between different fills');
});

test('paragraphs in a table cell join too', skip, async () => {
  const doc = await WordDocument.create();
  const cell = { kind: 'cell' as const, properties: {}, children: [boxed('one'), boxed('two')], attrs: {} };
  const table: Table = { kind: 'table', properties: {}, grid: [6000], rows: [{ kind: 'row', properties: {}, cells: [cell], attrs: {} }] };
  doc.body = [table, paragraph([])];
  const [page] = (await layoutDocument(doc, fonts!)).pages;
  assert.equal(lines(page).flat.length, 2);
});
