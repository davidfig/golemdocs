// What the person sees of encryption (docs/encrypted-folders.md): the dialogs that set up a key and unlock with one, the questions before
// encrypting or decrypting, the progress while it is done, and the menu entries the Files pane and File › Open both offer, built here once
// so the two menus cannot differ.
//
// The key field is a password field with a username beside it, so a password manager fills it in (on a computer or a phone) and offers
// to save it at setup, without the key passing through the clipboard.

import { copyText } from '../desktop/bridge.ts';
import type { Folder } from '../folders.ts';
import { t } from '../i18n/index.ts';
import { Unreadable } from '../library.ts';
import type { LibraryEntry } from '../sync.ts';
import { announce } from '../ui/announce.ts';
import { h, modalOpen } from '../ui/dom.ts';
import { choiceButton } from '../ui/dropdown.ts';
import { dialogTitleBar, passwordField, showChoice, showDialog, showForm } from '../ui/popup.ts';
import { progressBar } from '../ui/progressToast.ts';
import type { PopupItem } from '../ui/popupMenu.ts';
import { convertEach, decryptDocument, decryptFolder, encryptDocument, encryptFolder, entriesIn, exclusive, learnEncrypted, purgeReadableTrash, readableTrashIn, type ConvertHost } from './convert.ts';
import { KeyError } from './crypto.ts';
import { confirmKeys, createKey, currentKey, decryptedInVault, hasEncrypted, isEncryptedFolder, isUnlocked, lock, lockSession, setDecryptedInVault, unlock, unlockVersions } from './session.ts';
import { syncedService } from '../desktop/vaultLocation.ts';
import type { HeldAnswer } from '../desktop/vaultHeld.ts';
import type { Left } from '../desktop/vaultRemoval.ts';

/** The hidden username a password manager files the key under. */
const keyUser = () => h('input', { attrs: { type: 'text', name: 'username', autocomplete: 'username', value: t('encryption.keyUser'), hidden: '', 'aria-hidden': 'true', tabindex: '-1' } });

const keyField = (label: string, autocomplete: 'current-password' | 'new-password') => passwordField(label, autocomplete);

const keyProblem = (error: unknown): string | null =>
  error instanceof KeyError ? (error.problem === 'checksum' ? t('encryption.badChecksum') : t('encryption.badFormat')) : null;

/**
 * Asks for the key and unlocks everything it opens. Resolves whether it did. `toEncrypt`: asked for on the way to encrypting something
 * else, where it says the person has a key already, one for everything, so it isn't taken for that document's or folder's own.
 */
export function showUnlock(toEncrypt = false): Promise<boolean> {
  return askForKey(t(toEncrypt ? 'encryption.existingTitle' : 'encryption.unlockTitle'), t(toEncrypt ? 'encryption.existingIntro' : 'encryption.unlockIntro'), t(toEncrypt ? 'encryption.encryptButton' : 'encryption.unlockButton'), unlock);
}

/** Asks for the key a version kept here was sealed with, which may be an earlier one than the person has now: it opens such versions only. */
export function showUnlockVersion(wanted?: string): Promise<boolean> {
  return askForKey(t('encryption.unlockTitle'), t('encryption.versionIntro'), t('encryption.unlockButton'), (text) => unlockVersions(text, wanted));
}

/** Asks for a key, and again until `open` answers that it opened something with it (or the person gives up). */
async function askForKey(title: string, intro: string, button: string, open: (text: string) => Promise<number>): Promise<boolean> {
  const { field, input } = keyField(t('encryption.keyLabel'), 'current-password');
  const done = await showForm(
    title,
    [h('p', { text: intro }), keyUser(), field],
    button,
    async (show) => {
      try {
        if ((await open(input.value)) === 0) {
          show(t('encryption.wrongKey'));
          return null;
        }
        return true;
      } catch (error) {
        show(keyProblem(error) ?? (error as Error).message);
        return null;
      }
    },
  );
  if (done) {
    announce(t('encryption.unlocked'));
    await host?.refresh();
  }
  return done === true;
}

/**
 * The first time: makes a key, shows it to be saved, and asks for it back before going on (proof it was saved: nothing can bring a lost
 * key back). Resolves whether the person finished; if not, the key is forgotten.
 */
