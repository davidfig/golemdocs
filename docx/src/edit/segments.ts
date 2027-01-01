// SPDX-License-Identifier: MIT
// A document as a list of plain paragraphs: what a search index holds. The browser's and the
// server's search indexes both use it, so a paragraph number means the same thing to each. Numbering is that of `paragraphsIn` (tables included).

import type { WordDocument } from '../docx/document.ts';
import { StyleResolver } from '../model/resolve.ts';
import type { Block, Paragraph } from '../model/types.ts';
import { docLinkTitles, liveInlineTitles, linkTitle, liveTitle, sdtTag, textLinkTitles, textLiveTitles } from '../search/links.ts';
import { OBJECT_CHAR, paragraphText, paragraphsIn } from './text.ts';

/** One paragraph of a document, as plain text. */
export interface Segment {
  /** The style's name ("Heading 1"), when it isn't the default one. */
  style?: string;
  text: string;
  /** The paragraph is a bullet or numbered list item. */
  list?: 'bullet' | 'number';
  /** The titles of the stored documents the paragraph links to (see ../search/links.ts). */
  links?: string[];
  /** Of those, the ones a live block in the paragraph shows (the vault graph's edges: docs/live-blocks.md §5). */
  live?: string[];
}

/** The document as numbered paragraphs (the first is 0), with their style names and list kinds. */
export function paragraphSegments(doc: WordDocument): Segment[] {
  const resolver = new StyleResolver(doc.styles, doc.theme, doc.numbering);
  // A live block's source counts as a link of the first paragraph of its result (see ../search/links.ts).
  const liveLinks = new Map<Paragraph, string>();
  const findLive = (blocks: readonly Block[]): void => {
    for (const b of blocks) {
      if (b.kind === 'wrapper') {
        const title = liveTitle(sdtTag(b.shell));
        const first = title ? paragraphsIn(b.children)[0] : undefined;
        if (title && first && !liveLinks.has(first)) liveLinks.set(first, title);
        findLive(b.children);
      } else if (b.kind === 'table') for (const r of b.rows) if (r.kind === 'row') for (const c of r.cells) if (c.kind === 'cell') findLive(c.children);
    }
  };
  findLive(doc.body);
  return paragraphsIn(doc.body).map((p: Paragraph) => {
    const named = p.properties.style ? doc.styles.styles.find((s) => s.id === p.properties.style)?.name : undefined;
    const numbering = resolver.paragraph(p.properties).numbering;
    const level = numbering?.id ? resolver.listLevel(numbering.id, numbering.level ?? 0) : undefined;
    const block = liveLinks.get(p);
    const inline = liveInlineTitles(p);
    const live = block ? [...new Set([block, ...inline])] : inline;
    const links = block ? [...new Set([linkTitle(block), ...docLinkTitles(p)])] : docLinkTitles(p);
    return {
      ...(named && !/^normal$/i.test(named) && { style: named }),
      text: paragraphText(p).replaceAll(OBJECT_CHAR, '[object]'),
      ...(level && { list: level.format === 'bullet' ? ('bullet' as const) : ('number' as const) }),
      ...(links.length ? { links } : {}),
      ...(live.length ? { live } : {}),
    };
  });
}

/** Whether stored bytes are a plain text file (the app keeps those as they are): not a ZIP (a .docx, or its own .wdoc), not a PDF, and nothing in its beginning that text does not have (a picture has zero bytes). */
export function isPlainText(bytes: Uint8Array): boolean {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return true;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return false;
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return false;
  for (let i = 0; i < Math.min(bytes.length, 4096); i++) if (bytes[i] === 0) return false;
  return true;
}

/** The text of a plain text file (UTF-8, UTF-16 with a byte order mark, or else Windows-1252), without decoding more than a search could use. */
function decodePlain(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** A plain text file as numbered lines (the first is 0), each a paragraph, as `paragraphSegments` does for a document. */
export function textSegments(bytes: Uint8Array, maxLines = 100_000): Segment[] {
  const out: Segment[] = [];
  const text = decodePlain(bytes);
  let from = 0;
  while (from <= text.length && out.length < maxLines) {
    let end = from;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
    const line = text.slice(from, Math.min(end, from + 2000));
    const links = textLinkTitles(line);
    // (Of the whole line: an HTML file may be one.)
    const live = textLiveTitles(text.slice(from, end));
    out.push({ text: line, ...(links.length && { links }), ...(live.length && { live }) });
    from = text[end] === '\r' && text[end + 1] === '\n' ? end + 2 : end + 1;
    if (end >= text.length) break;
  }
  return out;
}
