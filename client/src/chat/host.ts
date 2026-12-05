// What the AI chat is given of the app (docs/ai-chat.md): its conversations kept as vault files, the document open beside it, and
// the vault its tools reach. The app hands in its library and "the open document" (`ChatDocument`); everything the chat does with
// them is here, so the app only wires it up. Small and always loaded (the panel's own code is a lazy chunk, `entry.ts`).

import { isPlainText } from '@golemdocs/docx';
import { folderOf, folderPath, type Folder } from '../folders.ts';
import { cleanDocumentName } from '../documentName.ts';
import { isTextName } from '../formats/textFiles.ts';
import { t } from '../i18n/index.ts';
import type { LlmBridge } from '../desktop/bridge.ts';
import type { LibraryEntry } from '../sync.ts';
import { wroteFromOutside } from '../unread.ts';
import type { OutlineNode } from '../layout/a11y.ts';
import type { Passage } from './docEdit.ts';
import type { Edit, EditResult, PlaceOutcome, ToolHost } from './tools.ts';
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
  /** The edits from now until `false` are the model's: once made, they are shown as changes made outside the app (docs/unread.md). */
  outsideChanges?(begin: boolean): void;
}

/** A text file in the text editor. */
export interface OpenText extends OpenBase {
  kind: 'text';
  /** Replaces every `find` (case-sensitive, as written) with `replace`, as Replace All does, so Undo takes it back. Returns how
   *  many it replaced (0 when it found none, or the editor is gone). */
  replaceText(find: string, replace: string): Promise<number>;
}

export interface OpenOther extends OpenBase {
  kind: 'other';
}

/** A document or a folder, as the Files sidebar moves and deletes them. */
export type PlaceItem = { kind: 'doc'; entry: LibraryEntry } | { kind: 'folder'; folder: Folder };

/** What the app gives the chat. */
export interface ChatApp {
  library: { readonly entries: readonly LibraryEntry[]; readonly folders: readonly Folder[] };
  /** The document open beside the chat, or null when nothing is. Cheap: read often. */
  openDocument(): ChatDocument | null;
  /** Every document open in a pane (the one `openDocument` gives among them). */
  openDocuments(): ChatDocument[];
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
  /** The titles each document links to, as written, by key (from the search index). */
  links?(): Promise<Map<string, string[]>>;
  /**
   * Moving, renaming and deleting, as the Files sidebar does them (the chat's move_note and delete_note): `folder` is the names of
   * the folders it goes in, made when they aren't there. The links to what moved are written again after it.
   */
  places?: {
    move(item: PlaceItem, folder: readonly string[], name: string): Promise<PlaceOutcome>;
    trash(item: PlaceItem): Promise<PlaceOutcome>;
  };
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

  /** The folder or document at a vault path (any case): a folder first, as the tools read a path. */
  const itemAt = (path: string): PlaceItem | null => {
    const want = path.toLowerCase();
    const folder = library.folders.find((f) => folderPath(library.folders, f.id).map((x) => x.name).join('/').toLowerCase() === want);
    if (folder) return { kind: 'folder', folder };
    const entry = entryAtPath(path);
    return entry ? { kind: 'doc', entry } : null;
  };

