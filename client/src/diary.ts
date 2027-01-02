// File › Today's Diary Entry: opens the entry of the current day and makes it if it isn't there. Where entries go is a setting
// that follows the account: a folder and a file name in which YYYY, MM and DD stand for the year, month and day,
// and MMM for the month's short name.
//
// Everything here is told what it needs by a host (main.ts), so the rules (never two entries for one day, never a plain entry
// beside a locked one) can be tested without a page.

import { folderNameKey } from '@golemdocs/ops';
import { pathKey, safeName } from './desktop/vaultPlan.ts';
import { cleanDocumentName } from './documentName.ts';
import { folderOf, type Folder } from './folders.ts';
import type { LibraryEntry } from './sync.ts';
import type { DocumentKind } from './ui/actions.ts';
import { FORMATS } from './ui/formats.ts';
import { NEW_KINDS } from './ui/newKinds.ts';

/** Kept in this browser and followed to the others (see settingsSync.ts). */
export const DIARY_KEY = 'golem.diary';

/** Where entries go, as typed: `Diary/YYYY` and `YYYY-MM-DD.md`. */
export interface DiaryPattern {
  folder: string;
  file: string;
}

/** Why a pattern can't be used; `text` is the name or extension at fault. */
export interface DiaryProblem {
  problem: 'folderEmpty' | 'fileEmpty' | 'badName' | 'parts' | 'repeated' | 'extension';
  field: 'folder' | 'file';
  text?: string;
}

/** A day's entry: its folders from the top, its name with its extension, and what it is made as. */
export interface DiaryPath {
  folders: string[];
  name: string;
  kind: DocumentKind;
}

/** A run of the parts with no Latin letter beside it, so the MM of COMMUTE is no month (and those of YYYY年MM月DD日 are parts). */
const PARTS = /(?<!\p{Script=Latin})(?:YYYY|MMM?|DD)+(?!\p{Script=Latin})/gu;
/** Each part of a run. */
const PART = /YYYY|MMM?|DD/g;
/** MMM: English on every device and in every language, or one diary would have a folder in each. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** More Ms in a run than any part has: they could be read as MMM and M, or as MM twice. */
function longMonth(name: string): string | undefined {
  const runs = [...name.matchAll(/(?<!\p{Script=Latin})[YMD]+(?!\p{Script=Latin})/gu)].map(([run]) => run);
  return runs.find((run) => /^(?:YYYY|DD|M)+$/.test(run) && run.match(/M+/g)?.every((m) => m.length > 1) && /M{4}/.test(run))?.match(/M{4,}/)![0];
}
/** What was meant as a part but isn't one (YY, YYYYY, DDD). */
const NEARLY = /(?<!\p{Script=Latin})(?:Y{2,}|D{3,})(?!\p{Script=Latin})/gu;
/** The first of the parts in a name that is there twice, or is nearly one. */
function wrongPart(name: string): string | undefined {
  const long = longMonth(name);
  if (long) return long;
  const parts = [...name.matchAll(PARTS)].flatMap(([run]) => run.match(PART)!);
  return parts.find((part, i) => parts.indexOf(part) !== i) ?? [...name.matchAll(NEARLY)].find(([run]) => run !== 'YYYY')?.[0];
}
const tidy = (name: string): string => name.normalize('NFC').replace(/\s+/g, ' ').trim();

/** The extension of a file name, with its dot; none when what follows the last dot has no letter in it ("2026.12.29"). */
const extensionOf = (name: string): string => /\.(?=[^.]*\p{L})[^.\s]+$/u.exec(name)?.[0] ?? '';

