// Resolving Obsidian-style embeds (`![[picture.png]]`, `![[Note]]`) in a Markdown document: looking up what they stand for and putting
// it in place. How an embed is in the model, resolved or not, and how it is written back is in embedMarks.ts.

import { paragraphText, paragraphsIn } from '@golemdocs/docx';
import type { Block, Inline, RunContent, WordDocument } from '@golemdocs/docx';
import { collapseDocument, collapseEmbeds, EMBED_PREFIX, embedOf, embedTag, embedWrapper, placeholderBody, shownEmbeds, type ShownEmbed, type WhichEmbeds } from './embedMarks.ts';
import { pastedFrom } from './paste.ts';
import { sniffImage } from './images.ts';
import { normalizeTitle, parseDocAddress, readWikiLink } from './wikiLinks.ts';

/** A name that is a picture the page can draw (SVG is left as a link: the document holds pictures, not drawings). */
const PICTURE_NAME = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** What an embedded document looks up as. */
export type Embedded =
  | { kind: 'image'; bytes: Uint8Array }
  /** A vector drawing: its SVG text, a picture of it, and its size in pixels. */
  | { kind: 'drawing'; svg: string; png: Uint8Array; width: number; height: number }
  | { kind: 'document'; document: WordDocument };
/** Finds a stored document by title: its picture, or its text as a document. Null when there is none. */
export type EmbedLookup = (title: string) => Promise<Embedded | null>;
/**
 * Whether the document of a title may not be shown (an encrypted one, in a note that isn't): for what a file kept of it. `within`: the
 * title of the embedded note it is written in, whose folder `./` and `../` start from.
 */
export type EmbedWithheld = (title: string, within?: string) => Promise<boolean>;

// --- Resolving ---------------------------------------------------------------------------------

const EMU_PER_PIXEL = 9525;

/** A size written after a bar (`300`, `300x200`), or null when the text after the bar is a caption. */
function sizeOf(label: string): { width: number; height?: number } | null {
  const m = /^(\d{1,5})(?:x(\d{1,5}))?$/.exec(label.trim());
  return m ? { width: Number(m[1]), ...(m[2] && { height: Number(m[2]) }) } : null;
}

/** The title, section and label an embed's body names. */
function parts(body: string): { title: string; section: string; label: string } {
  const link = readWikiLink(`![[${body}]]`, 0);
  const doc = link && parseDocAddress(link.address);
  const bar = body.indexOf('|');
  return { title: doc?.title ?? body, section: doc?.section ?? '', label: bar < 0 ? '' : body.slice(bar + 1).trim() };
}

/** The title an embedded picture or note is looked up by (the target as written, without its section). */
export function embedTitles(document: WordDocument): string[] {
  const titles = new Set<string>();
  for (const p of paragraphsIn(document.body)) {
    for (const inline of p.children) {
      const body = inline.kind === 'hyperlink' ? placeholderBody(inline) : null;
      if (body !== null) titles.add(parts(body).title);
    }
  }
  return [...titles];
}

/** The blocks under the heading called `section` (up to the next heading as high or higher), or null when there is no such heading. */
export function sectionOf(blocks: Block[], section: string): Block[] | null {
  const level = (b: Block): number => (b.kind === 'paragraph' ? Number(/^Heading([1-6])$/.exec(b.properties.style ?? '')?.[1] ?? 0) : 0);
  const wanted = normalizeTitle(section);
  const start = blocks.findIndex((b) => b.kind === 'paragraph' && level(b) > 0 && normalizeTitle(paragraphText(b)) === wanted);
  if (start < 0) return null;
  let end = start + 1;
  while (end < blocks.length && !(level(blocks[end]) > 0 && level(blocks[end]) <= level(blocks[start]))) end++;
  return blocks.slice(start + 1, end);
}

/** Paragraphs of an embedded note are marked off from the text around them by a rule down the left, as Obsidian does. */
function setApart(blocks: Block[]): void {
  for (const block of blocks) {
    if (block.kind !== 'paragraph') continue;
    const left = block.properties.indent?.left ?? 0;
    block.properties = { ...block.properties, indent: { ...block.properties.indent, left: left + 240 }, borders: { ...block.properties.borders, left: { val: 'single', sz: 12, space: 8, color: 'BFBFBF' } } };
  }
}

/** Which of the embeds a document shows (`shownEmbeds`) may not be shown, as `collapseDocument` and `nextEmbedSwap` take them; null when there are none. */
export async function withheldEmbeds(shown: readonly ShownEmbed[], withheld: EmbedWithheld): Promise<WhichEmbeds | null> {
  const key = (title: string, within?: string): string => JSON.stringify([title, within ?? null]);
  const titleOf = (body: string | undefined): string | undefined => (body === undefined ? undefined : parts(body).title);
  const asked = new Map(shown.map(({ body, within }) => [key(titleOf(body)!, titleOf(within)), [titleOf(body)!, titleOf(within)] as const]));
  const hidden = new Set<string>();
  // (Not known: not shown.)
  await Promise.all([...asked].map(async ([k, [title, within]]) => void ((await withheld(title, within).catch(() => true)) && hidden.add(k))));
  return hidden.size ? (body, within) => hidden.has(key(titleOf(body)!, titleOf(within))) : null;
}

