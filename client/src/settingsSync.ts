// Interface settings kept in the account, so a person finds the app as they left it on another computer.
// The settings are the browser-storage keys below; the layout of the toolbars, the sizes and positions
// of panels and icons, and what each document remembers (zoom, scroll) stay on the device, as screens differ.
// A phone has settings of its own: a profile ('mobile') kept apart from a computer's ('desktop'). What says where files are, rather than
// how the app looks, is one setting for both (`EVERYWHERE`), kept in the computer's profile.
//
// On load the account's settings are compared with this browser's (`planSync`): what the account has
// that this browser hasn't changed since the last sync is applied, and the page is told which keys came
// down so it can show them (`SETTING_APPLIED` in main.ts) without loading again; what this browser changed
// is sent. Later changes are sent as they happen, and what another device changes is taken while the page is open
// (as it comes back to the front, and every 30 s while it is shown), the same way.

export type Profile = 'desktop' | 'mobile';

/** The browser-storage keys that are kept in the account. */
const KEYS = [
  'golem.theme', // color scheme
  'golem.appearance', // light, dark or automatic
  'golem.darkPages',
  'wm.locale', // language
  'wm-shortcuts', // custom keyboard shortcuts
  'word.autoFormat',
  'word.replacements.v1', // the user's own replacement list for autocorrect
  'word.autoCorrect', // smart quotes, dashes and the other autocorrect rules turned off
  'word.spelling.asYouType',
  'word.spelling.grammar',
  'word.userDictionary.v1',
  'word.spelling.ignored.v1', // what is ignored in each document, by the document's account id
  'golem.newKinds', // the types File › New offers, last used first
  'golem.diary', // the folder and file name of diary entries (File › Today's Diary Entry)
  'golem.newVersion.off', // "Don't show again" on the new-version note
  'word.viewMode', // the view every kind of file shared before each kept its own: still the default for a paged kind with none
  'word.viewModes', // View › Print Layout / Flow, for each kind of file
  'word.formattingMarks',
  'word.ruler',
  'word.collapsePages', // View › Hide Space Between Pages
  'word.footer', // status bar
  'word.footerWords', // what the status bar's word count shows (Tools › Word Count)
  'word.fullScreenMenus', // Tools › Options: keep the menu bar in full screen
  'word.scrollPastEnd', // Tools › Options: scroll half a screen past the end of the document
  'word.flow', // Flow view's options: line length, page break rules, focus mode, typewriter scrolling, outline panel
  'golem.modes', // View › Modes: each mode's name and the view choices it holds (which one is on stays on the device)
  'golem.macInAppMenu', // Tools › Options: menus in the window on a Mac
  'golem.macHideTitleRow', // Tools › Options: no title row on a Mac
  'golem.screenReader', // Tools › Screen Reader Mode
  'golem.mediaCaptions', // captions on audio and video (Playback › Captions)
  'golem.caretWidth', // Tools › Options › Accessibility
  'golem.caretBlink',
  'golem.playAnimations', // Tools › Options › Accessibility: animated pictures play
  'word.toolbarsShown', // View › Toolbars › Show Toolbars
  'word.toolbarsOneRow', // View › Toolbars › Show on One Row
  'wm.largeWrap',
  'vector.selectAfterPencil', // drawing options (Tools › Options)
  'vector.returnToSelect',
  'vector.pencilSmoothing',
  'vector.penPressure',
  'vector.nudgeSize', // the Nudge brush (its options strip)
  'vector.nudgeStrength',
  'golem.liveBackgroundLimit', // Tools › Options: the largest live block update done in the background (a phone's is its own)
  'golem.autoUpdate', // Tools › Options › Update automatically (the desktop app)
  'golem.chat.changes', // Tools › Options › AI: the AI chat makes changes without asking
  'golem.sharedVaultOff', // the folders shared with this person that the vault keeps no copy of (vaultShared.ts)
  'golem.sharedVaultFolders', // the folders of each shared folder left out of the vault (vaultShared.ts)
] as const;

export type SyncedKey = (typeof KEYS)[number];
export const SYNCED_KEYS: readonly string[] = KEYS;
/** The keys a phone shares with a computer: two folders for one diary would give a day two entries. */
const EVERYWHERE: readonly string[] = ['golem.diary'];

/** A phone or tablet (a touch screen with nothing to hover with), whose settings are its own. */
export function settingsProfile(): Profile {
  try {
    return matchMedia('(pointer: coarse) and (hover: none)').matches ? 'mobile' : 'desktop';
  } catch {
    return 'desktop';
  }
}