/** The path of the entry of `day` (in the device's time zone), or why the pattern can't give one. */
export function diaryPath(pattern: DiaryPattern, day: Date): DiaryPath | DiaryProblem {
  const values: Record<string, string> = {
    YYYY: String(day.getFullYear()).padStart(4, '0'),
    MM: String(day.getMonth() + 1).padStart(2, '0'),
    MMM: MONTHS[day.getMonth()]!,
    DD: String(day.getDate()).padStart(2, '0'),
  };
  const used = new Set<string>();
  const fill = (text: string): string =>
    text.replace(PARTS, (run) =>
      run.replace(PART, (part) => {
        used.add(part === 'MMM' ? 'MM' : part);
        return values[part]!;
      }),
    );
  const named = pattern.folder.split('/').map(tidy).filter(Boolean);
  for (const [field, names] of [['folder', named], ['file', [tidy(pattern.file)]]] as const) {
    const text = names.map(wrongPart).find((part) => part !== undefined);
    if (text !== undefined) return { problem: 'repeated', field, text };
  }
  const folders = named.map(fill);
  if (!folders.length) return { problem: 'folderEmpty', field: 'folder' };
  const badFolder = folders.find((name) => safeName(name) !== name);
  if (badFolder !== undefined) return { problem: 'badName', field: 'folder', text: badFolder };
  let name = fill(tidy(pattern.file));
  if (!name) return { problem: 'fileEmpty', field: 'file' };
  if (safeName(name) !== name || cleanDocumentName(name) !== name) return { problem: 'badName', field: 'file', text: name };
  // (The Dec of `YYYY.DD.MMM` is none.)
  const extension = /\.(?:YYYY|MMM?|DD)+$/.test(tidy(pattern.file)) ? '' : extensionOf(name);
  if (!extension) name += '.md';
  const kind = extension ? NEW_KINDS.find((k) => FORMATS[k].extensions[0] === extension.toLowerCase()) : 'md';
  if (!kind) return { problem: 'extension', field: 'file', text: extension };
  // Without one of them an entry of another month or year would be opened as today's.
  if (used.size < 3) return { problem: 'parts', field: 'file' };
  return { folders, name, kind };
}

/** The setting, or null while it isn't set (or can't be used). */
export function diaryPattern(): DiaryPattern | null {
  try {
    const saved = JSON.parse(localStorage.getItem(DIARY_KEY) ?? 'null') as Partial<DiaryPattern> | null;
    if (typeof saved?.folder !== 'string' || typeof saved.file !== 'string') return null;
    const pattern = { folder: saved.folder, file: saved.file };
    return 'problem' in diaryPath(pattern, new Date()) ? null : pattern;
  } catch {
    return null;
  }
}

export function setDiaryPattern(pattern: DiaryPattern): void {
  try {
    localStorage.setItem(DIARY_KEY, JSON.stringify(pattern));
  } catch {
    // Not remembered: it is asked for again next time.
  }
}

/** What is at a path: the entry; something locked that may be it; or nothing, with the folder it can be made in and those still to make. */
export type DiaryPlace = { at: 'entry'; entry: LibraryEntry; /** How many there are for the day. */ count: number } | { at: 'locked' } | { at: 'none'; parentId: string | null; missing: string[] };

const folderKey = (name: string): string => folderNameKey(name.normalize('NFC'));

/**
 * Looks for a path in the library, comparing names as the vault does. Of folders that share a name all are looked in, so an entry in the
 * second is not made again in the first. A locked name can't be read, so it counts as possibly the one looked for. `unfiled`: entries
 * waiting to be put in their folder, which count as there.
 */
export function findDiaryEntry(path: DiaryPath, entries: readonly LibraryEntry[], folders: readonly Folder[], unfiled: readonly Unfiled[] = []): DiaryPlace {
  const waiting = entries.filter((e) => !e.locked && unfiled.some((u) => u.id === e.local?.id && samePath(u, path) && waitsWhereMade(u, e, folders)));
  const place = findFiled(path, entries, folders, waiting);
  return place.at !== 'entry' && waiting[0] ? { at: 'entry', entry: waiting[0], count: waiting.length } : place;
}