export async function showSetup(): Promise<boolean> {
  const key = await createKey();
  const shown = h('code', { class: 'wm-encryption-key', text: key.text, attrs: { tabindex: '0' } });
  const saved = keyField(t('encryption.keyLabel'), 'new-password');
  saved.input.value = key.text;
  saved.field.hidden = true; // there for the password manager to offer to save; the key is read from `shown`
  const copied = h('span', { class: 'wm-encryption-copied', attrs: { role: 'status' } });
  const copy = h('button', { class: 'wm-button', text: t('encryption.copyKey'), attrs: { type: 'button' } });
  copy.addEventListener('click', () => void copyText(key.text).then(() => (copied.textContent = t('encryption.copied'))));
  const confirm = keyField(t('encryption.confirmLabel'), 'current-password');
  confirm.input.name = 'confirm';
  confirm.input.autocomplete = 'off';
  const done = await showForm(
    t('encryption.setupTitle'),
    [h('p', { text: t('encryption.setupIntro') }), keyUser(), saved.field, shown, h('div', { class: 'wm-encryption-row' }, copy, copied), confirm.field],
    t('encryption.setupButton'),
    async (show) => {
      const typed = confirm.input.value.trim().toUpperCase().replace(/[\s-]/g, '');
      if (typed !== key.text.toUpperCase().replace(/-/g, '')) {
        show(t('encryption.confirmMismatch'));
        return null;
      }
      return true;
    },
  );
  if (!done) lock();
  return done === true;
}

/**
 * Makes sure a key is unlocked to encrypt with: the person's, if they have encrypted anything, else a new one set up now. What they have
 * encrypted is checked with the account first, not taken from the library as last listed: offline, or before it is listed, it would look
 * like nothing, and a second key would be made (or a mistyped one used) beside the one their documents need.
 */
export async function ensureKey(): Promise<boolean> {
  if (!host) return false;
  // A key made here or seen to open what they encrypted needs no check.
  if (currentKey()) return true;
  try {
    await learnEncrypted(host.convert());
  } catch {
    showDialog(t('encryption.setupTitle'), h('p', { text: t('encryption.checkFailed') }));
    return false;
  }
  if (isUnlocked() && (await confirmKeys())) return true;
  if (!hasEncrypted()) return showSetup();
  return (await showUnlock(true)) && confirmKeys();
}

/** Locks everything now (after saving what is open, if it is encrypted). */
export async function lockNow(): Promise<void> {
  await lockSession();
  announce(t('encryption.locked'));
}

// --- Encrypting and decrypting -------------------------------------------------------------------------------------------------------

/** What converting needs from the app (main.ts sets it). */
export interface EncryptionHost {
  convert(): ConvertHost;
  /** The library as shown (names opened). */
  folders(): readonly Folder[];
  entries(): readonly LibraryEntry[];
  /** Before converting these: the open document among them is saved and closed (it is opened again after). */
  before(entries: readonly LibraryEntry[]): Promise<void>;
  /** Lists the library again, and opens again what `before` closed. */
  refresh(): Promise<void>;
  after(): void;
  /** The desktop vault folder's path, where an encrypted folder can be decrypted into for a session; null where there is none (a browser, a phone). */
  vaultRoot?(): string | null;
  /** Ends an encrypted folder's time in the vault: what changed there is saved, encrypted, then its files are removed. */
  stopInVault?(folderId: string): Promise<void>;
}

let host: EncryptionHost | null = null;
export function setEncryptionHost(next: EncryptionHost): void {
  host = next;
  watchTyping();
}

/**
 * A small dialog saying how far a conversion has gone, with the shared progress bar; closed when it is done. Modal, so nothing is moved or
 * opened mid-way; nothing in it takes the focus, so the dialog holds it itself, without a focus ring around the whole card.
 */
function progressDialog(title: string): { update(done: number, total: number, text: string): void; close(): void } {
  const dialog = h('dialog', { class: 'wm-dialog wm-form-dialog wm-encryption-progress', attrs: { 'aria-label': title, tabindex: '-1' } });
  const status = h('p', { attrs: { role: 'status' } });
  const bar = progressBar(title);
  dialog.append(dialogTitleBar(title, () => undefined), h('div', { class: 'wm-dialog-body' }, status, bar.element));
  dialog.querySelector('.wm-dialog-close')?.remove(); // it finishes, or fails, on its own
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(dialog);
  dialog.showModal();
  return {
    update: (done, total, text) => {
      status.textContent = text;
      bar.set(total > 0 ? done / total : 0);
    },
    close: () => (dialog.close(), dialog.remove()),
  };
}

