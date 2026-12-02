// What the AI chat is given of the app (docs/ai-chat.md): its conversations kept as vault files, the document open beside it, and
// the vault its tools reach. The app hands in its library and "the open document" (`ChatDocument`); everything the chat does with
// them is here, so the app only wires it up. Small and always loaded (the panel's own code is a lazy chunk, `entry.ts`).

import { isPlainText } from '@golemdocs/docx';
import { folderOf, folderPath, type Folder } from '../folders.ts';
import { cleanDocumentName } from '../documentName.ts';
import { t } from '../i18n/index.ts';
import type { LlmBridge } from '../desktop/bridge.ts';
import type { LibraryEntry } from '../sync.ts';
import type { OutlineNode } from '../layout/a11y.ts';
import type { Passage } from './docEdit.ts';
import type { EditOutcome, ToolHost } from './tools.ts';
import type { ChatHost, ChatProject } from './view.ts';

/**
 * The document open beside the chat, whichever editor shows it. `kind` says what the chat may do with it: a formatted document
 * (`flow`) is changed through its paragraphs, a text file (`text`) through Replace, and the rest (`other`: a workbook, a deck, a
 * picture, a PDF) is only read, when it has text.
 */
export type ChatDocument = OpenFlow | OpenText | OpenOther;

interface OpenBase {
  /** Its file in the vault; undefined for a document not saved there (a new one, a guest's). */
  entry: LibraryEntry | undefined;
  name: string;
  /** The text selected in it ('' for none). */
  selection(): string;
  /** Its contents as Markdown or text; null when it has none as text. May throw: taken as none. */
  text(): Promise<string | null>;
}

/** A word-processing document, laid out by the layout worker. */
export interface OpenFlow extends OpenBase {
  kind: 'flow';
  /** Its paragraphs in order; null while the worker has none. */
  outline(): Promise<OutlineNode[] | null>;
  /** Its contents as Markdown, as they stand. */
  markdown(): Promise<string>;
  /** Selects a passage. */
  select(at: Passage): void;
  /** Pastes formatted text over the selection. */
  pasteHtml(html: string, text: string): void;
  /** Deletes the selection. */
  delete(): void;
  /** Resolves once the worker has done what it was sent. */
  ping(): Promise<void>;
}

/** A text file in the text editor. */
export interface OpenText extends OpenBase {
  kind: 'text';
  /** Replaces every `find` (case-sensitive, as written) with `replace`, as Replace All does, so Undo takes it back. */
  replaceText(find: string, replace: string): Promise<void>;
}

export interface OpenOther extends OpenBase {
  kind: 'other';
}

/** What the app gives the chat. */
export interface ChatApp {
  library: { readonly entries: readonly LibraryEntry[]; readonly folders: readonly Folder[] };
  /** The document open beside the chat, or null when nothing is. Cheap: read often. */
  openDocument(): ChatDocument | null;
  /** A file's bytes as saved. */
  storedBytes(entry: LibraryEntry): Promise<ArrayBuffer | null>;
  /** Writes a file at a vault path (its folders too), over `key`'s file when given; resolves with its local id. */
  store(path: string, bytes: Uint8Array, key: string | null): Promise<string>;
  /** Reads the library again. */
  refresh(): Promise<void>;
  /** Renames a file in place. */
  rename(entry: LibraryEntry, name: string): Promise<void>;
  /** The library search: the documents that hold `query`, best first, by key. */
  search(query: string): Promise<{ key: string; text?: string }[]>;
  /** A line in the app's log. */
  log(line: string): void;
  llm(): LlmBridge | null;
  user(): string;
  options(): void;
  copy(text: string): void;
}

/** New chats are kept here, in the vault. */
const CONVERSATIONS_FOLDER = ['AI', 'Conversations'];

/** A chat, wherever it is in the vault: a `.md` whose saved copy is a conversation (kept with each save, `SavedInfo.conversation`). */
export const isChatEntry = (e: LibraryEntry): boolean => /\.md$/i.test(e.name) && !!e.local?.conversation;

/** The same file, when both are kept on this computer. */
const sameFile = (a: LibraryEntry, b: LibraryEntry | undefined): boolean => !!a.local && a.local.id === b?.local?.id;

