// Taking what an open note shows of another document out of it again, as edits: the embed becomes the link it was written as
// (docs/encrypted-folders.md, *Embeds*). Only the embeds change, so whoever types meanwhile, here or in the room, is not disturbed.
//
// Each is one transaction whose first `delete` or `removeBlocks` removes what is shown, and the rest put the link in its place. Made
// with `swap` (CollabClient.commit), two sessions that do it at the same moment leave one link.

import { blockKey, END, type Operation, type Replica } from '@golemdocs/ops';
import { inlineLength, itemLength, paragraphLength, paragraphsIn, type Block, type Hyperlink, type Inline, type Paragraph, type WordDocument, type Wrapper } from '@golemdocs/docx';
import { embeddedParagraphs, embedOf, embedPlaceholder, embedTag, showsNote, type WhichEmbeds } from './embedMarks.ts';

export interface SwapIds {
  id(paragraph: Paragraph): string;
  newId(): string;
}

/**
 * Tells the undo history, and what is still on its way to a room, which paragraphs are an embedded note's (History.bound). Those of one
 * already gone count too while anything is on its way: that may be what was done in it.
 */
export function bindEmbeds(replica: Replica): void {
  const bound = embeddedParagraphs(replica.doc.body);
  if (replica.pending.length) for (const id of replica.history.bound) if (!replica.paragraph(id)) bound.add(id);
  replica.history.bound = bound;
}

/** The operations that make the next embed to hide a link, or null when none is left. Apply them, then ask again. */
export function nextEmbedSwap(document: WordDocument, ids: SwapIds, which: WhichEmbeds): Operation[] | null {
  const { body } = document;
  for (const [i, block] of body.entries()) {
    const shown = embedTag(block);
    if (shown === null || block.kind !== 'wrapper' || !which(shown) || !showsNote(block, shown)) continue;
    const link = embedPlaceholder(shown);
    if (link) return noteSwap(body, i, block, link, ids);
  }
  for (const block of body) {
    const within = embedTag(block) ?? undefined;
    for (const p of paragraphsIn([block])) {
      const at = pictureIn(p.children, (found) => which(found, within));
      if (!at) continue;
      const paragraph = ids.id(p);
      // The link comes first, behind the picture: a caret before it, or an Enter someone presses there, stays before the link.
      return [
        { type: 'insertContent', paragraph, offset: at.offset + 1, content: [at.link] },
        { type: 'delete', paragraph, from: at.offset, to: at.offset + 1 },
      ];
    }
  }
  return null;
}

/** The first embedded picture to hide, with the link to put in its place. */
function pictureIn(inlines: readonly Inline[], which: (body: string) => boolean, from = 0): { offset: number; link: Hyperlink } | null {
  let offset = from;
  let before: Inline | null = null;
  for (const inline of inlines) {
    if (inline.kind === 'run') {
      for (const item of inline.content) {
        const body = embedOf(item);
        const link = body !== null && which(body) ? embedPlaceholder(body) : null;
        if (link) return { offset, link: apart(link, before) };
        offset += itemLength(item);
        before = null;
      }
    } else {
      const found = inline.kind === 'raw' ? null : pictureIn(inline.children, which, offset);
      if (found) return found;
      offset += inlineLength(inline);
      before = inline;
    }
  }
  return null;
}

/** Two links side by side that are the same would become one (normalizeInlines), and be written as one embed: the second is told apart. */
export function apart(link: Hyperlink, before: Inline | null | undefined): Hyperlink {
  if (before?.kind !== 'hyperlink' || before.url !== link.url || before.attrs['w:history']) return link;
  return { ...link, attrs: { ...link.attrs, 'w:history': '1' } };
}

function noteSwap(body: Block[], i: number, note: Wrapper<Block>, link: Hyperlink, ids: SwapIds): Operation[] {
  // Beside a paragraph, the whole note goes and a paragraph with the link comes.
  const previous = body[i - 1];
  const next = body[i + 1];
  const beside = previous?.kind === 'paragraph' ? { after: ids.id(previous) } : next?.kind === 'paragraph' ? { after: ids.id(next), before: true } : null;
  if (beside) {
    const paragraph: Paragraph = { kind: 'paragraph', properties: {}, children: [link], attrs: { 'w14:paraId': ids.newId() } };
    return [
      { type: 'removeBlocks', ...beside, keys: [blockKey(note)] },
      { type: 'insertBlocks', ...beside, blocks: [paragraph] },
    ];
  }
  // With only other embeds or tables around it, no operation reaches the place it is in: it stays, holding nothing but the link.
  const all = paragraphsIn([note]);
  const direct = note.children.find((b): b is Paragraph => b.kind === 'paragraph');
  const keep = direct ?? all[0]!;
  const at = note.children.indexOf(keep);
  const id = ids.id(keep);
  const ops: Operation[] = all.filter((p) => paragraphLength(p) > 0).map((p) => ({ type: 'delete', paragraph: ids.id(p), from: 0, to: END }));
  ops.push({ type: 'setParagraphProperties', paragraph: id, properties: {} }, { type: 'insertContent', paragraph: id, offset: 0, content: [link] });
  if (direct) {
    if (at > 0) ops.push({ type: 'removeBlocks', after: id, before: true, keys: note.children.slice(0, at).map(blockKey) });
    if (at < note.children.length - 1) ops.push({ type: 'removeBlocks', after: id, keys: note.children.slice(at + 1).map(blockKey) });
    return ops;
  }
  for (const block of note.children) {
    if (block.kind !== 'table') continue;
    for (const row of block.rows) {
      const inRow = row.kind === 'row' ? row.cells.flatMap((c) => (c.kind === 'cell' ? c.children : [])).filter((b): b is Paragraph => b.kind === 'paragraph') : [];
      if (inRow.length && !inRow.includes(keep)) ops.push({ type: 'removeRow', paragraph: ids.id(inRow[0]!) });
    }
  }
  return ops;
}