/** Runs a conversion with its progress shown, and says how it went. */
async function converting(word: 'encrypt' | 'decrypt', folder: Folder | null, entries: readonly LibraryEntry[], work: (progress: (done: number, total: number) => void) => Promise<void>): Promise<boolean> {
  if (!host) return false;
  // Named for what is happening now, not the question asked before it.
  const name = folder?.name ?? (entries.length === 1 ? entries[0]!.name : null);
  const title =
    name === null
      ? t(word === 'encrypt' ? 'encryption.encryptingManyTitle' : 'encryption.decryptingManyTitle', { count: entries.length })
      : t(word === 'encrypt' ? 'encryption.encryptingTitle' : 'encryption.decryptingTitle', { name });
  const shown = progressDialog(title);
  let failed: unknown = null;
  try {
    await host.before(entries);
    await exclusive(() => work((done, total) => shown.update(done, total, t(word === 'encrypt' ? 'encryption.progress' : 'encryption.progressDecrypt', { done, total }))));
  } catch (error) {
    failed = error;
  } finally {
    shown.close();
    await host.refresh();
    host.after();
  }
  if (failed) {
    // Each document that couldn't be done, when there are several.
    const each = failed instanceof AggregateError ? (failed.errors as Error[]) : [failed as Error];
    showDialog(title, h('div', {}, ...each.map((e) => h('p', { text: e instanceof Unreadable ? e.message : t('encryption.failed', { message: e.message }) }))));
  }
  return !failed;
}

/** Encrypt…: asks, sets up or unlocks the key, and encrypts the documents. */
export async function encryptDocuments(entries: readonly LibraryEntry[], ask = true): Promise<boolean> {
  if (!host || !entries.length) return false;
  const title = entries.length === 1 ? t('encryption.encryptTitle', { name: entries[0]!.name }) : t('encryption.encryptManyTitle', { count: entries.length });
  if (ask && !(await showChoice(title, h('p', { text: t('encryption.encryptIntro') }), [{ label: t('encryption.encryptButton'), value: true, primary: true }]))) return false;
  if (!(await ensureKey())) return false;
  const convert = host.convert();
  const done = await converting('encrypt', null, entries, (progress) => convertEach(entries, (entry) => encryptDocument(entry, convert), progress));
  if (done) announce(t('encryption.encryptedDone'));
  return done;
}

/** Decrypt…: asks, unlocks if need be, and decrypts the documents. */
export async function decryptDocuments(entries: readonly LibraryEntry[], ask = true): Promise<boolean> {
  if (!host || !entries.length) return false;
  const title = entries.length === 1 ? t('encryption.decryptTitle', { name: entries[0]!.name }) : t('encryption.decryptManyTitle', { count: entries.length });
  if (ask && !(await showChoice(title, h('p', { text: t('encryption.decryptIntro') }), [{ label: t('encryption.decryptButton'), value: true, primary: true }]))) return false;
  if (!isUnlocked() && !(await showUnlock())) return false;
  const convert = host.convert();
  const done = await converting('decrypt', null, entries, (progress) => convertEach(entries, (entry) => decryptDocument(entry, convert), progress));
  if (done) announce(t('encryption.decryptedDone'));
  return done;
}

/** Encrypt folder…: asks, sets up or unlocks the key, and encrypts the folder and everything in it. */
export async function encryptFolderNow(folder: Folder, ask = true): Promise<boolean> {
  if (!host) return false;
  const title = t('encryption.encryptTitle', { name: folder.name });
  if (ask && !(await showChoice(title, h('p', { text: t('encryption.encryptFolderIntro') }), [{ label: t('encryption.encryptButton'), value: true, primary: true }]))) return false;
  if (!(await ensureKey())) return false;
  const { convert, folders, entries } = { convert: host.convert(), folders: host.folders(), entries: host.entries() };
  const done = await converting('encrypt', folder, entriesIn(folder, folders, entries), (progress) => encryptFolder(folder, folders, entries, convert, progress));
  if (done) announce(t('encryption.encryptedDone'));
  if (done) await offerToPurgeTrash(folder, folders, convert);
  return done;
}

