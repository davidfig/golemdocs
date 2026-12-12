// The desktop app's native side (desktop/src-tauri): one folder on this computer, the vault, that the page can list,
// read, write and delete files in. In a browser none of it exists and `desktopBridge()` is null.
//
// There is no `@tauri-apps/api` package: the shell injects `window.__TAURI__` (`withGlobalTauri`), and the few
// calls the page makes are typed here. Which commands a page may call at all is decided by
// desktop/src-tauri/capabilities/default.json, not by this file.

import { t } from '../i18n/index.ts';
import type { LocalFile } from './vaultPlan.ts';

interface TauriCore {
  invoke<T>(command: string, args?: Record<string, unknown>, options?: { headers?: Record<string, string> }): Promise<T>;
}

export interface DesktopBridge {
  /** The folder is fixed (iCloud Drive on a phone): there is nothing to choose or stop. */
  readonly fixed: boolean;
  /** The vault folder, or null when none is chosen. */
  root(): Promise<string | null>;
  /** Asks the person for a folder (a native dialog). Null if they cancel. */
  choose(): Promise<string | null>;
  /**
   * Starts keeping the folder a new desktop install uses (`GolemDocs` in the home folder), unless one is in use already,
   * and returns the folder. Null where there is no such folder, or in a shell too old to have one.
   */
  useDefault(): Promise<string | null>;
  /** Stops using the folder; its files stay. */
  forget(): Promise<void>;
  /** Shows the vault folder in Finder (Explorer, the file manager). */
  reveal(): Promise<void>;
  /**
   * Shows a file or folder of the vault (`/` between names) selected in Finder (File Explorer, the file manager); one not on
   * disk yet shows the folder it would be in. A shell too old to select one shows the vault folder.
   */
  revealItem(path: string): Promise<void>;
  /** Whether the app may read and write in the folder; rejects with the reason. The first call on a protected folder makes macOS ask the person. */
  check(): Promise<void>;
  /** Opens the system's privacy settings for files and folders (macOS). */
  openPrivacy(): Promise<void>;
  scan(): Promise<LocalFile[]>;
  read(path: string): Promise<Uint8Array>;
  /**
   * An address the web view's <video> and <audio> can play a vault file from, read in ranges as it plays (the shell's
   * `golemvault:` scheme), so a file of any size never crosses whole. Null in a shell too old to serve one.
   */
  mediaUrl(path: string): Promise<string | null>;
  /** Writes through a temporary file and a rename. Returns the new modification time in milliseconds. */
  write(path: string, bytes: Uint8Array): Promise<number>;
  remove(path: string): Promise<void>;
  /** Every folder in the vault, empty ones included; null in a shell too old to list them. */
  folders(): Promise<string[] | null>;
  /** Makes a folder (and the ones it is in); one already there is fine. */
  makeFolder(path: string): Promise<void>;
  /** Removes a folder if nothing is in it: true when it is gone, false when it holds something and was left. */
  removeFolder(path: string): Promise<boolean>;
  /**
   * Gives a file dates (milliseconds since 1970; either may be left out). A creation date only moves earlier, and is ignored
   * where the system can't set one (Linux). Returns the file's modification time after, or null when the shell is too old to date files.
   */
  setTimes(path: string, times: { created?: number; modified?: number }): Promise<number | null>;
  /**
   * Whether the system marks a vault file as downloaded from the internet (macOS quarantine, Windows' Zone.Identifier): an HTML page so
   * marked is from elsewhere (docs/html-pages.md §1). False where the system has no such mark; null in a shell too old to tell, which
   * page view counts as downloaded (a page from the vault folder is foreign until marked as the person's).
   */
  downloaded(path: string): Promise<boolean | null>;
  /** Adds a line to the app's log file (desktop/src-tauri/src/log.rs). Never rejects: a shell too old to keep a log, or a failed write, is skipped. */
  log?(line: string): Promise<void>;
}

/**
 * True when the shell rejected a call because it has no such command, or does not allow the page that command: the page is
 * the live website, so it can be newer than the installed shell. Tauri rejects with a string ("Command x not found",
 * "x not allowed by ACL"). A page must keep working against the previous shell: see docs/architecture/desktop-release.md.
 */
export function isMissingCommand(error: unknown): boolean {
  return /^Command \S+ not found|\bnot allowed by ACL\b|\bnot allowed\. Command not found\b/i.test(error instanceof Error ? error.message : String(error));
}

