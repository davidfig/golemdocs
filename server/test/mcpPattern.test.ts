// The patterns and the line comparison of the connector's tools (src/mcp/pattern.ts, lineDiff.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDiff } from '../src/mcp/lineDiff.ts';
import { nameFits, Pattern, PatternError } from '../src/mcp/pattern.ts';

test('patterns match the lines JavaScript’s own do', () => {
  const patterns = ['a', 'ab*c', 'a+b?', '^a', 'a$', '^$', '^a.c$', 'a|b|cd', '(ab|cd)+e', '(?:a|)b', '[a-c]+x', '[^a-c]', '[]a]', '[a\\]-]', '\\bab\\b', '\\Bc', '\\d{2,3}-\\d', 'a{2}', 'a{2,}', 'a{0}b', 'x{,2}', '(a*)*b', '(a|a)*$', 'é', '[à-ü]', '\\w+\\s\\w+', '\\.md', '.*?b', '(a?){3}a{3}', '^(a|b)*abb$', '\u{1f600}.', 'a\\/b', '\\[\\[Pl.n'];
  const lines = ['', 'a', 'b', 'ab', 'abb', 'aabb', 'abc', 'abbbc', 'ac', 'cde', 'abcde', 'x', 'aax', ']', 'a]', '-', 'ab cd', 'cab', '123-4', '12-', 'aaa', 'baaa', 'É', 'café', 'Über', 'note.md', 'notemd', 'A B', '\u{1f600}!', 'a/b', '[[Plan]]', 'x{,2}'];
  for (const source of patterns)
    for (const caseSensitive of [true, false]) {
      const mine = new Pattern(source, caseSensitive);
      // (JavaScript reads `[]` as an empty set.)
      const theirs = new RegExp(source.replace('[]a]', '[\\]a]').replace(/\\w/g, '[\\p{L}\\p{N}_]').replace('x{,2}', 'x\\{,2\\}').replace('[a\\]-]', '[a\\]\\-]'), caseSensitive ? 'u' : 'iu');
      for (const line of lines) assert.equal(mine.find(line) >= 0, theirs.test(line), `${source} on “${line}”${caseSensitive ? '' : ' in any case'}`);
    }
  assert.equal(new Pattern('b+').find('abbb'), 2, 'where the first match is complete');
});

test('a pattern that can’t be run in one pass is refused, and none takes long', () => {
  for (const source of ['(', ')', '(a', '[a', '*a', 'a|*', '\\', '(?=a)', '(?<n>a)', '\\1', '\\q', '\\n', 'a{3,2}', 'a{500}', '(a{200}){200}', '(){200}{200}{200}{200}{200}', '((a{100}){100}){100}', '('.repeat(100), 'a++', '[z-a]']) assert.throws(() => new Pattern(source), PatternError, source);
  const started = performance.now();
  for (const source of ['(a+)+$', '(a|aa)+$', '(.*a){12}$', '(a*)*b', 'a?'.repeat(25) + 'a'.repeat(25)]) new Pattern(source).find(`${'a'.repeat(20_000)}!`);
  assert.ok(performance.now() - started < 5_000);
  const counted = new Pattern('(.*a){12}$');
  counted.find('a'.repeat(1000));
  assert.ok(counted.cost > 1000);
});

test('names fit * and ?, or have the words in them', () => {
  for (const [name, glob, fits] of [['2026-12-30.md', '2026-*.md', true], ['a2026-.md', '2026-*.md', false], ['Plan.MD', '*.md', true], ['Plan.md', 'lan', true], ['ab', 'a?', true], ['abc', 'a?', false], ['abc', '*', true], ['', '*', true], ['aab', '*ab', true]] as const) assert.equal(nameFits(name, glob), fits, `${name} ${glob}`);
  const started = performance.now();
  nameFits('a'.repeat(5_000), `${'*a'.repeat(200)}b`);
  assert.ok(performance.now() - started < 1_000);
});

/** What `text` comes to with the parts of a diff put in. */
function patched(text: string, diff: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let at = 0;
  for (const row of diff ? diff.split('\n') : []) {
    const hunk = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(row);
    if (hunk) {
      while (at < Number(hunk[1]) - 1) out.push(lines[at++]!);
      assert.equal(out.length, Number(hunk[3]) - 1);
      continue;
    }
    if (row[0] !== '+') assert.equal(lines[at++], row.slice(1));
    if (row[0] !== '-') out.push(row.slice(1));
  }
  return [...out, ...lines.slice(at)].join('\n');
}

test('the lines that changed turn the one text into the other', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i++) {
    const a = Array.from({ length: random(25) }, () => 'abcd'[random(4)]!);
    const b = random(3) ? a.flatMap((line) => (random(6) ? [line] : random(2) ? [] : [line, 'n'])) : Array.from({ length: random(25) }, () => 'abcd'[random(4)]!);
    const { text, added, removed } = lineDiff(a.join('\n'), b.join('\n'));
    assert.equal(patched(a.join('\n'), text), b.join('\n'));
    assert.equal(added - removed, Math.max(1, b.length) - Math.max(1, a.length));
  }
  assert.deepEqual(lineDiff('a\nb', 'a\r\nb'), { text: '', added: 0, removed: 0 });
  assert.equal(lineDiff('1\n2\n3\n4\n5\n6\n7\n8\n9', '1\n2\n3\n4\nx\n6\n7\n8\n9').text, '@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+x\n 6\n 7\n 8');
  // Too different to compare line by line: replaced whole, soon.
  const started = performance.now();
  const big = lineDiff(Array.from({ length: 30_000 }, (_, i) => `a${i}`).join('\n'), Array.from({ length: 30_000 }, (_, i) => `b${i}`).join('\n'));
  assert.equal(big.added, 30_000);
  assert.ok(performance.now() - started < 5_000);
});