/**
 * Makes the resolved embeds of a document that may not be shown links again, leaving the rest as they are: a stored note holds what its
 * embeds showed when it was saved, which may be encrypted since. Whether there were any.
 */
export async function withholdEmbeds(document: WordDocument, withheld: EmbedWithheld): Promise<boolean> {
  const which = await withheldEmbeds(shownEmbeds(document.body), withheld);
  if (which) collapseDocument(document, which);
  return !!which;
}

/** The embedded note's blocks as they can go in `into`: styles and lists they use defined there, and a rule down their left. Null when it has nothing. */
function noteBlocks(note: WordDocument, section: string, into: WordDocument): Block[] | null {
  let blocks = collapseEmbeds(note.body);
  if (section) {
    const found = sectionOf(blocks, section);
    if (!found) return null;
    blocks = found;
  }
  const adopted = adoptBlocks(note, blocks, into);
  if (adopted) setApart(adopted);
  return adopted;
}

/**
 * Some of `from`'s blocks as they can go in `into` (copies): the styles and lists they use defined there. Null when there are
 * none. Pictures are left pointing at `from`'s parts; whoever takes them adds those to `into`.
 */
export function adoptBlocks(from: WordDocument, blocks: Block[], into: WordDocument): Block[] | null {
  const copy = Object.create(from) as WordDocument;
  copy.body = blocks;
  const pasted = pastedFrom(copy, into, true);
  if (!pasted) return null;
  for (const op of pasted.define) {
    if (op.type === 'setStyle' && op.style) into.styles = { ...into.styles, styles: [...into.styles.styles, op.style] };
    else if (op.type === 'setList' && op.list) {
      const numbering = into.numbering;
      into.numbering = { ...numbering, instances: [...numbering.instances, op.list.instance], abstracts: [...numbering.abstracts, op.list.abstract] };
    }
  }
  return pasted.blocks;
}

/** The parts of the pictures and drawings a document's resolved embeds show, by the title each is looked up by (not those inside an embedded note). */
function keptPictures(document: WordDocument): Map<string, { image: string; svg?: string }[]> {
  const kept = new Map<string, { image: string; svg?: string }[]>();
  const look = (inlines: readonly Inline[]): void => {
    for (const inline of inlines) {
      if (inline.kind === 'run') {
        for (const item of inline.content) {
          const body = embedOf(item);
          if (body === null || item.kind !== 'drawing' || !item.image) continue;
          const { title } = parts(body);
          kept.set(title, [...(kept.get(title) ?? []), { image: item.image, ...(item.svg && { svg: item.svg }) }]);
        }
      } else if (inline.kind !== 'raw') look(inline.children);
    }
  };
  for (const p of paragraphsIn(document.body.filter((block) => embedTag(block) === null))) look(p.children);
  return kept;
}

/**
 * Has the embedded pictures of `document` that `shown` (the same note, open) shows too be the very same there, markup included: one read from a
 * file has it, one looked up has none yet, and the difference would look like a picture put in (`diffDocuments`), which no edit can do.
 */
export function sameDrawings(document: WordDocument, shown: WordDocument): void {
  type Drawing = Extract<RunContent, { kind: 'drawing' }>;
  const key = (item: Drawing): string => JSON.stringify([item.name, item.image, item.svg, item.width, item.height, item.description]);
  const each = (inlines: readonly Inline[], visit: (item: Drawing) => Drawing): void => {
    for (const inline of inlines) {
      if (inline.kind === 'run') inline.content = inline.content.map((item) => (item.kind === 'drawing' && embedOf(item) !== null ? visit(item) : item));
      else if (inline.kind !== 'raw') each(inline.children, visit);
    }
  };
  // (The same picture twice: in order, each with its own number in the markup.)
  const there = new Map<string, Drawing[]>();
  for (const p of paragraphsIn(shown.body)) each(p.children, (item) => (there.set(key(item), [...(there.get(key(item)) ?? []), item]), item));
  for (const p of paragraphsIn(document.body)) each(p.children, (item) => there.get(key(item))?.shift() ?? item);
}

/** Some embedded notes can be this many blocks long at most (a vault's index note can be huge). */
const MOST_BLOCKS = 5000;

/**
 * Looks up the pictures and notes the unresolved embeds of a document stand for and puts them in place: a picture where the
 * link is (inline, as wide as it says or as it is, no wider than the text), a note's text where its link stands alone in a
 * paragraph. An embed whose target isn't found (or can't be shown) stays the link it is. Embeds already resolved are made
 * links first, so they are looked up afresh. The embeds inside an embedded note are links, except the pictures its own file kept:
 * `withheld` says which of those may not be shown.
 */