  /** This file as it is open in a pane (the last used first), if it is: what is changed there, the pane saves; changing the file
   *  under an open pane would be overwritten by it. */
  const openDocumentFor = (entry: LibraryEntry): ChatDocument | null => {
    const open = app.openDocument();
    if (open && sameFile(entry, open.entry)) return open;
    return app.openDocuments().find((d) => sameFile(entry, d.entry)) ?? null;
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
   * Replaces passages (each quoted as Markdown, found among the paragraphs) in an open formatted document. Every passage is found
   * before any is changed, so none is changed unless all can be. Each is selected and its replacement (Markdown) pasted over it as
   * formatted text, so it may span paragraphs, keeps bold and lists, and Edit › Undo takes it back (one step a passage). The last
   * passage goes first, so the places found for those before it still hold.
   */
  async function editFlow(open: OpenFlow, path: string, edits: readonly Edit[]): Promise<EditResult> {
    const outline = await open.outline();
    if (!outline) return { outcome: 'closed' };
    const chat = await chunk();
    // A line in the app's log for each edit (where it matched and how it went, never the text), to see why one did not take.
    const log = (outcome: string) => app.log(`${new Date().toISOString()} chat: edit_document ${path} (open, ${outline.length} paragraphs, ${edits.length} passages) → ${outcome}`);
    const found = chat.locatePassages(outline, edits);
    if (!Array.isArray(found)) {
      log(`${found.fail} for passage ${found.at + 1}`);
      return { outcome: found.fail, at: found.at };
    }
    const order = found.map((_, k) => k).sort((a, b) => found[b]!.paragraph - found[a]!.paragraph || found[b]!.from - found[a]!.from);
    // The model's changes are marked in the document, as an agent's are, until the person is done with them.
    open.outsideChanges?.(true);
    try {
      return await replacePassages(open, edits, found, order, chat, log);
    } finally {
      open.outsideChanges?.(false);
    }
  }

  /** `editFlow`'s passages, found at `found`, replaced in `order`. */
  async function replacePassages(
    open: OpenFlow,
    edits: readonly Edit[],
    found: Passage[],
    order: number[],
    chat: Awaited<ReturnType<typeof chunk>>,
    log: (outcome: string) => void,
  ): Promise<EditResult> {
    let made = 0;
    for (const k of order) {
      const at = found[k]!;
      const { replace } = edits[k]!;
      const where = `paragraphs ${at.paragraph}:${at.from}–${at.toParagraph}:${at.to}`;
      // As Markdown, so a change of formatting alone (making a word bold) counts too.
      const before = await open.markdown();
      open.select(at);
      if (replace.trim()) open.pasteHtml(chat.markdownHtml(replace), chat.markdownPlain(replace));
      else open.delete();
      // Said to be done once the document changed, within a couple of seconds. Whether the new text can be found again isn't
      // asked: pasted Markdown may come out a little differently (a list renumbered, spacing), and calling a change that was
      // made "unchanged" would have the model make it a second time.
      let shown = false;
      for (let tries = 0; tries < 20 && !shown; tries++) {
        await open.ping();
        shown = (await open.markdown()) !== before;
        if (!shown) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!shown) {
        log(`did not take at ${where}`);
        return { outcome: 'unchanged', at: k, made };
      }
      log(`done at ${where}`);
      made++;
    }
    return { outcome: 'done' };
  }

  /**
   * Replaces passages, each found once, in a text file, all together or none. `write` puts the new text in (the open editor's
   * Replace, or a new saved version) and says whether it did: an editor that found nothing to replace changed nothing, and that
   * is said rather than "done".
   */
  async function editLines(text: string, edits: readonly Edit[], write: (next: string) => Promise<boolean>): Promise<EditResult> {
    const next = (await chunk()).editText(text, edits);
    if ('fail' in next) return { outcome: next.fail, at: next.at };
    return (await write(next.text)) ? { outcome: 'done' } : { outcome: 'unchanged', at: 0, made: 0 };
  }

  /**
   * Replaces passages in a document, as the chat's model asked and the person allowed: in the open document as it is edited there,
   * so Undo takes it back; in a text file kept as text, as a new version of it. A formatted document that isn't open isn't changed
   * (its Markdown isn't the document).
   */
  async function editVaultText(path: string, edits: readonly Edit[]): Promise<EditResult> {
    const entry = entryAtPath(path);
    if (!entry) return { outcome: 'missing' };
    const open = openDocumentFor(entry);
    if (open) {
      if (open.kind === 'flow') return editFlow(open, path, edits);
      if (open.kind === 'other') return { outcome: 'closed' };
      // Each passage is found once, so the editor's Replace All changes just that; several go in as one replacement of the whole
      // text (found once too), so one Undo takes them all back.
      const text = (await textOf(open)) ?? '';
      return editLines(text, edits, async (next) => (await (edits.length === 1 ? open.replaceText(edits[0]!.find, edits[0]!.replace) : open.replaceText(text, next))) > 0);
    }
    const text = await storedPlain(entry);
    if (text === null) return { outcome: (await app.storedBytes(entry)) ? 'closed' : 'missing' };
    return editLines(text, edits, async (next) => {
      // The model's change, not the person's: the note shows as unread until they open it (docs/unread.md).
      wroteFromOutside(await app.store(vaultPath(entry), new TextEncoder().encode(next), entry.key));
      return true;
    });
  }

  /** What the chat's model reaches of the vault through its tools (tools.ts). */
  const tools: ToolHost = {
    documents: () => library.entries.map((e) => ({ path: vaultPath(e), updated: e.local?.updatedAt ?? e.cloud?.updatedAt ?? 0, plain: /\.(md|markdown)$/i.test(e.name) || isTextName(e.name) })),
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
    create: async (path, text) => wroteFromOutside(await app.store(path, new TextEncoder().encode(text), null)),
    save: async (path, bytes) => wroteFromOutside(await app.store(path, bytes, null)),
    edit: editVaultText,
    ...(app.places && {
      async move(from, to) {
        const item = itemAt(from);
        if (!item) return 'missing';
        const names = to.split('/');
        const name = names.pop()!;
        return app.places!.move(item, names, name);
      },
      async trash(path) {
        const item = itemAt(path);
        return item ? app.places!.trash(item) : 'missing';
      },
    }),
    ...(app.links && {
      async links() {
        const byKey = await app.links!();
        const out = new Map<string, string[]>();
        for (const entry of library.entries) {
          const titles = byKey.get(entry.key);
          if (titles) out.set(vaultPath(entry), titles);
        }
        return out;
      },
    }),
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
