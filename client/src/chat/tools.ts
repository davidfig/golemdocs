// What the chat's model may do in the vault (docs/ai-chat.md, Tools): read a document, search, list a folder, and, once the person
// allows each one, make a note or change a document; and hand a reading task to a helper with a context of its own. The tools run
// in the page, through what the app already does (the search index, Find & Replace, the vault's own saving), never a second way.
// Pure: the app is reached through a ToolHost, so all of this is tested without a browser.

import type { ToolCall, ToolSpec, WireMessage } from './providers.ts';
import { cutToTokens, estimateTokens } from './context.ts';
import { frontMatterOf } from './conversation.ts';
import { mediaType, type FetchedPage, type PageText } from './webPage.ts';

/** A document in the vault, by its path (its folders and name: `Work/Plans/Q3.md`). */
export interface VaultDocument {
  path: string;
  updated: number;
  /** A note or text file, read without converting (a phrase or regex search reads every one of these); not a formatted document. */
  plain?: boolean;
}

/** How an edit went: made, or why not. */
export type EditOutcome = 'done' | 'missing' | 'notFound' | 'many' | 'closed' | 'multiline' | 'unchanged' | 'repeats' | 'overlap';

/** One passage of a document to change: as it reads now, and what goes in its place. */
export interface Edit {
  find: string;
  replace: string;
}

/**
 * How the edits of one call went. `at`: the passage (from 0, as the model gave them) it is about, when it can say; `made`: how many
 * were changed before one did not take (an open formatted document is changed a passage at a time; everything else all at once).
 */
export interface EditResult {
  outcome: EditOutcome;
  at?: number;
  made?: number;
}
/**
 * How a move or a delete went: made, or why not. `vault`: audio or video kept only in the vault folder, which is moved and deleted in
 * the file manager; `encrypted`: it would go into or out of an encrypted folder, which only the person does (it asks about keys).
 */
export type PlaceOutcome = 'done' | 'missing' | 'vault' | 'encrypted';

/** What the tools are given of the app. */
export interface ToolHost {
  /** Every document in the vault. */
  documents(): VaultDocument[];
  /** Every folder in the vault, by path. */
  folders(): string[];
  /** A document's contents as Markdown or text; null when it has none (a picture, audio) or can't be read. */
  read(path: string): Promise<string | null>;
  /** The documents that contain `query`, best first: each one's path and the text around the best match. */
  search(query: string): Promise<{ path: string; text?: string }[]>;
  /** Makes a Markdown note (its folders too). */
  create(path: string, text: string): Promise<void>;
  /** Replaces passages in a document, each found once and none overlapping another: all of them, or (when one can't be) none. */
  edit(path: string, edits: readonly Edit[]): Promise<EditResult>;
  /** The titles each document links to, as written in its links, by path (from the search index: a document not indexed yet is missing). */
  links?(): Promise<Map<string, string[]>>;
  /** Saves a file in the vault as it is (web_fetch's save_to; its folders are made). Absent where the app can't. */
  save?(path: string, bytes: Uint8Array): Promise<void>;
  /**
   * Moves and/or renames the document or folder at `from` so it is at `to` (a whole path; the folders on the way are made), as the
   * Files sidebar does, and the links to it are written again after it. Absent where the app can't (then the tool is refused).
   */
  move?(from: string, to: string): Promise<PlaceOutcome>;
  /** Sends the document or folder at `path` (with everything in it) to Trash, as the Files sidebar's Delete does. */
  trash?(path: string): Promise<PlaceOutcome>;
}

/** The most tool steps in one reply; after that the model is asked to answer with what it has. */
export const MAX_STEPS = 8;

/** The most passages one edit_document call changes. */
export const MAX_EDITS = 20;
/** The most entries a folder listing or a search gives. */
const MAX_LISTED = 200;
const MAX_HITS = 12;
/** The most lines a phrase or regex search gives, and the most documents it reads. */
const MAX_MATCHES = 100;
const MAX_SCANNED = 3000;
/** The most levels of folders a listing goes down. */
const MAX_DEPTH = 6;

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

const object = (properties: Record<string, unknown>, required: string[]): Record<string, unknown> => ({ type: 'object', properties, required, additionalProperties: false });

const READ_TOOLS: ToolSpec[] = [
  {
    name: 'list_folder',
    description:
      "Lists what is in a folder of the person's vault: its folders, and its documents with the date each was last changed. Use an empty path for the top of the vault. " +
      'Give depth to see the folders inside it too, as an indented tree.',
    parameters: object(
      {
        path: { type: 'string', description: 'The folder\'s path from the top of the vault, such as "Work/Plans"; empty for the top.' },
        depth: { type: 'integer', description: `How many levels to show: 1 (the default) for this folder alone, up to ${MAX_DEPTH} for everything under it.` },
      },
      ['path'],
    ),
  },
  {
    name: 'find_files',
    description: 'Finds documents and folders by name, anywhere in the vault or under one folder. Gives the path of each.',
    parameters: object(
      {
        name: { type: 'string', description: 'A part of the name, such as "budget", or a pattern with * and ?, such as "*.pdf" or "Q? plan*". Case is ignored.' },
        folder: { type: 'string', description: 'Look only under this folder, such as "Work"; leave it out for the whole vault.' },
      },
      ['name'],
    ),
  },
  {
    name: 'read_document',
    description:
      "Reads a document in the person's vault, as Markdown (or text). A long one is cut short, and says which line to go on from. " +
      'Give from and to to read a stretch of lines, such as the lines around a match search_vault found.',
    parameters: object(
      {
        path: { type: 'string', description: 'The document\'s path in the vault, such as "Work/Plans/Q3.md".' },
        from: { type: 'integer', description: 'The first line to read (1 is the first).' },
        to: { type: 'integer', description: 'The last line to read.' },
      },
      ['path'],
    ),
  },
  {
    name: 'search_vault',
    description:
      "Searches the documents in the person's vault. By words (the default): the documents that have all of them (#tags work too), best first, with the text around the match. " +
      'By phrase or regex: every line that has the exact phrase, or matches the regular expression, with its path and line number (read_document from near that line reads around it). ' +
      'Case is ignored. A regex looks only in notes and text files, not formatted documents such as Word files. folder and files narrow where it looks.',
    parameters: object(
      {
        query: { type: 'string', description: 'The words, the exact phrase, or the regular expression (JavaScript syntax) to look for.' },
        match: { type: 'string', enum: ['words', 'phrase', 'regex'], description: 'How query is matched: words (the default), phrase or regex.' },
        folder: { type: 'string', description: 'Look only under this folder, such as "Work/Plans"; leave it out for the whole vault.' },
        files: { type: 'string', description: 'Look only in documents whose names match this, such as "*.md" or "Meeting*".' },
      },
      ['query'],
    ),
  },
  {
    name: 'links',
    description: 'Lists the documents a document links to, and the documents that link to it.',
    parameters: object({ path: { type: 'string', description: 'The document\'s path in the vault.' } }, ['path']),
  },
];

const CHANGE_TOOLS: ToolSpec[] = [
  {
    name: 'create_note',
    description: 'Makes a new Markdown note in the vault. The person is asked first and may say no. Fails if a document is already at that path: change that one with edit_document instead.',
    parameters: object(
      {
        path: { type: 'string', description: 'Where the note goes, such as "Work/Plans/Ideas.md". Folders that are not there are made.' },
        content: { type: 'string', description: "The note's Markdown." },
      },
      ['path', 'content'],
    ),
  },
  {
    name: 'edit_document',
    description:
      'Changes a document: replaces a passage with new text. The person is asked first and may say no. ' +
      'Quote the passage in `find` exactly as it reads now, enough of it to be found only once, and include every line you are rewriting, such as all of a list you reorder. ' +
      'To change several places in one document, give them all in `edits` in one call (they are made together, or none is) rather than calling again. ' +
      'A plain text or Markdown file can be changed anywhere; a formatted document (Word and the like) only while it is open beside the chat. `replace` is Markdown, so bold, lists and headings come through.',
    parameters: object(
      {
        path: { type: 'string', description: "The document's path in the vault." },
        find: { type: 'string', description: 'The exact passage to replace, as it reads now.' },
        replace: { type: 'string', description: 'The text to put in its place, as Markdown (empty to delete it).' },
        edits: {
          type: 'array',
          description: `More passages of the same document to change, each quoted and replaced as find and replace are, none overlapping another; at most ${MAX_EDITS} in all.`,
          items: object({ find: { type: 'string' }, replace: { type: 'string' } }, ['find', 'replace']),
        },
      },
      ['path'],
    ),
  },
  {
    name: 'move_note',
    description:
      'Moves or renames a document or a folder. The person is asked first and may say no. Every link to it in other documents is changed to follow it. ' +
      'Never puts it over another document or folder.',
    parameters: object(
      {
        path: { type: 'string', description: 'The document\'s or folder\'s path now, such as "Work/Plans/Q3.md" or "Work/Plans".' },
        to: { type: 'string', description: 'Its new path, such as "Archive/2026/Q3 plan.md" to move and rename it, or a folder ending in "/", such as "Archive/", to move it there keeping its name. Folders that are not there are made.' },
      },
      ['path', 'to'],
    ),
  },
  {
    name: 'delete_note',
    description: 'Sends a document, or a folder with everything in it, to Trash, where the person can restore it. The person is asked first and may say no.',
    parameters: object({ path: { type: 'string', description: 'The document\'s or folder\'s path.' } }, ['path']),
  },
];

