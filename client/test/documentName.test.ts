import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importDocument, isFormat } from '../src/formats/convert.ts';
import { sourceFromFile } from '../src/formats/source.ts';
import { splitExtension } from '../src/ui/fileIcons.ts';
import { FORMATS } from '../src/ui/formats.ts';
import { cleanDocumentName, displayDocumentName, renamedFileName, retitledFileName, savedFileName, shownExtension } from '../src/documentName.ts';

test('cleanDocumentName removes characters a file name cannot hold and tidies spaces', () => {
  assert.equal(cleanDocumentName('  Q3 / budget:  "final"?  '), 'Q3 budget final');
  assert.equal(cleanDocumentName('a\tb\nc'), 'a b c');
  assert.equal(cleanDocumentName('...hidden'), 'hidden');
});

test('cleanDocumentName gives an empty name when nothing usable is left, and caps the length', () => {
  assert.equal(cleanDocumentName(' /\\:*? '), '');
  assert.equal(cleanDocumentName('x'.repeat(300)).length, 120);
});

test('cleanDocumentName keeps the extension of a name it shortens', () => {
  const long = cleanDocumentName(`${'A'.repeat(118)}.docx`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('A.docx'));
});

test('cleanDocumentName composes accents the one way, as typed names have them', () => {
  assert.equal(cleanDocumentName('Re\u0301sume\u0301s'), 'R\u00e9sum\u00e9s');
});

test('displayDocumentName hides the extension, except for a text file', () => {
  assert.equal(displayDocumentName('Report.docx', 'docx'), 'Report');
  assert.equal(displayDocumentName('Report', 'docx'), 'Report');
  assert.equal(displayDocumentName('main.py', 'txt'), 'main.py');
  assert.equal(displayDocumentName('notes.txt', 'txt'), 'notes.txt');
  assert.equal(displayDocumentName('notes', 'txt'), 'notes');
});

test('in the text editor, the title and the format box beside it make up the file\'s name, whatever its extension', () => {
  for (const [name, title, box] of [
    ['config.env', 'config', '.env'],
    ['main.py', 'main', '.py'],
    ['Notes.txt', 'Notes', '.txt'],
    ['notes.xyz', 'notes', '.xyz'],
  ] as const) {
    assert.equal(displayDocumentName(name, 'largetext'), title);
    assert.equal(shownExtension(name, [], '.txt'), box);
    assert.equal(retitledFileName(name, `new ${title}`), `new ${title}${box}`); // renamed there, it keeps its extension
  }
  assert.equal(displayDocumentName('docker-compose.prod.env', 'largetext'), 'docker-compose.prod');
  assert.equal(displayDocumentName('Makefile', 'largetext'), 'Makefile');
  assert.equal(displayDocumentName('.gitignore', 'largetext'), '.gitignore');
});

test('renamedFileName keeps the extension of the name it replaces', () => {
  assert.equal(renamedFileName('Report.docx', 'Budget'), 'Budget.docx');
  assert.equal(renamedFileName('main.py', ' util '), 'util.py');
  assert.equal(renamedFileName('Notes', 'Plans'), 'Plans');
});

test('renamedFileName does not double an extension typed with the name, and cleans it', () => {
  assert.equal(renamedFileName('Report.docx', 'Budget.docx'), 'Budget.docx');
  assert.equal(renamedFileName('Report.docx', 'Budget.DOCX'), 'Budget.docx');
  assert.equal(renamedFileName('Report.docx', 'Q3: budget'), 'Q3 budget.docx');
});

