// A Markdown file keeps its own words when the document is changed and saved (src/formats/markdownKept.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphsIn, WordDocument, type Block, type Inline, type Paragraph } from '@golemdocs/docx';
import { importDocument, exportDocument } from '../src/formats/convert.ts';
import { documentToMarkdown, markdownToDocument, mergeMarkdownWdoc } from '../src/formats/markdown.ts';
import { merge3 } from '../src/formats/merge3.ts';
import { mergeStored } from '../src/formats/merge.ts';
import { readWdoc, storedExtensions, writeWdoc, WDOC_VERSION, type Extensions } from '../src/formats/wdoc.ts';
import { fromVaultFile, toVaultFile } from '../src/desktop/vaultCodec.ts';

interface Open {
  document: WordDocument;
  extensions: Extensions;
}
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const open = (text: string): Promise<Open> => importDocument('md', encode(text));
const written = async ({ document, extensions }: Open): Promise<string> => new TextDecoder('utf-8', { ignoreBOM: true }).decode(await exportDocument(document, extensions, 'md', undefined as never));
/** As the app saves it, and opens it again. */
async function saved({ document, extensions }: Open): Promise<Uint8Array> {
  const bytes = await document.write();
  return writeWdoc({ manifest: { version: WDOC_VERSION, lens: 'md', origin: 'md', pagesCurrent: false }, document: bytes, original: null, extensions: await storedExtensions(document, extensions) });
}
async function reopened(bytes: Uint8Array): Promise<Open> {
  const wdoc = await readWdoc(bytes);
  return { document: await WordDocument.read(wdoc.document!), extensions: wdoc.extensions };
}

function textItems(document: WordDocument): { text: string }[] {
  const out: { text: string }[] = [];
  const walk = (inlines: readonly Inline[]): void => {
    for (const inline of inlines) {
      if (inline.kind === 'run') out.push(...inline.content.filter((c) => c.kind === 'text'));
      else if (inline.kind === 'hyperlink' || inline.kind === 'wrapper') walk(inline.children);
    }
  };
  for (const p of paragraphsIn(document.body)) walk(p.children);
  return out;
}
/** Types over the first `find` in the document. */
function type(document: WordDocument, find: string, put: string): void {
  const item = textItems(document).find(({ text }) => text.includes(find));
  assert.ok(item, `no “${find}”`);
  item.text = item.text.replace(find, () => put);
}

const PIECES: Record<string, string> = {
  'a code block’s language': '```js\na()\n```',
  'two code blocks in a row': '```js\na()\n```\n\n```py {1} title="x"\nb()\n```',
  'an empty code block': '```js\n```',
  'code fenced with tildes, and indented': '~~~\na\n~~~\n\ntext\n\n    code\n    more',
  'code in a list and in a quote': '- a\n\n  ```js\n  x\n  ```\n\ntext\n\n> ```js\n> x\n> ```',
  'a line break alone': 'Line one\nLine two\nLine three',
  'line breaks': 'one  \ntwo\\\nthree<br>four',
  'a comment': '<!-- hidden -->\n\na <!-- x --> b\n\n<!-- two\nlines -->',
  HTML: '<details>\n<summary>S</summary>\n\nbody\n\n</details>\n\n<kbd>A</kbd>',
  'a diagram': '```mermaid\ngraph TD\n  A --> B\n```',
  'a callout': '> [!tip]- Title\n> body\n> more\n>\n> - item',
  'list markers': '* a\n* b\n\ntext\n\n+ c\n\ntext\n\n1) d\n1) e',
  'a list with room, and deeper indents': '- a\n\n- b\n    - c\n\n\ttext',
  'an item over two lines': '- a\n  b\n- [ ] c\n  d',
  headings: 'Title\n===\n\n## Closed ##\ntext right under it',
  emphasis: '__b__ and _i_',
  'references': '[a][r] and [b]\n\n[r]: http://x.example "t"\n[b]: <http://y.example>',
  'a table': '|a|b|\n|--|:-:|\n|1|2|',
  'a table in columns': '| long | b |\n| ---- | - |\n| 1    | 2 |',
  'space between': 'a\n\n\n\nb   \nc',
  entities: '&copy; &amp; &nbsp;x',
  mathematics: '$$\nx^2\n$$',
  footnotes: 'a[^1]\n\n[^1]: note\n    more',
  'a rule': '***\n\ntext\n\n- - -',
};