const WEB_FETCH: ToolSpec = {
  name: 'web_fetch',
  description:
    "Fetches a web page and gives its reading matter as Markdown, without the site's menus and other clutter; a long page is cut short and says which line to go on from. " +
    'With save_to, saves it in the vault instead: a page as a Markdown note, any other file (a PDF, a picture) as it is, to read afterwards with read_document. ' +
    'An address the person gave in the chat is fetched at once; any other is shown to the person first, who may say no. Pages are fetched signed out, and scripts are not run.',
  parameters: object(
    {
      url: { type: 'string', description: 'The whole address, starting with https:// (or http://).' },
      from: { type: 'integer', description: 'The line of the page to start at, to read on past where it was cut short.' },
      save_to: { type: 'string', description: 'Where in the vault to save it instead of reading it: a folder ending in "/", or a path. Never over a document already there.' },
    },
    ['url'],
  ),
};

const DELEGATE: ToolSpec = {
  name: 'delegate',
  description:
    'Hands a reading task to a helper with a fresh context of its own: it can list, search and read the vault (not change it), and gives back only a short answer. ' +
    'Use it for work that would read a lot, such as "read the notes in Work/Plans and list every open question", to keep this conversation short.',
  parameters: object({ task: { type: 'string', description: 'What the helper should find out, with everything it needs to know.' } }, ['task']),
};

const RENAME_CHAT: ToolSpec = {
  name: 'rename_chat',
  description: 'Renames this chat (its file in the vault). Use it when the person asks to rename or retitle the chat. It is done at once; the person can rename it again in the header.',
  parameters: object({ name: { type: 'string', description: 'The new name: a few words, without ".md".' } }, ['name']),
};

const READ_CHAT: ToolSpec = {
  name: 'read_chat',
  description:
    "Reads a chat's messages word for word, numbered from 1. Without a chat, this chat: by default its earlier messages that you were sent only as notes. " +
    'Name another chat to read it, such as the one this chat continues. Give from and to for a stretch of messages; a long stretch is cut, and says where to go on.',
  parameters: object(
    {
      chat: { type: 'string', description: 'The chat\'s name, as the list of chats shows it (without ".md"); leave it out for this chat.' },
      from: { type: 'integer', description: 'The first message to read (1 is the first).' },
      to: { type: 'integer', description: 'The last message to read.' },
    },
    [],
  ),
};

/** The tools a chat's model is offered: reading (its chats too), changing (each asked for), handing work to a helper, and naming the chat. */
export const CHAT_TOOLS: readonly ToolSpec[] = [...READ_TOOLS, READ_CHAT, ...CHANGE_TOOLS, WEB_FETCH, DELEGATE, RENAME_CHAT];
/** The eight a small model is offered: it chooses worse from a long list (find_files, links, move_note, delete_note and web_fetch are left out). */
export const CORE_TOOLS: readonly ToolSpec[] = CHAT_TOOLS.filter((t) => !['find_files', 'links', 'move_note', 'delete_note', 'web_fetch'].includes(t.name));
/** From a window this big (in tokens) a model is offered every tool; below it, the core. A model on this computer mostly has less. */
export const ALL_TOOLS_WINDOW = 32_000;
/** The tools a chat's model is offered, by the size of its window. */
export const chatTools = (context: number): readonly ToolSpec[] => (context >= ALL_TOOLS_WINDOW ? CHAT_TOOLS : CORE_TOOLS);
/** A helper's tools: reading only. */
export const HELPER_TOOLS: readonly ToolSpec[] = READ_TOOLS;

/** Whether a tool changes something, so the person is asked before it runs. */
export const changes = (name: string): boolean => CHANGE_TOOLS.some((t) => t.name === name);
/** Whether a tool may be asked about before it runs: the changes, and web_fetch (an address the model chose, or saving). */
export const mayAsk = (name: string): boolean => changes(name) || name === 'web_fetch';
/**
 * Whether a change is asked about every time, even in a chat allowed to change without asking: a move rewrites the links in other
 * documents, and a delete takes a document away (to Trash), neither of which shows as one step that Undo takes back.
 */
export const alwaysAsks = (name: string): boolean => name === 'move_note' || name === 'delete_note';

/** The system prompt that tells the model about the vault and its tools. */
export function toolsSystem(helper = false): string {
  return helper
    ? 'You are a helper in Golem Docs, a document editor. Use the tools to read the person\'s vault (their documents and notes) and do the task you are given. ' +
        'Answer with only what was asked, as short Markdown notes, naming the documents (by path) you took each fact from.'
    : "You are working in Golem Docs, a document editor, beside the person's vault: their documents and notes, in folders. " +
        'You can list folders, search and read documents with tools; when what the person asks depends on their documents, look rather than guess. ' +
        'You can also make a note or change a document, but only when the person asks for it: they see each change and may say no. ' +
        'A change is made only by calling its tool, each time: saying it is done, or writing what a tool would show, changes nothing. ' +
        'You can rename this chat when the person asks. ' +
        'Earlier messages you were sent only as notes are still in the chat word for word: read_chat reads them, and other chats too. ' +
        'Refer to documents by their path.';
}

/** A project's name, folder and instructions (its Project.md without its front matter). */
export interface ProjectText {
  name: string;
  folder: string;
  instructions: string;
}

/**
 * The system prompt that brings in a project's instructions (its `Project.md`, without its front matter), cut to `budget` tokens,
 * then the notes it links to, each cut to what is left of `notesBudget`. Those that don't fit, and the `others` it links to that
 * weren't read, are named, so the model can read the ones it needs with read_document. A project inside others (`outer`, the
 * outermost first) has their instructions before its own, which come first for the room: theirs share what its own leave.
 */
export function projectSystem(project: ProjectText & { outer?: readonly ProjectText[] }, budget: number, notes: readonly { path: string; text: string }[] = [], notesBudget = 0, others: readonly string[] = []): string {
  const outer = (project.outer ?? []).filter((p) => p.instructions.trim());
  const block = (p: ProjectText, room: number, attrs: string) => {
    const { text, cut } = cutToTokens(p.instructions.trim(), room);
    return { body: `<project${attrs}>\n${text}${cut ? '\n[The rest is left out: it is too long.]' : ''}\n</project>`, used: estimateTokens(text) };
  };
  let head: string;
  if (!outer.length) head = `This chat belongs to the project "${project.name}" (the folder "${project.folder}"). Its instructions, from its Project.md:\n\n${block(project, budget, '').body}`;
  else {
    // Its own instructions first for the room, then the projects around it, nearest first; shown outermost first.
    const own = block(project, budget, ` folder="${project.folder}"`);
    let room = budget - own.used;
    const around = [...outer].reverse().map((p) => {
      const b = block(p, Math.max(0, room), ` folder="${p.folder}"`);
      room -= b.used;
      return b.body;
    });
    const inside = [...outer].reverse().map((p) => `"${p.name}" (the folder "${p.folder}")`).join(', inside ');
    head =
      `This chat belongs to the project "${project.name}" (the folder "${project.folder}"), inside the project ${inside}. ` +
      `Their instructions, from each Project.md, the outermost first; where they differ, the inner one's apply:\n\n${[...around.reverse(), ...(project.instructions.trim() ? [own.body] : [])].join('\n\n')}`;
  }
  if (!notes.length && !others.length) return head;
  const shown: string[] = [];
  const left: string[] = [];
  let room = notesBudget;
  for (const note of notes) {
    const wrapped = (body: string, more: boolean) => `<note path="${note.path}">\n${body}${more ? '\n[The rest is left out: read_document reads it all.]' : ''}\n</note>`;
    if (room < 100) {
      left.push(note.path);
      continue;
    }
    const { text: body, cut: more } = cutToTokens(note.text.trim(), room - 30);
    shown.push(wrapped(body, more));
    room -= estimateTokens(body) + 30;
  }
  left.push(...others);
  const missing = left.length ? `${shown.length ? '\n\n' : ''}Also linked, not included here (read_document reads any you need): ${left.map((p) => `"${p}"`).join(', ')}.` : '';
  return `${head}\n\nThe notes its instructions link to:\n\n${shown.join('\n\n')}${missing}`;
}

