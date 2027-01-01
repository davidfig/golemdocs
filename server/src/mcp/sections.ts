// The parts of a Markdown note under its headings, for changing one by its heading (write.ts) without quoting what is there. The app's own reader finds them,
// so that a section never takes in more than the app shows under its heading.

import { markdownHeadings, splitFrontMatter } from './appFormats.js';

export interface Section {
  /** The heading's words, and how many # it has. */
  title: string;
  level: number;
  /** Its line, counted from 1. */
  line: number;
  /** Where it starts. */
  start: number;
  /** Where the text under it starts; where its own text ends, at the next heading of any level; and where all of it does, at the next of its level or above. */
  from: number;
  ownEnd: number;
  end: number;
}

const MAX_HEADING = 1_000;

/** Every heading of a note, in order. Not one in a list, a quote or a live block: those go with what is around them. */
export async function sections(text: string): Promise<Section[]> {
  const { body } = splitFrontMatter(text);
  const offset = text.length - body.length;
  const starts = [offset];
  for (const end of body.matchAll(/\r\n?|\n/g)) starts.push(offset + end.index + end[0].length);
  const before = text.slice(0, offset).split(/\r\n?|\n/).length - 1;
  const at = (line: number): number => starts[line] ?? text.length;
  const headings = await markdownHeadings(body);
  const found = headings.map((h): Section => ({ title: h.text, level: h.level, line: before + h.line + 1, start: at(h.line), from: at(h.next), ownEnd: text.length, end: text.length }));
  // Those still going on, each of a smaller level than the next.
  const open: Section[] = [];
  found.forEach((section, i) => {
    if (i) found[i - 1]!.ownEnd = section.start;
    while (open.length && open[open.length - 1]!.level >= section.level) open.pop()!.end = section.start;
    open.push(section);
  });
  return found;
}

const words = (title: string): string => title.normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/** The section a heading names, given as its words or with its #s; a string says why it can't be told. */
export async function sectionOf(text: string, heading: string): Promise<Section | string> {
  if (heading.length > MAX_HEADING) return 'That heading is too long.';
  const asked = /^(#{1,6})[ \t]+([^\n]*)$/.exec(heading.trim());
  const title = words(asked ? asked[2]!.replace(/[ \t]#+$/, '') : heading);
  const all = (await sections(text)).filter((s) => !asked || s.level === asked[1]!.length);
  const exact = all.filter((s) => words(s.title) === title);
  const found = exact.length ? exact : all.filter((s) => words(s.title).toLowerCase() === title.toLowerCase());
  const named = heading.trim().slice(0, 200);
  if (!title || !found.length) return `There is no heading “${named}” in the document.`;
  if (found.length > 1) return `There is more than one heading “${named}” (lines ${found.slice(0, 20).map((s) => s.line).join(', ')}${found.length > 20 ? '…' : ''}). Give it with its #s if that tells them apart, or quote the passage in edits instead.`;
  return found[0]!;
}

const trimStart = (text: string): string => text.replace(/^(?:[ \t]*(?:\r\n?|\n))+/, '');

/** `text` with `content` in place of all that is under the heading, other headings below it too. The heading stays; given again at the start of `content`, it isn't doubled. */
export async function withSection(text: string, section: Section, content: string): Promise<string> {
  let body = trimStart(content).trimEnd();
  const [first] = await markdownHeadings(body);
  if (first && first.line === 0 && first.level === section.level && words(first.text) === words(section.title)) body = trimStart(body.split(/\r\n?|\n/).slice(first.next).join('\n'));
  return put(text, section.from, section.end, body);
}

/** `text` with `body` in place of what is between two places, parted by an empty line from what is around it. */
export function put(text: string, from: number, end: number, body: string): string {
  const before = text.slice(0, from).replace(/(?:\r\n?|\n)$/, '');
  const after = text.slice(end);
  return [before, ...(body ? [body] : []), ...(after.trim() ? [after] : [])].join('\n\n') + (after.trim() ? '' : '\n');
}

/** Whether every heading around the part `put` changed is where it was: a code block left open in it would have taken in what follows. */
export async function restStays(text: string, made: string, from: number, end: number): Promise<boolean> {
  const outside = (all: Section[], since: number, moved: number) => all.filter((s) => s.start < from || s.start >= since).map((s) => `${s.start < from ? s.start : s.start - moved} ${s.level} ${s.title}`).join('\n');
  const grown = made.length - text.length;
  const kept = text.slice(end).trim() ? end : text.length;
  return outside(await sections(text), kept, 0) === outside(await sections(made), kept + grown, grown);
}
