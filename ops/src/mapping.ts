// SPDX-License-Identifier: MIT
// Position maps: how an applied operation moves positions, and how to move positions and
// operations through a sequence of them (rebasing pending edits over remote ones, keeping
// undo history and selections valid while others edit).

import { END, type Operation, type Pos } from './types.ts';

export type PosMap =
  | { kind: 'identity' }
  /** `length` positions inserted at `at`. `behind`: behind any position there, whichever side it goes with. */
  | { kind: 'insert'; paragraph: string; at: number; length: number; behind?: true }
  | { kind: 'delete'; paragraph: string; from: number; to: number }
  /** Positions after `at` moved to the start of paragraph `id`. */
  | { kind: 'split'; paragraph: string; at: number; id: string }
  /** `next` was appended to `paragraph`, which had `length` positions. */
  | { kind: 'merge'; paragraph: string; next: string; length: number }
  /** Paragraphs removed; positions in them go to `to`. */
  | { kind: 'remove'; ids: string[]; to: Pos };

export interface Mapped extends Pos {
  /** The position was inside removed content (it's now where that content was). */
  deleted: boolean;
}

/**
 * Maps a position through one map. `assoc` decides which side a position exactly at an
 * insertion or split goes to: -1 stays before, 1 moves after.
 */
export function mapPos(map: PosMap, pos: Pos, assoc: -1 | 1 = 1): Mapped {
  const { paragraph, offset } = pos;
  switch (map.kind) {
    case 'insert':
      if (paragraph === map.paragraph && (offset > map.at || (offset === map.at && assoc > 0 && !map.behind))) {
        return { paragraph, offset: offset + map.length, deleted: false };
      }
      break;
    case 'delete':
      if (paragraph === map.paragraph) {
        if (offset >= map.to) return { paragraph, offset: offset - (map.to - map.from), deleted: false };
        if (offset > map.from) return { paragraph, offset: map.from, deleted: true };
      }
      break;
    case 'split':
      if (paragraph === map.paragraph && (offset > map.at || (offset === map.at && assoc > 0))) {
        return { paragraph: map.id, offset: offset - map.at, deleted: false };
      }
      break;
    case 'merge':
      if (paragraph === map.next) return { paragraph: map.paragraph, offset: offset + map.length, deleted: false };
      // (`END`, for the end of the paragraph, is where the other's text begins now.)
      if (paragraph === map.paragraph) return { paragraph, offset: Math.min(offset, map.length), deleted: false };
      break;
    case 'remove':
      if (map.ids.includes(paragraph)) return { ...map.to, deleted: true };
      break;
  }
  return { paragraph, offset, deleted: false };
}

/** Content of a paragraph, from `from` up to `to` (`END`: to the end of the paragraph, however long it gets). */
export interface Range {
  paragraph: string;
  from: number;
  to: number;
}

/**
 * A sequence of maps. A mirror pairs a map that took something apart with a later one that put the same thing back (undoing a
 * pending edit, then reapplying it rebased), so that positions in it are recovered rather than collapsed: in text that was
 * inserted, in blocks that were, and in the paragraph a split made.
 */
export class Mapping {
  readonly maps: PosMap[] = [];
  private readonly mirrors = new Map<number, number>();
  /** Paragraphs that map `i` removed and its mirror, which did nothing, didn't put back: nothing in them is recovered. */
  private readonly missing = new Map<number, ReadonlySet<string>>();

  get length(): number {
    return this.maps.length;
  }

  append(map: PosMap): number {
    this.maps.push(map);
    return this.maps.length - 1;
  }

  appendAll(maps: readonly PosMap[]): void {
    for (const map of maps) this.maps.push(map);
  }

  /** Marks map `b` as restoring what map `a` removed, but for the paragraphs `missing`. */
  mirror(a: number, b: number, missing?: ReadonlySet<string>): void {
    this.mirrors.set(a, b);
    if (missing?.size) this.missing.set(a, missing);
  }

  /** The map before `to` that puts back what map `i` took apart. */
  private restoredAt(i: number, to: number): number | undefined {
    const at = this.mirrors.get(i);
    return at !== undefined && at > i && at < to ? at : undefined;
  }