test('renamedFileName gives a text file the extension typed, as its title does, and keeps the old one when only a name is', () => {
  for (const typed of ['util.js', 'util', 'util.PY', 'a.test.js', 'notes.md', 'Plan v1.2', 'x.docx', 'photo.png']) assert.equal(renamedFileName('main.py', typed), retitledFileName('main.py', typed));
  assert.equal(renamedFileName('main.py', 'util.js'), 'util.js');
  assert.equal(renamedFileName('main.py', 'util'), 'util.py');
  assert.equal(renamedFileName('main.py', 'util.PY'), 'util.PY');
  assert.equal(renamedFileName('main.py', 'a.test.js'), 'a.test.js');
  assert.equal(renamedFileName('Makefile.txt', 'Build'), 'Build.txt');
  assert.equal(renamedFileName('main.py', 'main'), null);
  // An extension the app doesn't know is a text file's too.
  assert.equal(renamedFileName('main.py', 'config.env'), 'config.env');
});

test('renamedFileName takes a file with an extension the app does not know for text, as its title does', () => {
  for (const old of ['config.env', 'my.unknown']) for (const typed of ['config.json', 'other', 'notes.md', 'x.docx', 'b.env']) assert.equal(renamedFileName(old, typed), retitledFileName(old, typed), `${old} to ${typed}`);
  assert.equal(renamedFileName('config.env', 'config.json'), 'config.json');
  assert.equal(renamedFileName('config.env', 'x.docx'), 'x.docx.env');
  // Any extension a document that isn't text is saved under stays.
  for (const { extensions } of Object.values(FORMATS)) for (const extension of extensions) {
    const old = `Plan${extension}`;
    if (!['txt', 'page'].includes(sourceFromFile(old, new ArrayBuffer(0))?.kind ?? '')) assert.equal(renamedFileName(old, 'Plan.json'), `Plan.json${extension}`, old);
  }
});

test('renamedFileName changes nothing when the name shown is kept', () => {
  for (const old of ['jquery.min.js', 'main.test.py', 'Plan.v2.docx', '.env', 'Makefile', 'archive.tar.txt']) assert.equal(renamedFileName(old, splitExtension(old)[0]), null, old);
});

test('renamedFileName never makes a document that is not text into another kind of file', () => {
  assert.equal(renamedFileName('Report.docx', 'Report.txt'), 'Report.txt.docx');
  assert.equal(renamedFileName('Photo.png', 'Photo.js'), 'Photo.js.png');
  assert.equal(renamedFileName('Book.xlsx', 'Book.csv'), 'Book.csv.xlsx');
});

test('a text file is not given the extension of a format that is not text', () => {
  assert.equal(retitledFileName('main.py', 'x.docx'), 'x.docx.py');
  assert.equal(retitledFileName('main.py', 'photo.png'), 'photo.png.py');
  assert.equal(retitledFileName('main.py', 'song.mp3'), 'song.mp3.py');
  assert.equal(retitledFileName('main.py', 'notes.md'), 'notes.md');
});

test('a text file takes the extension of exactly the formats that can read any text', async () => {
  const texts = ['', 'def f(x):\n    return x < 3 and "a" & 1\n', '{"a": [1, 2]}', '= == |===\n{| \n.. x::\n#+BEGIN\n\\end{doc} \\input{} }}} {{{ $$$ #let x = (\n"""\n<<<'].map((text) => new TextEncoder().encode(text));
  const extensions = Object.values(FORMATS).flatMap((format) => format.extensions).concat(['.docm', '.dotx', '.doc', '.fodt', '.xhtml', '.mht', '.tab', '.latex', '.asciidoc', '.rest', '.mediawiki', '.dbk', '.nxml', '.markdown', '.xlsm', '.potx', '.wdoc', '.json', '.xml', '.js']);
  for (const extension of new Set(extensions.filter((e) => splitExtension(`x${e}`)[1]).map((e) => e.toLowerCase()))) {
    const reads = async (bytes: Uint8Array) => {
      const kind = sourceFromFile(`main${extension}`, bytes.slice().buffer as ArrayBuffer)!.kind;
      return isFormat(kind) && (await importDocument(kind, bytes).then(() => true, () => false));
    };
    const readsAll = (await Promise.all(texts.map(reads))).every(Boolean);
    assert.equal(retitledFileName('main.py', `x${extension}`), readsAll ? `x${extension}` : `x${extension}.py`, extension);
  }
  assert.equal(retitledFileName('main.py', 'main.rtf'), 'main.rtf.py');
  assert.equal(renamedFileName('main.py', 'main.svg'), 'main.svg.py');
  assert.equal(renamedFileName('main.py', 'main.ipynb'), 'main.ipynb.py');
  assert.equal(retitledFileName('Plan.html', 'Plan.eml'), 'Plan.eml.html');
});