/** A command only a newer shell has; the message says to update the app. */
export class ShellTooOldError extends Error {
  constructor() {
    super(t('vault.shellTooOld'));
    this.name = 'ShellTooOldError';
  }
}

/** Calls a command that a shell older than this page may not have, and throws `ShellTooOldError` when it doesn't. */
async function needsNewerShell<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw isMissingCommand(error) ? new ShellTooOldError() : error;
  }
}

function shellCore(): TauriCore | null {
  const found = (globalThis as { __TAURI__?: { core?: TauriCore } }).__TAURI__?.core;
  return found && typeof found.invoke === 'function' ? found : null;
}

const BASE64_PIECE = 0x8000;

/** Bytes as base64 text, a piece at a time (one call with millions of arguments overflows the stack). */
export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === 'function') return native.call(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_PIECE) binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_PIECE));
  return btoa(binary);
}

/** The bytes base64 text stands for. */
export function fromBase64(text: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array }).fromBase64;
  if (typeof native === 'function') return native(text);
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** What the system calls its file manager, for "Show in Finder". */
export function fileManagerName(platform: string = navigator.platform): string {
  return /Mac/.test(platform) ? 'Finder' : /Win/.test(platform) ? 'File Explorer' : 'Files';
}

/** "Show in Finder" ("Show in File Explorer", "Show in Files"), the same words in every menu that offers it. */
export const showInFileManagerLabel = (): string => t('dialogs.sync.vault.reveal', { manager: fileManagerName() });

/** True on a phone or tablet (iOS, Android, and an iPad that reports itself as a Mac). */
export function isTouchDevice(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  return /iPhone|iPad|iPod|Android/i.test(nav.userAgent) || (/Mac/.test(nav.platform) && nav.maxTouchPoints > 1);
}

/** True inside the iOS or Android app: the same shell as the desktop app, with none of its native commands. */
export const isMobileApp = (): boolean => shellCore() !== null && isTouchDevice();