/** A setting's text, or null when it is not set (so, at its default). */
export type Values = Record<string, string | null>;

export interface Plan {
  /** What to take from the account into this browser. */
  apply: Values;
  /** What to send to the account. */
  push: Values;
}

/**
 * What to do about each setting. `local` is this browser's values, `base` what both agreed on at the
 * last sync (null: never synced), and `cloud` what the account has (a key it lacks was never set).
 * Never synced, the account wins where it has a value (a new computer looks like the others), and
 * this browser's own values go up where it has none. After that, a setting changed here goes up and
 * one changed only in the account comes down.
 */
export function planSync(local: Values, base: Values | null, cloud: Values): Plan {
  const apply: Values = {};
  const push: Values = {};
  for (const key of SYNCED_KEYS) {
    const mine = local[key] ?? null;
    const inCloud = key in cloud;
    const theirs = cloud[key] ?? null;
    if (base === null || !(key in base)) {
      if (inCloud) {
        if (theirs !== mine) apply[key] = theirs;
      } else if (mine !== null) push[key] = mine;
    } else if (mine !== (base[key] ?? null)) {
      if (!inCloud || theirs !== mine) push[key] = mine;
    } else if (inCloud && theirs !== mine) {
      apply[key] = theirs;
    }
  }
  return { apply, push };
}

/** What changed here since `base`, to send. */
export function changedSince(local: Values, base: Values): Values {
  const changed: Values = {};
  for (const key of SYNCED_KEYS) if ((local[key] ?? null) !== (base[key] ?? null)) changed[key] = local[key] ?? null;
  return changed;
}

const META_KEY = 'golem.settingsSync';

interface Meta {
  user: string;
  profile: Profile;
  base: Values;
}

function readLocal(): Values {
  const values: Values = {};
  for (const key of SYNCED_KEYS) {
    try {
      values[key] = localStorage.getItem(key);
    } catch {
      values[key] = null;
    }
  }
  return values;
}

function readMeta(user: string, profile: Profile): Values | null {
  try {
    const meta = JSON.parse(localStorage.getItem(META_KEY) ?? 'null') as Meta | null;
    return meta && meta.user === user && meta.profile === profile && meta.base && typeof meta.base === 'object' ? meta.base : null;
  } catch {
    return null;
  }
}

function writeMeta(user: string, profile: Profile, base: Values): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify({ user, profile, base } satisfies Meta));
  } catch {
    // Storage blocked: the next load starts from the account again.
  }
}

/** Where the settings go and come from (the account's server). */
export interface SettingsApi {
  get(profile: Profile): Promise<Record<string, { value: string | null }>>;
  put(profile: Profile, values: Values): Promise<void>;
}

export const serverSettings: SettingsApi = {
  async get(profile) {
    const response = await fetch(`/api/preferences?profile=${profile}`);
    if (!response.ok) throw new Error(String(response.status));
    return ((await response.json()) as { prefs: Record<string, { value: string | null }> }).prefs;
  },
  async put(profile, values) {
    const keys = Object.keys(values);
    // The server takes a few at a time.
    for (let at = 0; at < keys.length; at += 20) {
      const prefs = Object.fromEntries(keys.slice(at, at + 20).map((k) => [k, values[k]!]));
      const response = await fetch('/api/preferences', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile, prefs }), keepalive: true });
      if (!response.ok) throw new Error(String(response.status));
    }
  },
};

/** The account's settings for a profile, with those that are the same everywhere. */
async function getAll(api: SettingsApi, profile: Profile): Promise<Values> {
  const [own, desktop] = await Promise.all([api.get(profile), profile === 'desktop' ? null : api.get('desktop')]);
  const values: Values = {};
  for (const [key, entry] of Object.entries(own)) if (!desktop || !EVERYWHERE.includes(key)) values[key] = entry.value;
  if (desktop) for (const key of EVERYWHERE) if (key in desktop) values[key] = desktop[key]!.value;
  return values;
}

/** Sends settings changed here, each to the profile that keeps it. */
async function putAll(api: SettingsApi, profile: Profile, values: Values): Promise<void> {
  if (profile === 'desktop') return api.put(profile, values);
  const pick = (everywhere: boolean): Values => Object.fromEntries(Object.entries(values).filter(([key]) => EVERYWHERE.includes(key) === everywhere));
  for (const [to, sent] of [[profile, pick(false)], ['desktop', pick(true)]] as const) if (Object.keys(sent).length) await api.put(to, sent);
}