function findFiled(path: DiaryPath, entries: readonly LibraryEntry[], folders: readonly Folder[], waiting: readonly LibraryEntry[]): DiaryPlace {
  let at: (Folder | null)[] = [null];
  for (const [i, name] of path.folders.entries()) {
    const inside = folders.filter((f) => at.some((parent) => (parent?.id ?? null) === f.parentId));
    const named = inside.filter((f) => folderKey(f.name) === folderKey(name)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    if (named.some((f) => f.locked)) return { at: 'locked' };
    if (!named.length) {
      // Inside an encrypted folder, a locked folder's name is hidden (a locked one elsewhere shows its own).
      if (inside.some((f) => f.locked && at.some((parent) => parent?.id === f.parentId && parent?.encrypted))) return { at: 'locked' };
      return { at: 'none', parentId: at[0]?.id ?? null, missing: path.folders.slice(i) };
    }
    at = named;
  }
  const ids = new Set(at.map((f) => f?.id ?? null));
  const here = entries.filter((e) => !e.vault && ids.has(folderOf(e, folders)));
  const made = (e: LibraryEntry): number => e.cloud?.createdAt ?? Infinity;
  const found = here.filter((e) => !e.locked && pathKey(e.name) === pathKey(path.name)).sort((a, b) => (made(a) === made(b) ? a.key.localeCompare(b.key) : made(a) - made(b)));
  if (found[0]) return { at: 'entry', entry: found[0], count: new Set([...found, ...waiting]).size };
  if (here.some((e) => e.locked)) return { at: 'locked' };
  return { at: 'none', parentId: at[0]?.id ?? null, missing: [] };
}

// --- Entries made before their folder could be ------------------------------------------------------------------------------------
// The account's folders are made in the account first, so offline an entry in a new one (each January's first) is made in the nearest
// folder there is. Where it belongs is kept in this browser, and it is put there once the account answers (`fileDiary` in main.ts).

/** An entry made in `at`, the nearest folder there was, that belongs at a path. */
export interface Unfiled {
  /** Its copy in this browser. */
  id: string;
  /** The account it is in; null for one of this browser's own. */
  owner: string | null;
  at: string | null;
  folders: string[];
  name: string;
}

const UNFILED_KEY = 'golem.diary.unfiled';

const samePath = (a: Pick<DiaryPath, 'folders' | 'name'>, b: Pick<DiaryPath, 'folders' | 'name'>): boolean =>
  pathKey(a.name) === pathKey(b.name) && a.folders.length === b.folders.length && a.folders.every((name, i) => folderKey(name) === folderKey(b.folders[i]!));

/** Whether an entry is still where it was made, under its name: one the person has moved or renamed since is where they want it. */
export const waitsWhereMade = (unfiled: Unfiled, entry: LibraryEntry, folders: readonly Folder[]): boolean => folderOf(entry, folders) === unfiled.at && pathKey(entry.name) === pathKey(unfiled.name);

/** Whether a file of the vault folder is the entry of a path. */
export function isDiaryFile(path: DiaryPath, file: string): boolean {
  const folders = file.split('/');
  return samePath({ name: folders.pop()!, folders }, path);
}

export const unfiledEntries = (): Unfiled[] => storedList<Unfiled>(UNFILED_KEY);
export const keepUnfiled = (list: readonly Unfiled[]): void => storeList(UNFILED_KEY, list);

/**
 * An entry made before the server had said who is signed in, for the account that was last (`Making.owner`). If that one turns out not to
 * be signed in, or has no sync, its documents are out of view, so the entry becomes this browser's own (`releaseEarly` in main.ts).
 */
export type Early = Omit<Unfiled, 'at' | 'owner'> & { owner: string };

const EARLY_KEY = 'golem.diary.early';
export const earlyEntries = (): Early[] => storedList<Early>(EARLY_KEY);
export const keepEarlyEntries = (list: readonly Early[]): void => storeList(EARLY_KEY, list);

function storedList<T extends Early | Unfiled>(key: string): T[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(list) ? (list as T[]).filter((u) => typeof u?.id === 'string' && typeof u.name === 'string' && Array.isArray(u.folders)) : [];
  } catch {
    return [];
  }
}

function storeList(key: string, list: readonly unknown[]): void {
  try {
    if (list.length) localStorage.setItem(key, JSON.stringify(list));
    else localStorage.removeItem(key);
  } catch {
    // Not remembered: it stays where it was made.
  }
}

// --- Opening it -------------------------------------------------------------------------------------------------------------------

/** One press of the command, for the pane it was pressed in. What is typed there from then on is kept for the entry. */
export interface DiaryTurn {
  /** Whether nothing else was asked for in the pane since. */
  current(): boolean;
  /** Whether that pane still has the keyboard. */
  here(): boolean;
  /** Covers the pane while something is waited for; false before a question is asked. */
  cover(on: boolean): void;
  /** Nothing opens: the pane is as it was, and what was typed is offered back. */
  end(): void;
  /** Opens the entry (or goes to it), and puts what was typed at its end. */
  open(entry: LibraryEntry): Promise<void>;
  /** Makes the entry, with what was typed in it; resolves once it is in the library. */
  make(path: DiaryPath, parentId: string | null): Promise<void>;
}