/** The notes a project's instructions link to (`[[Note]]`, `[[Note#Heading|alias]]`; not embeds, `![[…]]`), each once, in order. */
export function projectLinks(instructions: string): string[] {
  const out: string[] = [];
  for (const m of instructions.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
    if (m[1]) continue;
    const target = m[2].replace(/\|.*$/, '').replace(/#.*$/, '').trim();
    if (target && !out.some((t) => t.toLowerCase() === target.toLowerCase())) out.push(target);
  }
  return out;
}

/** A project's documents first (those in its folder or below), then the rest, each in the order they came. */
export function projectFirst<T extends { path: string }>(hits: readonly T[], folder: string): T[] {
  const inside = `${folder.toLowerCase()}/`;
  const ours = hits.filter((h) => h.path.toLowerCase().startsWith(inside));
  return [...ours, ...hits.filter((h) => !ours.includes(h))];
}

/** A tool host whose `search` puts the documents in a project's folder first. */
export function projectTools(host: ToolHost, folder: string): ToolHost {
  return { ...host, search: async (query) => projectFirst(await host.search(query), folder) };
}

/** Where a project is: its name, folder and Project.md. */
interface ProjectPlace {
  name: string;
  folder: string;
  path: string;
}

/** How many of the notes a Project.md links to are read and sent with each message; the rest are only named. */
export const PROJECT_NOTES = 12;

/**
 * What a project puts in the system prompt (`projectSystem`): its Project.md (without its front matter), cut to a quarter of
 * `budget`, and the first PROJECT_NOTES notes it links to with the rest of half of it; every other note it links to is named, so
 * the model knows it is there. Empty when the Project.md is empty or can't be read.
 */
export async function projectPrompt(host: ToolHost, project: ProjectPlace & { outer?: readonly ProjectPlace[] }, budget: number): Promise<string> {
  const read = async (p: ProjectPlace): Promise<ProjectText> => {
    const markdown = await host.read(p.path).catch(() => null);
    return { name: p.name, folder: p.folder, instructions: markdown ? frontMatterOf(markdown).body.trim() : '' };
  };
  const [own, ...outer] = await Promise.all([project, ...(project.outer ?? [])].map(read));
  const instructions = own.instructions;
  if (!instructions && !outer.some((p) => p.instructions)) return '';
  const quarter = Math.floor(budget / 4);
  const documents = host.documents();
  // Its own links first, then those of the projects around it, nearest first.
  const projectFiles = new Set([project, ...(project.outer ?? [])].map((p) => p.path.toLowerCase()));
  const paths = [own, ...[...outer].reverse()]
    .flatMap((p) => projectLinks(p.instructions))
    .map((target) => findDocument(documents, target)?.path)
    .filter((path): path is string => !!path && !projectFiles.has(path.toLowerCase()));
  const linked = [...new Set(paths)];
  const notes = (await Promise.all(linked.slice(0, PROJECT_NOTES).map(async (path) => ({ path, text: (await host.read(path).catch(() => null)) ?? '' })))).filter((n) => n.text.trim());
  const used = Math.min(quarter, estimateTokens([own, ...outer].map((p) => p.instructions).join('\n\n')));
  return projectSystem({ ...own, outer }, quarter, notes, Math.floor(budget / 2) - used, linked.slice(PROJECT_NOTES));
}

/**
 * The model a project names in its Project.md's front matter (`model:`, and `provider:` when two providers have it, by its name or
 * id), among the models there are: by its id exactly, else the only one whose id starts with it (`qwen3` for `qwen3:8b`). Null
 * when it names none, or none matches.
 */
export function projectModel(meta: ReadonlyMap<string, string>, providers: readonly { id: string; label: string }[], models: ReadonlyMap<string, readonly { id: string }[]>): { provider: string; model: string } | null {
  const want = meta.get('model')?.trim().toLowerCase();
  if (!want) return null;
  const by = meta.get('provider')?.trim().toLowerCase();
  const offered = providers.filter((p) => !by || p.id.toLowerCase() === by || p.label.toLowerCase() === by).flatMap((p) => (models.get(p.id) ?? []).map((m) => ({ provider: p.id, model: m.id })));
  const exact = offered.find((o) => o.model.toLowerCase() === want);
  if (exact) return exact;
  const starts = offered.filter((o) => o.model.toLowerCase().startsWith(want));
  return starts.length === 1 ? starts[0] : null;
}

// --- Finding a document --------------------------------------------------------------------------------------------------------

const clean = (path: string): string =>
  path
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\/+/, '')
    .replace(/\/+$/, '');
const stem = (path: string): string => path.replace(/\.[^./]+$/, '').toLowerCase();
const nameOf = (path: string): string => path.split('/').pop()!;
/** Whether `path` is under `folder` (at any depth); an empty folder is the whole vault. */
const under = (path: string, folder: string): boolean => !folder || path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);

