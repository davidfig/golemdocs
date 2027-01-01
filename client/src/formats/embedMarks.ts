// Obsidian-style embeds in Markdown: `![[picture.png]]` shows the picture in place and `![[Note]]` (or `![[Note#Heading]]`) shows
// the other note's text there.
//
// In the model an embed is in one of two states. Unresolved it is a hyperlink to the stored document (`doc:Note`) whose runs use
// the "EmbedLink" style: that is what the Markdown reader makes, and what stays when the target can't be found. Resolved, a
// picture is an inline drawing named `embed:<what was written between the brackets>`, and a note is a block-level content control
// (a Word "sdt", so it survives a conversion to Word) tagged the same way, holding the note's blocks. The Markdown writer turns
// either state back into `![[...]]`: the embedded content is the other document's, so it is never written into this one, and an
// edit made inside it is not kept. When a document is opened, resolved embeds are collapsed and looked up again, so they
// are always as the embedded document is now.
//
// In a note that is not encrypted, an embed of an encrypted document stays unresolved: resolved, its content would be in the note's own
// file, its thumbnail and its room, and stay there after a lock (docs/encrypted-folders.md). The page decides (encryption/embeds.ts).
//
// This file is the small part the Markdown reader and writer need; the lookup that resolves embeds is in embeds.ts.

import { EMBED_PREFIX, paragraphLength, paragraphsIn } from '@golemdocs/docx';
import type { Block, Hyperlink, Inline, Paragraph, RunContent, WordDocument, Wrapper } from '@golemdocs/docx';
import { parseDocAddress, readWikiLink } from './wikiLinks.ts';

/** The character style of an unresolved embed's link. */
export const EMBED_STYLE = 'EmbedLink';
export { EMBED_PREFIX };

// --- The two states in the model ---------------------------------------------------------------

/** The hyperlink an unresolved embed is, for what was written between the brackets (`Note#Heading|label`). Null if it isn't one. */
export function embedPlaceholder(body: string): Hyperlink | null {
  const link = readWikiLink(`![[${body}]]`, 0);
  if (!link) return null;
  const run = { kind: 'run' as const, properties: { style: EMBED_STYLE }, content: [{ kind: 'text' as const, text: link.shown }], attrs: {} };
  return { kind: 'hyperlink', url: link.address, children: [run], attrs: {} };
}

/** What was written between the brackets of the embed an unresolved hyperlink stands for, or null when it is any other link. */
export function placeholderBody(link: Hyperlink): string | null {
  if (!link.url || !link.children.length) return null;
  let text = '';
  for (const child of link.children) {
    if (child.kind !== 'run' || child.properties.style !== EMBED_STYLE) return null;
    for (const item of child.content) if (item.kind === 'text') text += item.text;
  }
  const doc = parseDocAddress(link.url);
  if (!doc) return null;
  const target = `${doc.title}${doc.section ? `#${doc.section}` : ''}`;
  return text === target || !text ? target : `${target}|${text}`;
}

/** The body an embed's drawing or content control carries, or null for one that isn't an embed's. */
export function embedTag(block: Block): string | null {
  if (block.kind !== 'wrapper' || block.shell.name !== 'w:sdt') return null;
  const properties = block.shell.children.find((c) => typeof c !== 'string' && c.name === 'w:sdtPr');
  const tag = typeof properties === 'object' ? properties.children.find((c) => typeof c !== 'string' && c.name === 'w:tag') : undefined;
  const value = typeof tag === 'object' ? tag.attrs['w:val'] : undefined;
  return value?.startsWith(EMBED_PREFIX) ? value.slice(EMBED_PREFIX.length) : null;
}

export function embedWrapper(body: string, children: Block[]): Wrapper<Block> {
  const tag = { name: 'w:tag', attrs: { 'w:val': `${EMBED_PREFIX}${body}` }, children: [] };
  return { kind: 'wrapper', shell: { name: 'w:sdt', attrs: {}, children: [{ name: 'w:sdtPr', attrs: {}, children: [tag] }] }, contentElement: 'w:sdtContent', children };
}

const paragraphOf = (children: Inline[]): Paragraph => ({ kind: 'paragraph', properties: {}, children, attrs: {} });

/** The body of the embed a run's item stands for (an embedded picture), or null. */
export function embedOf(item: RunContent): string | null {
  return item.kind === 'drawing' && item.name?.startsWith(EMBED_PREFIX) ? item.name.slice(EMBED_PREFIX.length) : null;
}

/** Whether an embedded note's content control shows anything of it: not once it is empty, or holds only its link (embedSwap.ts). */
export function showsNote(note: Wrapper<Block>, body: string): boolean {
  const written = paragraphsIn([note]).filter((p) => paragraphLength(p) > 0);
  if (!written.length) return false;
  const [only] = written.length === 1 ? written[0]!.children : [];
  const link = embedPlaceholder(body);
  return !(written[0]!.children.length === 1 && only?.kind === 'hyperlink' && link && placeholderBody(only) === placeholderBody(link));
}

/** Which resolved embeds to make links again, by what was written between the brackets: of the document, or of the note embedded in it as `within`. */
export type WhichEmbeds = (body: string, within?: string) => boolean;
const all: WhichEmbeds = () => true;