/**
 * After a folder is encrypted: documents deleted from it before are still readable in the trash until they are deleted for good, which
 * encrypting doesn't reach. Says so and offers to delete them now (it can't be undone, so it asks). Nothing is said when there are none.
 */
async function offerToPurgeTrash(folder: Folder, folders: readonly Folder[], convert: ConvertHost): Promise<void> {
  const trash = await readableTrashIn(folder, folders, convert).catch(() => null);
  const count = trash ? trash.cloud.length + trash.local.length : 0;
  if (!trash || count === 0) return;
  const title = t('encryption.trashTitle', { name: folder.name });
  const purge = await showChoice(title, h('p', { text: t('encryption.trashIntro', { count, name: folder.name }) }), [{ label: t('trash.deleteForever'), value: true, primary: true }]);
  if (!purge) return;
  try {
    await purgeReadableTrash(trash);
    announce(t('encryption.trashPurged', { count }));
  } catch (error) {
    showDialog(title, h('p', { text: t('encryption.failed', { message: (error as Error).message }) }));
  }
}

/** Decrypt folder…: asks, unlocks if need be, and decrypts the folder and everything in it. */
export async function decryptFolderNow(folder: Folder, ask = true): Promise<boolean> {
  if (!host) return false;
  const title = t('encryption.decryptTitle', { name: folder.name });
  if (ask && !(await showChoice(title, h('p', { text: t('encryption.decryptFolderIntro') }), [{ label: t('encryption.decryptButton'), value: true, primary: true }]))) return false;
  if (!isUnlocked() && !(await showUnlock())) return false;
  const { convert, folders, entries } = { convert: host.convert(), folders: host.folders(), entries: host.entries() };
  const done = await converting('decrypt', folder, entriesIn(folder, folders, entries), (progress) => decryptFolder(folder, folders, entries, convert, progress));
  if (done) announce(t('encryption.decryptedDone'));
  return done;
}

/**
 * Before a move into an encrypted folder: what is not encrypted is encrypted first, without asking again (going into that folder means
 * it). Resolves whether the move can go ahead.
 */
export async function encryptForMove(item: { kind: 'doc'; entry: LibraryEntry } | { kind: 'folder'; folder: Folder }, to: string | null): Promise<boolean> {
  if (!isEncryptedFolder(to)) return true;
  if (item.kind === 'doc') return item.entry.encrypted || item.entry.local?.encrypted || item.entry.cloud?.encrypted ? true : encryptDocuments([item.entry], false);
  return item.folder.encrypted ? true : encryptFolderNow(item.folder, false);
}

/** Whether moving `item` to `to` takes something encrypted out of an encrypted folder, into an ordinary place. */
function leavesEncryption(item: { kind: 'doc'; entry: LibraryEntry } | { kind: 'folder'; folder: Folder }, to: string | null): boolean {
  if (isEncryptedFolder(to)) return false;
  if (item.kind === 'doc') return isEncryptedFolder(item.entry.folderId) && !!(item.entry.encrypted || item.entry.local?.encrypted || item.entry.cloud?.encrypted);
  return isEncryptedFolder(item.folder.parentId) && !!item.folder.encrypted;
}

/**
 * A move in the app (dragged, or Move…) across the edge of an encrypted folder (docs/encrypted-folders.md). Into one, what isn't encrypted
 * is encrypted first. Out of one, into an ordinary place, it is decrypted, after asking: it is moved first (the server decrypts nothing
 * while it is inside an encrypted folder), then decrypted, file, name and versions. Cancel leaves it where it was. `move` makes the move.
 * (Moves made in the vault folder never decrypt: nobody is there to ask, so a document moved out there stays encrypted.)
 */
export async function moveAcrossEncryption(item: { kind: 'doc'; entry: LibraryEntry } | { kind: 'folder'; folder: Folder }, to: string | null, move: () => Promise<void>): Promise<boolean> {
  if (!(await encryptForMove(item, to))) return false;
  if (!leavesEncryption(item, to)) {
    await move();
    return true;
  }
  const name = item.kind === 'doc' ? item.entry.name : item.folder.name;
  const asked = await showChoice(t('encryption.moveOutTitle', { name }), h('p', { text: t(item.kind === 'doc' ? 'encryption.moveOutIntro' : 'encryption.moveOutFolderIntro') }), [{ label: t('encryption.moveOutButton'), value: true, primary: true }]);
  if (!asked) return false;
  if (!isUnlocked() && !(await showUnlock())) return false;
  await move();
  if (item.kind === 'doc') await decryptDocuments([item.entry], false);
  else await decryptFolderNow(item.folder, false);
  return true;
}