const WATCH_MS = 2000;
/** How often an open page asks the account for settings changed on another device (and whenever it comes back to the front). */
const PULL_MS = 30_000;

/**
 * One round with the account: what it has that this browser hasn't changed since `base` is put in browser storage, and what this
 * browser changed is sent. Returns the new base and the keys taken from the account. Throws when the account can't be reached.
 */
async function reconcile(user: string, profile: Profile, base: Values | null, api: SettingsApi): Promise<{ base: Values; applied: SyncedKey[] }> {
  const cloud = await getAll(api, profile);
  const local = readLocal();
  const plan = planSync(local, base, cloud);
  if (Object.keys(plan.push).length) await putAll(api, profile, plan.push);
  const next: Values = { ...local, ...plan.push };
  const applied: SyncedKey[] = [];
  for (const [key, value] of Object.entries(plan.apply)) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      next[key] = value;
      applied.push(key as SyncedKey);
    } catch {
      // Storage blocked: nothing can be kept here.
    }
  }
  writeMeta(user, profile, next);
  return { base: next, applied };
}

/**
 * Brings this browser and the account's settings together for `user`, then keeps sending what changes here, and keeps taking
 * what another device changed (each time the page comes back to the front, and every so often while it is shown).
 * Settings taken from the account are in browser storage by the time `applied` hears their keys: it shows them.
 */
export async function syncSettings(user: string, options: { api?: SettingsApi; profile?: Profile; applied: (keys: SyncedKey[]) => void; watchChanges?: boolean }): Promise<void> {
  const api = options.api ?? serverSettings;
  const profile = options.profile ?? settingsProfile();
  let round: { base: Values; applied: SyncedKey[] };
  try {
    round = await reconcile(user, profile, readMeta(user, profile), api);
  } catch {
    return; // Offline or the account is unreachable: this browser's settings stand until the next load.
  }
  if (options.watchChanges ?? true) watch({ user, profile, base: round.base, api, sending: false, applied: options.applied });
  // Last, and outside the `try`: trouble showing a setting is not the account being out of reach.
  if (round.applied.length) options.applied(round.applied);
}

interface Watch {
  user: string;
  profile: Profile;
  base: Values;
  api: SettingsApi;
  /** A send or a pull is under way: the next waits for the following tick. */
  sending: boolean;
  applied: (keys: SyncedKey[]) => void;
}

let watched: Watch | null = null;
let watching: number | undefined;
let pulling: number | undefined;
let listening = false;

/** Stops sending (signed out, or no longer syncing). */
export function stopSettingsSync(): void {
  window.clearInterval(watching);
  window.clearInterval(pulling);
  watched = null;
}

async function send(watch: Watch): Promise<void> {
  if (watch.sending) return;
  const changed = changedSince(readLocal(), watch.base);
  if (!Object.keys(changed).length) return;
  watch.sending = true;
  try {
    await putAll(watch.api, watch.profile, changed);
    watch.base = { ...watch.base, ...changed };
    writeMeta(watch.user, watch.profile, watch.base);
  } catch {
    // Tried again at the next check.
  } finally {
    watch.sending = false;
  }
}

/** Takes what another device changed in the account (and sends what changed here meanwhile), and shows it. */
export function pullSettings(): Promise<void> {
  return watched ? pull(watched) : Promise.resolve();
}

async function pull(watch: Watch): Promise<void> {
  if (watch.sending) return;
  watch.sending = true;
  let applied: SyncedKey[] = [];
  try {
    const round = await reconcile(watch.user, watch.profile, watch.base, watch.api);
    watch.base = round.base;
    applied = round.applied;
  } catch {
    // Offline: tried again later.
  } finally {
    watch.sending = false;
  }
  if (applied.length && watched === watch) watch.applied(applied);
}

/** Sends a setting changed here soon after, and as the page is left; takes one changed elsewhere as the page comes back, and every so often. */
function watch(mine: Watch): void {
  stopSettingsSync();
  watched = mine;
  watching = window.setInterval(() => void send(mine), WATCH_MS);
  pulling = window.setInterval(() => {
    if (document.visibilityState === 'visible') void pull(mine);
  }, PULL_MS);
  if (listening) return;
  listening = true;
  const leaving = (): void => {
    if (watched) void send(watched);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leaving();
    else void pullSettings();
  });
  window.addEventListener('focus', () => void pullSettings());
  window.addEventListener('pagehide', leaving);
}