/** Inlines with each embedded picture made an unresolved embed again (the same list when there is none). */
export function unresolveInlines(inlines: Inline[], which: (body: string) => boolean = all): Inline[] {
  let changed = false;
  const out = inlines.flatMap((inline): Inline[] => {
    if (inline.kind === 'run') {
      // (Next to text, a picture shares its run.)
      const parts: Inline[] = [];
      let rest: RunContent[] = [];
      const flush = (): void => {
        if (rest.length) parts.push({ ...inline, content: rest });
        rest = [];
      };
      for (const item of inline.content) {
        const body = embedOf(item);
        const placeholder = body === null || !which(body) ? null : embedPlaceholder(body);
        if (!placeholder) {
          rest.push(item);
          continue;
        }
        flush();
        parts.push(placeholder);
        changed = true;
      }
      if (!parts.length) return [inline];
      flush();
      return parts;
    }
    if (inline.kind === 'wrapper') {
      const children = unresolveInlines(inline.children, which);
      if (children !== inline.children) {
        changed = true;
        return [{ ...inline, children }];
      }
    }
    return [inline];
  });
  return changed ? out : inlines;
}

/** Makes every resolved embed of the blocks unresolved again: a picture a link, a note's content a paragraph with its link. */
export function collapseEmbeds(blocks: Block[], which: WhichEmbeds = all): Block[] {
  return blocks.map((block): Block => {
    const body = embedTag(block);
    const placeholder = body === null || !which(body) ? null : embedPlaceholder(body);
    if (placeholder) return paragraphOf([placeholder]);
    return block;
  });
}

/**
 * Hides those embeds (null: none) as `collapseDocument` does, and has every embed that is a link already, however it became one
 * (embedSwap.ts leaves some in their content control, or told apart), be the same: files of one note can be compared then, whichever hid
 * what (merge.ts).
 */
export function collapseAlike(document: WordDocument, which: WhichEmbeds | null): void {
  if (which) collapseDocument(document, which);
  document.body = document.body.map((block) => {
    const body = embedTag(block);
    if (body === null || block.kind !== 'wrapper' || showsNote(block, body)) return block;
    const link = embedPlaceholder(body);
    return link ? paragraphOf([link]) : block;
  });
  for (const p of paragraphsIn(document.body)) {
    p.children = p.children.map((inline, i) => {
      if (inline.kind === 'run') {
        // A picture's markup as it was read has its number in that file, where another before it may be hidden now: written afresh.
        const content = inline.content.map((item) => (item.kind === 'drawing' && item.xml && embedOf(item) !== null ? { ...item, xml: undefined } : item));
        return { ...inline, content };
      }
      if (inline.kind !== 'hyperlink' || placeholderBody(inline) === null) return inline;
      const { 'w:history': _told, ...attrs } = inline.attrs;
      const before = p.children[i - 1];
      return { ...inline, attrs: before?.kind === 'hyperlink' && before.url === inline.url ? { ...attrs, 'w:history': '1' } : attrs };
    });
  }
}

/** Makes every embedded picture of a document an unresolved embed again, and every embedded note's text its link (or only some of them). */
export function collapseDocument(document: WordDocument, which: WhichEmbeds = all): void {
  document.body = collapseEmbeds(document.body, which);
  for (const block of document.body) {
    const within = embedTag(block) ?? undefined;
    for (const p of paragraphsIn([block])) p.children = unresolveInlines(p.children, (body) => which(body, within));
  }
}

/** An embed whose document is shown: what was written between its brackets, and, inside an embedded note, what was written for that one. */
export interface ShownEmbed {
  body: string;
  within?: string;
}

/** The resolved embeds of a document's blocks that show something. */
export function shownEmbeds(blocks: readonly Block[]): ShownEmbed[] {
  const out: ShownEmbed[] = [];
  for (const block of blocks) {
    const within = embedTag(block) ?? undefined;
    if (within !== undefined && block.kind === 'wrapper' && showsNote(block, within)) out.push({ body: within });
    const inlines = (list: readonly Inline[]): void => {
      for (const inline of list) {
        if (inline.kind === 'run') {
          for (const item of inline.content) {
            const body = embedOf(item);
            if (body !== null) out.push({ body, ...(within !== undefined && { within }) });
          }
        } else if (inline.kind !== 'raw') inlines(inline.children);
      }
    };
    for (const p of paragraphsIn([block])) inlines(p.children);
  }
  return out;
}

/** What a document's blocks embed, as written between the brackets, whether it shows now or is a link. */
export function embedsIn(blocks: readonly Block[]): string[] {
  const out = new Set(shownEmbeds(blocks).map((embed) => embed.body));
  const links = (list: readonly Inline[]): void => {
    for (const inline of list) {
      const body = inline.kind === 'hyperlink' ? placeholderBody(inline) : null;
      if (body !== null) out.add(body);
      if (inline.kind !== 'raw' && inline.kind !== 'run') links(inline.children);
    }
  };
  for (const p of paragraphsIn([...blocks])) links(p.children);
  return [...out];
}

/** The ids of the paragraphs that are embedded notes' (their text is another document's). */
export function embeddedParagraphs(blocks: readonly Block[]): Set<string> {
  const notes = blocks.filter((block) => embedTag(block) !== null);
  return new Set(paragraphsIn(notes).flatMap((p) => p.attrs['w14:paraId'] ?? []));
}