/** A test of names: a pattern with * and ? (as in a shell), or else a part of the name. Case is ignored. */
export function namePattern(pattern: string): (name: string) => boolean {
  const want = pattern.trim().toLowerCase();
  if (!/[*?]/.test(want)) return (name) => name.toLowerCase().includes(want);
  const re = new RegExp(`^${[...want].map((c) => (c === '*' ? '.*' : c === '?' ? '.' : escapeRegex(c))).join('')}$`, 'i');
  return (name) => re.test(name);
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The documents a note's text links to, as written: `[[Title]]` (with or without `#heading`, `|alias`, or a `!` to embed it) and
 * Markdown links to `.md` files, those taken from `folder` (the note's own) when they are relative. Each once, in order.
 */
export function linkTargets(text: string, folder: string): string[] {
  const out: string[] = [];
  const add = (target: string) => {
    const t = target.trim();
    if (t && !out.includes(t)) out.push(t);
  };
  for (const m of text.matchAll(/\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g)) add(m[1]!);
  for (const m of text.matchAll(/\]\(<?([^)\s>]+\.md)>?(?:#[^)\s]*)?\)/gi)) {
    const href = m[1]!;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    let decoded = href;
    try {
      decoded = decodeURIComponent(href);
    } catch {
      // Not encoded: as written.
    }
    const parts = decoded.startsWith('/') || !folder ? [] : folder.split('/');
    for (const part of decoded.replace(/^\/+/, '').split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    add(parts.join('/'));
  }
  return out;
}

/**
 * Whether a link's title means `doc`, as `findDocument` would read it: its path (with or without the extension), or its name alone
 * when no other document has that name. Worked out once for `doc`, since every link in the vault is tried against it.
 */
function linksTo(documents: readonly VaultDocument[], doc: VaultDocument): (title: string) => boolean {
  const path = doc.path.toLowerCase();
  const name = nameOf(doc.path).toLowerCase();
  const alone = documents.filter((d) => stem(nameOf(d.path)) === stem(name)).length === 1;
  return (title) => {
    const want = clean(title).toLowerCase();
    if (want === path || stem(want) === stem(path)) return true;
    return alone && !want.includes('/') && (want === name || stem(want) === stem(name));
  };
}

/** The document a path the model wrote means: exactly, without its extension, or by its name alone when only one has it. */
export function findDocument(documents: readonly VaultDocument[], path: string): VaultDocument | null {
  const want = clean(path).toLowerCase();
  if (!want) return null;
  const exact = documents.find((d) => d.path.toLowerCase() === want);
  if (exact) return exact;
  const byStem = documents.filter((d) => stem(d.path) === stem(want));
  if (byStem.length === 1) return byStem[0];
  if (want.includes('/')) return null;
  const byName = documents.filter((d) => nameOf(d.path).toLowerCase() === want || stem(nameOf(d.path)) === stem(want));
  return byName.length === 1 ? byName[0] : null;
}

/** Documents whose names are like `path`'s, to suggest when it isn't found. */
function likely(documents: readonly VaultDocument[], path: string): string[] {
  const words = stem(nameOf(clean(path)))
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);
  if (!words.length) return [];
  return documents
    .filter((d) => words.some((w) => nameOf(d.path).toLowerCase().includes(w)))
    .slice(0, 5)
    .map((d) => d.path);
}

function notFound(documents: readonly VaultDocument[], path: string): string {
  const near = likely(documents, path);
  return `No document at "${path}".${near.length ? ` Did you mean: ${near.map((p) => `"${p}"`).join(', ')}?` : ' list_folder or search_vault can find it.'}`;
}

// --- Running a tool ------------------------------------------------------------------------------------------------------------

/** What a tool gave: what goes back to the model, and the line the chat's file keeps of it. */
export interface ToolOutcome {
  content: string;
  error?: boolean;
  line: string;
}

/** One line of text, cut short: what the file's tool line says of an argument. */
function brief(text: string, max = 100): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** The line the chat's file keeps of a call: `> [!tool] read_document: Work/Q3.md → 1,200 words`. */
export function toolLine(name: string, detail: string, outcome: string): string {
  return `> [!tool] ${name}: ${brief(detail)}${outcome ? ` → ${brief(outcome, 160)}` : ''}`;
}

const words = (text: string): string => `${(text.match(/\S+/g) ?? []).length.toLocaleString('en-US')} words`;
const date = (ms: number): string => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const link = (path: string): string => `[[${path.replace(/\.md$/i, '')}]]`;

/** What a call is about, for its line: the path, the query or the task. */
function detailOf(call: ToolCall): string {
  const i = call.input;
  return str(i.path ?? i.query ?? i.task ?? i.name ?? i.url);
}

/** A call the tools can't run (unknown, or its arguments unreadable). */
function refused(call: ToolCall, message: string): ToolOutcome {
  return { content: message, error: true, line: toolLine(call.name || 'unknown', detailOf(call), 'failed') };
}

/**
 * Runs a reading tool (or a change the person allowed) and says what came of it. `budget`: the most tokens a result may take, so
 * a long document or listing is cut rather than crowding out the conversation.
 */
export async function runTool(call: ToolCall, host: ToolHost, budget: number): Promise<ToolOutcome> {
  if (call.bad) return refused(call, 'The arguments were not valid JSON. Call the tool again with JSON arguments.');
  const i = call.input;
  switch (call.name) {
    case 'list_folder': {
      const folder = clean(str(i.path));
      const folders = host.folders();
      const found = folder ? folders.find((f) => f.toLowerCase() === folder.toLowerCase()) : '';
      if (found === undefined) return { content: `No folder at "${folder}". Folders at the top: ${topFolders(folders).join(', ') || 'none'}.`, error: true, line: toolLine(call.name, folder || '(top)', 'not found') };
      const depth = Math.min(MAX_DEPTH, Math.max(1, Math.floor(Number(i.depth)) || 1));
      const documents = host.documents();
      let folderCount = 0;
      let docCount = 0;
      const tree = (dir: string, level: number): string[] => {
        const prefix = dir ? `${dir.toLowerCase()}/` : '';
        const inside = (path: string) => path.toLowerCase().startsWith(prefix) && !path.slice(prefix.length).includes('/');
        const pad = '  '.repeat(level);
        const out: string[] = [];
        for (const sub of folders.filter(inside).sort((x, y) => x.localeCompare(y))) {
          folderCount++;
          out.push(`${pad}- ${nameOf(sub)}/`);
          if (level + 1 < depth) out.push(...tree(sub, level + 1));
        }
        for (const d of documents.filter((d) => inside(d.path)).sort((x, y) => x.path.localeCompare(y.path))) {
          docCount++;
          out.push(`${pad}- ${nameOf(d.path)}${d.updated ? ` (changed ${date(d.updated)})` : ''}`);
        }
        return out;
      };
      const lines = tree(found, 0);
      const shown = lines.slice(0, MAX_LISTED);
      const more = lines.length - shown.length;
      const content = lines.length ? `${found || 'The top of the vault'}:\n${shown.join('\n')}${more > 0 ? `\n…and ${more} more.${depth > 1 ? ' Give a smaller depth, or list a folder inside.' : ''}` : ''}` : `${found || 'The vault'} is empty.`;
      return { content: cutToTokens(content, budget).text, line: toolLine(call.name, found || '(top)', `${folderCount} folders, ${docCount} documents`) };
    }
    case 'find_files': {
      const want = str(i.name).trim();
      if (!want) return refused(call, 'Give a name, or a part of one, to look for.');
      const folder = clean(str(i.folder));
      const folders = host.folders();
      if (folder && !folders.some((f) => f.toLowerCase() === folder.toLowerCase())) return { content: `No folder at "${folder}". Folders at the top: ${topFolders(folders).join(', ') || 'none'}.`, error: true, line: toolLine(call.name, want, 'folder not found') };
      const matches = namePattern(want);
      const found = [
        ...folders.filter((f) => under(f, folder) && matches(nameOf(f))).map((f) => `${f}/`),
        ...host.documents().filter((d) => under(d.path, folder) && matches(nameOf(d.path))).map((d) => d.path),
      ].sort((x, y) => x.localeCompare(y));
      const shown = found.slice(0, MAX_LISTED);
      const where = folder ? ` under ${folder}` : '';
      const content = found.length ? `${shown.map((p) => `- ${p}`).join('\n')}${found.length > shown.length ? `\n…and ${found.length - shown.length} more: give more of the name, or a folder.` : ''}` : `Nothing${where} is named like "${want}".`;
      return { content: cutToTokens(content, budget).text, line: toolLine(call.name, want, found.length ? `${found.length} found` : 'nothing found') };
    }
    case 'read_document': {
      const doc = findDocument(host.documents(), str(i.path));
      if (!doc) return { content: notFound(host.documents(), str(i.path)), error: true, line: toolLine(call.name, str(i.path), 'not found') };
      const text = await host.read(doc.path);
      if (text === null) return { content: `"${doc.path}" has no text to read (a picture, audio or a workbook, say).`, error: true, line: toolLine(call.name, link(doc.path), 'no text') };
      return readLines(call, doc.path, text, i.from, i.to, budget);
    }
    case 'search_vault': {
      const query = str(i.query).trim();
      if (!query) return refused(call, 'Give words to look for.');
      const mode = i.match === 'phrase' || i.match === 'regex' ? i.match : 'words';
      const folder = clean(str(i.folder));
      if (folder && !host.folders().some((f) => f.toLowerCase() === folder.toLowerCase())) return { content: `No folder at "${folder}". Folders at the top: ${topFolders(host.folders()).join(', ') || 'none'}.`, error: true, line: toolLine(call.name, query, 'folder not found') };
      const files = str(i.files).trim();
      const named = files ? namePattern(files) : () => true;
      const inScope = (path: string) => under(path, folder) && named(nameOf(path));
      if (mode !== 'words') return grep(call, host, budget, query, mode, inScope);
      const hits = (await host.search(query)).filter((h) => inScope(h.path)).slice(0, MAX_HITS);
      const content = hits.length ? hits.map((h) => `- ${h.path}${h.text ? `: ${brief(h.text, 240)}` : ''}`).join('\n') : `Nothing in the vault matches "${query}".`;
      return { content: cutToTokens(content, budget).text, line: toolLine(call.name, query, hits.length ? `${hits.length} found: ${hits.slice(0, 3).map((h) => link(h.path)).join(', ')}` : 'nothing found') };
    }
    case 'links': {
      const documents = host.documents();
      const doc = findDocument(documents, str(i.path));
      if (!doc) return { content: notFound(documents, str(i.path)), error: true, line: toolLine(call.name, str(i.path), 'not found') };
      const text = await host.read(doc.path);
      const folder = doc.path.includes('/') ? doc.path.slice(0, doc.path.lastIndexOf('/')) : '';
      const out = (text === null ? [] : linkTargets(text, folder)).map((title) => findDocument(documents, title)?.path ?? `"${title}" (no such document)`);
      const all = host.links ? await host.links() : null;
      const means = linksTo(documents, doc);
      const incoming = all
        ? [...all]
            .filter(([path, titles]) => path.toLowerCase() !== doc.path.toLowerCase() && titles.some(means))
            .map(([path]) => path)
            .sort((x, y) => x.localeCompare(y))
        : null;
      const list = (paths: readonly string[]) => paths.slice(0, MAX_LISTED).map((p) => `- ${p}`).join('\n') + (paths.length > MAX_LISTED ? `\n…and ${paths.length - MAX_LISTED} more.` : '');
      const content =
        `${doc.path} links to ${out.length ? `${out.length}:\n${list(out)}` : 'nothing.'}\n\n` +
        (incoming === null ? 'Which documents link to it is not known here.' : incoming.length ? `Linked from ${incoming.length}:\n${list(incoming)}` : 'Nothing links to it.');
      return { content: cutToTokens(content, budget).text, line: toolLine(call.name, link(doc.path), `${out.length} out, ${incoming === null ? '?' : incoming.length} in`) };
    }
    case 'create_note': {
      const path = notePath(str(i.path));
      if (!path) return refused(call, 'Give the note a path, such as "Notes/Ideas.md".');
      if (findDocument(host.documents(), path)?.path.toLowerCase() === path.toLowerCase()) return { content: `A document is already at "${path}". Change it with edit_document, or pick another path.`, error: true, line: toolLine(call.name, path, 'already there') };
      await host.create(path, str(i.content));
      return { content: `Made "${path}".`, line: toolLine(call.name, link(path), 'made') };
    }
    case 'edit_document': {
      const doc = findDocument(host.documents(), str(i.path));
      if (!doc) return { content: notFound(host.documents(), str(i.path)), error: true, line: toolLine(call.name, str(i.path), 'not found') };
      const edits = editsOf(call, doc.path);
      if (!Array.isArray(edits)) return edits;
      return editAnswer(call, doc.path, edits, await host.edit(doc.path, edits), budget);
    }
    default:
      return refused(call, `There is no tool called "${call.name}".`);
  }
}

/** A whole number the model gave, or null. */
const whole = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.floor(n) : null;
};

/**
 * A document's text, or the stretch of its lines from `from` to `to`, as much as fits `budget`. Cut short, it says the line to go on
 * from, so a long document is read in turns rather than handed to a helper.
 */
export function readLines(call: ToolCall, path: string, text: string, fromArg: unknown, toArg: unknown, budget: number, shown = link(path)): ToolOutcome {
  const lines = text.split('\n');
  const total = lines.length;
  const from = whole(fromArg) ?? 1;
  if (from > total) return { content: `"${path}" has only ${total} lines.`, error: true, line: toolLine(call.name, shown, `past the end (${total} lines)`) };
  const first = Math.max(1, from);
  const to = Math.min(total, Math.max(first, whole(toArg) ?? total));
  let used = 0;
  let last = first - 1;
  for (let n = first; n <= to; n++) {
    const cost = estimateTokens(lines[n - 1]!) + 1;
    if (n > first && used + cost > budget) break;
    used += cost;
    last = n;
  }
  let body = lines.slice(first - 1, last).join('\n');
  // One line longer than the room (a note with no line breaks): cut within it.
  const within = used > budget;
  if (within) body = cutToTokens(body, budget).text;
  const ranged = first > 1 || last < total;
  const rest = last < to ? `Call ${call.name} again with from ${last + 1} to read on.` : '';
  const more = last < to || within ? `\n\n[Cut short to fit.${within ? ` The rest of line ${last} is left out.` : ''}${rest ? ` ${rest}` : ''}]` : '';
  const lineCount = (n: number) => `${n.toLocaleString('en-US')} line${n === 1 ? '' : 's'}`;
  return {
    content: `${path}${ranged ? ` (lines ${first}–${last} of ${total})` : ''}:\n\n${body}${more}`,
    line: toolLine(call.name, shown, ranged ? `lines ${first}–${last} of ${lineCount(total)}` : `${words(text)}${within ? ', cut short' : ''}`),
  };
}

/**
 * Every line that has an exact phrase, or matches a regular expression, in the documents `inScope` takes: notes and text files are
 * read, and for a phrase, formatted documents the search index finds it in too. Case is ignored.
 */
async function grep(call: ToolCall, host: ToolHost, budget: number, query: string, mode: 'phrase' | 'regex', inScope: (path: string) => boolean): Promise<ToolOutcome> {
  let re: RegExp;
  try {
    re = new RegExp(mode === 'regex' ? query : escapeRegex(query), 'iu');
  } catch (error) {
    return { content: `"${query}" is not a regular expression JavaScript can read (${error instanceof Error ? error.message : String(error)}). Fix it, or search with match "phrase".`, error: true, line: toolLine(call.name, query, 'not a regular expression') };
  }
  const scope = host.documents().filter((d) => inScope(d.path));
  const formatted = scope.filter((d) => !d.plain);
  let read = scope.filter((d) => d.plain);
  if (mode === 'phrase' && formatted.length) {
    const found = new Set((await host.search(query)).map((h) => h.path.toLowerCase()));
    read = [...read, ...formatted.filter((d) => found.has(d.path.toLowerCase()))];
  }
  const skipped = Math.max(0, read.length - MAX_SCANNED);
  const matches: string[] = [];
  let total = 0;
  let documents = 0;
  const scan = read.slice(0, MAX_SCANNED);
  // A few at a time: each is a read from storage.
  for (let at = 0; at < scan.length; at += 8) {
    const texts = await Promise.all(scan.slice(at, at + 8).map((d) => host.read(d.path).catch(() => null)));
    texts.forEach((text, k) => {
      if (text === null) return;
      const path = scan[at + k]!.path;
      let here = 0;
      text.split('\n').forEach((line, n) => {
        if (!re.test(line)) return;
        here++;
        if (matches.length < MAX_MATCHES) matches.push(`${path}:${n + 1}: ${brief(line, 200)}`);
      });
      total += here;
      if (here) documents++;
    });
  }
  const notes = [
    total > matches.length ? `Only the first ${matches.length} are shown: narrow it with folder or files.` : '',
    mode === 'regex' && formatted.length ? `${formatted.length} formatted documents (Word files and the like) were not searched: search them by words or phrase.` : '',
    skipped ? `${skipped} documents were not read: narrow it with folder or files.` : '',
  ].filter(Boolean);
  const what = mode === 'regex' ? `matches /${query}/` : `has "${query}"`;
  const content = total ? `${total} matching lines in ${documents} documents:\n${matches.join('\n')}${notes.length ? `\n\n${notes.join(' ')}` : ''}` : `No line ${what}.${notes.length ? ` ${notes.join(' ')}` : ''}`;
  return { content: cutToTokens(content, budget).text, line: toolLine(call.name, query, total ? `${total} lines in ${documents} documents` : 'nothing found') };
}

const EDIT_ANSWERS: Record<EditOutcome, string> = {
  done: 'Changed "{path}".',
  unchanged: 'The change was sent, but "{path}" does not show it. Read it again before trying once more.',
  missing: 'No document at "{path}".',
  notFound: 'That text is not in "{path}". Read it again and quote the passage exactly (for a formatted document, its plain text without Markdown marks).',
  many: 'That text is in "{path}" more than once. Quote more of the passage around it, so it is found only once.',
  closed: '"{path}" is a formatted document, which can only be changed while it is open beside the chat. Ask the person to open it, then try again.',
  repeats: 'Not changed: your replacement repeats text that is already in "{path}" just outside the passage you quoted, so it would be there twice. Quote the whole passage you are rewriting in find (all of a list, say), then try again.',
  overlap: 'Two of the passages overlap in "{path}". Quote each part of the document only once: make overlapping passages one.',
  multiline: 'A formatted document is changed one paragraph at a time: `find` must not run over a line break. Make one change per paragraph.',
};

const EDIT_LINES: Record<Exclude<EditOutcome, 'done'>, string> = {
  missing: 'not found',
  notFound: 'text not found',
  many: 'text found more than once',
  closed: 'not open',
  multiline: 'spans paragraphs',
  unchanged: 'did not take',
  repeats: 'would repeat text',
  overlap: 'passages overlap',
};

const NO_FIND = 'Quote the passage to change in find, exactly as it reads now.';

/**
 * The passages an edit_document call changes: `find` and `replace`, then each of `edits` (a model may give only `edits`); or why
 * they can't be taken, before anyone is asked.
 */
export function editsOf(call: ToolCall, path: string): Edit[] | ToolOutcome {
  const i = call.input;
  const more = Array.isArray(i.edits) ? i.edits : [];
  const pair = (v: unknown): Edit => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    return { find: str(o.find), replace: str(o.replace) };
  };
  const edits = [...(str(i.find) || !more.length ? [pair(i)] : []), ...more.map(pair)];
  if (edits.length > MAX_EDITS) return refused(call, `At most ${MAX_EDITS} passages can be changed in one call. Make the rest in another.`);
  const several = edits.length > 1;
  for (const [k, edit] of edits.entries()) {
    const which = several ? `Passage ${k + 1} of ${edits.length}: ` : '';
    if (!edit.find) return refused(call, which + NO_FIND);
    const same = nothingToChange(call, path, edit.find, edit.replace);
    if (same) return { ...same, content: which + same.content };
  }
  return edits;
}

/** What the model is told of an edit: done, with how each passage now reads (so it can quote it next without reading again), or why not. */
function editAnswer(call: ToolCall, path: string, edits: readonly Edit[], { outcome, at, made }: EditResult, budget: number): ToolOutcome {
  const several = edits.length > 1;
  if (outcome === 'done') {
    const each = Math.max(1, Math.floor(budget / edits.length));
    const reads = (edit: Edit) => (edit.replace.trim() ? cutToTokens(edit.replace, each).text : '(deleted)');
    const after = several
      ? ` ${edits.length} passages.\n\nThey now read:\n\n${edits.map((edit, k) => `${k + 1}. ${reads(edit)}`).join('\n\n')}`
      : edits[0]!.replace.trim()
        ? `\n\nThat passage now reads:\n\n${reads(edits[0]!)}`
        : ' The passage is deleted.';
    return { content: EDIT_ANSWERS.done.replace('{path}', path) + after, error: false, line: toolLine(call.name, link(path), several ? `changed ${edits.length} passages` : 'changed') };
  }
  const which = several && at !== undefined ? `Passage ${at + 1} of ${edits.length}: ` : '';
  const kept = !several ? '' : made ? ` ${made} of the ${edits.length} passages were changed before this one; read the document again to see how it is now.` : ' None of the passages was changed.';
  return { content: which + EDIT_ANSWERS[outcome].replace('{path}', path) + kept, error: true, line: toolLine(call.name, link(path), EDIT_LINES[outcome] + (which ? ` (passage ${at! + 1})` : '')) };
}

/** An edit to the same text would change nothing, yet say it had: refused (a small model does this when it has lost track). */
export function nothingToChange(call: ToolCall, path: string, before: string, replace: string): ToolOutcome | null {
  if (before.trim() !== replace.trim()) return null;
  return { content: 'The new text is the same as the passage, so nothing would change. Read the document to see how it is now; then name the passage as it is and write it as it should be.', error: true, line: toolLine(call.name, link(path), 'nothing to change') };
}

const topFolders = (folders: readonly string[]): string[] => folders.filter((f) => !f.includes('/')).slice(0, 30);

/** A new note's path, as Markdown: cleaned, with `.md` added when it has no such ending. */
export function notePath(path: string): string {
  const p = clean(path);
  if (!p || /(^|\/)\.\.?(\/|$)/.test(p)) return '';
  return /\.(md|markdown)$/i.test(p) ? p : `${p}.md`;
}

// --- Asking the person ---------------------------------------------------------------------------------------------------------

/** What a change would do, as the card that asks the person shows it; or why it can't be made (sent back without asking). */
export type ChangePreview =
  | { kind: 'create'; path: string; text: string }
  | { kind: 'edit'; path: string; edits: Edit[] }
  /** `linkedFrom`: the documents whose links to it (or to what is in it) are written again; null when that can't be known here. */
  | { kind: 'move'; path: string; to: string; folder: boolean; linkedFrom: string[] | null }
  /** `count`: the documents in a folder; `linkedFrom`: the documents whose links to it will name nothing. */
  | { kind: 'delete'; path: string; folder: boolean; count: number; linkedFrom: string[] | null }
  /** `saveTo`: the folder or path in the vault to save it at, as the model gave it (cleaned); null to read it. */
  | { kind: 'fetch'; url: string; saveTo: string | null }
  | { error: ToolOutcome };

/** The document or folder a path names: a folder exactly (case aside), else a document as `findDocument` finds it. */
function placeOf(host: Pick<ToolHost, 'documents' | 'folders'>, path: string): { path: string; folder: boolean } | null {
  const want = clean(path).toLowerCase();
  const folder = want ? host.folders().find((f) => f.toLowerCase() === want) : undefined;
  if (folder) return { path: folder, folder: true };
  const doc = findDocument(host.documents(), path);
  return doc ? { path: doc.path, folder: false } : null;
}

/**
 * Where `move_note` puts something: `to` as given, or inside it keeping the name when it ends in "/" or is a folder already; a
 * document named without an extension keeps its own.
 */
export function moveTarget(from: { path: string; folder: boolean }, to: string, folders: readonly string[]): string {
  const raw = to.trim().replace(/\\/g, '/');
  const into = raw.endsWith('/') || (!!clean(raw) && clean(raw).toLowerCase() !== from.path.toLowerCase() && folders.some((f) => f.toLowerCase() === clean(raw).toLowerCase()));
  const target = clean(raw);
  if (into) return target ? `${target}/${nameOf(from.path)}` : nameOf(from.path);
  const ext = /\.[^./]+$/.exec(nameOf(from.path))?.[0];
  return !from.folder && ext && !/\.[^./]+$/.test(nameOf(target)) ? `${target}${ext}` : target;
}

/** The documents that link to `path` (a document, or every document in a folder), from outside it. Null when links aren't known here. */
async function linkedFrom(host: Pick<ToolHost, 'documents' | 'links'>, place: { path: string; folder: boolean }): Promise<string[] | null> {
  const all = host.links ? await host.links() : null;
  if (!all) return null;
  const documents = host.documents();
  const targets = place.folder ? documents.filter((d) => under(d.path, place.path)) : documents.filter((d) => d.path === place.path);
  const tests = targets.map((d) => linksTo(documents, d));
  const own = new Set(targets.map((d) => d.path.toLowerCase()));
  return [...all]
    .filter(([path, titles]) => !own.has(path.toLowerCase()) && titles.some((title) => tests.some((test) => test(title))))
    .map(([path]) => path)
    .sort((x, y) => x.localeCompare(y));
}

/** What a change would do, to show the person before it is made; or why it can't be made, to tell the model. */
export async function previewChange(call: ToolCall, host: Pick<ToolHost, 'documents' | 'folders' | 'links' | 'move' | 'trash' | 'save'>): Promise<ChangePreview> {
  if (call.bad) return { error: refused(call, 'The arguments were not valid JSON. Call the tool again with JSON arguments.') };
  const i = call.input;
  if (call.name === 'web_fetch') {
    const url = webAddress(str(i.url));
    if (!url) return { error: refused(call, 'Give the whole web address, starting with https://.') };
    const raw = str(i.save_to).trim();
    if (!raw) return { kind: 'fetch', url, saveTo: null };
    if (!host.save) return { error: refused(call, 'Files can\'t be saved in the vault here. Fetch it without save_to to read it.') };
    const saveTo = clean(raw) + (/\/\s*$/.test(raw) ? '/' : '');
    if (!saveTo || saveTo === '/' || /(^|\/)\.\.?(\/|$)/.test(saveTo)) return { error: refused(call, 'Give save_to as a folder in the vault ending in "/", such as "Research/", or a path, such as "Research/Page.md".') };
    return { kind: 'fetch', url, saveTo };
  }
  if (call.name === 'create_note') {
    const path = notePath(str(i.path));
    if (!path) return { error: refused(call, 'Give the note a path, such as "Notes/Ideas.md".') };
    if (findDocument(host.documents(), path)?.path.toLowerCase() === path.toLowerCase()) return { error: { content: `A document is already at "${path}". Change it with edit_document, or pick another path.`, error: true, line: toolLine(call.name, path, 'already there') } };
    return { kind: 'create', path, text: str(i.content) };
  }
  if (call.name === 'move_note' || call.name === 'delete_note') {
    if (!(call.name === 'move_note' ? host.move : host.trash)) return { error: refused(call, 'Documents can\'t be moved or deleted here.') };
    const place = placeOf(host, str(i.path));
    if (!place) return { error: { content: `${notFound(host.documents(), str(i.path))} (A folder is named by its path, such as "Work/Plans".)`, error: true, line: toolLine(call.name, str(i.path), 'not found') } };
    if (call.name === 'delete_note') {
      const count = place.folder ? host.documents().filter((d) => under(d.path, place.path)).length : 1;
      return { kind: 'delete', path: place.path, folder: place.folder, count, linkedFrom: await linkedFrom(host, place) };
    }
    if (!str(i.to).trim()) return { error: refused(call, 'Give the new path in to, such as "Archive/Q3.md", or a folder ending in "/".') };
    const to = moveTarget(place, str(i.to), host.folders());
    const fail = (content: string, outcome: string): ChangePreview => ({ error: { content, error: true, line: toolLine(call.name, link(place.path), outcome) } });
    if (!to || !/[^/]/.test(nameOf(to))) return fail('That new path has no name in it.', 'no name');
    if (to === place.path) return fail(`"${place.path}" is already there, with that name.`, 'already there');
    if (place.folder && under(to, place.path)) return fail(`A folder can't go inside itself: "${to}" is in "${place.path}".`, 'inside itself');
    const taken = to.toLowerCase() !== place.path.toLowerCase() && (host.folders().some((f) => f.toLowerCase() === to.toLowerCase()) || host.documents().some((d) => d.path.toLowerCase() === to.toLowerCase()));
    if (taken) return fail(`Something is already at "${to}". Pick another name or place.`, 'already taken');
    return { kind: 'move', path: place.path, to, folder: place.folder, linkedFrom: await linkedFrom(host, place) };
  }
  const doc = findDocument(host.documents(), str(i.path));
  if (!doc) return { error: { content: notFound(host.documents(), str(i.path)), error: true, line: toolLine(call.name, str(i.path), 'not found') } };
  const edits = editsOf(call, doc.path);
  if (!Array.isArray(edits)) return { error: edits };
  return { kind: 'edit', path: doc.path, edits };
}

/** A step's changes, previewed before any is made: each by its call's id, and the ids of those to ask the person about, in order. */
export interface StepChanges {
  previews: Map<string, ChangePreview>;
  ask: string[];
}

/**
 * Previews the changes among a step's calls (the model may ask for several in one step), so the person is asked about them together:
 * one card for all of them, all or nothing. `asks` says whether a change of that tool needs asking. A change that can't be made
 * (its preview is an error) is never asked about; it goes back to the model as it is.
 */
export async function previewStep(calls: readonly ToolCall[], host: Pick<ToolHost, 'documents' | 'folders' | 'links' | 'move' | 'trash' | 'save'>, asks: (preview: Exclude<ChangePreview, { error: ToolOutcome }>) => boolean): Promise<StepChanges> {
  const previews = new Map<string, ChangePreview>();
  const ask: string[] = [];
  for (const call of calls) {
    if (!mayAsk(call.name)) continue;
    const preview = await previewChange(call, host);
    previews.set(call.id, preview);
    if (!('error' in preview) && asks(preview)) ask.push(call.id);
  }
  return { previews, ask };
}

/**
 * Makes a move or delete the person allowed (`preview`, from `previewChange`), and says what came of it. Links to what moved are
 * written again by the app, in the background.
 */
export async function placeChange(call: ToolCall, host: ToolHost, preview: Extract<ChangePreview, { kind: 'move' | 'delete' }>): Promise<ToolOutcome> {
  const outcome = preview.kind === 'move' ? await host.move!(preview.path, preview.to) : await host.trash!(preview.path);
  const what = preview.folder ? 'folder' : 'document';
  if (outcome !== 'done') {
    const why: Record<Exclude<PlaceOutcome, 'done'>, [string, string]> = {
      missing: [`"${preview.path}" is not there any more.`, 'not found'],
      vault: [`"${preview.path}" is kept only in the vault folder (audio or video too big for the account): the person ${preview.kind === 'move' ? 'moves' : 'deletes'} it in their file manager.`, 'in the vault folder only'],
      encrypted: [`That would move "${preview.path}" into or out of an encrypted folder, which only the person can do: ask them to drag it there in the Files sidebar.`, 'encrypted folder'],
    };
    const [content, line] = why[outcome];
    return { content, error: true, line: toolLine(call.name, link(preview.path), line) };
  }
  const links = preview.linkedFrom?.length ? ` The links to it in ${preview.linkedFrom.length} other document${preview.linkedFrom.length === 1 ? '' : 's'} are being changed to follow it.` : '';
  if (preview.kind === 'move') {
    const renamed = preview.path.slice(0, preview.path.lastIndexOf('/') + 1) === preview.to.slice(0, preview.to.lastIndexOf('/') + 1);
    return { content: `${renamed ? 'Renamed' : 'Moved'} the ${what} "${preview.path}": it is now "${preview.to}".${links}`, line: toolLine(call.name, link(preview.path), `${renamed ? 'renamed' : 'moved'} to ${link(preview.to)}`) };
  }
  const left = preview.linkedFrom?.length ? ` Links to it in ${preview.linkedFrom.length} document${preview.linkedFrom.length === 1 ? '' : 's'} now name nothing.` : '';
  return { content: `Sent the ${what} "${preview.path}" to Trash, where the person can restore it.${left}`, line: toolLine(call.name, link(preview.path), 'sent to Trash') };
}

/** The name the model gave the chat, as a file's title: on one line, without ".md". */
export function chatTitle(call: ToolCall): string {
  return str(call.input.name).replace(/\s+/g, ' ').trim().replace(/\.md$/i, '').trim();
}

/** What goes back to the model, and into the file, when the person says no to a change. */
export function declined(call: ToolCall): ToolOutcome {
  return { content: 'The person declined this change. Do not make it again unless they ask; ask what they would like instead.', line: toolLine(call.name, detailOf(call), 'declined') };
}

// --- Reading a chat ------------------------------------------------------------------------------------------------------------

/** A chat as `read_chat` reads it: its name, its turns, and whether it is the chat the model is in. */
export interface ChatToRead {
  name: string;
  turns: readonly { role: 'user' | 'assistant' | 'summary'; speaker: string; text: string }[];
  /** The chat the model is in: its turns before the latest summary were sent only as notes. */
  here: boolean;
}

const chatStem = (name: string): string =>
  name
    .trim()
    .replace(/^\[\[|\]\]$/g, '')
    .replace(/\|.*$/, '')
    .replace(/\.md$/i, '')
    .trim()
    .toLowerCase();

/** The chat a name the model wrote means: by its name exactly, or the only one whose name has it in. */
export function findChat<T extends { name: string }>(chats: readonly T[], name: string): T | null {
  const want = chatStem(name);
  if (!want) return null;
  const exact = chats.filter((c) => chatStem(c.name) === want);
  if (exact.length) return exact[0];
  const within = chats.filter((c) => chatStem(c.name).includes(want));
  return within.length === 1 ? within[0] : null;
}

/** What goes back when a chat isn't found: the newest chats' names, to pick from. */
export function chatNotFound(chats: readonly { name: string; updated: number }[], name: string): ToolOutcome {
  const newest = [...chats]
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 8)
    .map((c) => `"${c.name.replace(/\.md$/i, '')}"`);
  return { content: `No chat is named "${name}".${newest.length ? ` The newest chats: ${newest.join(', ')}.` : ''}`, error: true, line: toolLine('read_chat', name, 'not found') };
}

