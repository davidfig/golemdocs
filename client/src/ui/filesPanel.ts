// The files sidebar (View › Files Sidebar): the account's folders and documents as a tree to the
// left of the document, so another document is one click away without the dashboard. Folders open
// and close; a document opens in the editor. It lists what the dashboard does (see sync.ts).
// Trash is pinned below the tree, always in view: a document or folder dragged onto it is deleted,
// and opening it shows what was deleted in place of the tree (trashActions.ts), with a way back.
// Above it, Recent lists the documents opened lately, on any device (recentDocs.ts), and Unread what
// changed since the person last looked (docs/unread.md): each shows in the tree's place the same way.

import { takeDropped, type Dropped } from '../storage/droppedFiles.ts';
import { warmOnHover } from './warmOnHover.ts';
import { canDrop, createFolder, moveEntries, outOfReach, removeFolderTree, updateFolder, withMoved, withoutDeleted, type Dragged } from '../folderOps.ts';
import { pickRow } from './rowPicking.ts';
import { announce } from './announce.ts';
import { crossesEncryption, documentItems, folderItems as encryptionFolderItems, moveAcrossEncryption, showUnlock } from '../encryption/ui.ts';
import { isEncryptedFolder } from '../encryption/session.ts';
import { deletionList, folderContents, folderOf, isInside, lockedOpen, outermost, treeRows, type Folder, type TreeRow } from '../folders.ts';
import { t } from '../i18n/index.ts';
import type { LibraryStore } from '../libraryStore.ts';
import { isSharedWithMe, type LibraryEntry } from '../sync.ts';
import type { User } from '../auth.ts';
import { setDragGhost } from './dragGhost.ts';
import { chevronIcon, h, iconButton, isFileDrag, menuText, PADLOCK, PADLOCK_OPEN, smallIcon, toggleClass, whenDragLost } from './dom.ts';
import { setDocumentDrag } from './documentDrag.ts';
import { fileIcon, setFileName, splitExtension } from './fileIcons.ts';
import { renamedFileName } from '../documentName.ts';
import { confirmDelete, deleteTitle } from './deleteDialog.ts';
import { pickFolder } from './folderPicker.ts';
import { showPopupMenu, type PopupItem } from './popupMenu.ts';
import { onContextMenu } from './contextMenu.ts';
import { showInFileManagerLabel } from '../desktop/bridge.ts';
import { newMenuItems } from './newKinds.ts';
import { canMark, entryUpdatesItem, folderUpdatesItem, type UpdatesHost } from './updatesItem.ts';
import type { DocumentKind } from './actions.ts';
import { parseFilesView, ScrollRestore, type FilesView } from './scrollRestore.ts';
import { iconElement } from './icons.ts';
import { relativeTime } from './dashboardFormat.ts';
import type { TrashActions } from './trashActions.ts';
import { trashKey, type TrashItem } from '../trash.ts';
import './fileRows.css';
import './filesPanel.css';

export interface FilesPanelHost {
  open(entry: LibraryEntry): void;
  /** A conversation with an AI model (docs/ai-chat.md): it shows as a chat, opens in the chat panel, and has Open as Document. */
  isChat?(entry: LibraryEntry): boolean;
  /** Opens a chat as a Markdown document instead of in the chat panel. */
  openAsDocument?(entry: LibraryEntry): void;
  /** Whether a document can open in a pane of its own beside the one with the keyboard (docs/panes-stage-4.md), and opening it there. */
  canOpenToSide?(): boolean;
  openToSide?(entry: LibraryEntry): void;
  /** The pointer is on this document: a chance to start fetching what opening it needs. */
  warm(entry: LibraryEntry): void;
  /** Starts a blank document, to be filed in `folderId` (null: the top level) when it is first saved. */
  newDocument(folderId: string | null, docKind?: DocumentKind): void;
  /** Asks for a file on this computer and opens it, to be filed in `folderId` when it is first saved. */
  importFile(folderId: string | null): void;
  /** Asks for a folder on this computer and imports its documents, filed in `folderId`. */
  importFolder(folderId: string | null): void;
  /** Opens a file dropped from the computer, to be filed in `folderId` (null: the top level) when it is first saved. */
  /** Opens a dropped file, or imports several (or a folder), filed in `folderId`. */
  dropFile(drop: Dropped, folderId: string | null): void;
  /** Deletes the document everywhere: from the account and from this browser. */
  delete(entries: LibraryEntry[], folderIds?: string[]): Promise<void>;
  /** Opens the sharing dialog for a cloud document the user owns. */
  share(cloudId: string, name: string): void;
  /** Opens the sharing dialog for a folder of the account, with what is in it (docs/folder-sharing.md). */
  shareFolder?(folder: Folder): void;
  /** Whether Show in Finder applies (the desktop app keeps a vault folder here), and showing a document's file or a folder in it. */
  canShowInVault?(): boolean;
  showInVault?(item: { doc: LibraryEntry } | { folder: Folder }): void;
  /** Gives a document a new file name (its extension kept); fails with why, if it could not. */
  rename(entry: LibraryEntry, name: string): Promise<void>;
  account(): User | null;
  signedIn(): User | null;
  /** Why a document's changes couldn't be sent to the account, or null (the button at the top right says it of the open one). */
  unsent?(entry: LibraryEntry): string | null;
  /** The open document's ids, to mark it. */
  current(): { localId: string | null; cloudId: string | null };
  /** The trash, shown as the tree's last entry. */
  trash: TrashActions;
  focusEditor(): void;
  /** Whether an element that takes the keyboard is `entry`'s editor, doing so because that document is just opening. */
  opensIn(entry: LibraryEntry, el: Element): boolean;
  /**
   * What the person hasn't seen yet (docs/unread.md): marked in the tree, and listed newest first under Unread. Absent, or `active` false,
   * where nothing is kept (signed out, or without sync).
   */
  unread?: UpdatesHost & {
    isUnread(entry: LibraryEntry): boolean;
    folders(): ReadonlySet<string>;
    mark(entries: LibraryEntry[], read: boolean): void;
    markAll(): void;
  };
  /** The documents opened lately, on any device (recentDocs.ts): listed newest first under Recent, pinned above Trash. */
  recent?: {
    /** What Recent lists, with when each was opened. */
    entries(): { entry: LibraryEntry; at: number }[];
    /** Reads the list again (another device may have opened something). */
    refresh(): void;
    /** Remove from Recent. */
    remove(entries: LibraryEntry[]): void;
    /** Clear Recent. */
    clear(): void;
  };
  /** New Project (docs/ai-chat.md, Projects): whether it is offered (where chats are), and writing a new project's Project.md. */
  projects?: { available(): boolean; fill(folderId: string): Promise<void> };
}

/** How long to wait after a change before listing again, so a run of saves is one listing. */
/** What is being dragged onto a folder. */
/** Folders left open, kept in this browser. */
const OPEN_KEY = 'word.filesOpen';
/** Whether Trash was showing and how far the documents and Trash were scrolled, kept in this browser. */
const VIEW_KEY = 'word.filesView';

/** The padlock of an encrypted folder or document: shut while locked, open while unlocked (none for anything else). */
function lockOf(item: { encrypted?: boolean; locked?: boolean }): HTMLElement[] {
  if (!item.encrypted) return [];
  return [smallIcon(item.locked ? 'wm-files-lock' : 'wm-files-lock wm-files-unlocked', item.locked ? PADLOCK : PADLOCK_OPEN)];
}

/** A document in the Unread list, by its id in the account: its key changes when opening it makes a copy here. */
const shownKey = (entry: LibraryEntry): string => entry.cloud?.id ?? entry.key;