/** Whether moving these to `to` crosses the edge of an encrypted folder, either way (each is then moved on its own, through `moveAcrossEncryption`). */
export function crossesEncryption(items: readonly ({ kind: 'doc'; entry: LibraryEntry } | { kind: 'folder'; folder: Folder })[], to: string | null): boolean {
  return items.some((item) => leavesEncryption(item, to) || (isEncryptedFolder(to) && (item.kind === 'doc' ? !(item.entry.encrypted || item.entry.local?.encrypted || item.entry.cloud?.encrypted) : !item.folder.encrypted)));
}

// --- Menu entries --------------------------------------------------------------------------------------------------------------------

/** A document's entries, the same in the Files pane and File › Open: Unlock… while locked, else Encrypt… or Decrypt…. */
export function documentItems(entry: LibraryEntry): PopupItem[] {
  if (entry.locked) return [{ label: t('encryption.unlock'), run: () => void showUnlock() }];
  if (entry.encrypted || entry.local?.encrypted || entry.cloud?.encrypted) {
    // Everything in an encrypted folder is encrypted: decrypting one there would leave it where it can't be.
    return isEncryptedFolder(entry.folderId) ? [] : [{ label: t('encryption.decrypt'), run: () => void decryptDocuments([entry]) }];
  }
  return [{ label: t('encryption.encrypt'), run: () => void encryptDocuments([entry]) }];
}

/**
 * A folder's entries, likewise: Unlock… while locked; on the folder that was encrypted, Decrypt folder…, Decrypt into vault folder… (or Stop
 * decrypting in vault folder) in the desktop app, and Lock; on an ordinary one, Encrypt folder….
 */
export function folderItems(folder: Folder): PopupItem[] {
  if (folder.locked) return [{ label: t('encryption.unlock'), run: () => void showUnlock() }];
  if (isEncryptedFolder(folder.parentId)) return [];
  if (!folder.encrypted) return [{ label: t('encryption.encryptFolder'), run: () => void encryptFolderNow(folder) }];
  const vault = host?.vaultRoot?.() ? [decryptedInVault(folder.id) ? { label: t('encryption.vaultStop'), run: () => void stopInVault(folder) } : { label: t('encryption.vaultDecrypt'), run: () => void decryptIntoVault(folder) }] : [];
  return [{ label: t('encryption.decryptFolder'), run: () => void decryptFolderNow(folder) }, ...vault, { label: t('encryption.lock'), run: () => void lockNow() }];
}

// --- Decrypted into the vault folder ------------------------------------------------------------------------------------------------

/**
 * Decrypt into vault folder…: an unlocked encrypted folder's documents written readable to the desktop vault for this session, for ai and
 * other programs to work on, after the risks are said. The server still gets only sealed files (vaultHost.ts seals what comes back). Not
 * where the vault is in a folder another service syncs: it would upload the readable files.
 */
export async function decryptIntoVault(folder: Folder): Promise<boolean> {
  const root = host?.vaultRoot?.();
  if (!root || !folder.encrypted || folder.locked) return false;
  const service = syncedService(root);
  if (service) {
    showDialog(t('encryption.vaultSyncedTitle'), h('p', { text: t('encryption.vaultSynced', { service }) }));
    return false;
  }
  const body = h(
    'div',
    {},
    h('p', { text: t('encryption.vaultIntro') }),
    h('ul', {}, ...[t('encryption.vaultRiskSync'), t('encryption.vaultRiskBackup'), t('encryption.vaultRiskAi')].map((risk) => h('li', { text: risk }))),
    h('p', { text: t('encryption.vaultEnd') }),
  );
  if (!(await showChoice(t('encryption.vaultTitle', { name: folder.name }), body, [{ label: t('encryption.vaultButton'), value: true, primary: true }]))) return false;
  if (!isUnlocked() && !(await showUnlock())) return false;
  setDecryptedInVault(folder.id, true);
  announce(t('encryption.vaultStarted', { name: folder.name }));
  return true;
}

