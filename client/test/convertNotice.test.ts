import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convertLosesContent, switchedNoticeKey } from '../src/formats/convertNotice.ts';
import { app as en } from '../src/i18n/en/app.ts';

const said = (to: string): string => en[switchedNoticeKey(to) as keyof typeof en];

test('Convert To never says nothing was lost for a format whose file drops pictures or structure', () => {
  for (const to of ['tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2', 'ipynb']) assert.equal(switchedNoticeKey(to), 'app.switchedMarkup');
  assert.equal(switchedNoticeKey('opml'), 'app.switchedOutline');
  assert.equal(switchedNoticeKey('csv'), 'app.switchedDelimited');
  assert.equal(switchedNoticeKey('tsv'), 'app.switchedDelimited');
});

test('Convert To says what the Markdown and plain-text files leave out', () => {
  assert.match(said('md'), /pictures/);
  assert.match(said('txt'), /Only the text/);
  assert.doesNotMatch(said('txt'), /keeps everything/);
});

test('Convert To keeps "nothing was lost" for formats that hold the whole document', () => {
  for (const to of ['docx', 'odt', 'wdoc']) assert.equal(switchedNoticeKey(to), 'app.switchedLossless');
});

test('Convert To says what an RTF file leaves out, as its writer drops it', () => {
  assert.equal(switchedNoticeKey('rtf'), 'app.switchedRtf');
  for (const part of ['tracked changes', 'footnotes', 'headers and footers', 'text boxes']) assert.ok(said('rtf').includes(part), part);
});

test('Convert To says the formats written by the HTML writer (EPUB, MHTML, email) leave out what a web page does', () => {
  for (const to of ['html', 'epub', 'mhtml', 'eml']) assert.equal(switchedNoticeKey(to), 'app.switchedHtml');
});

test('Convert To asks before plain text, which keeps only the words', () => {
  assert.equal(convertLosesContent('docx', 'txt'), true);
  assert.equal(convertLosesContent('md', 'txt'), true);
  assert.equal(convertLosesContent('docx', 'md'), false);
});

test('Convert To says a GIF holds 256 colours, and that a GIF made into another picture keeps its first frame', () => {
  assert.equal(switchedNoticeKey('gif', 'png'), 'app.switchedGif');
  assert.match(said('gif'), /256/);
  for (const to of ['png', 'jpeg', 'webp']) assert.equal(switchedNoticeKey(to, 'gif'), 'app.switchedStill');
  assert.match(en['app.switchedStill'], /first frame/);
  assert.equal(switchedNoticeKey('pdf', 'gif'), 'app.switchedPdf');
});