export class FilesPanel {
  readonly el = h('aside', { class: 'wm-files', attrs: { 'aria-label': t('panels.files.label') } });
  private readonly tree = h('div', { class: 'wm-files-tree', attrs: { role: 'tree', 'aria-label': t('panels.files.label'), 'aria-multiselectable': 'true', 'data-own-select-all': '' } });
  private readonly empty = h('p', { class: 'wm-files-empty', text: t('panels.files.empty') });
  private readonly notice = h('p', { class: 'wm-files-notice', attrs: { role: 'status' } });
  /** Back from Trash to the documents. */
  private readonly back = iconButton('wm-pane-button', 'M7.5 2L3.5 6l4 4', t('panels.files.backToFiles'));
  // Two chevrons folding in: nothing like the folder of New Folder, which sits apart from it by the title.
  private readonly collapse = iconButton('wm-pane-button', 'M3.5 1.5L6 4L8.5 1.5M3.5 10.5L6 8L8.5 10.5', t('panels.files.collapseAll'));
  /** A folder with a plus: File › New Folder, in the folder of the row last picked. */
  private readonly addFolder = iconButton('wm-pane-button', 'M1.5 2.5H4.5L5.5 3.5H10.5V10H1.5ZM6 5V8.5M4.25 6.75H7.75', t('panels.dashboard.newFolder'));
  /** Trash, below the tree. */
  private readonly trashEntry = h('button', { class: 'wm-files-trash-entry', attrs: { type: 'button' }, title: t('trash.note') }, iconElement('trash'), h('span', { class: 'wm-files-name', text: t('trash.title') }));
  /** What was deleted, shown in place of the tree while Trash is open. */
  private readonly trashList = h('div', { class: 'wm-files-trash-list', attrs: { role: 'tree', 'aria-label': t('trash.title') } });
  private readonly trashNote = h('p', { class: 'wm-files-empty' });
  private readonly emptyTrash = h('button', { class: 'wm-button wm-danger', text: t('trash.emptyTrash'), attrs: { type: 'button' } });
  private readonly trashView = h('div', { class: 'wm-files-trash-view' }, this.trashNote, this.trashList, h('div', { class: 'wm-files-trash-actions' }, this.emptyTrash));
  /** Looking in Trash rather than at the documents. */
  private inTrash = false;
  /** Pinned above Trash: what changed since the person last looked, opened in place of the tree (docs/unread.md). */
  private readonly unreadEntry = h('button', { class: 'wm-files-trash-entry wm-files-unread-entry', attrs: { type: 'button' } }, h('span', { class: 'icon' }, h('span', { class: 'wm-files-dot' })), h('span', { class: 'wm-files-name' }));
  /** Pinned above Trash: the documents opened lately, opened in place of the tree. */
  private readonly recentEntry = h('button', { class: 'wm-files-trash-entry wm-files-recent-entry', attrs: { type: 'button' } }, iconElement('recent'), h('span', { class: 'wm-files-name', text: t('panels.files.recentEntry') }));
  /** A list shown in place of the tree: the unread documents, or the ones opened lately. */
  private list: 'unread' | 'recent' | null = null;
  /** What the Unread list has shown since it was opened (`shownKey`): a document read meanwhile stays (no longer marked) until it is left. */
  private unreadShown = new Set<string>();
  /** Trash was just opened before it was listed: the keyboard goes to its first document once there is one. */
  private focusTrash = false;
  /** The folder (its id) or document (`doc:<key>`) being renamed in place. */
  private renaming: string | null = null;
  /** The person has pressed something that takes the keyboard out of the name field (`mayLeave`), since they were last in it. */
  private leaving = false;
  /** What has been typed in the name field so far (and where the caret is), kept when the rows are rebuilt under it. */
  private renameDraft: { id: string; value: string; start: number; end: number } | null = null;
  /** The document last clicked, and where its row was then, for a second click straight after (`pressed`); null after any other press. */
  private clicked: { entry: LibraryEntry; at: DOMRect; twice: boolean } | null = null;
  /** The last press was the second (or a later one) of a double-click on a document. */
  private again = false;
  /** The document whose double-click opened it and started renaming it: it may take the keyboard as it opens, and gives it back. */
  private opening: LibraryEntry | null = null;
  /** The mouse button is down. */
  private down = false;
  /** What waits for it to be up (`afterPress`). */
  private waiting: (() => void)[] = [];
  /** The row (its `data-row`) that takes the keyboard once its name field is gone, when the field was left with Enter or Escape. */
  private focusNext: string | null = null;
  private dragged: Dragged | null = null;
  /** Dragging one of several picked rows: all of them go (`dragged` is the one under the pointer). */
  private draggedGroup: Dragged[] | null = null;
  /**
   * Something changed during a drag (a listing came in, an earlier move was saved): the rows are redrawn when it ends. Replacing the
   * dragged row cancels the drag, and replacing the row under a still pointer loses the drop: the browser enters the new row and
   * lets go before any dragover on it has said it takes the drop.
   */
  private redrawAfterDrag = false;
  /** Stops watching for a drag that ended without its dragend (`whenDragLost`). */
  private stopDragWatch: (() => void) | null = null;
  /**
   * The rows picked (`f:<folder id>`, `d:<document key>`) with Ctrl/Cmd-click, Shift-click or Shift+arrows (`pickRow`), and where a
   * Shift range starts. One row picked is just the row last clicked; two or more are a selection that menus, Delete and dragging act on.
   */
  private picked = new Set<string>();
  private anchor: string | null = null;
  /** The row a context menu is open for (its `data-row`), outlined until the menu closes, so it is clear which row the menu acts on: it may not be the open document. */
  private menuFor: string | null = null;
  private readonly expanded = new Set<string>();
  /** The open document the tree was last opened up to, so a folder closed afterwards stays closed. */
  private revealed = '';
  /** The row Tab goes to in the tree (one row at a time is in the tab order): the last one focused. */
  private tabStop: string | null = null;
  /** Whether any folder in the tree is open, for Collapse All. */
  private anyOpen = false;
  /** Where the documents and Trash were scrolled to before the page was loaded, until they are put back there. */
  private treeRestore = new ScrollRestore(null);
  private trashRestore = new ScrollRestore(null);

  /** `library`: the documents and folders, the same copy the Documents screen shows. */
  /** Its pane's title: Files, or Trash or Unread while one is open. */
  private heading = t('panels.files.label');