/**
 * `read_chat`: a stretch of a chat's messages (the person's and the model's, numbered from 1; notes on earlier messages are not
 * numbered), word for word without the tool lines, as many as fit `budget` tokens, saying where to go on when they don't all fit.
 * Without a stretch: for the chat the model is in, its messages before the latest notes (the ones it was sent only as notes); for
 * another chat, all of it.
 */
export function readChat(chat: ChatToRead, input: { from?: unknown; to?: unknown }, budget: number): ToolOutcome {
  const name = chat.name.replace(/\.md$/i, '');
  const detail = link(chat.name);
  const numbered: { n: number; speaker: string; text: string }[] = [];
  let summarised = 0;
  chat.turns.forEach((turn) => {
    if (turn.role === 'summary') summarised = numbered.length;
    else numbered.push({ n: numbered.length + 1, speaker: turn.speaker || (turn.role === 'user' ? 'Person' : 'Assistant'), text: turn.role === 'assistant' ? withoutToolLines(turn.text) : turn.text });
  });
  const total = numbered.length;
  if (!total) return { content: `"${name}" has no messages yet.`, line: toolLine('read_chat', detail, 'no messages') };
  const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : null);
  const asked = { from: whole(input.from), to: whole(input.to) };
  const fallbackTo = chat.here && summarised && asked.from === null ? summarised : total;
  const from = Math.max(1, Math.min(total, asked.from ?? 1));
  // A last message before the first (qwen3:4b sends `to: 0` for "to the end") is no last message.
  const to = Math.min(total, asked.to !== null && asked.to >= from ? asked.to : Math.max(from, fallbackTo));
  const about = chat.here && summarised ? ` Messages 1–${summarised} were sent to you only as notes; the rest you have as they are.` : '';
  const head = `Chat "${name}": ${total} messages.${about}`;
  // As many whole messages as fit; the first always comes, cut if it must be.
  const parts: string[] = [];
  let used = estimateTokens(head) + 40;
  let last = from - 1;
  for (const turn of numbered.slice(from - 1, to)) {
    const part = `### ${turn.n}. ${turn.speaker}\n\n${turn.text.trim()}`;
    const cost = estimateTokens(part);
    if (parts.length && used + cost > budget) break;
    const { text, cut } = cutToTokens(part, Math.max(200, budget - used));
    parts.push(cut ? `${text}\n\n[The rest of this message is left out: it is too long.]` : text);
    used += cost;
    last = turn.n;
  }
  const rest = last < to ? `\n\n[Messages ${last + 1}–${to} are left out: they did not fit. Call read_chat again with from ${last + 1}.]` : '';
  const range = from === last ? `message ${from}` : `messages ${from}–${last}`;
  return { content: `${head}\n\n${parts.join('\n\n')}${rest}`, line: toolLine('read_chat', detail, `${range} of ${total}`) };
}