  /** Maps a position through maps [from, to). */
  map(pos: Pos, assoc: -1 | 1 = 1, from = 0, to = this.maps.length): Mapped {
    let current: Pos = { paragraph: pos.paragraph, offset: pos.offset };
    let deleted = false;
    /** Where it was in what a later map puts back: that says where it is, whatever happened to it meanwhile. */
    const inside = new Map<number, Pos>();
    /** Which side it was of a paragraph break that a later map puts back. */
    const sides = new Map<number, 'before' | 'after'>();
    for (let i = from; i < to; i++) {
      const map = this.maps[i];
      const restored = this.restoredAt(i, to);
      if (restored !== undefined) {
        // (At either end of the text, it belongs to the text only if that is on the side it goes with.)
        if (map.kind === 'delete' && current.paragraph === map.paragraph && (current.offset > map.from || (current.offset === map.from && assoc > 0)) && (current.offset < map.to || (current.offset === map.to && assoc < 0))) {
          inside.set(restored, { paragraph: '', offset: current.offset - map.from });
        } else if (map.kind === 'remove' && map.ids.includes(current.paragraph) && !this.missing.get(i)?.has(current.paragraph)) inside.set(restored, current);
        else if (map.kind === 'merge' && current.paragraph === map.next) sides.set(restored, 'after');
        else if (map.kind === 'merge' && current.paragraph === map.paragraph) sides.set(restored, 'before');
      }
      const mapped = mapPos(map, current, assoc);
      current = { paragraph: mapped.paragraph, offset: mapped.offset };
      if (mapped.deleted && !inside.size) deleted = true;
      const was = inside.get(i);
      if (was && (map.kind === 'insert' || map.kind === 'identity')) {
        current = map.kind === 'insert' ? { paragraph: map.paragraph, offset: map.at + was.offset } : was;
        inside.delete(i);
      }
      const side = sides.get(i);
      if (side && map.kind === 'split') {
        if (side === 'after' && current.paragraph === map.paragraph) current = { paragraph: map.id, offset: 0 };
        if (side === 'before' && current.paragraph === map.id) current = { paragraph: map.paragraph, offset: map.at };
      }
    }
    // (What was to be put back went nowhere.)
    return { ...current, deleted: deleted || inside.size > 0 };
  }

  /**
   * Where the content of a range is after maps [from, to): in more than one place if it was split apart, nowhere if it is gone. What
   * others put in the middle of it is in it, and what they put at its ends is not. This is not the same as mapping its two ends: with
   * the content gone, they are one position, and what is put in there comes between them the wrong way round.
   */
  mapRange(range: Range, from = 0, to = this.maps.length): Range[] {
    let parts = joined([range]);
    const held = new Map<number, Range[]>();
    const hold = (at: number | undefined, part: Range) => {
      if (at !== undefined) held.set(at, [...(held.get(at) ?? []), part]);
    };
    for (let i = from; i < to; i++) {
      const map = this.maps[i];
      const restored = this.restoredAt(i, to);
      parts = parts.flatMap((part): Range[] => {
        const { paragraph } = part;
        const open = part.to >= END;
        switch (map.kind) {
          case 'insert': {
            if (paragraph !== map.paragraph) return [part];
            return [{ paragraph, from: part.from >= map.at ? part.from + map.length : part.from, to: !open && part.to > map.at ? part.to + map.length : part.to }];
          }
          case 'delete': {
            if (paragraph !== map.paragraph) return [part];
            const [a, b] = [Math.max(part.from, map.from), Math.min(part.to, map.to)];
            if (b > a) hold(restored, { paragraph, from: a - map.from, to: b - map.from });
            const moved = (offset: number) => (offset >= map.to ? offset - (map.to - map.from) : Math.min(offset, map.from));
            return [{ paragraph, from: moved(part.from), to: open ? END : moved(part.to) }];
          }
          case 'split': {
            if (paragraph !== map.paragraph) return [part];
            if (part.from >= map.at) return [{ paragraph: map.id, from: part.from - map.at, to: open ? END : part.to - map.at }];
            if (part.to <= map.at) return [part];
            // To the end of the paragraph: a line someone else began there isn't part of it, only the paragraph taken apart to be put together again.
            if (open && restored === undefined) return [part];
            return [{ paragraph, from: part.from, to: map.at }, { paragraph: map.id, from: 0, to: open ? END : part.to - map.at }];
          }
          case 'merge': {
            if (paragraph === map.next) return [{ paragraph: map.paragraph, from: part.from + map.length, to: open ? END : part.to + map.length }];
            // (The end of the paragraph is where the other's text begins now.)
            return [paragraph === map.paragraph ? { ...part, to: Math.min(part.to, map.length) } : part];
          }
          case 'remove':
            if (!map.ids.includes(paragraph)) return [part];
            if (!this.missing.get(i)?.has(paragraph)) hold(restored, part);
            return [];
          case 'identity':
            return [part];
        }
      });
      const back = held.get(i);
      if (back && map.kind === 'insert') parts.push(...back.map((b) => ({ paragraph: map.paragraph, from: map.at + b.from, to: map.at + b.to })));
      else if (back && map.kind === 'identity') parts.push(...back);
      parts = joined(parts);
    }
    return parts;
  }
}

