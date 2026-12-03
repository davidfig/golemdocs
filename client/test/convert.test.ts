import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WordDocument, type Paragraph, type Run } from '@golemdocs/docx';
import { FontSet } from '@golemdocs/layout';
import { PdfDocument } from '@golemdocs/pdf';
import { conversionIsLossy, convertContent, readDocument, writeDocument, type OpenContent } from '../src/formats/convert.ts';
import { documentToMarkdown } from '../src/formats/markdown.ts';
import { documentToText } from '../src/formats/plainText.ts';
import { sourceFromFile, stem } from '../src/formats/source.ts';

const FONT_DIR = path.resolve(import.meta.dirname, '../public/fonts');
const hasFonts = existsSync(path.join(FONT_DIR, 'manifest.json'));
const skip = hasFonts ? {} : { skip: 'run `pnpm fonts` first' };
const fonts = hasFonts ? await FontSet.load(async (p) => JSON.parse(readFileSync(path.join(FONT_DIR, p), 'utf8'))) : null;

const run = (text: string, properties: Run['properties'] = {}): Run => ({ kind: 'run', properties, content: [{ kind: 'text', text }], attrs: {} });
const paragraph = (children: Paragraph['children'], properties: Paragraph['properties'] = {}): Paragraph => ({ kind: 'paragraph', properties, children, attrs: {} });
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const decode = (b: Uint8Array) => new TextDecoder().decode(b);

async function sample(): Promise<WordDocument> {
  const doc = await WordDocument.create();
  doc.body = [
    paragraph([run('Quarterly report')], { style: 'Heading1' }),
    paragraph([run('Revenue grew '), run('strongly', { bold: true }), run(' and costs were '), run('flat', { italic: true, color: { val: 'FF0000' } }), run('.')]),
    paragraph([run('Second paragraph of body text that is long enough to be a real paragraph in the output.')]),
  ];
  return doc;
}

test('Word to Markdown keeps structure and emphasis, drops color', async () => {
  const doc = await sample();
  const md = decode(await writeDocument(doc, 'md', fonts!));
  assert.match(md, /^# Quarterly report/m);
  assert.match(md, /\*\*strongly\*\*/);
  assert.match(md, /\*flat\*/);
  assert.doesNotMatch(md, /FF0000/i);
  // Reading it back as Markdown gives a document with the same structure.
  const back = await readDocument('md', new TextEncoder().encode(md));
  assert.equal(documentToMarkdown(back), documentToMarkdown(doc));
});

test('Word to text keeps only the words', async () => {
  const doc = await sample();
  const txt = decode(await writeDocument(doc, 'txt', fonts!));
  assert.match(txt, /^Quarterly report\nRevenue grew strongly and costs were flat\./);
  const back = await readDocument('txt', new TextEncoder().encode(txt));
  assert.equal(documentToText(back), txt);
});

test('Markdown and text go up to Word without loss', async () => {
  const md = await readDocument('md', new TextEncoder().encode('# Title\n\nSome **bold** text.\n\n- one\n- two\n'));
  const docx = await convertContent({ format: 'md', document: md }, 'docx', fonts!);
  const reread = await WordDocument.read(docx);
  assert.equal(documentToMarkdown(reread), documentToMarkdown(md));
  assert.equal(conversionIsLossy('md', 'docx'), false);
  assert.equal(conversionIsLossy('txt', 'md'), false);
  assert.equal(conversionIsLossy('docx', 'md'), true);
  assert.equal(conversionIsLossy('pdf', 'docx'), true);
});

test('Word to PDF and back to Word recovers the text', skip, async () => {
  const doc = await sample();
  const pdf = await convertContent({ format: 'docx', document: doc }, 'pdf', fonts!);
  assert.ok(PdfDocument.load(pdf).pageCount >= 1);
  const docx = await convertContent({ format: 'pdf', bytes: pdf }, 'docx', fonts!);
  const back = await WordDocument.read(docx);
  assert.equal(norm(documentToText(back)), norm(documentToText(doc)));
  // A PDF converts to the other text formats too, and to itself unchanged.
  const md = decode(await convertContent({ format: 'pdf', bytes: pdf }, 'md', fonts!));
  assert.match(md, /Revenue grew/);
  const same = await convertContent({ format: 'pdf', bytes: pdf }, 'pdf', fonts!);
  assert.deepEqual(same, pdf);
});

test('every format converts to every other from one Word document', skip, async () => {
  const content: OpenContent = { format: 'docx', document: await sample() };
  for (const to of ['docx', 'pdf', 'md', 'txt'] as const) {
    const bytes = await convertContent(content, to, fonts!);
    assert.ok(bytes.length > 20, to);
  }
});

test('a PDF or a picture with the wrong extension opens as what it is', () => {
  const buffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const pdf = buffer(new TextEncoder().encode('%PDF-1.7\n%\u00e2\u00e3\n1 0 obj\n<<>>\nendobj\n'));
  const png = buffer(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]));
  assert.equal(sourceFromFile('wrong-ext.docx', pdf)?.kind, 'pdf');
  assert.equal(sourceFromFile('wrong.pdf', png)?.kind, 'image');
  assert.equal(sourceFromFile('picture.md', png)?.kind, 'image');
  assert.equal(sourceFromFile('right.pdf', pdf)?.kind, 'pdf');
  // Text that only mentions the header further on stays text.
  assert.equal(sourceFromFile('notes.md', buffer(new TextEncoder().encode('# PDF\n\nA PDF starts %PDF-1.7.\n')))?.kind, 'md');
});

test('files open as the format their extension names', () => {
  const bytes = new ArrayBuffer(0);
  assert.equal(sourceFromFile('a.DOCX', bytes)?.kind, 'docx');
  assert.equal(sourceFromFile('a.pdf', bytes)?.kind, 'pdf');
  assert.equal(sourceFromFile('a.md', bytes)?.kind, 'md');
  assert.equal(sourceFromFile('a.markdown', bytes)?.kind, 'md');
  assert.equal(sourceFromFile('a.txt', bytes)?.kind, 'txt');
  assert.equal(sourceFromFile('a.rtf', bytes)?.kind, 'rtf');
  assert.equal(sourceFromFile('a.doc', bytes)?.kind, 'doc');
  // Both names of a saved web page: Internet Explorer and Word wrote .mht, Chrome writes .mhtml.
  assert.equal(sourceFromFile('Saved page.MHT', bytes)?.kind, 'mhtml');
  assert.equal(sourceFromFile('Saved page.mhtml', bytes)?.kind, 'mhtml');
  assert.equal(sourceFromFile('a.wpd', bytes), null);
  assert.equal(stem('Report.final.pdf'), 'Report.final');
  assert.equal(stem('Saved page.mht'), 'Saved page');
});