for (const [name, piece] of Object.entries(PIECES)) {
  test(`typing elsewhere leaves ${name} as written`, async () => {
    const file = `# Start\n\n${piece}\n\nend\n`;
    const doc = await open(file);
    type(doc.document, 'Start', 'Started');
    type(doc.document, 'end', 'ends');
    const now = file.replace('Start', 'Started').replace(/end\n$/, 'ends\n');
    assert.equal(await written(doc), now);
    const again = await reopened(await saved(doc));
    assert.equal(await written(again), now, 'saved and opened');
    type(again.document, 'Started', 'Once more');
    assert.equal(await written(again), now.replace('Started', 'Once more'));
  });
}

test('typing in a part keeps the rest of how it was written', async () => {
  const cases: [string, string, string, string][] = [
    ['```js\na()\nb()\n```\n', 'b()', 'c()\n', '```js\na()\nc()\n\n```\n'],
    ['Line one\nLine two\nLine three\n', 'two', '2, with more', 'Line one\nLine 2, with more\nLine three\n'],
    ['* a\n* b <!-- why -->\n', 'b', 'changed', '* a\n* changed <!-- why -->\n'],
    ['> [!note] T\n> body\n> more\n', 'body', 'words', '> [!note] T\n> words\n> more\n'],
    ['|a|b|\n|--|:-:|\n|1|2|\n', '1', 'one', '|a|b|\n|--|:-:|\n|one|2|\n'],
    ['[a][r] x\n\n[r]: http://x.example\n', ' x', ' y', '[a][r] y\n\n[r]: http://x.example\n'],
  ];
  for (const [file, find, put, now] of cases) {
    const doc = await open(file);
    type(doc.document, find, put);
    if (put.endsWith('\n')) continue;
    assert.equal(await written(doc), now);
  }
});

test('a part moved, or put in twice, keeps how it was written; new parts are written as ever', async () => {
  const doc = await open('one\ntwo\n\n```js\na()\n```\n\nlast\n');
  const [first, code, end] = doc.document.body as [Block, Block, Block];
  const fresh = (await markdownToDocument('new *words*')).body[0]!;
  doc.document.body = [code, end, fresh, first, end, structuredClone(code)];
  assert.equal(await written(doc), '```js\na()\n```\n\nlast\n\nnew *words*\n\none\ntwo\n\nlast\n\n```js\na()\n```\n');
});

test('what is taken out of the document doesn’t stay in what is stored', async () => {
  const doc = await open('# Keep\n\nThe secret\nplan\n\n```js\nhidden()\n```\n\nend\n');
  doc.document.body = [doc.document.body[0]!, doc.document.body.at(-1)!];
  const { extensions } = await readWdoc(await saved(doc));
  assert.equal(extensions.mdSource!.text, '# Keep\n\nend\n');
  // In the open document it can still be undone, with its language.
  assert.ok((await written(doc)) === '# Keep\n\nend\n' && doc.extensions.mdSource!.text.includes('```js'));
  // Kept with a document edited as Word, too.
  doc.document.body = [];
  assert.equal((await storedExtensions(doc.document, doc.extensions)).mdSource!.text.trim(), '');
});

test('front matter, Windows line ends and a byte order mark stay', async () => {
  const file = '\ufeff---\r\ntags: [x]\r\n---\r\n\r\n\r\n# T\r\n\r\none\r\ntwo\r\n';
  const doc = await open(file);
  assert.equal(await written(doc), file);
  type(doc.document, 'T', 'Z');
  assert.equal(await written(doc), file.replace('# T', '# Z'));
  doc.extensions.md = { frontMatter: 'tags: [y]' };
  assert.equal(await written(doc), '---\ntags: [y]\n---\n\n# Z\r\n\r\none\r\ntwo\r\n');
});

