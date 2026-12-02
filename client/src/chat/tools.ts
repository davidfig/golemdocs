// What the chat's model may do in the vault (docs/ai-chat.md, Tools): read a document, search, list a folder, and, once the person
// allows each one, make a note or change a document; and hand a reading task to a helper with a context of its own. The tools run
// in the page, through what the app already does (the search index, Find & Replace, the vault's own saving), never a second way.
// Pure: the app is reached through a ToolHost, so all of this is tested without a browser.

import type { ToolCall, ToolSpec, WireMessage } from './providers.ts';
import { cutToTokens, estimateTokens } from './context.ts';
import { frontMatterOf } from './conversation.ts';

/** A document in the vault, by its path (its folders and name: `Work/Plans/Q3.md`). */
export interface VaultDocument {
  path: string;
  updated: number;
}

/** How an edit went: made, or why not. */
export type EditOutcome = 'done' | 'missing' | 'notFound' | 'many' | 'closed' | 'multiline' | 'unchanged' | 'repeats';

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
  /** Replaces the passage `find` (found once) with `replace` in a document. */
  edit(path: string, find: string, replace: string): Promise<EditOutcome>;
}

/** The most tool steps in one reply; after that the model is asked to answer with what it has. */
export const MAX_STEPS = 8;
/** The most entries a folder listing or a search gives. */
const MAX_LISTED = 200;
const MAX_HITS = 12;

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

const object = (properties: Record<string, unknown>, required: string[]): Record<string, unknown> => ({ type: 'object', properties, required, additionalProperties: false });

const READ_TOOLS: ToolSpec[] = [
  {
    name: 'list_folder',
    description: "Lists what is in a folder of the person's vault: its folders, and its documents with the date each was last changed. Use an empty path for the top of the vault.",
    parameters: object({ path: { type: 'string', description: 'The folder\'s path from the top of the vault, such as "Work/Plans"; empty for the top.' } }, ['path']),
  },
  {
    name: 'read_document',
    description: "Reads a document in the person's vault, as Markdown (or text). Long documents are cut short.",
    parameters: object({ path: { type: 'string', description: 'The document\'s path in the vault, such as "Work/Plans/Q3.md".' } }, ['path']),
  },
  {
    name: 'search_vault',
    description: "Searches every document in the person's vault for words (all must be in a document; #tags work too). Gives the best matches: each one's path and the text around the match.",
    parameters: object({ query: { type: 'string', description: 'The words to look for.' } }, ['query']),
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
      'Changes a document: replaces one passage with new text. The person is asked first and may say no. ' +
      'Quote the passage in `find` exactly as it reads now, enough of it to be found only once, and include every line you are rewriting, such as all of a list you reorder. ' +
      'A plain text or Markdown file can be changed anywhere; a formatted document (Word and the like) only while it is open beside the chat. `replace` is Markdown, so bold, lists and headings come through.',
    parameters: object(
      {
        path: { type: 'string', description: "The document's path in the vault." },
        find: { type: 'string', description: 'The exact passage to replace, as it reads now.' },
        replace: { type: 'string', description: 'The text to put in its place, as Markdown (empty to delete it).' },
      },
      ['path', 'find', 'replace'],
    ),
  },
];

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
export const CHAT_TOOLS: readonly ToolSpec[] = [...READ_TOOLS, READ_CHAT, ...CHANGE_TOOLS, DELEGATE, RENAME_CHAT];
/** A helper's tools: reading only. */
export const HELPER_TOOLS: readonly ToolSpec[] = READ_TOOLS;

