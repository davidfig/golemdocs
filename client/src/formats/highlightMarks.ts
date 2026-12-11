// `==text==` left as plain text in a stored Markdown document, made highlighted text.
//
// The app did not always read `==text==`, so documents it stored earlier hold the marks as characters. They become
// highlights as the document is opened. (The Markdown writer does not escape such marks in text, so a document that has
// not been opened since is still written with the highlights its file had.)

import { paragraphsIn, type Inline, type Paragraph, type Run, type RunContent, type WordDocument } from '@golemdocs/docx';

/** What `==text==` is highlighted in: Markdown doesn't say. */
export const MARKDOWN_HIGHLIGHT = 'yellow';

const OPAQUE = '￼';
const CODE_FONT = /courier|consolas|mono|menlo|monaco/i;

const isCode = (run: Run): boolean => run.properties.style === 'InlineCode' || CODE_FONT.test(run.properties.fonts?.ascii ?? '');

function contentText(item: RunContent): string {
  if (item.kind === 'text') return item.text;
  return item.kind === 'break' || item.kind === 'cr' || item.kind === 'tab' ? ' ' : OPAQUE;
}

const childrenOf = (inline: Inline): readonly Inline[] | null => (inline.kind === 'hyperlink' || inline.kind === 'wrapper' ? inline.children : null);

/** The inlines' text, a character for each place a mark can't be. */
function inlinesText(list: readonly Inline[]): string {
  let out = '';
  for (const inline of list) {
    const children = childrenOf(inline);
    if (inline.kind === 'run') {
      const text = inline.content.map(contentText).join('');
      out += isCode(inline) ? OPAQUE.repeat(text.length) : text;
    } else if (children) {
      const text = inlinesText(children);
      // An address shown as it is may hold "==" of its own.
      out += inline.kind === 'hyperlink' && text === inline.url ? OPAQUE.repeat(text.length) : text;
    } else out += OPAQUE;
  }
  return out;
}

/** Where each `==text==` starts (its first "=") and ends (its closing marks' first "="). */
export function highlightSpans(text: string): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = [];
  let open = -1;
  for (const m of text.matchAll(/=+/g)) {
    if (m[0].length !== 2) continue;
    const before = text[m.index - 1] ?? ' ';
    const after = text[m.index + 2] ?? ' ';
    if (open >= 0 && /\S/.test(before)) {
      spans.push({ from: open, to: m.index });
      open = -1;
    } else if (open < 0 && /\S/.test(after)) open = m.index;
  }
  return spans;
}

/** A paragraph's `==text==` marks become highlights. */
function highlightParagraph(p: Paragraph): void {
  const spans = highlightSpans(inlinesText(p.children));
  if (!spans.length) return;
  let pos = 0;
  let next = 0;
  /** What the character at `at` is: one of the marks, highlighted, or neither. */
  const kindAt = (at: number): 'mark' | 'on' | 'off' => {
    while (next < spans.length && at >= spans[next].to + 2) next++;
    const span = spans[next];
    if (!span || at < span.from) return 'off';
    return at < span.from + 2 || at >= span.to ? 'mark' : 'on';
  };
  const splitRun = (run: Run, out: Inline[]): void => {
    let part: Run | null = null;
    let partOn = false;
    const add = (item: RunContent, on: boolean): void => {
      if (!part || partOn !== on) {
        part = { ...run, properties: on ? { ...run.properties, highlight: MARKDOWN_HIGHLIGHT } : run.properties, content: [], attrs: { ...run.attrs } };
        partOn = on;
        out.push(part);
      }
      part.content.push(item);
    };
    for (const item of run.content) {
      if (item.kind !== 'text') {
        add(item, kindAt(pos) === 'on');
        pos++;
        continue;
      }
      for (let k = 0; k < item.text.length; ) {
        const kind = kindAt(pos + k);
        let e = k + 1;
        while (e < item.text.length && kindAt(pos + e) === kind) e++;
        if (kind !== 'mark') add({ ...item, text: item.text.slice(k, e) }, kind === 'on');
        k = e;
      }
      pos += item.text.length;
    }
  };
  const walk = (list: readonly Inline[]): Inline[] => {
    const out: Inline[] = [];
    for (const inline of list) {
      const children = childrenOf(inline);
      if (inline.kind === 'run') splitRun(inline, out);
      else if (children) out.push({ ...inline, children: walk(children) } as Inline);
      else {
        pos++;
        out.push(inline);
      }
    }
    return out;
  };
  p.children = walk(p.children);
}

/** The `==text==` marks in a Markdown document's text become highlights. */
export function readHighlightMarks(document: WordDocument): void {
  for (const p of paragraphsIn(document.body)) if (p.properties.style !== 'Code') highlightParagraph(p);
}