/** Ranges without empty ones, those that touch made one, the later before the earlier in each paragraph (so that they can be deleted in turn). */
function joined(parts: readonly Range[]): Range[] {
  const by = new Map<string, Range[]>();
  for (const part of parts) if (part.to > part.from) by.set(part.paragraph, [...(by.get(part.paragraph) ?? []), part]);
  return [...by.values()].flatMap((list) => {
    const out: Range[] = [];
    for (const part of list.sort((a, b) => b.from - a.from)) {
      const last = out.at(-1);
      if (last && part.to >= last.from) out[out.length - 1] = { ...part, to: Math.max(part.to, last.to) };
      else out.push(part);
    }
    return out;
  });
}

/**
 * Moves an operation through maps [from, to): the operation as it would have been written
 * against the document after them. Operations whose target is gone map to nothing; a delete
 * whose content is now in different paragraphs becomes one for each. Text put in a paragraph that was removed goes
 * beside where that was, unless the paragraph is one of `bound` (see History.bound): then it goes nowhere.
 */
export function mapOperation(op: Operation, mapping: Mapping, from = 0, to = mapping.length, bound?: ReadonlySet<string>): Operation[] {
  if ('paragraph' in op && bound?.has(op.paragraph) && mapping.map({ paragraph: op.paragraph, offset: 0 }, -1, from, to).deleted) return [];
  const at = (paragraph: string, offset: number, assoc: -1 | 1) => mapping.map({ paragraph, offset }, assoc, from, to);
  /** Where a paragraph went (-1: the paragraph itself, not text split off it), or null if removed. */
  const paragraphOf = (id: string) => {
    const mapped = at(id, 0, -1);
    return mapped.deleted && mapped.paragraph !== id ? null : mapped.paragraph;
  };
  /** The last of a paragraph, when others' Enters made it more than one: what goes after it, goes after that. */
  const lastOf = (id: string) => (paragraphOf(id) === null ? null : at(id, END, -1).paragraph);
  switch (op.type) {
    case 'insertText':
    case 'insertItem':
    case 'insertContent': {
      const pos = at(op.paragraph, op.offset, 1);
      return [{ ...op, paragraph: pos.paragraph, offset: pos.offset }];
    }
    case 'delete':
    case 'formatText':
      return mapping.mapRange(op, from, to).map((part) => ({ ...op, ...part }));
    case 'split': {
      const pos = at(op.paragraph, op.offset, 1);
      return [{ ...op, paragraph: pos.paragraph, offset: pos.offset }];
    }
    case 'merge': {
      const paragraph = lastOf(op.paragraph);
      const next = paragraphOf(op.next);
      return paragraph && next && paragraph !== next ? [{ ...op, paragraph, next }] : [];
    }
    case 'removeBetween': {
      const after = lastOf(op.after);
      const before = paragraphOf(op.before);
      return after && before && after !== before ? [{ ...op, after, before }] : [];
    }
    case 'insertBlocks': {
      const after = op.before ? paragraphOf(op.after) : lastOf(op.after);
      return after ? [{ ...op, after }] : [];
    }
    case 'removeBlocks': {
      const after = paragraphOf(op.after);
      return after ? [{ ...op, after }] : [];
    }
    case 'insertRow':
    case 'removeRow':
    case 'insertCell':
    case 'removeCell':
    case 'setTableGrid':
    case 'setCellProperties': {
      const paragraph = paragraphOf(op.paragraph);
      return paragraph ? [{ ...op, paragraph }] : [];
    }
    case 'setParagraphProperties': {
      const paragraph = paragraphOf(op.paragraph);
      return paragraph ? [{ ...op, paragraph }] : [];
    }
    case 'setComment':
    case 'setHeaderFooter':
    case 'setStyle':
    case 'setList':
    case 'setDocumentSection':
    case 'setDocumentProperties':
      return [op];
  }
}