/** What `showLeftInVault` tells. */
export interface VaultNotice extends Left {
  /** The names of folders that may have files left, as the vault folder couldn't be looked at (or not in time). */
  unchecked?: readonly string[];
}

/** The most files named in each list of `showLeftInVault`; the rest are only counted. */
const MOST_NAMED = 10;

function leftList(message: string, paths: readonly string[]): HTMLElement[] {
  if (!paths.length) return [];
  const names = paths.slice(0, MOST_NAMED).map((path) => (path.endsWith('/') ? t('encryption.vaultHidden', { folder: path.slice(0, -1) }) : path));
  return [h('p', { text: message }), h('ul', {}, ...[...names, ...(paths.length > MOST_NAMED ? ['…'] : [])].map((text) => h('li', { text })))];
}

/** How long no key has to have been pressed before the notice opens: it takes the keyboard from whoever is typing. */
const QUIET_MS = 3000;
let lastKey = 0;
let composing = false;
/** A composition with no key pressed for this long has ended without saying so (its field went, say). */
const COMPOSING_MS = 60_000;
/** Watches for typing, from the page's start: some may be under way when the notice comes. */
function watchTyping(): void {
  window.addEventListener('keydown', (e) => ((lastKey = Date.now()), (composing = e.isComposing)), true);
  window.addEventListener('compositionstart', () => ((lastKey = Date.now()), (composing = true)), true);
  window.addEventListener('compositionend', () => ((lastKey = Date.now()), (composing = false)), true);
}

let notice: VaultNotice | null = null;
/** The open dialog's words; null while it is not open. */
let noticeBody: HTMLElement | null = null;
let noticeTimer = 0;

/**
 * Tells the person which files of an encrypted folder are still in the vault folder, readable (desktop/vaultRemoval.ts), documents first. In a
 * dialog, so it is still there for someone who was away when the folder locked: one at a time, with the latest, and not before another modal
 * dialog (the key being typed, say) is closed and they have stopped typing. Null: nothing is left any more, so it closes, or never opens.
 * `seen`: the person closed it, having been told of these (`Left.folders`).
 */
export function showLeftInVault(next: VaultNotice | null, seen: (folders: readonly string[]) => void): void {
  // (What was found before is still so when a folder couldn't be checked now.)
  notice = next?.unchecked && notice ? { ...notice, unchecked: next.unchecked } : next;
  window.clearTimeout(noticeTimer);
  if (!notice) {
    const dialog = noticeBody?.closest('dialog');
    noticeBody = null; // (so closing it isn't taken for the person's)
    dialog?.close();
  } else if (!noticeBody) openNotice(seen);
  else {
    // Only when they changed: a screen reader would lose its place.
    const words = h('div', {}, ...noticeWords(notice));
    if (words.innerHTML !== noticeBody.innerHTML) noticeBody.replaceChildren(...words.childNodes);
  }
}

/** `again`: a sync that looks again is to come. */
function noticeWords({ folders, unsaved, unsynced, unchecked = [] }: VaultNotice, again = true): HTMLElement[] {
  // (Told of by themselves: in no folder that was decrypted into the vault, so there is none to decrypt again.)
  const single = unsaved.filter((path) => folders.includes(path));
  const inFolders = unsaved.filter((path) => !folders.includes(path));
  return [
    ...leftList(t('encryption.vaultLeft', { count: inFolders.length }), inFolders),
    ...leftList(t('encryption.vaultLeftSingle', { count: single.length }), single),
    ...(unchecked.length ? [h('p', { text: t('encryption.vaultUnchecked', { names: unchecked.join(', ') }) })] : []),
    // (No sync comes when the vault folder is no longer in use.)
    ...(unchecked.length && again && host?.vaultRoot?.() ? [h('p', { text: t('encryption.vaultCheckedAgain') })] : []),
    ...leftList(t('encryption.vaultUnsynced', { count: unsynced.length }), unsynced),
  ];
}

const goOn = async (words: HTMLElement[]): Promise<boolean> => !!(await showChoice(t('encryption.vaultNoticeTitle'), h('div', {}, ...words), [{ label: t('encryption.vaultGoOn'), value: true }], { className: 'wm-vault-dialog' }));