  constructor(
    private readonly host: FilesPanelHost,
    private readonly library: LibraryStore,
  ) {
    library.subscribe(() => {
      this.closeLocked();
      if (!this.visible) return;
      this.render();
      this.reveal();
    });
    host.trash.store.subscribe(() => {
      if (this.visible) this.render();
    });
    this.el.hidden = true;
    try {
      for (const id of JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')) if (typeof id === 'string') this.expanded.add(id);
    } catch {
      // Storage unavailable: the folders start closed.
    }
    this.inTrash = this.loadView().trash;
    this.collapse.addEventListener('click', () => this.collapseAll());
    this.addFolder.addEventListener('click', () => this.newFolderHere());
    this.back.addEventListener('click', () => (this.list ? this.leaveList() : this.leaveTrash()));
    this.unreadEntry.addEventListener('click', () => this.enterUnread());
    this.recentEntry.addEventListener('click', () => this.enterRecent());
    onContextMenu(this.recentEntry, (e) => this.menuAt(e.clientX, e.clientY, [{ label: t('panels.files.openItem'), run: () => this.enterRecent() }, this.clearRecentItem()], this.recentEntry));
    onContextMenu(this.unreadEntry, (e) => this.menuAt(e.clientX, e.clientY, [{ label: t('panels.files.openItem'), run: () => this.enterUnread() }, this.markAllItem()], this.unreadEntry));
    // The pane's bar holds these buttons, outside the panel: Escape on one does what it does in the panel.
    for (const button of [this.back, this.addFolder, this.collapse])
      button.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.key(e);
      });
    this.back.hidden = true;
    this.trashView.hidden = true;
    this.trashEntry.addEventListener('click', () => this.enterTrash());
    onContextMenu(this.trashEntry, (e) => this.menuAt(e.clientX, e.clientY, [{ label: t('panels.files.openItem'), run: () => this.enterTrash() }, this.host.trash.emptyItem()], this.trashEntry));
    this.makeTrashTarget(this.trashEntry);
    this.emptyTrash.addEventListener('click', () => void this.host.trash.emptyAll());
    this.el.append(this.notice, this.empty, this.tree, this.trashView, this.unreadEntry, this.recentEntry, this.trashEntry);
    this.recentEntry.hidden = !host.recent;
    this.notice.hidden = true;
    // Right click, or a long press on a touch screen.
    onContextMenu(this.el, (e) => {
      if ((e.target as HTMLElement).closest('.wm-files-row, .wm-files-trash-entry, input, button')) return false;
      this.menuAt(e.clientX, e.clientY, this.inTrash ? [this.host.trash.emptyItem()] : this.rootItems());
    });
    this.makeDropTarget(this.tree, null);
    window.addEventListener('mousedown', (e) => this.pressed(e), true);
    for (const type of ['mouseup', 'dragstart', 'pointercancel'] as const) window.addEventListener(type, () => this.pressOver(), true);
    // A release that never came here (over another window, say).
    window.addEventListener('pointermove', (e) => this.down && !e.buttons && this.pressOver(), true);
    window.addEventListener('blur', () => this.pressOver());
    for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, (e) => this.mayLeave(e), true);
    // Keys typed here stay here: the document's handlers listen on the window.
    this.el.addEventListener('keydown', (e) => this.key(e));
    for (const list of [this.tree, this.trashList]) {
      list.addEventListener('focusin', (e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('.wm-files-row');
        if (row?.dataset.row) this.setTabStop(row);
      });
    }
    for (const [list, restore] of [
      [this.tree, () => this.treeRestore],
      [this.trashList, () => this.trashRestore],
    ] as const) {
      // Scrolling by the person (not the rows being drawn, or the list being put back) is kept for the next load.
      for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) list.addEventListener(type, () => restore().cancel(), { passive: true });
      list.addEventListener('scroll', () => {
        if (!restore().pending && this.visible) this.saveView();
      });
    }
  }

  /** Buttons right after its pane's title: back from Trash, New Folder. */
  get lead(): HTMLElement[] {
    return [this.back, this.addFolder];
  }

  /** Buttons at the far end of its pane's bar: Collapse All, away from New Folder so one isn't pressed for the other. */
  get actions(): HTMLElement[] {
    return [this.collapse];
  }

  /** Its pane's title. */
  title(): string {
    return this.heading;
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  setVisible(visible: boolean): void {
    if (this.el.hidden === !visible) return;
    this.el.hidden = !visible;
    if (visible) {
      this.revealed = '';
      // A hidden list forgets how far it was scrolled: it goes back to where it was.
      this.loadView();
      // What the library has shows at once; the listing brings it up to date.
      this.render();
      this.reveal();
      void this.refresh();
      if (this.inTrash) void this.host.trash.store.refresh();
    }
  }

  /** File › Trash with the sidebar showing: opens Trash there. */
  showTrash(): void {
    this.enterTrash();
  }

  /** Shows what was deleted in place of the tree, with the keyboard on the first of it (or on the way back, if there is none). */
  private enterTrash(): void {
    this.clearPicked();
    this.list = null;
    this.inTrash = true;
    this.saveView();
    this.render();
    const refreshed = this.host.trash.store.refresh();
    const first = this.trashList.querySelector<HTMLElement>('.wm-files-row');
    (first ?? this.back).focus();
    this.focusTrash = !first && !this.host.trash.store.loaded;
    // Listed before, but not with what was just deleted: the keyboard goes to the first row once the listing brings it.
    if (!first)
      void refreshed.then(() => {
        if (this.inTrash && document.activeElement === this.back) this.trashList.querySelector<HTMLElement>('.wm-files-row')?.focus();
      });
  }

  /** Back to the documents, with the keyboard on Trash. */
  private leaveTrash(): void {
    this.inTrash = false;
    this.focusTrash = false;
    this.saveView();
    this.render();
    this.trashEntry.focus();
  }

  /** Shows the unread documents, newest first, in place of the tree. */
  private enterUnread(): void {
    this.unreadShown = new Set(this.unreadEntries().map(shownKey));
    this.enterList('unread');
  }

  /** Shows the documents opened lately, newest first, in place of the tree, and asks the account whether another device opened any. */
  private enterRecent(): void {
    this.enterList('recent');
    this.host.recent?.refresh();
  }

  private enterList(list: 'unread' | 'recent'): void {
    if (this.inTrash) this.leaveTrash();
    this.clearPicked();
    this.list = list;
    this.render();
    (this.tree.querySelector<HTMLElement>('.wm-files-row') ?? this.back).focus();
  }

  /** Back to the tree, with the keyboard on the entry the list was opened from (Trash, when Unread has gone with nothing unread). */
  private leaveList(): void {
    const from = this.list === 'recent' ? this.recentEntry : this.unreadEntry;
    this.clearPicked();
    this.list = null;
    this.unreadShown.clear();
    this.render();
    (from.hidden ? this.trashEntry : from).focus();
  }

  /** What Recent lists changed (opened here, or on another device): it shows again. */
  recentChanged(): void {
    if (this.visible && this.list === 'recent') this.render();
  }

  /** Clear Recent, for the menus of Recent and its rows. */
  private clearRecentItem(): PopupItem {
    return { label: t('panels.files.clearRecent'), run: () => this.host.recent?.clear(), disabled: !this.host.recent?.entries().length };
  }

  /** The Recent list: each document at the top level, newest first, with when it was opened. */
  private recentRows(): TreeRow<LibraryEntry>[] {
    const shown = this.host.recent?.entries() ?? [];
    this.openedAt = new Map(shown.map(({ entry, at }) => [entry.key, at]));
    return shown.map(({ entry }) => ({ kind: 'file', item: entry, depth: 0 }));
  }

  /** When each document Recent lists was opened, as last drawn. */
  private openedAt = new Map<string, number>();

  /** The unread documents, newest first. */
  private unreadEntries(): LibraryEntry[] {
    const unread = this.host.unread;
    if (!unread?.active()) return [];
    return this.entries.filter((e) => unread.isUnread(e)).sort((a, b) => (b.cloud?.updatedAt ?? 0) - (a.cloud?.updatedAt ?? 0));
  }

  /** What was marked as read or unread changed (here or on another device): the marks show again. */
  unreadChanged(): void {
    if (this.visible) this.render();
  }

  /** Lists everything again. */
  refresh(): Promise<void> {
    return this.library.refresh();
  }

  /** The documents and folders, as the library has them; a change set here shows wherever the library does. */
  private get entries(): LibraryEntry[] {
    return this.library.entries;
  }

  private set entries(entries: LibraryEntry[]) {
    this.library.update({ entries });
  }

  private get folders(): Folder[] {
    return this.library.folders;
  }

  private set folders(folders: Folder[]) {
    this.library.update({ folders });
  }

  /** The rows whose changes couldn't be sent, and why, as they were last drawn. */
  private unsentShown = '';

  /** Marks the open document again (another was opened, or it was just saved for the first time), and those that couldn't be sent. */
  mark(): void {
    if (!this.visible) return;
    if (this.unsentNow() !== this.unsentShown) this.render();
    const here = this.host.current();
    // Found once, not once per row: this runs whenever saving's progress changes, and a big import
    // makes for thousands of rows.
    const entry = this.entries.find((e) => (here.localId !== null && e.local?.id === here.localId) || (here.cloudId !== null && e.cloud?.id === here.cloudId));
    // A document shared with the person is a row of Recent only (`sharedEntry`'s key).
    const row = entry ? `d:${entry.key}` : here.cloudId !== null && this.list === 'recent' ? `d:shared:${here.cloudId}` : null;
    for (const el of this.tree.querySelectorAll<HTMLElement>('.wm-files-current')) {
      if (el.dataset.row === row) continue;
      el.classList.remove('wm-files-current');
      el.removeAttribute('aria-current');
    }
    const el = row ? this.tree.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"]`) : null;
    if (el) {
      toggleClass(el, 'wm-files-current', true);
      el.setAttribute('aria-current', 'true');
    }
    this.reveal();
  }

  /** Opens the folders the open document is in and scrolls to it, once for each document that is opened. */
  private reveal(): void {
    // Not under a drag: done when it ends, with the rows drawn again.
    if (this.dragged) return void (this.redrawAfterDrag = true);
    const here = this.host.current();
    const key = `${here.localId}|${here.cloudId}`;
    if (key === this.revealed) return;
    const entry = this.entries.find((e) => (here.localId !== null && e.local?.id === here.localId) || (here.cloudId !== null && e.cloud?.id === here.cloudId));
    if (!entry) return; // not listed yet: tried again when it is
    this.revealed = key;
    const opened: string[] = [];
    for (let id = folderOf(entry, this.folders); id !== null && !opened.includes(id); id = this.folders.find((f) => f.id === id)?.parentId ?? null) opened.push(id);
    const closed = opened.filter((id) => !this.expanded.has(id));
    if (closed.length) {
      for (const id of closed) this.expanded.add(id);
      this.saveExpanded();
      this.render();
    }
    this.tree.querySelector<HTMLElement>(`[data-row="d:${CSS.escape(entry.key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  private unsentNow(): string {
    return JSON.stringify(this.entries.flatMap((e) => this.host.unsent?.(e) ?? []));
  }

  private render(): void {
    if (this.dragged) return void (this.redrawAfterDrag = true);
    this.unsentShown = this.unsentNow();
    this.redrawAfterDrag = false;
    this.followRenamed();
    const field = this.tree.querySelector<HTMLInputElement>('input.wm-files-rename');
    this.renameDraft =
      field && this.renaming ? { id: this.renaming, value: field.value, start: field.selectionStart ?? field.value.length, end: field.selectionEnd ?? field.value.length } : null;
    const focused = this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.row : undefined;
    const here = this.host.current();
    const rows = this.list === 'unread' ? this.unreadRows() : this.list === 'recent' ? this.recentRows() : treeRows(this.folders, this.entries, this.expanded);
    const unreadFolders = this.host.unread?.active() ? this.host.unread.folders() : null;
    this.unreadFolders = unreadFolders;
    const ids = new Set(rows.map((row) => (row.kind === 'folder' ? `f:${row.folder.id}` : `d:${row.item.key}`)));
    for (const id of [...this.picked]) if (!ids.has(id)) this.picked.delete(id);
    this.tree.replaceChildren(...rows.map((row) => this.row(row, here)));
    // Only folders that show count: an id kept for a folder since deleted or moved away leaves nothing to collapse.
    this.anyOpen = rows.some((row) => row.kind === 'folder' && row.open);
    this.collapse.disabled = !this.anyOpen;
    this.empty.textContent = this.list === 'unread' ? t('panels.files.nothingUnread') : this.list === 'recent' ? t('panels.files.nothingRecent') : t('panels.files.empty');
    this.empty.hidden = rows.length > 0 || this.inTrash;
    const count = this.unreadEntries().length;
    this.unreadEntry.hidden = this.inTrash || this.list !== null || count === 0;
    this.recentEntry.hidden = !this.host.recent || this.inTrash || this.list !== null;
    this.unreadEntry.querySelector('.wm-files-name')!.textContent = t('panels.files.unreadEntry', { count });
    this.showWhere();
    if (this.inTrash) this.renderTrash();
    const stop =
      (this.tabStop && this.tree.querySelector<HTMLElement>(`[data-row="${CSS.escape(this.tabStop)}"]`)) ??
      this.tree.querySelector<HTMLElement>('.wm-files-current') ??
      this.tree.querySelector<HTMLElement>('.wm-files-row');
    if (stop) stop.tabIndex = 0;
    // Unless the person has gone on elsewhere.
    const next = focused ?? (this.renaming || (document.activeElement !== document.body && !this.el.contains(document.activeElement)) ? null : this.focusNext);
    if (next) this.tree.querySelector<HTMLElement>(`[data-row="${CSS.escape(next)}"]`)?.focus({ preventScroll: true });
    this.focusNext = null;
    if (!this.inTrash) this.treeRestore.apply(this.tree);
  }

  /** The folders holding an unread document, as last drawn. */
  private unreadFolders: ReadonlySet<string> | null = null;

  /** The Unread list: what is unread now, and what it showed since it was opened (read meanwhile), newest first, each at the top level. */
  private unreadRows(): TreeRow<LibraryEntry>[] {
    const now = this.unreadEntries();
    for (const entry of now) this.unreadShown.add(shownKey(entry));
    const shown = this.entries.filter((e) => this.unreadShown.has(shownKey(e))).sort((a, b) => (b.cloud?.updatedAt ?? 0) - (a.cloud?.updatedAt ?? 0));
    return shown.map((item) => ({ kind: 'file', item, depth: 0 }));
  }

  /** Where a document is, as "Folder/Sub", for the Unread list (empty at the top level). */
  private whereIs(entry: LibraryEntry): string {
    const names: string[] = [];
    for (let id = folderOf(entry, this.folders); id !== null && names.length < 50; id = this.folders.find((f) => f.id === id)?.parentId ?? null) {
      const f = this.folders.find((x) => x.id === id);
      if (!f) break;
      names.unshift(f.name);
    }
    return names.join('/');
  }

  private row(row: TreeRow<LibraryEntry>, here: { localId: string | null; cloudId: string | null }): HTMLElement {
    const folder = row.kind === 'folder';
    const id = folder ? `f:${row.folder.id}` : `d:${row.item.key}`;
    const name = folder ? row.folder.name : row.item.name;
    const renaming = this.renaming === (folder ? row.folder.id : `doc:${row.item.key}`);
    // A chat shows as one: its icon, and its name without the ".md" that says how it is kept.
    const chat = !folder && !!this.host.isChat?.(row.item);
    const label = renaming
      ? this.renameInput(row)
      : folder
        ? h('span', { class: 'wm-files-name', text: name })
        : chat
          ? h('span', { class: 'wm-files-name', text: splitExtension(name)[0] })
          : setFileName(h('span', { class: 'wm-files-name' }), name);
    const el = h(
      // A field can't be inside a button.
      renaming ? 'div' : 'button',
      { class: `wm-files-row ${folder ? 'wm-files-folder' : 'wm-files-file'}`, attrs: { ...(renaming ? {} : { type: 'button' }), role: 'treeitem', 'data-row': id, tabindex: '-1', 'aria-level': String(row.depth + 1) }, title: name },
      // A file's icon sits in the column of its sibling folders' chevrons, so the indent shows the hierarchy.
      folder ? h('span', { class: 'wm-files-twist' }, chevronIcon() as unknown as Node) : fileIcon(name, chat ? 'chat' : undefined),
      label,
      // Encrypted: a padlock, shut while locked (when the name also says so, so the padlock is not the only sign), open while unlocked.
      ...(lockOf(folder ? row.folder : row.item)),
    );
    if (id === this.menuFor) el.classList.add('wm-files-menu-target');
    if (renaming) {
      el.style.paddingLeft = `${6 + row.depth * 18}px`;
      if (folder) el.setAttribute('aria-expanded', String(row.open));
      const draft = this.renameDraft?.id === this.renaming ? this.renameDraft : null;
      queueMicrotask(() => {
        const input = el.querySelector('input');
        input?.focus();
        if (draft) input?.setSelectionRange(draft.start, draft.end);
        else input?.select();
      });
      return el;
    }
    if (chat) {
      el.setAttribute('aria-label', t('panels.files.chatItem', { name: splitExtension(name)[0] }));
      el.title = t('panels.files.chatItem', { name: splitExtension(name)[0] });
    }
    // Unread: a dot and a bold name, and said in words (never by the mark alone). A folder holding one has the dot too.
    const isUnread = folder ? !!this.unreadFolders?.has(row.folder.id) : !!this.host.unread?.active() && this.host.unread.isUnread(row.item);
    if (isUnread) {
      el.classList.add('wm-files-unread');
      el.append(h('span', { class: 'wm-files-dot', attrs: { 'aria-hidden': 'true' } }));
    }
    // In Unread and Recent every document is at the top level: where it is (and, in Recent, when it was opened) is said instead.
    const listed = !folder && this.list !== null;
    const opened = listed && this.list === 'recent' && this.openedAt.has(row.item.key) ? t('panels.files.openedWhen', { when: relativeTime(this.openedAt.get(row.item.key)!) }) : '';
    const where = listed ? this.whereIs(row.item) : '';
    const why = folder ? null : (this.host.unsent?.(row.item) ?? null);
    const unsent = why === null ? '' : t('dialogs.sync.failedWithReason', { tooltip: t('dialogs.sync.failed.tooltip'), error: why });
    if (unsent) el.append(h('span', { class: 'wm-files-where wm-files-unsent', attrs: { 'aria-hidden': 'true' } }, unsentIcon()));
    const notes = [isUnread ? (folder ? t('panels.files.folderHasUnread') : t('panels.files.unread')) : '', unsent, where, opened].filter(Boolean);
    if (notes.length) el.setAttribute('aria-description', notes.join(', '));
    if (unsent || where || opened) el.title = [name, unsent, where, opened].filter(Boolean).join('\n');
    el.style.paddingLeft = `${6 + row.depth * 18}px`;
    this.showPickedOn(el);
    if (folder) el.setAttribute('aria-expanded', String(row.open));
    else {
      const { item } = row;
      if (item.vault) {
        el.classList.add('wm-files-inplace');
        el.setAttribute('aria-description', t('media.vaultOnly'));
        el.title = `${name}\n${t('media.vaultOnlyTip')}`;
        el.append(h('span', { class: 'wm-files-where', attrs: { 'aria-hidden': 'true' } }, computerIcon()));
      }
      const isCurrent = (here.localId !== null && item.local?.id === here.localId) || (here.cloudId !== null && item.cloud?.id === here.cloudId);
      toggleClass(el, 'wm-files-current', isCurrent);
      if (isCurrent) el.setAttribute('aria-current', 'true');
    }
    if (!folder) warmOnHover(el, () => this.host.warm(row.item));
    el.addEventListener('click', (event) => {
      const e = event as MouseEvent;
      // The first click of a double-click has opened the document: the second doesn't too. (A finger's gets here though the row was redrawn.)
      if (e.detail && this.again) return;
      // Ctrl/Cmd-click picks the row too (or drops it), Shift-click every row from the last one clicked: nothing opens.
      const add = e.metaKey || e.ctrlKey;
      if (add || e.shiftKey) {
        e.preventDefault();
        // The keys that act on what is picked (Escape, Delete, Ctrl/Cmd+A) need the keyboard here; WebKit doesn't focus a clicked button.
        el.focus({ preventScroll: true });
        this.pick(id, { add, range: e.shiftKey });
        return;
      }
      this.pick(id, { add: false, range: false });
      if (!folder && !e.altKey && e.detail) this.clicked = { entry: row.item, at: el.getBoundingClientRect(), twice: false };
      // A locked encrypted folder opens by being unlocked (a locked document does, through `open`).
      if (folder && row.folder.locked) void showUnlock();
      else if (folder) this.toggleFolder(row.folder.id);
      // Alt-click (Option on a Mac) opens it in a pane beside, since Ctrl/Cmd-click picks; Alt+Enter from the keyboard.
      else if (e.altKey && this.host.canOpenToSide?.()) this.host.openToSide?.(row.item);
      else this.host.open(row.item);
    });
    if (!folder)
      el.addEventListener('keydown', (event) => {
        const e = event as KeyboardEvent;
        if (e.key !== 'Enter' || !e.altKey || !this.host.canOpenToSide?.()) return;
        e.preventDefault();
        e.stopPropagation();
        this.host.openToSide?.(row.item);
      });
    onContextMenu(el, (e) => {
      el.focus({ preventScroll: true });
      // On one of several picked rows, the menu is for all of them; on another row, that row alone is picked.
      if (this.selecting && this.picked.has(id)) return this.menuAt(e.clientX, e.clientY, this.selectionItems(), el);
      if (!this.picked.has(id)) this.pick(id, { add: false, range: false });
      this.menuAt(e.clientX, e.clientY, folder ? this.folderItems(row.folder, row.open) : this.fileItems(row.item), el);
    });
    // A vault-only file stays where it is in the vault (it can still be dragged onto a note, as a link).
    if (folder || (!row.item.vault && !isSharedWithMe(row.item))) this.makeDraggable(el, folder ? { kind: 'folder', folder: row.folder } : { kind: 'doc', entry: row.item }, id);
    // Dropped on a document, a thing goes in the folder that document is in.
    this.makeDropTarget(el, folder ? row.folder.id : folderOf(row.item, this.folders));
    return el;
  }

  /** Shows the documents or Trash, and the header for whichever it is. */
  private showWhere(): void {
    const trash = this.inTrash;
    const away = trash || this.list !== null;
    this.tree.hidden = trash;
    this.trashView.hidden = !trash;
    this.trashEntry.hidden = away;
    this.back.hidden = !away;
    this.collapse.hidden = away;
    this.addFolder.hidden = away;
    const heading = trash ? t('trash.title') : this.list === 'unread' ? t('panels.files.unreadTitle') : this.list === 'recent' ? t('panels.files.recentTitle') : t('panels.files.label');
    if (heading !== this.heading) {
      this.heading = heading;
      this.titleChanged?.();
    }
  }

  /** Called when its title changes (Files or Trash), for its pane's header. */
  titleChanged: (() => void) | null = null;

  /** What was deleted, newest first, with what to say when there is nothing (or it is still being listed). */
  private renderTrash(): void {
    const store = this.host.trash.store;
    const active = document.activeElement as HTMLElement | null;
    const focused = active && this.trashList.contains(active) ? active.dataset.row : undefined;
    const at = focused ? [...this.trashList.querySelectorAll<HTMLElement>('.wm-files-row')].findIndex((r) => r.dataset.row === focused) : -1;
    const note = store.accountError !== null ? t('trash.accountFailed', { message: store.accountError }) : !store.loaded ? t('trash.loading') : !store.items.length ? t('trash.empty') : '';
    this.trashNote.textContent = note;
    this.trashNote.hidden = !note;
    const rows = store.items.map((item) => this.trashRow(item));
    this.trashList.replaceChildren(...rows);
    this.emptyTrash.disabled = !store.items.length || store.emptying !== null;
    this.trashRestore.apply(this.trashList);
    const stop = (this.tabStop && rows.find((r) => r.dataset.row === this.tabStop)) ?? rows[0];
    if (stop) stop.tabIndex = 0;
    if (this.focusTrash && store.loaded) {
      this.focusTrash = false;
      if (document.activeElement === this.back) rows[0]?.focus();
      return;
    }
    if (focused === undefined) return;
    // The row with the keyboard is redrawn: it keeps it, or (gone, restored or deleted) the one now in its place does.
    const again = rows.find((r) => r.dataset.row === focused) ?? rows[Math.min(at, rows.length - 1)];
    (again ?? this.back).focus({ preventScroll: true });
  }

  /** A deleted document in Trash: opens read-only; its menu restores it or deletes it for good. */
  private trashRow(item: TrashItem): HTMLElement {
    const trash = this.host.trash;
    const going = trash.store.going.has(trashKey(item));
    const detail = `${trash.meta(item)} · ${trash.source(item)}`;
    const el = h(
      'button',
      { class: 'wm-files-row wm-files-trashed', attrs: { type: 'button', role: 'treeitem', 'data-row': `t:${trashKey(item)}`, tabindex: '-1', 'aria-level': '1', 'aria-description': detail }, title: `${item.name}\n${detail}` },
      fileIcon(item.name),
      setFileName(h('span', { class: 'wm-files-name' }), item.name),
    );
    if (el.dataset.row === this.menuFor) el.classList.add('wm-files-menu-target');
    toggleClass(el, 'wm-files-going', going);
    el.addEventListener('click', (event) => {
      const e = event as MouseEvent;
      if (e.metaKey) {
        e.preventDefault();
        this.menuAt(e.clientX, e.clientY, trash.menu(item), el);
        return;
      }
      trash.open(item);
    });
    onContextMenu(el, (e) => {
      el.focus({ preventScroll: true });
      this.menuAt(e.clientX, e.clientY, trash.menu(item), el);
    });
    return el;
  }

  /** Trash takes documents and folders dragged onto it: they are deleted, as Delete in their menus would (asking first). */
  private makeTrashTarget(el: HTMLElement): void {
    el.addEventListener('dragover', (e) => {
      if (!this.dragged) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      el.classList.add('wm-drop');
    });
    el.addEventListener('dragleave', () => el.classList.remove('wm-drop'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('wm-drop');
      const item = this.dragged;
      const group = this.draggedGroup;
      this.dragged = null;
      this.draggedGroup = null;
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      if (group) return void this.deleteItems(group);
      if (item.kind === 'doc') {
        if (!item.entry.vault) void this.ask([], [item.entry], () => this.host.delete([item.entry]));
      } else void this.ask([item.folder], [], (before) => removeFolderTree(before.folders, before.entries, [item.folder], (entries, folderIds) => this.host.delete(entries, folderIds)));
    });
  }

  /** The field a folder's or document's name is typed in, in its row. A document's is typed without its extension, which stays. */
  private renameInput(row: TreeRow<LibraryEntry>): HTMLInputElement {
    const id = row.kind === 'folder' ? row.folder.id : `doc:${row.item.key}`;
    const value = row.kind === 'folder' ? row.folder.name : splitExtension(row.item.name)[0];
    const draft = this.renameDraft?.id === id ? this.renameDraft.value : null;
    const label = row.kind === 'folder' ? t('panels.dashboard.folderName') : t('chrome.title.label');
    const input = h('input', { class: 'wm-files-rename', attrs: { type: 'text', value: draft ?? value, 'aria-label': label, maxlength: row.kind === 'folder' ? '255' : '120' } });
    let finished = false;
    const finish = (save: boolean, byKey = false) => {
      if (finished) return;
      finished = true;
      this.renaming = null;
      this.opening = null;
      const change = save ? this.renameChange(row, input.value) : null;
      const done = () => {
        if (byKey) this.focusNext = row.kind === 'folder' ? `f:${row.folder.id}` : `d:${row.item.key}`;
        if (change) void this.run(change);
        else this.render();
      };
      // Left by a press on something else here, perhaps another row: drawn again under the press, that row would get no click.
      this.afterPress(done);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault(); // or the row, which has the keyboard next, is pressed by it
        finish(true, true);
      }
      else if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false, true);
      }
    });
    input.addEventListener('focus', () => (this.leaving = false));
    input.addEventListener('blur', (e) => {
      // The document the first click of a double-click opened takes the keyboard as it opens: that is not the person leaving the field,
      // which has the keyboard back before the next key.
      const opening = this.opening && (this.listed(this.opening) ?? this.opening);
      if (opening && !this.leaving && e.relatedTarget instanceof Element && this.host.opensIn(opening, e.relatedTarget)) {
        const { selectionStart, selectionEnd } = input;
        queueMicrotask(() => {
          if (finished || !input.isConnected) return;
          input.focus({ preventScroll: true });
          input.setSelectionRange(selectionStart, selectionEnd);
        });
        return;
      }
      // Listing again rebuilds the rows and drops this field, which blurs it: that is not the person leaving it, so only a field still in the page is done.
      setTimeout(() => {
        if (input.isConnected) finish(true);
      }, 0);
    });
    return input;
  }

  // --- Menus ---------------------------------------------------------------------------------

  private menuAt(x: number, y: number, items: PopupItem[], returnTo?: HTMLElement): void {
    // Outline what the menu is for. A row is found again by its id when it closes, since listing again rebuilds the rows.
    const target = returnTo?.dataset.row ?? null;
    this.menuFor = target;
    returnTo?.classList.add('wm-files-menu-target');
    showPopupMenu(items, x, y, t('panels.files.label'), () => {
      if (this.menuFor === target) this.menuFor = null;
      returnTo?.classList.remove('wm-files-menu-target');
      for (const el of this.el.querySelectorAll<HTMLElement>('.wm-files-menu-target')) if (el.dataset.row !== this.menuFor) el.classList.remove('wm-files-menu-target');
      returnTo?.focus({ preventScroll: true });
    });
  }

  private fileItems(entry: LibraryEntry): PopupItem[] {
    // Audio or video in the vault only: renamed, moved and deleted in Finder, not here.
    const toSide: PopupItem[] = this.host.canOpenToSide?.() ? [{ label: t('panels.files.openToSide'), run: () => this.host.openToSide?.(entry) }] : [];
    if (entry.vault) return [{ label: t('panels.files.openItem'), run: () => this.host.open(entry) }, ...toSide, ...(this.host.canShowInVault?.() ? [{ label: showInFileManagerLabel(), run: () => this.host.showInVault?.({ doc: entry }) }] : [])];
    // Someone else's, listed in Recent: opened and taken off the list here; the rest is the owner's.
    if (isSharedWithMe(entry))
      return [
        { label: t('panels.files.openItem'), run: () => this.host.open(entry) },
        ...toSide,
        ...this.markItems(entry),
        ...(this.list === 'recent' ? (['separator', { label: t('panels.files.removeFromRecent'), run: () => this.host.recent?.remove([entry]) }, this.clearRecentItem()] as PopupItem[]) : []),
      ];
    const items: PopupItem[] = [
      { label: t('panels.files.openItem'), run: () => this.host.open(entry) },
      ...(this.host.isChat?.(entry) && this.host.openAsDocument ? [{ label: t('panels.files.openAsDocument'), run: () => this.host.openAsDocument!(entry) }] : toSide),
      ...(this.host.canShowInVault?.() ? [{ label: showInFileManagerLabel(), run: () => this.host.showInVault?.({ doc: entry }) }] : []),
      ...(entry.cloud && !entry.encrypted ? [{ label: t('panels.dashboard.share'), run: () => this.host.share(entry.cloud!.id, entry.cloud!.name) }] : []),
      ...this.markItems(entry),
      'separator',
      ...(this.canRename(entry) ? [{ label: menuText(t('chrome.file.rename')), run: () => this.startRename(`doc:${entry.key}`) }] : []),
      { label: t('panels.dashboard.move'), run: () => pickFolder(this.folders, t('panels.dashboard.moveTitle', { name: entry.name }), (id) => outOfReach(this.folders, { kind: 'doc', entry }, id), folderOf(entry, this.folders), (to) => void this.relocate({ kind: 'doc', entry }, to)) },
      // Encrypt… or Decrypt… (a locked document opens by being unlocked, so Open stands for Unlock…).
      ...(entry.locked ? [] : documentItems(entry)),
      { label: t('panels.dashboard.delete'), run: () => void this.ask([], [entry], () => this.host.delete([entry])) },
      // In Recent: taking it off the list, and the whole list, last (as Delete is in the group above).
      ...(this.list === 'recent' ? (['separator', { label: t('panels.files.removeFromRecent'), run: () => this.host.recent?.remove([entry]) }, this.clearRecentItem()] as PopupItem[]) : []),
    ];
    return items;
  }

  private folderItems(folder: Folder, open: boolean): PopupItem[] {
    const deleteFolder: PopupItem = { label: t('panels.dashboard.deleteFolder'), run: () => void this.ask([folder], [], (before) => removeFolderTree(before.folders, before.entries, [folder], (entries, folderIds) => this.host.delete(entries, folderIds))) };
    // A locked folder inside an encrypted one can be unlocked or deleted, nothing else (docs/encrypted-folders.md).
    if (folder.locked && isEncryptedFolder(folder.parentId)) return [...encryptionFolderItems(folder), deleteFolder];
    return [
      { label: open ? t('panels.files.closeFolder') : t('panels.files.openFolder'), run: () => this.toggleFolder(folder.id) },
      ...(this.host.canShowInVault?.() && !folder.encrypted ? [{ label: showInFileManagerLabel(), run: () => this.host.showInVault?.({ folder }) }] : []),
      ...(this.host.shareFolder && this.host.account() && !folder.encrypted ? [{ label: t('panels.dashboard.share'), run: () => this.host.shareFolder!(folder) }] : []),
      // Only when the folder holds something unread (its dot says so): fewer items the rest of the time.
      ...(this.unreadFolders?.has(folder.id) ? [{ label: t('panels.files.markFolderRead'), run: () => this.markFolderRead(folder) }] : []),
      ...folderUpdatesItem(this.host.unread, folder),
      'separator',
      { label: menuText(t('chrome.file.rename')), run: () => this.startRename(folder.id) },
      { label: t('panels.dashboard.move'), run: () => pickFolder(this.folders, t('panels.dashboard.moveTitle', { name: folder.name }), (id) => isInside(this.folders, id, folder.id) || outOfReach(this.folders, { kind: 'folder', folder }, id), folder.parentId, (to) => void this.relocate({ kind: 'folder', folder }, to)) },
      ...encryptionFolderItems(folder),
      deleteFolder,
      'separator',
      ...newMenuItems((kind) => this.host.newDocument(folder.id, kind)),
      { label: menuText(t('chrome.file.newFolder')), run: () => void this.newFolder(folder.id) },
      ...this.newProjectItem(folder.id),
      'separator',
      { label: menuText(t('chrome.file.import')), run: () => this.host.importFile(folder.id) },
      { label: menuText(t('chrome.file.importFolder')), run: () => this.host.importFolder(folder.id) },
      // Last, as in the list's own menu, so the rest stays in step with the folder's menu in File › Open.
      this.collapseItem(),
    ];
  }

  /** What a right click on the empty part offers: the same as on the Documents screen, at the top level. */
  private rootItems(): PopupItem[] {
    return [
      ...newMenuItems((kind) => this.host.newDocument(null, kind)),
      { label: menuText(t('chrome.file.newFolder')), run: () => void this.newFolder(null) },
      ...this.newProjectItem(null),
      'separator',
      { label: menuText(t('chrome.file.import')), run: () => this.host.importFile(null) },
      { label: menuText(t('chrome.file.importFolder')), run: () => this.host.importFolder(null) },
      // Whole-list actions: Mark All as Read only while something is unread (its dot says so); alone, Collapse All joins Import's group.
      'separator',
      ...(this.unreadEntries().length ? [this.markAllItem()] : []),
      this.collapseItem(),
    ];
  }

  /** Mark as Read or Mark as Unread, and whether its updates are tracked, for a document in the account (one only here, or in the vault only, is never unread). */
  private markItems(entry: LibraryEntry): PopupItem[] {
    const unread = this.host.unread;
    if (!unread || !canMark(unread, entry)) return entryUpdatesItem(unread, entry);
    const isUnread = unread.isUnread(entry);
    return [{ label: isUnread ? t('panels.files.markRead') : t('panels.files.markUnread'), run: () => unread.mark([entry], isUnread) }, ...entryUpdatesItem(unread, entry)];
  }

  /** Marks every document in a folder (at any depth) as read. */
  private markFolderRead(folder: Folder): void {
    const unread = this.host.unread;
    if (!unread) return;
    unread.mark(this.entries.filter((e) => unread.isUnread(e) && isInside(this.folders, folderOf(e, this.folders), folder.id)), true);
  }

  /** Mark All as Read: everything there is now counts as seen. */
  private markAllItem(): PopupItem {
    return { label: t('panels.files.markAllRead'), run: () => this.host.unread?.markAll(), disabled: !this.unreadEntries().length };
  }

  /** Collapse All for a right click, as the button on the pane's bar does. */
  private collapseItem(): PopupItem {
    return { label: t('panels.files.collapseAll'), run: () => this.collapseAll(), disabled: !this.anyOpen };
  }

  // --- Several at once ------------------------------------------------------------------------

  /** Two or more rows picked: menus, Delete and dragging act on all of them. */
  private get selecting(): boolean {
    return this.picked.size >= 2;
  }

  /** Picks a row (`pickRow`), and shows it; `say`: from the keyboard, so the count is said. */
  private pick(id: string, keys: { add: boolean; range: boolean }, say = false): void {
    const order = [...this.tree.querySelectorAll<HTMLElement>('.wm-files-row')].map((r) => r.dataset.row!).filter(Boolean);
    const next = pickRow(order, { picked: this.picked, anchor: this.anchor }, id, keys);
    this.picked = next.picked;
    this.anchor = next.anchor;
    this.showPicked(say || keys.add || keys.range);
  }

  /** An arrow key without Shift: the row reached is the one picked, as a click would. */
  private keyMoved(): void {
    const id = (document.activeElement as HTMLElement | null)?.dataset.row;
    if (!id || this.inTrash) return;
    const was = this.selecting;
    this.picked = new Set([id]);
    this.anchor = id;
    this.showPicked(false);
    if (was) announce(t('panels.files.selectionCleared'));
  }

  private clearPicked(): void {
    this.picked.clear();
    this.anchor = null;
    this.showPicked(false);
  }

  /** Marks the picked rows (without drawing the list again); `say`: says how many are picked. */
  private showPicked(say: boolean): void {
    for (const el of this.tree.querySelectorAll<HTMLElement>('.wm-files-row')) this.showPickedOn(el);
    if (say && this.selecting) announce(t('panels.dashboard.selected', { count: this.picked.size }));
  }

  private showPickedOn(el: HTMLElement): void {
    const picked = this.picked.has(el.dataset.row ?? '');
    // Tinted only as part of a selection of several; but the row picked alone is still the selected one, to a screen reader.
    el.classList.toggle('wm-files-selected', this.selecting && picked);
    if (el.getAttribute('role') === 'treeitem') el.setAttribute('aria-selected', String(picked));
  }

  /** The folders and documents of these rows, those that can be moved and deleted here (a file in the vault only can't). */
  private itemsOf(ids: Iterable<string>): Dragged[] {
    const items: Dragged[] = [];
    for (const id of ids) {
      if (id.startsWith('f:')) {
        const folder = this.folders.find((f) => f.id === id.slice(2));
        if (folder) items.push({ kind: 'folder', folder });
      } else {
        const entry = this.entries.find((e) => `d:${e.key}` === id);
        if (entry && !entry.vault) items.push({ kind: 'doc', entry });
      }
    }
    return items;
  }

  private pickedItems(): Dragged[] {
    return this.itemsOf(this.picked);
  }

  /** The menu of several picked rows: Mark as Read or Unread (their documents), Move…, Delete. One group, as few items as do the job. */
  private selectionItems(): PopupItem[] {
    const items = this.pickedItems();
    const docs = items.flatMap((i) => (i.kind === 'doc' ? [i.entry] : []));
    // In Recent, documents shared with the person can be picked too, but only taken off the list (they can't be moved or deleted here).
    const listed = this.list === 'recent' ? (this.host.recent?.entries() ?? []).map((r) => r.entry).filter((e) => this.picked.has(`d:${e.key}`)) : docs;
    const unread = this.host.unread;
    const markable = docs.filter((e) => canMark(unread, e));
    // Mark as Read while any of them is unread; once all are read, Mark as Unread.
    const anyUnread = markable.some((e) => unread!.isUnread(e));
    return [
      ...(markable.length ? [{ label: anyUnread ? t('panels.files.markRead') : t('panels.files.markUnread'), run: () => unread!.mark(markable, anyUnread) }] : []),
      { label: t('panels.dashboard.move'), run: () => this.askMove(items), disabled: !items.length },
      { label: t('panels.dashboard.delete'), run: () => void this.deleteItems(items), disabled: !items.length },
      ...(this.list === 'recent' ? (['separator', { label: t('panels.files.removeFromRecent'), run: () => this.host.recent?.remove(listed), disabled: !listed.length }, this.clearRecentItem()] as PopupItem[]) : []),
    ];
  }

  /** Move… for several: one folder picked for all; what is inside a picked folder goes with it. */
  private askMove(items: Dragged[]): void {
    const { folders, items: docs } = this.outermostOf(items);
    const count = folders.length + docs.length;
    if (!count) return;
    // A folder can't go into itself or anything inside it.
    const excluded = (id: string | null) =>
      folders.some((f) => isInside(this.folders, id, f.id) || outOfReach(this.folders, { kind: 'folder', folder: f }, id)) || docs.some((entry) => outOfReach(this.folders, { kind: 'doc', entry }, id));
    pickFolder(this.folders, t('panels.dashboard.moveSelectedTitle', { count }), excluded, undefined, (to) => void this.moveItems(items, to));
  }

  private outermostOf(items: Dragged[]): { folders: Folder[]; items: LibraryEntry[] } {
    return outermost(this.folders, {
      folders: items.flatMap((i) => (i.kind === 'folder' ? [i.folder] : [])),
      items: items.flatMap((i) => (i.kind === 'doc' ? [i.entry] : [])),
    });
  }

  /** Moves several into `to` (null: the top level), each that isn't there already. */
  private async moveItems(items: Dragged[], to: string | null): Promise<void> {
    const { folders, items: docs } = this.outermostOf(items);
    const moving: Dragged[] = [
      ...docs.filter((entry) => folderOf(entry, this.folders) !== to).map((entry) => ({ kind: 'doc' as const, entry })),
      ...folders.filter((folder) => folder.parentId !== to && folder.id !== to).map((folder) => ({ kind: 'folder' as const, folder })),
    ];
    if (!moving.length) return;
    this.clearPicked();
    // Across the edge of an encrypted folder, each goes on its own, encrypted or decrypted (asked) on the way.
    if (crossesEncryption(moving, to)) {
      // Cancelling one (decrypt it on the way out?) stops the rest.
      for (const item of moving) if (!(await this.relocate(item, to))) return;
      return;
    }
    await this.run(async () => {
      const entries = moving.flatMap((i) => (i.kind === 'doc' ? [i.entry] : []));
      if (entries.length) {
        const moved = moveEntries(entries, to);
        this.entries = withMoved(this.entries, entries, to);
        this.render();
        await moved;
      }
      for (const item of moving) if (item.kind === 'folder') await this.changeFolder(item.folder, { parentId: to });
      if (to !== null) this.toggleFolder(to, true);
    });
  }

  /** Deletes several, after asking once: folders with everything in them, and the documents not already inside one of them. */
  private deleteItems(items: Dragged[]): Promise<void> {
    const { folders, items: docs } = this.outermostOf(items);
    if (!folders.length && !docs.length) return Promise.resolve();
    return this.ask(folders, docs, async (before) => {
      this.clearPicked();
      const inFolders = new Set(folders.flatMap((f) => folderContents(before.folders, before.entries, f).items));
      const loose = docs.filter((e) => !inFolders.has(e));
      if (folders.length) await removeFolderTree(before.folders, before.entries, folders, (entries, folderIds) => this.host.delete([...loose, ...entries], folderIds));
      else await this.host.delete(loose);
    });
  }

  // --- Changes -------------------------------------------------------------------------------

  /** Asks, in a dialog listing all that would go, whether to delete these; if so, runs `remove`. */
  private async ask(folders: Folder[], docs: LibraryEntry[], remove: (before: { folders: Folder[]; entries: LibraryEntry[] }) => Promise<void>): Promise<void> {
    const lines = deletionList(this.folders, this.entries, folders, docs);
    if (await confirmDelete(deleteTitle(folders, docs, lines), lines, { toTrash: true })) {
      // Gone from the list at once; if it fails, the list fetched again brings it back with the reason.
      const before = { folders: this.folders, entries: this.entries };
      // (A listing already on its way was asked for before the delete: the library drops it.)
      const left = withoutDeleted(before.folders, before.entries, folders, docs);
      this.library.update({ folders: left.folders, entries: left.entries });
      await this.run(() => remove(before));
    }
    else this.host.focusEditor();
  }

  /** Runs a change, shows why if it failed, and lists everything again. */
  private async run(change: () => Promise<void>): Promise<void> {
    try {
      await change();
      this.notice.hidden = true;
    } catch (error) {
      this.notice.textContent = t('panels.dashboard.failed', { reason: error instanceof Error ? error.message : String(error) });
      this.notice.hidden = false;
    }
    this.render();
    await this.refresh();
  }

  /** What keeping `typed` as a row's name does (null: nothing, as when it is empty or the same). */
  private renameChange(row: TreeRow<LibraryEntry>, typed: string): (() => Promise<void>) | null {
    if (row.kind === 'folder') {
      const { folder } = row;
      const name = typed.trim();
      return name && name !== folder.name ? () => this.changeFolder(folder, { name }) : null;
    }
    const entry = row.item;
    const name = renamedFileName(entry.name, typed);
    if (!name) return null;
    return async () => {
      // Shown under its new name at once; if saving fails, the list fetched again puts the old one back.
      const renamed = this.host.rename(entry, name);
      this.entries = this.entries.map((e) => (e.key === entry.key ? { ...e, name } : e));
      await renamed;
    };
  }

  /** Once the mouse button is up, and the click that makes has been taken; at once when it isn't down. */
  private afterPress(done: () => void): void {
    if (this.down) this.waiting.push(done);
    else done();
  }

  private pressOver(): void {
    this.down = false;
    for (const done of this.waiting.splice(0)) setTimeout(done, 0);
  }

  private startRename(id: string, opening: LibraryEntry | null = null): void {
    this.opening = opening;
    this.renaming = id;
    this.render();
  }

  /** Whether a document is renamed here: not a file in the vault only, someone else's, a locked one, or one whose name isn't known yet. */
  private canRename(entry: LibraryEntry): boolean {
    return !entry.vault && !isSharedWithMe(entry) && !entry.locked && !entry.unsure;
  }

  /** The document of a row, as it is listed now: its key changes when opening it makes a copy here. */
  private listed(entry: LibraryEntry): LibraryEntry | undefined {
    return this.entries.find((e) => e.key === entry.key) ?? this.entries.find((e) => !!entry.cloud && e.cloud?.id === entry.cloud.id);
  }

  /**
   * The second click of a double-click on a document (the first opened it, at once) starts renaming it. Told by the count of presses, and by
   * where the row of the first was, rather than by `dblclick`: opening the document can redraw the rows, or move it up in Recent, between the
   * clicks or while the button is down, and a row redrawn under a press gets no click.
   */
  private pressed(e: MouseEvent): void {
    this.down = e.button === 0;
    const first = this.clicked;
    const on = (at: MouseEvent) => !!first && at.clientX >= first.at.left && at.clientX < first.at.right && at.clientY >= first.at.top && at.clientY < first.at.bottom;
    this.again = e.detail > 1 && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && this.tree.contains(e.target as Node) && on(e);
    if (!first || !this.again) return void (this.clicked = null);
    if (first.twice) return;
    first.twice = true;
    const released = (up: MouseEvent) => {
      const entry = this.clicked === first && on(up) ? this.listed(first.entry) : undefined; // (null: it became a drag)
      if (entry && this.canRename(entry)) this.startRename(`doc:${entry.key}`, entry);
    };
    window.addEventListener('mouseup', released, { once: true });
  }

  /**
   * A press outside the name field, Tab or F6: what a person leaves the field with, unlike a document taking the keyboard by itself. (A
   * finger's press takes it only once it is lifted.)
   */
  private mayLeave(e: PointerEvent | KeyboardEvent): void {
    if (this.renaming) this.leaving = e instanceof KeyboardEvent ? e.key === 'Tab' || e.key === 'F6' : !(e.target as Element).matches?.('.wm-files-rename');
  }

  /** The document being renamed, to find it by when its key changes under the field (see `listed`). */
  private renamed: LibraryEntry | null = null;

  private followRenamed(): void {
    if (!this.renaming?.startsWith('doc:')) return void (this.renamed = null);
    const key = this.renaming.slice(4);
    const entry = this.entries.find((e) => e.key === key) ?? (this.renamed?.key === key ? this.listed(this.renamed) : undefined);
    if (!entry) return;
    this.renamed = entry;
    this.renaming = `doc:${entry.key}`;
  }

  /**
   * File › New Folder and the bar's button: a new folder where the person is in the tree, inside the folder of the row last
   * picked (a folder itself, or the folder a document is in), or at the top level when no row has been. Trash is left first.
   */
  newFolderHere(): void {
    void this.newFolder(this.folderHere());
  }

  /** File › New Project: as New Folder, a folder where the person is in the tree, with a Project.md in it, ready to be named. */
  newProjectHere(): void {
    void this.newProject(this.folderHere());
  }

  /** Where New Folder and New Project put a folder (see newFolderHere). Trash is left first. */
  private folderHere(): string | null {
    if (this.inTrash) this.leaveTrash();
    if (this.list) this.leaveList();
    const row = this.tabStop;
    let parentId: string | null = null;
    // Rows are `f:<folder id>` and `d:<document key>` (see `row`).
    if (row?.startsWith('d:')) {
      const entry = this.entries.find((e) => `d:${e.key}` === row);
      parentId = entry ? folderOf(entry, this.folders) : null;
    } else if (row?.startsWith('f:') && this.folders.some((f) => `f:${f.id}` === row)) parentId = row.slice(2);
    // A folder that can't take a new one (locked inside an encrypted one, or out of reach) gives way to the top level.
    const target = parentId === null ? null : this.folders.find((f) => f.id === parentId);
    if (target && target.locked) parentId = null;
    return parentId;
  }

  private newProjectItem(parentId: string | null): PopupItem[] {
    return this.host.projects?.available() ? [{ label: t('chat.project.new'), run: () => void this.newProject(parentId) }] : [];
  }

  /** A new project in `parentId`: a folder named New Project (New Project 2… when taken) with a Project.md, open and ready to be named. */
  private async newProject(parentId: string | null): Promise<void> {
    const projects = this.host.projects;
    if (!projects) return;
    await this.run(async () => {
      const taken = new Set(this.folders.filter((f) => f.parentId === parentId).map((f) => f.name.toLowerCase()));
      const base = t('chat.project.newName');
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
      const folder = await createFolder(this.host.account() !== null, name, parentId);
      this.folders = [...this.folders, folder];
      await projects.fill(folder.id);
      if (parentId !== null) this.toggleFolder(parentId, true);
      this.toggleFolder(folder.id, true);
      this.renaming = folder.id;
    });
  }

  /** A new folder in `parentId`, open and ready to be named. */
  private async newFolder(parentId: string | null): Promise<void> {
    await this.run(async () => {
      const folder = await createFolder(this.host.account() !== null, t('panels.dashboard.newFolderName'), parentId);
      this.folders = [...this.folders, folder];
      if (parentId !== null) this.toggleFolder(parentId, true);
      this.renaming = folder.id;
    });
    // `run` lists again, which rebuilds the field: keep it up.
  }

  private async changeFolder(folder: Folder, change: { name?: string; parentId?: string | null }): Promise<void> {
    const updated = updateFolder(this.host.account() !== null, folder, change);
    this.folders = this.folders.map((f) => (f.id === folder.id ? { ...f, ...change } : f));
    this.render();
    const next = await updated;
    this.folders = this.folders.map((f) => (f.id === next.id ? next : f));
  }

  /** Moves one; false when it wasn't (asked about encryption, and cancelled). */
  private relocate(item: Dragged, to: string | null): Promise<boolean> {
    // Into an encrypted folder, what isn't encrypted is encrypted first; out of one, it is decrypted, after asking (docs/encrypted-folders.md).
    return moveAcrossEncryption(item, to, () =>
      this.run(async () => {
        if (item.kind === 'folder') await this.changeFolder(item.folder, { parentId: to });
        else {
          const moved = moveEntries([item.entry], to);
          this.entries = withMoved(this.entries, [item.entry], to);
          this.render();
          await moved;
        }
        if (to !== null) this.toggleFolder(to, true);
      }),
    );
  }

  private canDrop(item: Dragged, to: string | null): boolean {
    return canDrop(this.folders, item, to);
  }

  /**
   * Whether a group dragged together may go into `to`: none of it out of reach or into itself, and something that would move (what is
   * already there stays, as Move… leaves it).
   */
  private groupCanDrop(items: Dragged[], to: string | null): boolean {
    const { folders, items: docs } = this.outermostOf(items);
    const group: Dragged[] = [...folders.map((folder) => ({ kind: 'folder' as const, folder })), ...docs.map((entry) => ({ kind: 'doc' as const, entry }))];
    const already = (item: Dragged) => (item.kind === 'doc' ? folderOf(item.entry, this.folders) === to : item.folder.parentId === to);
    return group.some((item) => !already(item)) && group.every((item) => already(item) || this.canDrop(item, to));
  }

  private makeDraggable(el: HTMLElement, item: Dragged, id: string): void {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      this.clicked = null;
      this.dragged = item;
      this.draggedGroup = this.selecting && this.picked.has(id) ? this.pickedItems() : null;
      this.stopDragWatch?.();
      this.stopDragWatch = whenDragLost(() => {
        if (this.dragged === item) this.endDrag();
      });
      if (e.dataTransfer) {
        if (item.kind === 'doc') setDocumentDrag(e.dataTransfer, item.entry.key, item.entry.name);
        else {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.folder.name);
        }
        const count = this.draggedGroup?.length ?? 1;
        setDragGhost(e, el, { scope: 'wm-files', count: count > 1 ? t('panels.dashboard.items', { count }) : undefined });
      }
    });
    el.addEventListener('dragend', () => this.endDrag());
  }

  /** A drag from here is over: what changed during it is drawn (see `redrawAfterDrag`). */
  private endDrag(): void {
    this.stopDragWatch?.();
    this.stopDragWatch = null;
    this.dragged = null;
    this.draggedGroup = null;
    if (this.redrawAfterDrag && this.visible) {
      this.render();
      this.reveal();
    }
  }

  /**
   * A row (or the tree, for the top level) that takes documents and folders dragged here, and files
   * dropped from the computer, into `folderId`. The folder's own row lights up, whichever row it is over.
   */
  private makeDropTarget(el: HTMLElement, folderId: string | null): void {
    const isRow = el !== this.tree;
    const accepts = (e: DragEvent) => (this.dragged !== null ? (this.draggedGroup ? this.groupCanDrop(this.draggedGroup, folderId) : this.canDrop(this.dragged, folderId)) : isFileDrag(e));
    const lit = (): HTMLElement => (folderId === null ? this.tree : (this.tree.querySelector<HTMLElement>(`[data-row="f:${CSS.escape(folderId)}"]`) ?? el));
    el.addEventListener('dragover', (e) => {
      if (!accepts(e)) {
        // Over a row, a thing that can't go in its folder goes nowhere (not to the top level behind it).
        if (isRow && (this.dragged || isFileDrag(e))) e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = this.dragged ? 'move' : 'copy';
      lit().classList.add('wm-drop');
    });
    el.addEventListener('dragleave', () => lit().classList.remove('wm-drop'));
    el.addEventListener('drop', (e) => {
      lit().classList.remove('wm-drop');
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const item = this.dragged;
      const group = this.draggedGroup;
      this.dragged = null;
      this.draggedGroup = null;
      if (group) return void this.moveItems(group, folderId);
      if (item) return void this.relocate(item, folderId);
      const drop = takeDropped(e.dataTransfer);
      if (!drop) return;
      if (folderId !== null) this.toggleFolder(folderId, true);
      this.host.dropFile(drop, folderId);
    });
  }

  /** Closes every folder, so only the top level shows. */
  private collapseAll(): void {
    if (!this.expanded.size) return;
    // The button greys out once there is nothing left to collapse: the keyboard goes on to the tree rather than being lost.
    const fromButton = document.activeElement === this.collapse;
    this.expanded.clear();
    this.saveExpanded();
    this.render();
    if (fromButton) this.tree.querySelector<HTMLElement>('.wm-files-row[tabindex="0"]')?.focus();
  }

  /** Closes the folders that have locked (and those inside them): while locked they hold only placeholders. */
  private closeLocked(): void {
    const locked = lockedOpen(this.folders, this.expanded);
    if (!locked.length) return;
    for (const id of locked) this.expanded.delete(id);
    this.saveExpanded();
  }

  private toggleFolder(id: string, open = !this.expanded.has(id)): void {
    if (open === this.expanded.has(id)) return;
    if (open) this.expanded.add(id);
    else this.expanded.delete(id);
    this.saveExpanded();
    this.render();
  }

  /** What was saved of the sidebar's place; each list is put back where it was scrolled to as its rows come. */
  private loadView(): FilesView {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(VIEW_KEY);
    } catch {
      // Storage unavailable: the documents show, at the top.
    }
    const view = parseFilesView(saved);
    this.treeRestore = new ScrollRestore(view.treeScroll);
    this.trashRestore = new ScrollRestore(view.trashScroll);
    return view;
  }

  /** Keeps whether Trash is showing and how far each list is scrolled (a hidden list, or one still being put back, keeps what was saved). */
  private saveView(): void {
    try {
      const before = parseFilesView(localStorage.getItem(VIEW_KEY));
      const tree = this.treeRestore.pending || this.tree.hidden ? before.treeScroll : this.tree.scrollTop;
      const trash = this.trashRestore.pending || this.trashView.hidden ? before.trashScroll : this.trashList.scrollTop;
      localStorage.setItem(VIEW_KEY, JSON.stringify({ trash: this.inTrash, treeScroll: tree, trashScroll: trash }));
    } catch {
      // Storage unavailable: the sidebar starts at the top next time.
    }
  }

  private saveExpanded(): void {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...this.expanded]));
    } catch {
      // Storage unavailable: they stay open for this session only.
    }
  }

  /** Makes `row` the one Tab reaches in its tree. */
  private setTabStop(row: HTMLElement): void {
    for (const el of (row.closest('[role="tree"]') ?? this.tree).querySelectorAll<HTMLElement>('.wm-files-row[tabindex="0"]')) if (el !== row) el.tabIndex = -1;
    row.tabIndex = 0;
    this.tabStop = row.dataset.row ?? null;
  }

  private key(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'Escape') {
      // A selection goes first; then, in Trash or Unread, Escape goes back to the documents; there, to the document.
      if (this.selecting && !this.inTrash) {
        this.clearPicked();
        announce(t('panels.files.selectionCleared'));
      } else if (this.inTrash) this.leaveTrash();
      else if (this.list) this.leaveList();
      else this.host.focusEditor();
      return;
    }
    const rows = [...(this.inTrash ? this.trashList : this.tree).querySelectorAll<HTMLElement>('.wm-files-row')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const folderOf = (el: HTMLElement | undefined) => (el?.dataset.row?.startsWith('f:') ? el.dataset.row.slice(2) : null);
    const moveTo = (i: number) => rows[Math.max(0, Math.min(rows.length - 1, i))]?.focus();
    // Picking with the keyboard (not in Trash): Shift+arrows from where it started, Ctrl/Cmd+A all, Delete what is picked.
    const picking = !this.inTrash;
    if (picking && e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const from = rows[at]?.dataset.row;
      if (from && (this.anchor === null || !this.picked.has(this.anchor))) this.anchor = from;
      moveTo(at + (e.key === 'ArrowDown' ? 1 : -1));
      const to = (document.activeElement as HTMLElement | null)?.dataset.row;
      if (to) this.pick(to, { add: false, range: true }, true);
      e.preventDefault();
      return;
    }
    if (picking && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      this.picked = new Set(rows.map((r) => r.dataset.row!).filter(Boolean));
      this.anchor = rows[at]?.dataset.row ?? null;
      this.showPicked(true);
      e.preventDefault();
      return;
    }
    if (picking && (e.key === 'Delete' || e.key === 'Backspace') && at >= 0) {
      const items = this.selecting ? this.pickedItems() : this.itemsOf([rows[at]!.dataset.row!]);
      if (items.length) void this.deleteItems(items);
      e.preventDefault();
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        moveTo(at + 1);
        this.keyMoved();
        break;
      case 'ArrowUp':
        moveTo(at - 1);
        this.keyMoved();
        break;
      case 'Home':
        moveTo(0);
        this.keyMoved();
        break;
      case 'End':
        moveTo(rows.length - 1);
        this.keyMoved();
        break;
      case 'ArrowRight': {
        const id = folderOf(rows[at]);
        if (id) this.toggleFolder(id, true);
        break;
      }
      case 'ArrowLeft': {
        const id = folderOf(rows[at]);
        if (id && this.expanded.has(id)) this.toggleFolder(id, false);
        else {
          // To the folder it is in: the nearest row above that is less deep.
          const level = Number(rows[at]?.getAttribute('aria-level') ?? 1);
          let parent = at - 1;
          while (parent >= 0 && Number(rows[parent]!.getAttribute('aria-level')) >= level) parent--;
          if (parent >= 0) {
            moveTo(parent);
            this.keyMoved();
          }
        }
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  }
}

/** A small computer, beside a file that is on this computer only (drawn, not typed: see AGENTS.md). */
function computerIcon(): SVGSVGElement {
  return smallMark('M1.5 2.5h9v6h-9zM4 10.5h4M6 8.5v2');
}

/** An exclamation mark in a circle, beside a file whose changes couldn't be sent to the account. */
function unsentIcon(): SVGSVGElement {
  return smallMark('M6 1.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9zM6 3.6v3M6 8.3v.1');
}

function smallMark(d: string): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(NS, 'svg');
  icon.setAttribute('viewBox', '0 0 12 12');
  icon.setAttribute('width', '12');
  icon.setAttribute('height', '12');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  icon.append(path);
  return icon;
}