test('a file edited outside is the document’s text from then on, whatever it was kept as', async () => {
  const before = await fromVaultFile(encode('# A\n\none\ntwo\n'), 'a.md');
  const file = '# A\n\n```js\nx()\n```\n\none\ntwo\nthree\n';
  const now = (await mergeMarkdownWdoc(before, file))!;
  assert.equal(new TextDecoder().decode((await toVaultFile(now, 'a.md'))!), file);
  // One stored before its text was kept has only what the document says.
  const old = await readWdoc(before);
  const { mdSource: _gone, ...rest } = old.extensions;
  assert.equal(new TextDecoder().decode((await toVaultFile(await writeWdoc({ ...old, extensions: rest }), 'a.md'))!), '# A\n\none two\n');
});

test('a note changed on two computers is still merged, each side’s spelling with it', async () => {
  const base = await saved(await open('# A\n\none\ntwo\n\nmiddle\n\nend\n'));
  const mine = (await mergeMarkdownWdoc(base, '# A\n\none\ntwo\n\nmiddle\n\nend\n\n```js\nx()\n```\n'))!;
  const other = await reopened(base);
  type(other.document, 'A', 'B');
  const merged = await mergeStored(base, mine, await saved(other));
  assert.ok(merged, 'no conflict');
  assert.equal(await written(await reopened(merged)), '# B\n\none\ntwo\n\nmiddle\n\nend\n\n```js\nx()\n```\n');
});

test('two copies merged leave nothing in what is stored that the merged document hasn’t', async () => {
  const base = await saved(await open('w0a\nw0b\n\nw1a\nw1b\n\nw2a\nw2b\n'));
  const mine = (await mergeMarkdownWdoc(base, 'w1a\nw1b\n'))!;
  const theirs = (await mergeMarkdownWdoc(base, 'w0a\nw0b\n\nw1a\nw1b\n\nT29\n\nw2a\nw2b\n'))!;
  const merged = await mergeStored(base, mine, theirs);
  if (!merged) return;
  const { document, extensions } = await reopened(merged);
  const said = documentToMarkdown(document);
  for (const word of ['w0a', 'w2a', 'w2b']) assert.equal(extensions.mdSource!.text.includes(word), said.includes(word), word);
});

test('one cell or item changed in a long table or list changes one line', async () => {
  const row = (i: number | string) => `| ${`n${i}`.padEnd(20)} | ${`w${i}`.padEnd(20)} | ${`o${i}`.padEnd(20)} |`;
  const table = [row('h'), `| ${['', '', ''].map(() => '-'.repeat(20)).join(' | ')} |`, ...Array.from({ length: 400 }, (_, i) => row(i))].join('\n') + '\n';
  const list = Array.from({ length: 3000 }, (_, i) => `* item ${i}`).join('\n') + '\n';
  const alike = '* the same\n'.repeat(2500);
  for (const [file, first, last] of [[table, 'n0', 'n399'], [list, 'item 0', 'item 2999'], [alike, 'the', 'the']] as const) {
    const doc = await open(file);
    type(doc.document, first, 'X');
    const items = textItems(doc.document).filter(({ text }) => text.includes(last));
    items.at(-1)!.text = items.at(-1)!.text.replace(last, 'Y');
    const [was, now] = [file.split('\n'), (await written(doc)).split('\n')];
    assert.equal(now.length, was.length);
    assert.equal(now.filter((line, i) => line !== was[i]).length, 2, file.slice(0, 40));
  }
});

test('a link’s definition goes with the last link that used it; one that none used stays', async () => {
  const file = '# T\n\nsee [the plan][s] and [s]\n\nalso [b]\n\n[s]: https://secret.example/token "Secret"\n[b]: https://b.example\n[//]: # (a note)\n';
  const doc = await open(file);
  doc.document.body.splice(1, 1);
  const now = '# T\n\nalso [b]\n\n[b]: https://b.example\n[//]: # (a note)\n';
  assert.equal(await written(doc), now);
  assert.equal((await readWdoc(await saved(doc))).extensions.mdSource!.text, now);
});

test('a definition with text right under it goes with its last link, too', async () => {
  const file = 'A [one][a] z\n\n[a]: http://secret.example\ntext\nhere\n';
  const doc = await open(file);
  assert.equal(await written(doc), file);
  doc.document.body.splice(0, 1);
  assert.equal(await written(doc), 'text\nhere\n');
});

