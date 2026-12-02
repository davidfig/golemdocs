// The chat's edits to a formatted document open beside it (docs/ai-chat.md, Tools): the passage the model quoted, found among the
// document's paragraphs (the model read it as Markdown, the document holds plain text with formatting), and its replacement turned
// from Markdown into HTML, pasted over the passage as a paste would be. Pure, tested; part of the chat's chunk.

import { inline as parseInline, parseMarkdown, type Block, type Inline } from './markdown.ts';

/** Where a passage is: from an offset in one paragraph to an offset in another (or the same), as `select` takes it. */
export interface Passage {
  paragraph: number;
  from: number;
  toParagraph: number;
  to: number;
}

const inlineText = (nodes: readonly Inline[]): string =>
  nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.text : n.t === 'br' ? ' ' : inlineText(n.children))).join('');

/** One line of Markdown as the plain text of the paragraph it stands for: its list marker, heading marks and emphasis taken off. */
export function plainLine(line: string): string {
  const body = line.replace(/^\s*(?:(?:#{1,6}|>|[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)*/, '');
  return inlineText(parseInline(body)).trim();
}

/** Markdown as plain text, a paragraph a line. */
export function markdownPlain(source: string): string {
  return source
    .split(/\r?\n/)
    .map(plainLine)
    .filter(Boolean)
    .join('\n');
}

/**
 * The one place in a document's paragraphs that a passage the model quoted (as Markdown) stands for. A single line may be part of a
 * paragraph; several lines run from the end of one paragraph, through whole ones, to the start of another. Empty paragraphs are
 * passed over, as Markdown's blank lines are.
 */
export function locatePassage(paragraphs: readonly { paragraph: number; text: string }[], find: string): Passage | 'notFound' | 'many' {
  const lines = find.split(/\r?\n/).map(plainLine).filter(Boolean);
  if (!lines.length) return 'notFound';
  const paras = paragraphs.filter((p) => p.text.trim());
  const found: Passage[] = [];
  if (lines.length === 1) {
    const [line] = lines;
    for (const p of paras) for (let at = p.text.indexOf(line); at >= 0; at = p.text.indexOf(line, at + 1)) found.push({ paragraph: p.paragraph, from: at, toParagraph: p.paragraph, to: at + line.length });
  } else {
    const first = lines[0];
    const last = lines[lines.length - 1];
    for (let i = 0; i + lines.length <= paras.length; i++) {
      const head = paras[i].text.trimEnd();
      const tail = paras[i + lines.length - 1].text;
      if (!head.endsWith(first) || !tail.trimStart().startsWith(last)) continue;
      if (!lines.slice(1, -1).every((line, k) => paras[i + 1 + k].text.trim() === line)) continue;
      const lead = tail.length - tail.trimStart().length;
      found.push({ paragraph: paras[i].paragraph, from: head.length - first.length, toParagraph: paras[i + lines.length - 1].paragraph, to: lead + last.length });
    }
  }
  return found.length === 1 ? found[0] : found.length ? 'many' : 'notFound';
}

/** Lines shorter than this (a heading word, "Done.") may well be said twice on purpose. */
const REPEAT_MIN = 20;

/**
 * Whether a replacement would say again what the document already says outside the passage: a line of `replace` (not in `find`)
 * that is a whole paragraph elsewhere. A model that quotes only the start of what it rewrites (a list's first item, then the whole
 * list as the replacement) would leave the rest twice. `outside` is the document's other paragraphs; `plain` reads a line as they
 * are kept (`plainLine` for a formatted document, a trim for text).
 */
export function repeatsOutside(outside: readonly string[], find: string, replace: string, plain: (line: string) => string = plainLine): boolean {
  const quoted = new Set(find.split(/\r?\n/).map(plain).filter(Boolean));
  const elsewhere = new Set(outside.map((p) => p.trim()).filter((p) => p.length >= REPEAT_MIN));
  return replace
    .split(/\r?\n/)
    .map(plain)
    .some((line) => line.length >= REPEAT_MIN && !quoted.has(line) && elsewhere.has(line));
}

/** A passage as the model quoted it, and what goes in its place. */
export interface PassageEdit {
  find: string;
  replace: string;
}

/** Why a set of edits can't be made, and which of them (from 0, as the model gave them) it is about. */
export interface EditsRefused {
  fail: 'notFound' | 'many' | 'overlap' | 'repeats';
  at: number;
}

/** Spans (`start`..`end` in order, each with the edit it is for) that overlap: the later one's edit, or -1. */
function overlapping<T>(spans: readonly { at: number; span: T }[], before: (a: T, b: T) => number, endsAfter: (a: T, b: T) => boolean): number {
  const order = [...spans].sort((a, b) => before(a.span, b.span));
  for (let j = 1; j < order.length; j++) if (endsAfter(order[j - 1]!.span, order[j]!.span)) return order[j]!.at;
  return -1;
}

/**
 * A text file with several passages replaced at once, each found exactly once in the text as it is now and none overlapping
 * another; or why not, and nothing is changed. Each replacement goes where its passage was, so one can't land in another's.
 */
export function editText(text: string, edits: readonly PassageEdit[]): { text: string } | EditsRefused {
  const spans: { at: number; span: { start: number; end: number } }[] = [];
  for (const [at, edit] of edits.entries()) {
    const n = text.split(edit.find).length - 1;
    if (n !== 1) return { fail: n ? 'many' : 'notFound', at };
    const start = text.indexOf(edit.find);
    spans.push({ at, span: { start, end: start + edit.find.length } });
  }
  const clash = overlapping(spans, (a, b) => a.start - b.start, (a, b) => b.start < a.end);
  if (clash >= 0) return { fail: 'overlap', at: clash };
  const order = [...spans].sort((a, b) => a.span.start - b.span.start);
  const pieces = (fill: (at: number) => string): string => {
    let out = '';
    let pos = 0;
    for (const { at, span } of order) {
      out += text.slice(pos, span.start) + fill(at);
      pos = span.end;
    }
    return out + text.slice(pos);
  };
  const outside = pieces(() => '').split(/\r?\n/);
  const repeats = edits.findIndex((edit) => repeatsOutside(outside, edit.find, edit.replace, (line) => line.trim()));
  if (repeats >= 0) return { fail: 'repeats', at: repeats };
  return { text: pieces((at) => edits[at]!.replace) };
}

/**
 * Where each of several passages is among a formatted document's paragraphs, found once and none overlapping another; or why not.
 * The paragraphs a passage touches don't count as "outside" for any edit's check for repeated text.
 */
export function locatePassages(paragraphs: readonly { paragraph: number; text: string }[], edits: readonly PassageEdit[]): Passage[] | EditsRefused {
  const found: Passage[] = [];
  for (const [at, edit] of edits.entries()) {
    const where = locatePassage(paragraphs, edit.find);
    if (typeof where === 'string') return { fail: where, at };
    found.push(where);
  }
  const clash = overlapping(
    found.map((span, at) => ({ at, span })),
    (a, b) => a.paragraph - b.paragraph || a.from - b.from,
    (a, b) => b.paragraph < a.toParagraph || (b.paragraph === a.toParagraph && b.from < a.to),
  );
  if (clash >= 0) return { fail: 'overlap', at: clash };
  const outside = paragraphs.filter((p) => !found.some((f) => p.paragraph >= f.paragraph && p.paragraph <= f.toParagraph)).map((p) => p.text);
  const repeats = edits.findIndex((edit) => repeatsOutside(outside, edit.find, edit.replace));
  if (repeats >= 0) return { fail: 'repeats', at: repeats };
  return found;
}

const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function inlineHtml(nodes: readonly Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.t) {
        case 'text':
          return escape(n.text);
        case 'code':
          return `<code>${escape(n.text)}</code>`;
        case 'br':
          return '<br>';
        case 'link':
          return `<a href="${escape(n.href)}">${inlineHtml(n.children)}</a>`;
        default: {
          const tag = n.t === 'strong' ? 'strong' : n.t === 'em' ? 'em' : 's';
          return `<${tag}>${inlineHtml(n.children)}</${tag}>`;
        }
      }
    })
    .join('');
}