export interface DiaryHost {
  now(): Date;
  pattern(): DiaryPattern | null;
  /** Resolves once the account's settings are here, or after a moment. */
  settings(): Promise<void>;
  /** Asks for the setting and keeps it; null if the person gives up. */
  ask(): Promise<DiaryPattern | null>;
  library(): { entries: readonly LibraryEntry[]; folders: readonly Folder[]; unfiled: readonly Unfiled[] };
  unlocked(): boolean;
  /** Asks for the key; whether it was given. */
  unlock(): Promise<boolean>;
  /** Something there stays locked with the key given. */
  stillLocked(): void;
  /** There are several entries for the day: the first made is opened. */
  several(count: number): void;
  /** One has been made. Says so where it isn't where the person would look for it: outside the account, whose sign-in has run out. */
  made(): void;
  begin(): DiaryTurn;
  /** Resolves once the person has stopped typing: a question asked before that would be answered by what they type. */
  paused(): Promise<void>;
  /** Brings the library up to date with the vault folder and the account, for a moment at most. */
  refresh(path: DiaryPath, fresh: boolean): Promise<{ /** The account answered. */ answered: boolean; /** The entry is in the vault folder, but wasn't taken in. */ onDisk: boolean }>;
  /** The entry is only in the vault folder so far: a second one is not made at its path. */
  notSynced(): void;
  /** Makes the folders missing below `parentId`: the last one, or null when that can't be done now. */
  folders(missing: readonly string[], parentId: string | null): Promise<string | null>;
  /** Runs `work` while no other tab of this browser does the same. */
  alone(work: () => Promise<void>): Promise<void>;
}

/** File › Today's Diary Entry for one page. */
export class DiaryOpener {
  private turn: DiaryTurn | null = null;
  /** The latest press that the one under way doesn't answer: made after going on to something else, or in another pane. */
  private next: DiaryTurn | null = null;
  private running: Promise<void> | null = null;
  private asking = false;

  constructor(private readonly host: DiaryHost) {}

  open(): Promise<void> {
    if (this.running) {
      const latest = this.next ?? this.turn;
      if (!this.asking && !(latest?.current() && latest.here())) {
        this.next?.end();
        this.next = this.host.begin();
      }
      return this.running;
    }
    this.running = this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<void> {
    this.turn = this.host.begin();
    while (this.turn) {
      const turn: DiaryTurn = this.turn;
      try {
        if (!turn.current() || !(await this.once(turn))) turn.end();
      } catch (error) {
        turn.end();
        this.next?.end();
        this.next = null;
        throw error;
      } finally {
        this.turn = this.next;
        this.next = null;
      }
    }
  }

  private async asked<T>(turn: DiaryTurn, question: () => Promise<T>): Promise<T | null> {
    await this.host.paused();
    if (!turn.current()) return null;
    this.asking = true;
    turn.cover(false);
    try {
      return await question();
    } finally {
      this.asking = false;
    }
  }

  /** Whether the entry opened. */
  private async once(turn: DiaryTurn): Promise<boolean> {
    const { host } = this;
    let pattern = host.pattern();
    if (!pattern) {
      turn.cover(true);
      await host.settings(); // a new computer hasn't got them yet
      if (!turn.current()) return false;
      pattern = host.pattern() ?? (await this.asked(turn, () => host.ask()));
    }
    if (!pattern) return false;
    let asked = false;
    for (;;) {
      if (!turn.current()) return false;
      // Worked out anew each time round: midnight may have passed while a question was open.
      const path = diaryPath(pattern, host.now());
      if ('problem' in path) return false;
      const find = (): DiaryPlace => {
        const { entries, folders, unfiled } = host.library();
        return findDiaryEntry(path, entries, folders, unfiled);
      };
      let place = find();
      let made = false;
      let left = false;
      // Not there as far as this page knows (or its name isn't opened yet): looked for properly before one is made.
      if (place.at === 'none' || (place.at === 'locked' && host.unlocked() && !asked)) {
        turn.cover(true);
        await host.alone(async () => {
          const { answered, onDisk } = await host.refresh(path, false);
          place = find();
          if (place.at !== 'none' || !turn.current()) return;
          if (onDisk) return void (left = true);
          let { parentId } = place;
          if (place.missing.length) {
            const folder = answered ? await host.folders(place.missing, parentId) : null;
            if (folder) {
              parentId = folder;
              // Another device may have made the folder a moment ago, and the entry in it.
              await host.refresh(path, true);
              place = find();
              if (place.at !== 'none') return;
              if (!place.missing.length) parentId = place.parentId;
            }
          }
          if (!turn.current()) return;
          made = true;
          await turn.make(path, parentId);
          host.made();
        });
        if (made) return true;
        if (left) {
          host.notSynced();
          return false;
        }
      }
      if (!turn.current()) return false;
      if (place.at === 'entry') {
        await turn.open(place.entry);
        if (place.count > 1) host.several(place.count);
        return true;
      }
      if (place.at !== 'locked') continue;
      if (asked) {
        host.stillLocked();
        return false;
      }
      asked = true;
      if (!(await this.asked(turn, () => host.unlock()))) return false;
    }
  }
}