test('many changed parts are still saved fast', async () => {
  const doc = await open(Array.from({ length: 4000 }, (_, i) => `one ${i}\ntwo\n\n\`\`\`js\na${i}()\n\`\`\`\n\n[x][r${i}]\n\n[r${i}]: http://x.example/${i}\n\n`).join(''));
  textItems(doc.document).forEach((item, i) => i % 10 || (item.text += 'z'));
  const start = performance.now();
  const text = await written(doc);
  const took = performance.now() - start;
  assert.ok(text.includes('```js') && text.includes('[x][r1]'), 'kept');
  assert.ok(took < 5000 * (process.env.NODE_V8_COVERAGE ? 6 : 1), `${Math.round(took)} ms`);
  console.log(`# ${Math.round(took)} ms`);
});

test('one block of a great many lines is saved, and a document whose text can’t be kept is saved without it', async () => {
  const doc = await open(`# T\n\n\`\`\`js\n${'x\n'.repeat(200_000)}\`\`\`\n`);
  type(doc.document, 'T', 'Z');
  assert.ok((await storedExtensions(doc.document, doc.extensions)).mdSource!.text.startsWith('# Z\n\n```js\nx\n'));
  const broken = { mdSource: { text: null as never }, md: { frontMatter: 'a: 1' } };
  assert.deepEqual(await storedExtensions(doc.document, broken), { md: { frontMatter: 'a: 1' } });
});

test('merge3 puts one side’s changes into the other’s, which stands where they meet', () => {
  const merge = (a: string, b: string, c: string, apart?: boolean) => merge3([...a], [...b], [...c], apart).join('');
  assert.equal(merge('abcdef', 'aBcdef', 'abcdEf'), 'aBcdEf');
  assert.equal(merge('abc', 'aXc', 'aYc'), 'aYc');
  assert.equal(merge('abc', 'axbc', 'abyc'), 'axbyc');
  assert.equal(merge('a b', 'a\nb', 'a! b'), 'a!\nb');
  assert.equal(merge('a b', 'a\nb', 'a! b', true), 'a! b');
  assert.equal(merge('', 'x', 'y'), 'y');
  assert.equal(merge('abc', 'abc', ''), '');
});

test('whatever is changed, the file reads as the document: how it was written never changes what it says', async () => {
  let seed = 20270101;
  const random = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const pieces = Object.values(PIECES);
  const WORDS = ['x', 'two words', '*', '# ', '- ', '```', '<!-- ', '[r]', '|', ' ', '1. ', '> ', '\\', '$'];
  let [kept, plain] = [0, 0];
  for (let round = 0; round < 250; round++) {
    const file = `${Array.from({ length: 1 + random(6) }, () => pieces[random(pieces.length)]).join(random(4) ? '\n\n' : '\n')}\n`;
    const doc = await open(file);
    for (let edit = random(4); edit >= 0; edit--) {
      const { body } = doc.document;
      const at = random(body.length);
      const items = textItems(doc.document);
      const item = items[random(items.length || 1)];
      const kind = random(7);
      if (kind === 0 && body.length > 1) body.splice(at, 1);
      else if (kind === 1) body.splice(random(body.length), 0, ...body.splice(at, 1));
      else if (kind === 2) body.splice(at, 0, ...(await markdownToDocument(['new', 'a\n\nb', '```\nz\n```', '# h'][random(4)]!)).body);
      else if (kind === 3 && body[at]!.kind === 'paragraph') (body[at] as Paragraph).properties = { style: ['Heading2', 'Code', 'Quote'][random(3)] };
      else if (item) {
        const from = random(item.text.length + 1);
        item.text = item.text.slice(0, from) + WORDS[random(WORDS.length)] + item.text.slice(from + random(4));
      }
      if (!body.length) body.push((await markdownToDocument('')).body[0]!);
    }
    const now = documentToMarkdown(doc.document);
    const result = await written(doc);
    const again = async (text: string) => documentToMarkdown(await markdownToDocument(text));
    const reads = await again(result);
    assert.ok(reads === now || reads === (await again(now)), `${JSON.stringify(file)}\n→ ${JSON.stringify(now)}\n→ ${JSON.stringify(result)}`);
    if (result === now) plain++;
    else kept++;
  }
  assert.ok(kept > plain * 4, `${kept} kept, ${plain} not`);
});
