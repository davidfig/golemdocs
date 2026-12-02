// A conversation file (docs/ai-chat.md): Markdown with `kind: conversation` in its front matter, and each turn under a level-2
// heading naming who spoke. Pure: read and written here, shown by view.ts, sent by providers.ts.

import { splitFrontMatter } from '../formats/frontMatter.ts';

/**
 * `summary` is written when the chat grew too long for its model (context.ts): notes on the turns since the summary before it
 * (`NOTES_SPEAKER`), or one summary of every turn before it (`SUMMARY_SPEAKER`).
 */
export type Role = 'user' | 'assistant' | 'summary';

export interface Turn {
  role: Role;
  /** The heading's text: the person's name, or the model's. */
  speaker: string;
  /** The turn's Markdown, without its heading. */
  text: string;
}

export interface Conversation {
  /** Front matter, in the file's order. Values are kept as written (scalars only; anything else is kept as raw text). */
  meta: Map<string, string>;
  turns: Turn[];
}

export const CONVERSATION_KIND = 'conversation';
/** A summary turn's heading (a reserved speaker, in English in every language, like the front matter's keys): it stands for every turn before it. */
export const SUMMARY_SPEAKER = 'Summary of earlier messages';
/** The heading of notes on the turns since the summary or notes before them, added to those rather than rewriting them. */
export const NOTES_SPEAKER = 'Notes on earlier messages';

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const TURN_HEADING = /^## +(.+?)\s*#*\s*$/;

/** Reads `key: value` lines; a value in quotes loses them. Lines that aren't simple pairs are kept under their own text. */
function readMeta(frontMatter: string | null): Map<string, string> {
  const meta = new Map<string, string>();
  if (!frontMatter) return meta;
  for (const line of frontMatter.split(/\r?\n/)) {
    const m = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(line);
    if (!m) {
      if (line.trim()) meta.set(`\u0000${meta.size}`, line);
      continue;
    }
    let value = m[2].trim();
    if (/^"(.*)"$/.test(value)) value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    else if (/^'(.*)'$/.test(value)) value = value.slice(1, -1).replace(/''/g, "'");
    meta.set(m[1], value);
  }
  return meta;
}

/** A Markdown file's front matter (its simple `key: value` pairs) and its body after it: a project's Project.md, say. */
export function frontMatterOf(markdown: string): { meta: Map<string, string>; body: string } {
  const { frontMatter, body } = splitFrontMatter(markdown);
  return { meta: readMeta(frontMatter), body };
}

function writeValue(value: string): string {
  // Plain when YAML reads it back as the same string; quoted otherwise.
  if (value !== '' && /^[\w./@+-][\w ./@+:,-]*$/.test(value) && !/[:]\s|\s$/.test(value) && !/^(true|false|null|yes|no|~)$/i.test(value)) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function writeMeta(meta: Map<string, string>): string {
  return [...meta].map(([key, value]) => (key.startsWith('\u0000') ? value : `${key}: ${writeValue(value)}`)).join('\n');
}

/** Whether Markdown text is a conversation (its front matter says `kind: conversation`). */
export function isConversation(markdown: string): boolean {
  return readMeta(splitFrontMatter(markdown).frontMatter).get('kind') === CONVERSATION_KIND;
}

/** How much of a file is read to tell whether it is a conversation: its front matter is at the start, and short. */
const SNIFF_BYTES = 8192;

/**
 * Whether a file's bytes are a conversation (a chat wherever it is in the vault): a Markdown name, and Markdown kept as text (a `.md`
 * saved as a document is a zip, and stays a document) whose front matter says so. Reads only the start of the file.
 */
export function isConversationFile(name: string, bytes: Uint8Array): boolean {
  if (!/\.md$/i.test(name)) return false;
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  if (bytes[bom] !== 0x2d || bytes[bom + 1] !== 0x2d || bytes[bom + 2] !== 0x2d) return false;
  return isConversation(new TextDecoder().decode(bytes.subarray(bom, SNIFF_BYTES)));
}

/** Reads a conversation. A turn is the person's when its heading is the `user` named in the front matter. */
export function parseConversation(markdown: string): Conversation {
  const { frontMatter, body } = splitFrontMatter(markdown);
  const meta = readMeta(frontMatter);
  const user = meta.get('user') ?? '';
  const turns: Turn[] = [];
  let fence: string | null = null;
  let lines: string[] | null = null;
  const close = () => {
    if (lines && turns.length) turns[turns.length - 1].text = lines.join('\n').trim();
  };
  for (const line of body.split(/\r?\n/)) {
    const f = FENCE.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
    }
    const heading = fence === null ? TURN_HEADING.exec(line) : null;
    if (heading) {
      close();
      const speaker = heading[1].trim();
      turns.push({ role: speaker === user ? 'user' : speaker === SUMMARY_SPEAKER || speaker === NOTES_SPEAKER ? 'summary' : 'assistant', speaker, text: '' });
      lines = [];
    } else if (lines) lines.push(line);
  }
  close();
  return { meta, turns };
}