export async function resolveEmbeds(document: WordDocument, lookup: EmbedLookup, withheld: EmbedWithheld = async () => false): Promise<void> {
  const kept = keptPictures(document);
  collapseDocument(document);
  const titles = embedTitles(document);
  if (!titles.length) return;
  const found = new Map<string, Embedded | null>();
  await Promise.all(
    titles.map(async (title) => {
      const embedded = await lookup(title).catch(() => null);
      if (embedded?.kind === 'document') await withholdEmbeds(embedded.document, (inner, within) => withheld(inner, within ?? title));
      found.set(title, embedded);
    }),
  );

  // One that is the same as before keeps its part: under a new name it would look changed to whoever compares the file with an earlier one (merge.ts).
  const has = async (part: string | undefined, bytes: Uint8Array): Promise<boolean> => {
    const old = part === undefined ? null : await document.media(part).catch(() => null);
    return !!old && old.length === bytes.length && old.every((b, i) => b === bytes[i]);
  };
  const pictures = new Map<string, string>();
  const drawings = new Map<string, { image: string; svg: string }>();
  for (const [title, embedded] of found) {
    for (const { image, svg } of kept.get(title) ?? []) {
      if (embedded?.kind === 'image' && svg === undefined && (await has(image, embedded.bytes))) pictures.set(title, image);
      else if (embedded?.kind === 'drawing' && svg !== undefined && (await has(image, embedded.png)) && (await has(svg, new TextEncoder().encode(embedded.svg)))) drawings.set(title, { image, svg });
    }
  }

  const { pageSize, margins } = document.section;
  const most = ((pageSize?.w ?? 12240) - (margins?.left ?? 1440) - (margins?.right ?? 1440)) * 635;
  const picture = (body: string, bytes: Uint8Array, title: string): Inline | null => {
    const image = sniffImage(bytes);
    if (!image) return null;
    const { label } = parts(body);
    const size = sizeOf(label);
    let width = (size?.width ?? Math.max(image.width, 1)) * EMU_PER_PIXEL;
    let height = size?.height ? size.height * EMU_PER_PIXEL : Math.round((width * Math.max(image.height, 1)) / Math.max(image.width, 1));
    if (most > 0 && width > most) {
      height = Math.round((height * most) / width);
      width = most;
    }
    let part = pictures.get(title);
    if (!part) pictures.set(title, (part = document.addImage(bytes, image.type)));
    return { kind: 'run', properties: {}, content: [{ kind: 'drawing', inline: true, width, height, image: part, name: `${EMBED_PREFIX}${body}`, description: size || !label ? title : label }], attrs: {} };
  };

  // A drawing is the picture of it with its SVG beside it, so a double click can edit it where it is.
  const drawing = (body: string, found: Extract<Embedded, { kind: 'drawing' }>, title: string): Inline | null => {
    const image = sniffImage(found.png);
    if (!image) return null;
    const { label } = parts(body);
    const size = sizeOf(label);
    let width = (size?.width ?? Math.max(found.width, 1)) * EMU_PER_PIXEL;
    let height = size?.height ? size.height * EMU_PER_PIXEL : Math.round((width * Math.max(found.height, 1)) / Math.max(found.width, 1));
    if (most > 0 && width > most) {
      height = Math.round((height * most) / width);
      width = most;
    }
    let part = drawings.get(title);
    if (!part) drawings.set(title, (part = { image: document.addImage(found.png, image.type), svg: document.addImage(new TextEncoder().encode(found.svg), 'svg') }));
    return { kind: 'run', properties: {}, content: [{ kind: 'drawing', inline: true, width, height, image: part.image, svg: part.svg, name: `${EMBED_PREFIX}${body}`, description: size || !label ? title : label }], attrs: {} };
  };

  const replaceInlines = (inlines: Inline[]): Inline[] =>
    inlines.map((inline): Inline => {
      const body = inline.kind === 'hyperlink' ? placeholderBody(inline) : null;
      if (body === null) return inline;
      const { title } = parts(body);
      const embedded = found.get(title);
      if (embedded?.kind === 'image' && PICTURE_NAME.test(title)) return picture(body, embedded.bytes, title) ?? inline;
      if (embedded?.kind === 'drawing') return drawing(body, embedded, title) ?? inline;
      return inline;
    });
  for (const p of paragraphsIn(document.body)) p.children = replaceInlines(p.children);

  // A note goes where its link is alone in a paragraph of its own.
  let budget = MOST_BLOCKS;
  const body = document.body;
  for (let i = 0; i < body.length; i++) {
    const block = body[i];
    if (block.kind !== 'paragraph' || block.children.length !== 1 || block.properties.numbering) continue;
    const link = block.children[0];
    const text = link.kind === 'hyperlink' ? placeholderBody(link) : null;
    if (text === null) continue;
    const { title, section } = parts(text);
    const embedded = found.get(title);
    if (embedded?.kind !== 'document') continue;
    const blocks = noteBlocks(embedded.document, section, document);
    if (!blocks || blocks.length > budget) continue;
    budget -= blocks.length;
    body[i] = embedWrapper(text, blocks);
  }
}