/**
 * Whether to leave the vault folder though it can't be reached (`message` says why), so readable files may still be in it: `files`, as far as is
 * known. `mayLose`: going on deletes encrypted documents whose newest text may not be in the vault.
 */
export function leaveUnreachable(message: string, files: readonly string[], mayLose = false): Promise<boolean> {
  const text = t('encryption.vaultUnreachable', { message: message.replace(/\.$/, '') });
  return goOn([...(files.length ? leftList(text, files) : [h('p', { text })]), ...(mayLose ? [h('p', { text: t('encryption.vaultMayLose') })] : [])]);
}

/**
 * Whether to sign out, or clear this browser's data, though these files stay in the vault folder, readable. `held`: ones that may be an encrypted
 * folder's; `only`: ones whose encrypted documents are about to be deleted.
 */
export function leaveReadable(left: VaultNotice, held: readonly string[], only: readonly string[] = []): Promise<boolean> {
  return goOn([...leftList(t('encryption.vaultOnly', { count: only.length }), only), ...noticeWords(left, false), ...(held.length ? [h('p', { text: t('vault.held', { names: held.slice(0, MOST_NAMED).join(', ') + (held.length > MOST_NAMED ? ', …' : '') }) })] : [])]);
}

/** Whether something that comes up unasked has to wait: another modal dialog is open (the key being typed, say), or the person is typing. */
const busy = (): boolean => modalOpen() || Date.now() - lastKey < (composing ? COMPOSING_MS : QUIET_MS);

function openNotice(seen: (folders: readonly string[]) => void): void {
  if (busy()) {
    noticeTimer = window.setTimeout(() => openNotice(seen), 300);
    return;
  }
  const body = (noticeBody = h('div', {}, ...noticeWords(notice!)));
  showDialog(
    t('encryption.vaultNoticeTitle'),
    body,
    () => {
      if (noticeBody !== body) return;
      const { folders } = notice!;
      notice = noticeBody = null;
      seen(folders);
    },
    { unasked: true },
  );
}

/** What becomes of the held files that `askAboutHeld` asks about (desktop/vaultService.ts). */
export interface HeldFiles {
  answer(answers: ReadonlyMap<string, HeldAnswer>): void;
  putOff(files: readonly string[]): void;
}

let askingAboutHeld = false;
/** The files that wait to be asked about unasked, the latest a sync found; null while none do. */
let heldWaiting: readonly string[] | null = null;

/**
 * Asks what files in the vault folder are that may be readable ones of an encrypted folder (docs/encrypted-folders.md, "Held files"): ordinary
 * documents, or the encrypted folder's. For the checked ones; the rest are asked about again. Later, or closing it, leaves them held.
 */
export async function askAboutHeld(files: readonly string[], to: HeldFiles, unasked = false): Promise<void> {
  if (askingAboutHeld || !files.length) return;
  askingAboutHeld = true;
  heldWaiting = null;
  try {
    let left = files;
    while (left.length) {
      const said = await heldQuestion(left, unasked);
      if (!said) break;
      if (said.answer !== 'upload' && !(await ensureKey())) continue;
      if (said.files.length) to.answer(new Map(said.files.map((path) => [path, said.answer])));
      left = left.filter((path) => !said.files.includes(path));
    }
    to.putOff(left);
  } finally {
    askingAboutHeld = false;
  }
}

/** `askAboutHeld`, coming up on its own: once no other modal dialog is open and the person has stopped typing, and after the notice of what is left (`showLeftInVault`). */
export function askAboutHeldUnasked(files: readonly string[], to: HeldFiles): void {
  const waiting = heldWaiting !== null;
  if (askingAboutHeld) return;
  heldWaiting = files;
  const look = (): void => {
    if (!heldWaiting) return; // asked meanwhile, from the Vault Folder dialog
    if (notice || busy()) window.setTimeout(look, 300);
    else void askAboutHeld(heldWaiting, to, true);
  };
  if (!waiting) look();
}

/** The most files listed one by one; more are summed up by the folder they are in, each of which opens to its files. */
const MOST_LISTED = 12;

