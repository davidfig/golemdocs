// What the chat's model may do in the vault (docs/ai-chat.md, Tools): read a document, search, list a folder, and, once the person
// allows each one, make a note or change a document; and hand a reading task to a helper with a context of its own. The tools run
// in the page, through what the app already does (the search index, Find & Replace, the vault's own saving), never a second way.
// Pure: the app is reached through a ToolHost, so all of this is tested without a browser.

import type { ToolCall, ToolSpec, WireMessage } from './providers.ts';
import { cutToTokens } from './context.ts';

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

/** The tools a chat's model is offered: reading, changing (each asked for), handing work to a helper, and naming the chat. */
export const CHAT_TOOLS: readonly ToolSpec[] = [...READ_TOOLS, ...CHANGE_TOOLS, DELEGATE, RENAME_CHAT];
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
        'Refer to documents by their path.';
}

/** The system prompt that brings in a project's instructions (its `Project.md`). */
export function projectSystem(project: { name: string; folder: string; instructions: string }, budget: number): string {
  const { text, cut } = cutToTokens(project.instructions.trim(), budget);
  return `This chat belongs to the project "${project.name}" (the folder "${project.folder}"). Its instructions, from its Project.md:\n\n<project>\n${text}${cut ? '\n[The rest is left out: it is too long.]' : ''}\n</project>`;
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
const DETAIL_ARGUMENT: Record<string, string> = { search_vault: 'query', delegate: 'task', rename_chat: 'title' };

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