function blockHtml(b: Block): string {
  switch (b.t) {
    case 'p':
      return `<p>${inlineHtml(b.inline)}</p>`;
    case 'h':
      return `<h${b.level}>${inlineHtml(b.inline)}</h${b.level}>`;
    case 'hr':
      return '<hr>';
    case 'quote':
      return `<blockquote>${b.blocks.map(blockHtml).join('')}</blockquote>`;
    case 'code':
      return `<pre><code>${escape(b.text)}</code></pre>`;
    case 'list': {
      // An item of one paragraph is its text alone, so the paste makes one paragraph of it, not two.
      const items = b.items.map((item) => `<li>${item.length === 1 && item[0].t === 'p' ? inlineHtml(item[0].inline) : item.map(blockHtml).join('')}</li>`).join('');
      // Numbered from 1: a model that reorders a list keeps each item's old number ("2. 3. 1."), which would start the list at 2.
      return b.ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
    }
    case 'table': {
      const row = (cells: Inline[][], tag: 'th' | 'td') => `<tr>${cells.map((c) => `<${tag}>${inlineHtml(c)}</${tag}>`).join('')}</tr>`;
      return `<table><thead>${row(b.head, 'th')}</thead><tbody>${b.rows.map((r) => row(r, 'td')).join('')}</tbody></table>`;
    }
  }
}

/** Markdown as the HTML to paste: a single paragraph as its text alone (so it goes into the paragraph it lands in), else blocks. */
export function markdownHtml(source: string): string {
  const blocks = parseMarkdown(source.trim());
  if (blocks.length === 1 && blocks[0].t === 'p') return inlineHtml(blocks[0].inline);
  return blocks.map(blockHtml).join('');
}