/** The files to be asked about, each with a checkbox that puts it in `chosen` or takes it out. */
function heldList(files: readonly string[], chosen: Set<string>): HTMLElement {
  const checkbox = (label: string, checked: boolean, change: (on: boolean) => void) => {
    const box = h('input', { attrs: { type: 'checkbox' } });
    box.checked = checked;
    box.addEventListener('change', () => change(box.checked));
    return { box, row: h('label', { class: 'wm-find-case' }, box, label) };
  };
  const choose = (path: string, on: boolean) => void (on ? chosen.add(path) : chosen.delete(path));
  const list = (label: string, items: Node[]) => h('ul', { class: 'wm-vault-folders', attrs: { 'aria-label': label } }, ...items.map((item) => h('li', {}, item)));
  if (files.length <= MOST_LISTED) return list(t('encryption.heldList'), files.map((path) => checkbox(path, true, (on) => choose(path, on)).row));
  const groups = new Map<string, string[]>();
  for (const path of files) {
    const folder = path.includes('/') ? path.slice(0, path.indexOf('/')) : '';
    const inside = groups.get(folder);
    if (inside) inside.push(path);
    else groups.set(folder, [path]);
  }
  return list(
    t('encryption.heldList'),
    [...groups].map(([folder, inside]) => {
      const name = folder || t('encryption.heldTop');
      const boxes = new Map<string, HTMLInputElement>();
      const all = checkbox(t('encryption.heldGroup', { folder: name, count: inside.length }), true, (on) => {
        for (const path of inside) choose(path, on);
        for (const box of boxes.values()) box.checked = on;
      });
      const details = h('details', {}, h('summary', { text: t('encryption.heldShow', { folder: name }) }));
      // Filled when it is first opened: there may be thousands.
      details.addEventListener('toggle', () => {
        if (boxes.size) return;
        const rows = inside.map((path) => {
          const { box, row } = checkbox(path, chosen.has(path), (on) => {
            choose(path, on);
            const count = inside.filter((p) => chosen.has(p)).length;
            all.box.checked = count === inside.length;
            all.box.indeterminate = count > 0 && count < inside.length;
          });
          boxes.set(path, box);
          return row;
        });
        details.append(list(name, rows));
      });
      return h('div', {}, all.row, details);
    }),
  );
}

async function heldQuestion(files: readonly string[], unasked: boolean): Promise<{ files: string[]; answer: HeldAnswer } | null> {
  const encrypted = () => (host?.folders() ?? []).filter((f) => f.encrypted && !isEncryptedFolder(f.parentId));
  if (!encrypted().length) await host?.refresh(); // (just started: the library may not be listed yet)
  const folders = encrypted();
  // (Another may have opened while the library was listed, or between two questions.)
  if (unasked) while (modalOpen() || notice) await new Promise((resolve) => window.setTimeout(resolve, 300));
  const chosen = new Set(files);
  const nameOf = (id: string) => folders.find((f) => f.id === id)?.name ?? '';
  const folder = choiceButton({ label: t('encryption.heldFolder'), groups: () => [{ values: folders.map((f) => f.id) }], name: nameOf, fill: true }, (id) => folder.set(id));
  if (folders.length) folder.set(folders[0]!.id);
  const body = h(
    'div',
    { class: 'wm-vault-choice' },
    h('p', { text: t('encryption.heldIntro') }),
    heldList(files, chosen),
    h('p', { class: 'wm-hint', text: t('encryption.heldHow') }),
    ...(folders.length > 1 ? [h('div', { class: 'wm-form-field' }, h('span', { text: t('encryption.heldFolder') }), folder.el)] : []),
  );
  const encrypt = folders.length > 1 ? t('encryption.heldEncryptChosen') : t('encryption.heldEncrypt', { name: folders[0]?.name ?? '' });
  const said = await showChoice<'upload' | 'encrypt'>(
    t('encryption.heldTitle'),
    body,
    [{ label: t('encryption.heldUpload'), value: 'upload' }, ...(folders.length ? [{ label: encrypt, value: 'encrypt' as const, primary: true }] : [])],
    { className: 'wm-vault-dialog', cancel: t('encryption.heldLater'), unasked },
  );
  return said && { files: files.filter((path) => chosen.has(path)), answer: said === 'upload' ? 'upload' : { folder: folder.value } };
}

/** Stop decrypting in vault folder: its files are taken out of the vault (any change made there is saved first, sealed). */
export async function stopInVault(folder: Folder): Promise<void> {
  announce(t('encryption.vaultStopped'));
  if (host?.stopInVault) await host.stopInVault(folder.id);
  else setDecryptedInVault(folder.id, false);
}