/** True in the iOS app (an iPhone or iPad running the shell). */
export const isIosApp = (nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean => shellCore() !== null && isTouchDevice(nav) && !/Android/i.test(nav.userAgent);

// The menu bar and the updater are desktop only (desktop/src-tauri/src/lib.rs).
function tauriCore(): TauriCore | null {
  return isTouchDevice() ? null : shellCore();
}

/** The native side, or null when the page is running in a browser. */
export function desktopBridge(): DesktopBridge | null {
  // The vault is on desktop and in the iOS app (its folder is in iCloud Drive and cannot be chosen).
  const core = isIosApp() ? shellCore() : tauriCore();
  if (!core) return null;
  const bytes = (data: unknown): Uint8Array => (data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data as ArrayLike<number>));
  // Files go as base64 text, which crosses as one string however the web view carries it (raw bytes become a JSON array of
  // numbers when it falls back to postMessage: far too slow for a large file). A shell without those commands takes the raw form.
  let base64 = true;
  let dating = true;
  let logging = true;
  const ms = (time: number | undefined) => (time === undefined || !Number.isFinite(time) ? null : Math.max(0, Math.round(time)));
  return {
    fixed: isIosApp(),
    root: () => core.invoke<string | null>('vault_root'),
    choose: () => core.invoke<string | null>('vault_choose'),
    useDefault: () => core.invoke<string | null>('vault_use_default').catch((error: unknown) => {
      if (isMissingCommand(error)) return null;
      throw error;
    }),
    forget: () => core.invoke<void>('vault_forget'),
    reveal: () => needsNewerShell(() => core.invoke<void>('vault_reveal')),
    revealItem: (path) =>
      core.invoke<void>('vault_reveal_item', { path }).catch((error: unknown) => {
        if (!isMissingCommand(error)) throw error;
        return needsNewerShell(() => core.invoke<void>('vault_reveal'));
      }),
    // Only there to make macOS ask for access: an older shell has no such step, and its sync fails with its own error if it can't read the folder.
    check: () => core.invoke<void>('vault_check').catch((error: unknown) => {
      if (!isMissingCommand(error)) throw error;
    }),
    openPrivacy: () => needsNewerShell(() => core.invoke<void>('vault_open_privacy')),
    scan: async () => (await core.invoke<{ path: string; size: number; mtimeMs: number }[]>('vault_scan')).map(({ path, size, mtimeMs }) => ({ path, size, mtimeMs })),
    async read(path) {
      if (base64) {
        try {
          return fromBase64(await core.invoke<string>('vault_read_base64', { path }));
        } catch (error) {
          if (!isMissingCommand(error)) throw error;
          base64 = false;
        }
      }
      return bytes(await core.invoke<unknown>('vault_read', { path }));
    },
    async write(path, data) {
      if (base64) {
        try {
          return await core.invoke<number>('vault_write_base64', { path, data: toBase64(data) });
        } catch (error) {
          if (!isMissingCommand(error)) throw error;
          base64 = false;
        }
      }
      // The bytes are the body and the path rides in a header, percent-encoded because a header is ASCII.
      return core.invoke<number>('vault_write', data as unknown as Record<string, unknown>, { headers: { path: encodeURIComponent(path).replace(/%2F/gi, '/') } });
    },
    remove: (path) => core.invoke<void>('vault_remove', { path }),
    downloaded: (path) =>
      core.invoke<boolean>('vault_downloaded', { path }).then(
        (marked) => marked === true,
        (error: unknown) => {
          if (isMissingCommand(error)) return null;
          throw error;
        },
      ),
    mediaUrl: (path) =>
      core.invoke<string>('vault_media_url', { path }).catch((error: unknown) => {
        if (isMissingCommand(error)) return null;
        throw error;
      }),
    // An older shell lists files only: the sync then keeps the folders it can see through them, as it did before.
    folders: () => core.invoke<string[]>('vault_folders').catch((error: unknown) => {
      if (isMissingCommand(error)) return null;
      throw error;
    }),
    makeFolder: (path) => needsNewerShell(() => core.invoke<void>('vault_make_folder', { path })),
    removeFolder: (path) => needsNewerShell(() => core.invoke<boolean>('vault_remove_folder', { path })),
    // Dates are a nicety: an older shell has no such command, and its files keep the dates the disk gave them.
    async setTimes(path, { created, modified }) {
      if (!dating) return null;
      try {
        return await core.invoke<number>('vault_set_times', { path, createdMs: ms(created), modifiedMs: ms(modified) });
      } catch (error) {
        if (!isMissingCommand(error)) throw error;
        dating = false;
        return null;
      }
    },
    async log(line) {
      if (!logging) return;
      try {
        await core.invoke<void>('app_log', { line });
      } catch (error) {
        if (isMissingCommand(error)) logging = false;
      }
    },
  };
}

/** Updating the app's shell (the page is the website and updates itself). The endpoint and the key that signatures are checked against are in tauri.conf.json. */
export interface DesktopUpdater {
  /** The update on offer, or null when this version is the latest. Rejects when the update server can't be reached. */
  check(): Promise<{ version: string; notes: string | null } | null>;
  /** Downloads, verifies and installs the update, then restarts the app (so it only returns by rejecting). */
  install(): Promise<void>;
}

export function desktopUpdater(): DesktopUpdater | null {
  const core = tauriCore();
  if (!core) return null;
  return {
    check: () => core.invoke<{ version: string; notes: string | null } | null>('update_check'),
    install: () => core.invoke<void>('update_install'),
  };
}

/** The native menu bar (macOS): the page sends its menus, a click comes back as the item's id. */
export interface DesktopMenu {
  set(menus: unknown): Promise<void>;
  /** Calls `callback` with the id of each item chosen. Returns a function that stops listening. */
  onClick(callback: (id: string) => void): Promise<() => void>;
}

interface TauriEvents {
  listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void>;
}

export function desktopMenu(): DesktopMenu | null {
  const tauri = (globalThis as { __TAURI__?: { core?: TauriCore; event?: TauriEvents } }).__TAURI__;
  const core = isTouchDevice() ? undefined : tauri?.core;
  const events = tauri?.event;
  if (!core || typeof core.invoke !== 'function' || !events) return null;
  return {
    set: (menus) => core.invoke<void>('set_native_menu', { menus }),
    onClick: (callback) => events.listen<string>('native-menu', (event) => callback(event.payload)),
  };
}

/**
 * Printing in the Mac app, whose web view ignores `print()` and can't open a tab: the PDF opens in Preview. Null anywhere else.
 * `open` rejects with `ShellTooOldError` in a shell without the command.
 */
