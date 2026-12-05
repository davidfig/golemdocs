// Go Back and Go Forward (File menu, the Standard toolbar's arrows): the documents opened in this tab, in the order they were opened.
// They are the browser's own history, so the browser's Back button, the arrows and the keys all step through the same list. Every
// history entry the app makes (address.ts for a document, the Documents screen for its own steps) goes through `pushEntry` or
// `replaceEntry`, which put an id in its state and note what it is in a log kept for the tab (sessionStorage, which a reload keeps,
// as it keeps the history). Back and Forward then know how far to step (`history.go`) to reach the previous document, skipping the
// Documents screen's steps and the No Document screen. Opening the document a step names is popstate's job (main.ts), as for the
// browser's Back button. Only the first pane's document is in the address, so only its documents are in the list.

/** One history entry: the document it shows (a source, as `?doc=` has it), or null for the Documents screen's steps. */
export interface NavEntry {
  id: number;
  doc: string | null;
}

/** A place Back or Forward can go: `delta` steps through the history, to `doc`. */
export interface NavTarget {
  delta: number;
  doc: string;
}

/** At most this many entries are kept: the oldest go first. */
const LIMIT = 200;

/** Not a document to go back to: nothing open. */
const skipped = (doc: string | null): doc is null => doc === null || doc === 'none';

/** The log itself, pure (tested): what each history entry of the tab is. */
export class NavLog {
  constructor(
    public entries: NavEntry[] = [],
    public next = 1,
  ) {}

  /** A new entry after the one `current` names (Forward's entries are dropped, as the browser drops them); returns its id. */
  push(current: number | undefined, doc: string | null): number {
    const at = this.indexOf(current);
    // Not in the log (a step made before it, or a new tab): the log starts again from here.
    this.entries = at < 0 ? [] : this.entries.slice(0, at + 1);
    const id = this.next++;
    this.entries.push({ id, doc });
    if (this.entries.length > LIMIT) this.entries.splice(0, this.entries.length - LIMIT);
    return id;
  }

  /** The entry `current` names now shows `doc`; returns its id (a new one, starting the log again, when it isn't in the log). */
  replace(current: number | undefined, doc: string | null): number {
    const at = this.indexOf(current);
    if (at >= 0) {
      this.entries[at].doc = doc;
      return this.entries[at].id;
    }
    const id = this.next++;
    this.entries = [{ id, doc }];
    return id;
  }

  /**
   * Where Back (`-1`) or Forward (`1`) can go from the entry `current` names, nearest first: each document once per run of
   * entries showing it, never the one shown now, never the Documents screen's steps or nothing open.
   */
  targets(current: number | undefined, direction: -1 | 1): NavTarget[] {
    const at = this.indexOf(current);
    if (at < 0) return [];
    const out: NavTarget[] = [];
    const here = this.entries[at].doc;
    let last = here;
    for (let i = at + direction; i >= 0 && i < this.entries.length; i += direction) {
      const doc = this.entries[i].doc;
      if (skipped(doc) || doc === last || doc === here) continue;
      out.push({ delta: i - at, doc });
      last = doc;
    }
    return out;
  }

  private indexOf(id: number | undefined): number {
    return id === undefined ? -1 : this.entries.findIndex((e) => e.id === id);
  }
}

// --- The tab's log ---------------------------------------------------------------------------------------------------------------

const STORAGE_KEY = 'golem.nav.v1';

function load(): NavLog {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as { entries?: NavEntry[]; next?: number } | null;
    if (saved && Array.isArray(saved.entries) && typeof saved.next === 'number') return new NavLog(saved.entries, saved.next);
  } catch {
    // Storage blocked or spoiled: start again.
  }
  return new NavLog();
}

let log: NavLog | null = null;
const theLog = (): NavLog => (log ??= load());

function save(): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ entries: theLog().entries, next: theLog().next }));
  } catch {
    // Storage blocked: the list lasts as long as the page.
  }
}

/** The id the current history entry was given, if it has one. */
const currentId = (): number | undefined => {
  const id = (history.state as { navId?: unknown } | null)?.navId;
  return typeof id === 'number' ? id : undefined;
};

/** What an entry with this state and address shows: the Documents screen's steps show no document. */
function docOf(state: unknown, url: string): string | null {
  if ((state as { dashboard?: unknown } | null)?.dashboard) return null;
  const at = new URL(url, location.href);
  const doc = at.searchParams.get('doc');
  if (doc) return doc;
  // A built-in document at a path of its own (address.ts): its name is the path's.
  const path = at.pathname.replace(/^\/+/, '');
  return path && !path.includes('/') ? path : null;
}

/** `history.pushState`, noting the new entry. */
export function pushEntry(state: object | null, url: string): void {
  const id = theLog().push(currentId(), docOf(state, url));
  save();
  history.pushState({ ...state, navId: id }, '', url);
}

/** `history.replaceState`, noting what the entry shows now. */
export function replaceEntry(state: object | null, url: string): void {
  const id = theLog().replace(currentId(), docOf(state, url));
  save();
  history.replaceState({ ...state, navId: id }, '', url);
}

/** Where Back (`-1`) or Forward (`1`) can go now, nearest first. */
export function navTargets(direction: -1 | 1): NavTarget[] {
  return theLog().targets(currentId(), direction);
}

/** Steps `delta` entries through the history; the popstate that follows opens the document there. */
export function navGo(delta: number): void {
  if (delta) history.go(delta);
}
