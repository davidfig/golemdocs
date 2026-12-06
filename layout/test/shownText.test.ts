// Text shown in a paragraph that is not in it (docs/track-changes.md): laid out at its offset, standing for no model positions.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WordDocument, type Paragraph, type Run } from '@golemdocs/docx';
import { FontSet, LayoutSession, toModel, toVisible, visibleLength, type LineRecord } from '../src/index.ts';

const FONT_DIR = path.resolve(import.meta.dirname, '../../client/public/fonts');
const hasFonts = existsSync(path.join(FONT_DIR, 'manifest.json'));
const skip = hasFonts ? {} : { skip: 'run `pnpm fonts` first' };
const fonts = hasFonts ? await FontSet.load(async (p) => JSON.parse(readFileSync(path.join(FONT_DIR, p), 'utf8'))) : null;

const run = (text: string): Run => ({ kind: 'run', properties: {}, content: [{ kind: 'text', text }], attrs: {} });
const paragraph = (...runs: Run[]): Paragraph => ({ kind: 'paragraph', properties: {}, children: runs, attrs: {} });
const STRUCK = { strike: true, color: { val: 'C0392B' } };

async function laidOut(paragraphs: Paragraph[]): Promise<LayoutSession> {
  const doc = await WordDocument.create();
  doc.body = paragraphs;
  const session = await LayoutSession.create(doc, fonts!);
  await session.run({ mergeOverlays: false });
  return session;
}

const linesOf = (session: LayoutSession, p: Paragraph): LineRecord[] => session.linesOf(p).map((l) => l.line);
const glyphs = (session: LayoutSession) => session.pages.reduce((n, page) => n + page.glyphCount, 0);

test('shown text is laid out at its offset and stands for no model positions', skip, async () => {
  const p = paragraph(run('Hello '), run('world'));
  const session = await laidOut([p]);
  const before = glyphs(session);
  // Inside the second run, and at the end.
  session.setShownText(new Map([[p, [{ offset: 8, text: 'big', properties: STRUCK }, { offset: 11, text: '!!', properties: STRUCK }]]]));
  assert.ok(session.needsLayout);
  await session.run({ mergeOverlays: false });
  assert.equal(glyphs(session), before + 5);
  const [line] = linesOf(session, p);
  const spans = line.spans;
  // "Hello " | "wo" | "big" | "rld" | "!!"
  assert.equal(visibleLength(spans), 11 + 5);
  assert.deepEqual(
    spans.map((s) => [s.visible, s.model, s.length, s.modelLength]),
    [
      [0, 0, 6, 6],
      [6, 6, 2, 2],
      [8, 8, 3, 0],
      [11, 8, 3, 3],
      [14, 11, 2, 0],
    ],
  );
  // A point in the shown text is its offset; the offset itself is drawn after it, where typing goes.
  assert.equal(toModel(spans, 9), 8);
  assert.equal(toVisible(spans, 8), 11);
  assert.equal(toVisible(spans, 11), 16);
});

test('shown text with line breaks makes lines; taking it away lays the paragraph out as before', skip, async () => {
  const p = paragraph(run('Kept text.'));
  const session = await laidOut([p, paragraph(run('Next.'))]);
  const before = glyphs(session);
  session.setShownText(new Map([[p, [{ offset: 0, text: 'Gone one\nGone two\n', properties: STRUCK }]]]));
  await session.run({ mergeOverlays: false });
  assert.equal(linesOf(session, p).length, 3);
  // The same again changes nothing.
  session.setShownText(new Map([[p, [{ offset: 0, text: 'Gone one\nGone two\n', properties: STRUCK }]]]));
  assert.ok(!session.needsLayout);
  session.setShownText(new Map());
  await session.run({ mergeOverlays: false });
  assert.equal(linesOf(session, p).length, 1);
  assert.equal(glyphs(session), before);
});