export function macPrinter(): { open(name: string, bytes: Uint8Array): Promise<void> } | null {
  const core = tauriCore();
  if (!core || !/Mac/.test(navigator.platform)) return null;
  return { open: (name, bytes) => needsNewerShell(() => core.invoke<void>('print_open_pdf', { name, data: toBase64(bytes) })) };
}

/**
 * The Mac app's close, minimize and zoom buttons: `center` puts them in the middle of a row `height` points tall at the window's top
 * (the page's own top row), or with null where macOS has them. Null anywhere else. A shell too old to move them leaves them where
 * they are.
 */
export function macWindowButtons(): { center(height: number | null): void } | null {
  const core = tauriCore();
  if (!core || !/Mac/.test(navigator.platform)) return null;
  return {
    center: (height) =>
      void core.invoke<void>('window_buttons_center', { height }).catch((error: unknown) => {
        if (!isMissingCommand(error)) console.warn('Could not move the window buttons:', error);
      }),
  };
}

/** True inside the desktop app. */
export const isDesktopApp = (): boolean => tauriCore() !== null;

/** A model endpoint set up on this computer (docs/ai-chat.md). Its key, if any, stays in the shell. */
export interface LlmProvider {
  id: string;
  kind: 'anthropic' | 'openai';
  label: string;
  baseUrl: string;
  hasKey: boolean;
}

/** A failed model call: the HTTP status (0 when no answer came, or it was stopped) and what the endpoint said. */
export class LlmError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(body || `HTTP ${status}`);
    this.name = 'LlmError';
  }
  get cancelled(): boolean {
    return this.status === 0 && this.body === 'cancelled';
  }
}

/**
 * The AI chat's model calls, made by the shell (desktop/src-tauri/src/llm.rs): the page can't reach `localhost`, and never sees a
 * key. Null outside the desktop app. Every call rejects with `ShellTooOldError` in a shell without the commands.
 */
export interface LlmBridge {
  providers(): Promise<LlmProvider[]>;
  /** Adds (no `id`) or changes a provider. `key`: a new key, `''` to forget it, left out to keep it (when the address is unchanged). */
  save(input: { id?: string; kind: LlmProvider['kind']; label: string; baseUrl?: string; key?: string }): Promise<LlmProvider>;
  remove(id: string): Promise<void>;
  /** The provider's `/models` answer, parsed. */
  models(provider: string): Promise<unknown>;
  /** Sends `body` (the API's own JSON) and calls `line` with each line of the streamed answer. Resolves with the HTTP status. */
  stream(provider: string, body: string, id: string, line: (text: string) => void): Promise<number>;
  cancel(id: string): Promise<void>;
  /**
   * Fetches a web page or file for the chat's `web_fetch` (desktop/src-tauri/src/web.rs): public addresses only, signed out, cut
   * off past 20 MB. `id` names it for `cancel`. An answer with an error status resolves; no answer rejects with `LlmError`.
   */
  fetch(url: string, id: string): Promise<WebPage>;
  /** Ollama on this computer, for the guided setup (docs/ai-chat.md). */
  ollama: OllamaBridge;
}

/** A web page or file as the shell fetched it. `url`: where it ended up, after redirects. */
export interface WebPage {
  status: number;
  url: string;
  contentType: string;
  bytes: Uint8Array;
  truncated: boolean;
}

/** What the shell knows of Ollama on this computer. `version`: its server answered (`null`: not running). */
export interface OllamaStatus {
  installed: boolean;
  version: string | null;
  /** The computer's memory in bytes (0: unknown). */
  memory: number;
}

/**
 * Ollama's own server on this computer (localhost:11434), reached through the shell (llm.rs), which allows only these calls.
 * Each rejects with `ShellTooOldError` in a shell without them, and with `LlmError` when Ollama fails.
 */
export interface OllamaBridge {
  status(): Promise<OllamaStatus>;
  /** One of Ollama's API calls (`version`, `tags`, `ps`, `show`, `create`), its answer parsed. */
  call(path: 'version' | 'tags' | 'ps' | 'show' | 'create', body?: unknown): Promise<unknown>;
  /** Downloads a model, calling `line` with each line of progress (JSON). `id` names it for `LlmBridge.cancel`. */
  pull(model: string, id: string, line: (text: string) => void): Promise<number>;
  /** Opens Ollama's download page in the browser. */
  openDownload(): Promise<void>;
}