/** Whether a tool changes something, so the person is asked before it runs. */
export const changes = (name: string): boolean => CHANGE_TOOLS.some((t) => t.name === name);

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
  return {
    documents: () => host.documents(),
    folders: () => host.folders(),
    read: (path) => host.read(path),
    search: async (query) => projectFirst(await host.search(query), folder),
    create: (path, text) => host.create(path, text),
    edit: (path, find, replace) => host.edit(path, find, replace),
  };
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
  return str(i.path ?? i.query ?? i.task ?? i.name);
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
      if (folder && !folders.some((f) => f.toLowerCase() === folder.toLowerCase())) return { content: `No folder at "${folder}". Folders at the top: ${topFolders(folders).join(', ') || 'none'}.`, error: true, line: toolLine(call.name, folder || '(top)', 'not found') };
      const prefix = folder ? `${folder.toLowerCase()}/` : '';
      const inside = (path: string) => path.toLowerCase().startsWith(prefix) && !path.slice(prefix.length).includes('/');
      const subfolders = folders.filter(inside).sort((a, b) => a.localeCompare(b));
      const docs = host
        .documents()
        .filter((d) => inside(d.path))
        .sort((a, b) => a.path.localeCompare(b.path));
      const lines = [...subfolders.map((f) => `- ${nameOf(f)}/`), ...docs.map((d) => `- ${nameOf(d.path)}${d.updated ? ` (changed ${date(d.updated)})` : ''}`)];
      const shown = lines.slice(0, MAX_LISTED);
      const more = lines.length - shown.length;
      const content = lines.length ? `${folder || 'The top of the vault'}:\n${shown.join('\n')}${more > 0 ? `\n…and ${more} more.` : ''}` : `${folder || 'The vault'} is empty.`;
      return { content: cutToTokens(content, budget).text, line: toolLine(call.name, folder || '(top)', `${subfolders.length} folders, ${docs.length} documents`) };
    }
    case 'read_document': {
      const doc = findDocument(host.documents(), str(i.path));
      if (!doc) return { content: notFound(host.documents(), str(i.path)), error: true, line: toolLine(call.name, str(i.path), 'not found') };
      const text = await host.read(doc.path);
      if (text === null) return { content: `"${doc.path}" has no text to read (a picture, audio or a workbook, say).`, error: true, line: toolLine(call.name, link(doc.path), 'no text') };
      const { text: shown, cut } = cutToTokens(text, budget);
      return { content: `${doc.path}:\n\n${shown}${cut ? '\n\n[The rest is left out: it is too long. Ask a helper (delegate) to read it all.]' : ''}`, line: toolLine(call.name, link(doc.path), `${words(text)}${cut ? ', cut short' : ''}`) };
    }
    case 'search_vault': {
      const query = str(i.query).trim();
      if (!query) return refused(call, 'Give words to look for.');
      const hits = (await host.search(query)).slice(0, MAX_HITS);
      const content = hits.length ? hits.map((h) => `- ${h.path}${h.text ? `: ${brief(h.text, 240)}` : ''}`).join('\n') : `Nothing in the vault matches "${query}".`;
      return { content: cutToTokens(content, budget).text, line: toolLine(call.name, query, hits.length ? `${hits.length} found: ${hits.slice(0, 3).map((h) => link(h.path)).join(', ')}` : 'nothing found') };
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
      const find = str(i.find);
      if (!find) return refused(call, NO_FIND);
      const replace = str(i.replace);
      const outcome = await host.edit(doc.path, find, replace);
      // Said back as it now reads, so the model knows the change is made and can quote it for the next one without reading again.
      const after = outcome !== 'done' ? '' : replace.trim() ? `\n\nThat passage now reads:\n\n${cutToTokens(replace, budget).text}` : ' The passage is deleted.';
      return { content: EDIT_ANSWERS[outcome].replace('{path}', doc.path) + after, error: outcome !== 'done', line: toolLine(call.name, link(doc.path), outcome === 'done' ? 'changed' : EDIT_LINES[outcome]) };
    }
    default:
      return refused(call, `There is no tool called "${call.name}".`);
  }
}

const EDIT_ANSWERS: Record<EditOutcome, string> = {
  done: 'Changed "{path}".',
  unchanged: 'The change was sent, but "{path}" does not show it. Read it again before trying once more.',
  missing: 'No document at "{path}".',
  notFound: 'That text is not in "{path}". Read it again and quote the passage exactly (for a formatted document, its plain text without Markdown marks).',
  many: 'That text is in "{path}" more than once. Quote more of the passage around it, so it is found only once.',
  closed: '"{path}" is a formatted document, which can only be changed while it is open beside the chat. Ask the person to open it, then try again.',
  repeats: 'Not changed: your replacement repeats text that is already in "{path}" just outside the passage you quoted, so it would be there twice. Quote the whole passage you are rewriting in find (all of a list, say), then try again.',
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
};

const NO_FIND = 'Quote the passage to change in find, exactly as it reads now.';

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
  | { kind: 'edit'; path: string; find: string; replace: string }
  | { error: ToolOutcome };

export function previewChange(call: ToolCall, host: Pick<ToolHost, 'documents'>): ChangePreview {
  if (call.bad) return { error: refused(call, 'The arguments were not valid JSON. Call the tool again with JSON arguments.') };
  const i = call.input;
  if (call.name === 'create_note') {
    const path = notePath(str(i.path));
    if (!path) return { error: refused(call, 'Give the note a path, such as "Notes/Ideas.md".') };
    if (findDocument(host.documents(), path)?.path.toLowerCase() === path.toLowerCase()) return { error: { content: `A document is already at "${path}". Change it with edit_document, or pick another path.`, error: true, line: toolLine(call.name, path, 'already there') } };
    return { kind: 'create', path, text: str(i.content) };
  }
  const doc = findDocument(host.documents(), str(i.path));
  if (!doc) return { error: { content: notFound(host.documents(), str(i.path)), error: true, line: toolLine(call.name, str(i.path), 'not found') } };
  const find = str(i.find);
  if (!find) return { error: refused(call, NO_FIND) };
  const replace = str(i.replace);
  const same = nothingToChange(call, doc.path, find, replace);
  if (same) return { error: same };
  return { kind: 'edit', path: doc.path, find, replace };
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
const DETAIL_ARGUMENT: Record<string, string> = { search_vault: 'query', delegate: 'task', rename_chat: 'name', read_chat: 'chat' };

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