/** The line of a helper's work, and what goes back to the model. */
export function delegated(task: string, answer: string, budget: number): ToolOutcome {
  return { content: cutToTokens(answer, budget).text || '(The helper found nothing.)', line: toolLine('delegate', task, words(answer)) };
}

// --- In the chat's file --------------------------------------------------------------------------------------------------------

/** A reply as the panel shows it: its text, with each tool line taken out to be drawn as a step. */
export type ReplyPiece = { kind: 'text'; text: string } | { kind: 'tool'; name: string; detail: string; outcome: string };

const TOOL_LINE = /^> \[!tool\] ([\w-]+): (.*?)(?: → (.*))?$/;
/** A line that starts like a tool line (once the model's text is complete, or a line of it is). */
const LOOKS_LIKE_TOOL = /^(\s*>\s*)\[!tool\]/gim;

/**
 * The model's own text, made safe to keep in a reply: a line it wrote that looks like a tool line (copying the ones in earlier
 * replies) is escaped, so it stays text, as written, and is never shown as a step that did not happen.
 */
export const modelProse = (text: string): string => text.replace(LOOKS_LIKE_TOOL, '$1\\[!tool]');

/** The argument a tool line's detail stands for, by tool. */
const DETAIL_ARGUMENT: Record<string, string> = { search_vault: 'query', find_files: 'name', delegate: 'task', rename_chat: 'name', read_chat: 'chat', web_fetch: 'url' };