test('renamedFileName gives null for an empty name or no change', () => {
  assert.equal(renamedFileName('Report.docx', '  '), null);
  assert.equal(renamedFileName('Report.docx', '.docx'), null);
  assert.equal(renamedFileName('Report.docx', 'Report'), null);
});

test('the format box shows the file\'s own extension when it is one of its kind\'s, else the kind\'s first', () => {
  const audio = ['.mp3', '.wav', '.m4a', '.ogg'];
  assert.equal(shownExtension('tone.wav', audio), '.wav');
  assert.equal(shownExtension('Recording.WAV', audio), '.wav');
  assert.equal(shownExtension('song.mp3', audio), '.mp3');
  assert.equal(shownExtension('Untitled', audio), '.mp3');
  assert.equal(shownExtension('notes.txt', audio), '.mp3');
});

test('the format box shows a text file\'s own extension, whatever it is, and .txt for a name with none', () => {
  // The text editor's kind lists no extensions, as it opens any text file.
  assert.equal(shownExtension('Notes.txt', [], '.txt'), '.txt');
  assert.equal(shownExtension('main.PY', [], '.txt'), '.py');
  assert.equal(shownExtension('Makefile', [], '.txt'), '.txt');
  assert.equal(shownExtension('Plan.htm', [], '.html'), '.htm');
});

test('retitledFileName keeps the extension of an open file unless a new one is typed', () => {
  assert.equal(retitledFileName('main.py', 'util'), 'util.py');
  assert.equal(retitledFileName('main.py', 'util.py'), 'util.py');
  assert.equal(retitledFileName('main.py', 'util.js'), 'util.js');
  assert.equal(retitledFileName('notes.txt', 'config.env'), 'config.env');
  // Digits alone after a dot are a version, not an extension; nor is a dot left at the end.
  assert.equal(retitledFileName('notes.txt', 'Plan v1.2'), 'Plan v1.2.txt');
  assert.equal(retitledFileName('notes.txt', 'Plan.'), 'Plan.txt');
  assert.equal(retitledFileName('Makefile', 'Build'), 'Build');
  assert.equal(retitledFileName('main.py', '  '), '');
});

test('an .xml whose bytes are not known to be plain text keeps its extension', () => {
  assert.equal(renamedFileName('Book.xml', 'Book.md', false), 'Book.md.xml');
  assert.equal(renamedFileName('Book.xml', 'Novel', false), 'Novel.xml');
  assert.equal(renamedFileName('data.xml', 'data.md'), 'data.md');
});

test('a text file is saved under the name it came with, whatever its extension', () => {
  for (const name of ['config.env', '.env', 'data.xyz', 'Makefile', 'notes.v2.conf', 'server.log', 'main.py', 'Notes.txt']) assert.equal(savedFileName(name, 'txt'), name);
});

test('other documents are saved with their format\u2019s extension', () => {
  assert.equal(savedFileName('Report', 'docx'), 'Report.docx');
  assert.equal(savedFileName('Report.md', 'docx'), 'Report.docx');
  assert.equal(savedFileName('notes.markdown', 'md'), 'notes.md');
  assert.equal(savedFileName('config.env', 'docx'), 'config.env.docx');
  assert.equal(savedFileName('Budget.xlsm', 'xlsx'), 'Budget.xlsm');
  assert.equal(savedFileName('Deck.potx', 'pptx'), 'Deck.potx');
  assert.equal(savedFileName('Plan.htm', 'page'), 'Plan.htm');
  assert.equal(savedFileName('clip.mov', 'video'), 'clip.mov');
});