/** The chat's host and the pieces of it the app uses too. */
export function chatHost(app: ChatApp): { host: ChatHost; readChat(key: string): Promise<string | null> } {
  const { library } = app;
  const vaultPath = (e: LibraryEntry): string => [...folderPath(library.folders, folderOf(e, library.folders)).map((f) => f.name), e.name].join('/');

  /** The document at a vault path (any case). */
  const entryAtPath = (path: string): LibraryEntry | undefined => {
    const want = path.toLowerCase();
    return library.entries.find((e) => vaultPath(e).toLowerCase() === want);
  };

  /** The open document, when it is this file. */
  const openDocumentFor = (entry: LibraryEntry): ChatDocument | null => {
    const open = app.openDocument();
    return open && sameFile(entry, open.entry) ? open : null;
  };

  const textOf = async (open: ChatDocument | null): Promise<string | null> => {
    try {
      return open ? await open.text() : null;
    } catch {
      return null;
    }
  };

  async function readChat(key: string): Promise<string | null> {
    const entry = library.entries.find((e) => e.key === key);
    const bytes = entry ? await app.storedBytes(entry).catch(() => null) : null;
    return bytes ? new TextDecoder().decode(bytes) : null;
  }

  // The chat's own chunk, loaded whenever its tools run, has the readers.
  const chunk = () => import('./entry.ts');

  /** A text file's saved text, when it is one (a formatted document's saved copy isn't). */
  async function storedPlain(entry: LibraryEntry): Promise<string | null> {
    const bytes = await app.storedBytes(entry);
    return bytes && isPlainText(new Uint8Array(bytes)) ? new TextDecoder().decode(bytes) : null;
  }

  /** A document's contents for the chat's model: the open one as it stands, any other as saved (Markdown, or its text). */
  async function vaultText(entry: LibraryEntry): Promise<string | null> {
    const open = openDocumentFor(entry);
    if (open) return textOf(open);
    const plain = await storedPlain(entry);
    if (plain !== null) return plain;
    const bytes = await app.storedBytes(entry);
    return bytes ? (await chunk()).storedText(bytes) : null;
  }

  /**
   * Replaces the passage `find` (quoted as Markdown, found among the paragraphs) with `replace` in an open formatted document. It is
   * selected and the replacement (Markdown) pasted over it as formatted text, so it may span paragraphs, keeps bold and lists, and
   * Edit › Undo takes it back.
   */
  async function editFlow(open: OpenFlow, path: string, find: string, replace: string): Promise<EditOutcome> {
    const outline = await open.outline();
    if (!outline) return 'closed';
    const chat = await chunk();
    // A line in the app's log for each edit (where it matched and how it went, never the text), to see why one did not take.
    const log = (outcome: string) => app.log(`${new Date().toISOString()} chat: edit_document ${path} (open, ${outline.length} paragraphs) → ${outcome}`);
    const at = chat.locatePassage(outline, find);
    if (typeof at === 'string') {
      log(at);
      return at;
    }
    const where = `paragraphs ${at.paragraph}:${at.from}–${at.toParagraph}:${at.to}`;
    const outside = outline.filter((p) => p.paragraph < at.paragraph || p.paragraph > at.toParagraph).map((p) => p.text);
    if (chat.repeatsOutside(outside, find, replace)) {
      log(`repeats at ${where}`);
      return 'repeats';
    }
    // As Markdown, so a change of formatting alone (making a word bold) counts too.
    const before = await open.markdown();
    open.select(at);
    if (replace.trim()) open.pasteHtml(chat.markdownHtml(replace), chat.markdownPlain(replace));
    else open.delete();
    // Said to be done only once the document shows it: its paragraphs changed, with the new text there (or, deleted, the old gone),
    // within a couple of seconds.
    for (let tries = 0; tries < 20; tries++) {
      await open.ping();
      const now = await open.outline();
      const shows = now && (replace.trim() ? chat.locatePassage(now, replace) !== 'notFound' : chat.locatePassage(now, find) === 'notFound');
      if (now && shows && (await open.markdown()) !== before) {
        log(`done at ${where}`);
        return 'done';
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    log(`did not take at ${where}`);
    return 'unchanged';
  }

  /**
   * Replaces `find`, found once, with `replace` in a text file. `write` puts the new text in (the open editor's Replace, or a new
   * saved version).
   */
  async function editLines(text: string, find: string, replace: string, write: (next: string) => Promise<void>): Promise<EditOutcome> {
    const n = text.split(find).length - 1;
    if (n !== 1) return n === 0 ? 'notFound' : 'many';
    const start = text.indexOf(find);
    const outside = (text.slice(0, start) + text.slice(start + find.length)).split(/\r?\n/);
    if ((await chunk()).repeatsOutside(outside, find, replace, (line) => line.trim())) return 'repeats';
    await write(text.slice(0, start) + replace + text.slice(start + find.length));
    return 'done';
  }

  /**
   * Replaces a passage with `replace` in a document, as the chat's model asked and the person allowed: in the open document as it is
   * edited there, so Undo takes it back; in a text file kept as text, as a new version of it. A formatted document that isn't open
   * isn't changed (its Markdown isn't the document).
   */
  async function editVaultText(path: string, find: string, replace: string): Promise<EditOutcome> {
    const entry = entryAtPath(path);
    if (!entry) return 'missing';
    const open = openDocumentFor(entry);
    if (open) {
      if (open.kind === 'flow') return editFlow(open, path, find, replace);
      if (open.kind === 'other') return 'closed';
      // Found once, so the editor's Replace All changes just that.
      return editLines((await textOf(open)) ?? '', find, replace, () => open.replaceText(find, replace));
    }
    const text = await storedPlain(entry);
    if (text === null) return (await app.storedBytes(entry)) ? 'closed' : 'missing';
    return editLines(text, find, replace, async (next) => void (await app.store(vaultPath(entry), new TextEncoder().encode(next), entry.key)));
  }

  /** What the chat's model reaches of the vault through its tools (tools.ts). */
  const tools: ToolHost = {
    documents: () => library.entries.map((e) => ({ path: vaultPath(e), updated: e.local?.updatedAt ?? e.cloud?.updatedAt ?? 0 })),
    folders: () => library.folders.map((f) => folderPath(library.folders, f.id).map((x) => x.name).join('/')),
    async read(path) {
      const entry = entryAtPath(path);
      return entry ? vaultText(entry) : null;
    },
    async search(query) {
      const hits = await app.search(query);
      return hits.flatMap((hit) => {
        const entry = library.entries.find((e) => e.key === hit.key);
        return entry ? [{ path: vaultPath(entry), ...(hit.text && { text: hit.text }) }] : [];
      });
    },
    create: async (path, text) => void (await app.store(path, new TextEncoder().encode(text), null)),
    edit: editVaultText,
  };

  /** Every project: each folder that holds a Project.md, by its folder's id. */
  function projectFolders(): Map<string, ChatProject> {
    const out = new Map<string, ChatProject>();
    for (const e of library.entries) {
      if (e.name.toLowerCase() !== 'project.md') continue;
      const at = folderOf(e, library.folders);
      if (!at || out.has(at)) continue;
      const folders = folderPath(library.folders, at);
      out.set(at, { name: folders[folders.length - 1]?.name ?? '', folder: folders.map((f) => f.name).join('/'), path: vaultPath(e) });
    }
    return out;
  }

  /**
   * The project a folder is in: the nearest folder, from it up, that holds a Project.md, with the projects above it as its `outer`
   * (docs/ai-chat.md, Projects).
   */
  function projectIn(folderId: string | null, projects = projectFolders()): ChatProject | null {
    const found: ChatProject[] = [];
    for (let id = folderId, depth = 0; id && depth < 64; depth++) {
      const project = projects.get(id);
      if (project) found.push(project);
      const at = id;
      id = library.folders.find((f) => f.id === at)?.parentId ?? null;
    }
    if (!found.length) return null;
    const [nearest, ...above] = found;
    return above.length ? { ...nearest, outer: above.reverse() } : nearest;
  }

  /** A free name for a chat's file: `base.md`, else " 2", " 3"… */
  const freeName = (base: string, taken: Set<string>): string => {
    let name = `${base}.md`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}.md`;
    return name;
  };

  const host: ChatHost = {
    llm: () => app.llm(),
    user: () => app.user(),
    chats() {
      const projects = projectFolders();
      return library.entries.filter(isChatEntry).map((e) => ({ key: e.key, name: e.name, updated: e.local?.updatedAt ?? e.cloud?.updatedAt ?? 0, project: projectIn(folderOf(e, library.folders), projects)?.folder ?? null }));
    },
    projects() {
      const projects = projectFolders();
      return [...projects.keys()].map((id) => projectIn(id, projects)!).sort((a, b) => a.name.localeCompare(b.name));
    },
    read: readChat,
    async save(text, key, title, folder) {
      const bytes = new TextEncoder().encode(text);
      const entry = key ? library.entries.find((e) => e.key === key) : undefined;
      if (entry) return app.store(vaultPath(entry), bytes, entry.key);
      // A new chat: named after its first message, and never over another chat of that name (nor another file where it goes).
      const where = folder ? folder.split('/') : CONVERSATIONS_FOLDER;
      const inside = `${where.join('/').toLowerCase()}/`;
      const taken = new Set([...library.entries.filter(isChatEntry), ...library.entries.filter((e) => vaultPath(e).toLowerCase().startsWith(inside))].map((e) => e.name.toLowerCase()));
      const name = freeName(cleanDocumentName(title) || t('chat.newTitle'), taken);
      const id = await app.store([...where, name].join('/'), bytes, null);
      // A new file is listed once the library is read again: wait for it, so the chat's key is its entry's (to rename it at once).
      if (!library.entries.some((e) => e.local?.id === id)) await app.refresh();
      return library.entries.find((e) => e.local?.id === id)?.key ?? id;
    },
    async rename(key, title) {
      const entry = library.entries.find((e) => e.key === key);
      const base = cleanDocumentName(title);
      if (!entry || !base) return null;
      // Never over another file in its folder, as for a new chat.
      const name = freeName(base, new Set(library.entries.filter((e) => e.key !== key && e.folderId === entry.folderId).map((e) => e.name.toLowerCase())));
      if (name === entry.name) return name;
      await app.rename(entry, name);
      // The chat's next save goes to its entry's path: read the library again so that is the new one, not the old name back.
      await app.refresh();
      return name;
    },
    options: () => app.options(),
    copy: (text) => app.copy(text),
    // What is open beside the chat, which the model is told of (docs/ai-chat.md, The open document).
    document() {
      const open = app.openDocument();
      return open ? { name: open.name, selection: open.selection() } : null;
    },
    documentText: () => textOf(app.openDocument()),
    project(key) {
      const entry = key ? library.entries.find((e) => e.key === key) : app.openDocument()?.entry;
      return entry ? projectIn(folderOf(entry, library.folders)) : null;
    },
    tools: () => tools,
  };
  return { host, readChat };
}