/**
 * An earlier reply as the model is sent it, when it has tools: its text, and each tool line as the call it was and what it gave, as
 * the steps within a reply are sent. A model shown only text (or the lines as text) learns from its own replies to say a change is
 * made without making it; shown the calls, it calls again. `turn` keeps the calls' ids apart from other replies'.
 */
export function replyMessages(text: string, turn: number): WireMessage[] {
  const out: WireMessage[] = [];
  let prose = '';
  let calls: ToolCall[] = [];
  let results: { id: string; content: string }[] = [];
  const flush = () => {
    if (!calls.length) return;
    out.push({ role: 'assistant', content: prose, calls }, { role: 'tool', results });
    prose = '';
    calls = [];
    results = [];
  };
  for (const piece of replyPieces(text)) {
    if (piece.kind === 'text') {
      flush();
      prose = prose ? `${prose}\n\n${piece.text}` : piece.text;
      continue;
    }
    const id = `h${turn}_${out.length + calls.length}`;
    const value = piece.detail.replace(/^\[\[(.*)\]\]$/, '$1');
    calls.push({ id, name: piece.name, input: { [DETAIL_ARGUMENT[piece.name] ?? 'path']: value } });
    results.push({ id, content: piece.outcome || 'done' });
  }
  flush();
  if (prose) out.push({ role: 'assistant', content: prose });
  return out;
}