interface TauriChannel<T> {
  onmessage: (message: T) => void;
}

/** The shell's errors from llm.rs are `{"status", "body"}` JSON; anything else (a missing command) is passed on as it is. */
function llmFailure(error: unknown): unknown {
  if (isMissingCommand(error)) return new ShellTooOldError();
  try {
    const parsed = JSON.parse(String(error)) as { status?: unknown; body?: unknown };
    if (typeof parsed.status === 'number') return new LlmError(parsed.status, String(parsed.body ?? ''));
  } catch {
    // not one of ours
  }
  return error;
}

export function llmBridge(): LlmBridge | null {
  const tauri = (globalThis as { __TAURI__?: { core?: TauriCore & { Channel?: new <T>() => TauriChannel<T> } } }).__TAURI__;
  const core = isTouchDevice() ? null : tauri?.core;
  if (!core || typeof core.invoke !== 'function') return null;
  const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    try {
      return await core.invoke<T>(command, args);
    } catch (error) {
      throw llmFailure(error);
    }
  };
  return {
    providers: () => call<LlmProvider[]>('llm_providers'),
    save: (input) => call<LlmProvider>('llm_provider_save', { input }),
    remove: (id) => call<void>('llm_provider_remove', { id }),
    models: async (provider) => JSON.parse(await call<string>('llm_models', { provider })) as unknown,
    stream(provider, body, id, line) {
      const Channel = core.Channel;
      if (!Channel) return Promise.reject(new ShellTooOldError());
      const onEvent = new Channel<string>();
      onEvent.onmessage = line;
      return call<number>('llm_stream', { provider, body, id, onEvent });
    },
    cancel: (id) => call<void>('llm_cancel', { id }),
    async fetch(url, id) {
      const page = await call<Omit<WebPage, 'bytes'> & { body: string }>('web_fetch', { url, id });
      return { status: page.status, url: page.url, contentType: page.contentType, bytes: fromBase64(page.body), truncated: page.truncated };
    },
    ollama: {
      status: () => call<OllamaStatus>('ollama_status'),
      call: async (path, body) => JSON.parse(await call<string>('ollama_request', { path, ...(body !== undefined && { body: JSON.stringify(body) }) })) as unknown,
      pull(model, id, line) {
        const Channel = core.Channel;
        if (!Channel) return Promise.reject(new ShellTooOldError());
        const onEvent = new Channel<string>();
        onEvent.onmessage = line;
        return call<number>('ollama_pull', { model, id, onEvent });
      },
      openDownload: () => call<void>('ollama_open_download'),
    },
  };
}

/**
 * `golemdocs://` links and vault files the desktop app was opened with (desktop/src-tauri/src/link.rs), taken once each.
 * Null in a browser or on a phone; in a shell too old to have them, `pending` gives none.
 */
export function linkBridge(): { pending(): Promise<string[]> } | null {
  const core = tauriCore();
  if (!core) return null;
  let missing = false;
  return {
    async pending() {
      if (missing) return [];
      try {
        return await core.invoke<string[]>('link_pending');
      } catch (error) {
        if (!isMissingCommand(error)) throw error;
        missing = true;
        return [];
      }
    },
  };
}

/**
 * Opens a web, mail or phone address outside the app: in a new tab, or in the desktop app (whose web view does nothing with
 * `window.open`) in the system's browser through the shell (`link_open_external`). Rejects with `ShellTooOldError` in a shell
 * without the command.
 */
export async function openExternal(url: string): Promise<void> {
  const core = tauriCore();
  if (!core) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await needsNewerShell(() => core.invoke<void>('link_open_external', { url: new URL(url, globalThis.location?.href).href }));
}

/**
 * Puts text on the clipboard. In the Mac app a command from the menu bar is no click in the page, so the web view refuses the
 * page's own clipboard: the shell copies it (`clipboard_write_text`). Anywhere else, or in an older shell, the page's own.
 */
export async function copyText(text: string): Promise<void> {
  const core = tauriCore();
  if (core) {
    try {
      return await core.invoke<void>('clipboard_write_text', { text });
    } catch (error) {
      if (!isMissingCommand(error)) throw error;
    }
  }
  return navigator.clipboard.writeText(text);
}