/**
 * A turn's Markdown as it is written into the file: its own headings move down two levels (a reply's `##` becomes `####`), so a
 * turn's heading is always the only `##` at its start. Code blocks are left alone.
 */
export function nestHeadings(text: string): string {
  let fence: string | null = null;
  return text
    .split('\n')
    .map((line) => {
      const f = FENCE.exec(line);
      if (f) {
        if (fence === null) fence = f[1][0];
        else if (f[1][0] === fence) fence = null;
        return line;
      }
      if (fence !== null) return line;
      const h = /^( {0,3})(#{1,6})(\s)/.exec(line);
      return h ? `${h[1]}${'#'.repeat(Math.min(6, h[2].length + 2))}${line.slice(h[0].length - 1)}` : line;
    })
    .join('\n');
}

export function writeConversation(conversation: Conversation): string {
  const parts = [`---\n${writeMeta(conversation.meta)}\n---\n`];
  for (const turn of conversation.turns) parts.push(`## ${turn.speaker}\n\n${turn.text.trim()}\n`);
  return parts.join('\n');
}

/** A new, empty conversation. */
export function newConversation(spec: { user: string; provider: string; model: string; created: Date }): Conversation {
  return {
    meta: new Map([
      ['kind', CONVERSATION_KIND],
      ['user', spec.user],
      ['provider', spec.provider],
      ['model', spec.model],
      ['created', localTime(spec.created)],
    ]),
    turns: [],
  };
}

/** `2026-11-28T14:05:00-08:00`: the local time with its offset. */
export function localTime(date: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

/** Adds a reply's token counts to the conversation's totals. */
export function addUsage(meta: Map<string, string>, usage: { input: number; output: number }): void {
  const add = (key: string, n: number) => meta.set(key, String((Number(meta.get(key)) || 0) + n));
  add('tokens_in', usage.input);
  add('tokens_out', usage.output);
}

/**
 * A file name for a conversation, from its first message: its first words, without characters a file name can't have, at most
 * about 60 characters. Empty when nothing usable is left.
 */
export function titleFrom(message: string): string {
  const words = message
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/[`*_#>[\]()!|]/g, ' ')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let title = '';
  for (const word of words) {
    if ((title + ' ' + word).trim().length > 60) break;
    title = (title + ' ' + word).trim();
  }
  if (!title && words.length) title = words[0].slice(0, 60);
  return title.replace(/[.\s]+$/, '');
}

/** What the model is asked, after the first reply, to name a chat (in English: every model follows it, and it names in the chat's language). */
export const TITLE_REQUEST =
  'Give this conversation a short title of at most six words, in the language it is written in. Reply with the title only: no quotes, no "Title:", no full stop.';

/**
 * A chat's name from what the model answered to `TITLE_REQUEST`: its reasoning (`<think>`) left out, the first line, without quotes,
 * "Title:", Markdown or a full stop, cut to a file name's length as `titleFrom` does. Empty when nothing usable came back.
 */
export function titleFromReply(reply: string): string {
  const line =
    reply
      .replace(/<think>[\s\S]*?(<\/think>|$)/gi, '\n')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? '';
  const bare = line
    .replace(/^(chat\s+)?title\s*[:：]\s*/i, '')
    .replace(/^["'“”‘’«»`*_]+|["'“”‘’«»`*_]+$/g, '')
    .replace(/[.!?。！？]+$/, '');
  return titleFrom(bare);
}