/**
 * An earlier reply as a model without tools is sent it: without its tool lines, which only record what was done. A model shown them copies
 * them as text instead of calling the tool.
 */
export function withoutToolLines(text: string): string {
  return replyPieces(text)
    .flatMap((p) => (p.kind === 'text' ? [p.text] : []))
    .join('\n\n');
}

export function replyPieces(text: string): ReplyPiece[] {
  const pieces: ReplyPiece[] = [];
  let prose: string[] = [];
  const flush = () => {
    const t = prose.join('\n').trim();
    if (t) pieces.push({ kind: 'text', text: t });
    prose = [];
  };
  for (const line of text.split('\n')) {
    const m = TOOL_LINE.exec(line);
    if (!m) {
      prose.push(line);
      continue;
    }
    flush();
    pieces.push({ kind: 'tool', name: m[1], detail: m[2], outcome: m[3] ?? '' });
  }
  flush();
  return pieces;
}

// --- The web --------------------------------------------------------------------------------------------------------------------

/** A web address the model gave, made whole (`https://` added to a bare "example.com/page"); null when it isn't one. */
export function webAddress(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(text) ? `https://${text}` : '';
  try {
    const url = new URL(withScheme);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** An address as it is compared: without its fragment, and a bare site the same with or without its trailing slash. */
function sameAddress(href: string): string {
  const url = new URL(href);
  url.hash = '';
  return url.href.replace(/\/$/, '');
}

/**
 * Whether the person gave this address in the chat (typed or pasted it in one of their messages), so it is fetched without asking.
 * One the model found in a page or a note, or made up, is asked about: the address itself can carry text out of the vault.
 */
export function personGave(url: string, messages: readonly string[]): boolean {
  const want = sameAddress(url);
  for (const text of messages) {
    for (const found of text.match(/\bhttps?:\/\/[^\s<>"'`]+/gi) ?? []) {
      const trimmed = found.replace(/[.,;:!?)\]}>]+$/, '');
      try {
        if (sameAddress(trimmed) === want) return true;
      } catch {
        // not an address
      }
    }
  }
  return false;
}

const FILE_EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
  'text/markdown': 'md',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/epub+zip': 'epub',
};

/** A file name made safe for the vault: no slashes or characters file systems refuse, not too long. */
const safeName = (name: string): string =>
  name
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .trim();

/**
 * Where a fetched page or file is saved: `saveTo` itself when it names a file, else in that folder under the page's title (a web
 * page, saved as Markdown) or the address's last part. Never over a document already there: " 2", " 3"... is added.
 */
export function savePath(saveTo: string, page: Pick<FetchedPage, 'url' | 'contentType'>, read: PageText | null, documents: readonly VaultDocument[], folders: readonly string[]): string {
  const markdown = !!read?.html;
  const url = new URL(page.url);
  const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
  const ext = markdown ? 'md' : (FILE_EXTENSIONS[mediaType(page.contentType)] ?? /\.([a-z0-9]{1,5})$/i.exec(last)?.[1]?.toLowerCase() ?? 'bin');
  const asFolder = saveTo.endsWith('/') || folders.some((f) => f.toLowerCase() === saveTo.toLowerCase());
  const folder = asFolder ? saveTo.replace(/\/$/, '') : saveTo.includes('/') ? saveTo.slice(0, saveTo.lastIndexOf('/')) : '';
  let name = asFolder ? safeName(markdown ? read!.title || last.replace(/\.[^.]+$/, '') || url.hostname : last || url.hostname) || url.hostname : safeName(nameOf(saveTo));
  const own = markdown ? /\.(md|markdown)$/i : ext === 'jpg' ? /\.jpe?g$/i : new RegExp(`\\.${ext}$`, 'i');
  if (!own.test(name)) name = `${name.replace(/\.html?$/i, '')}.${ext}`;
  const taken = new Set(documents.map((d) => d.path.toLowerCase()));
  const at = (n: number) => `${folder ? `${folder}/` : ''}${n > 1 ? name.replace(/(\.[^.]+)$/, ` ${n}$1`) : name}`;
  let n = 1;
  while (taken.has(at(n).toLowerCase())) n++;
  return at(n);
}

/**
 * What a web_fetch tells the model, once the page came (`read`: it as text, or null for a file that isn't): its reading matter, a
 * stretch at a time; or where it was saved (a page as a Markdown note that says where it came from).
 */
export async function webAnswer(call: ToolCall, preview: { url: string; saveTo: string | null }, page: FetchedPage, read: PageText | null, host: Pick<ToolHost, 'documents' | 'folders' | 'save'>, budget: number, today = new Date()): Promise<ToolOutcome> {
  const shown = preview.url;
  if (page.status >= 400) return { content: `The site answered ${page.url} with an error (HTTP ${page.status}). Say so; don't guess what the page says.`, error: true, line: toolLine(call.name, shown, `HTTP ${page.status}`) };
  const cut = page.truncated ? ' It was cut off at 20 MB.' : '';
  if (preview.saveTo !== null && host.save) {
    const path = savePath(preview.saveTo, page, read, host.documents(), host.folders());
    const source = `> Source: <${page.url}>, fetched ${today.toISOString().slice(0, 10)}`;
    const bytes = read?.html ? new TextEncoder().encode(`${source}\n\n${/^#\s/.test(read.text) || !read.title ? '' : `# ${read.title}\n\n`}${read.text}\n`) : page.bytes;
    await host.save(path, bytes);
    return { content: `Saved it as "${path}".${cut} Read it with read_document.`, line: toolLine(call.name, shown, `saved as ${link(path)}`) };
  }
  if (!read) return { content: `${page.url} is a file (${mediaType(page.contentType) || 'of no stated type'}), not a page to read. Save it in the vault with save_to, then read it with read_document.`, error: true, line: toolLine(call.name, shown, 'a file, not a page') };
  if (!read.text.trim()) return { content: `${page.url} has no text to read: it may be drawn by scripts, which aren't run.`, error: true, line: toolLine(call.name, shown, 'no text') };
  const head = read.title ? `${read.title} — ${page.url}` : page.url;
  const outcome = readLines(call, head, read.text, call.input.from, undefined, budget, shown);
  return { ...outcome, content: outcome.content + cut };
}
