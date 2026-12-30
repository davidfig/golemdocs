// File ▸ Download All: reading the documents that go in the ZIP. One that can't be read never costs the person the rest: it is left out,
// and counted (encrypted: its name isn't told while it is locked) or named. Encrypted documents go in readable, as every file in the ZIP
// is, so only when the person said so (docs/encrypted-folders.md).

import type { CloudDocument } from '../cloud.ts';
import { isEncryptedFolder, LockedError } from '../encryption/session.ts';
import { conflictCopyName, STALLED_MS } from '../library.ts';
import { sameBytes } from './zipImport.ts';
import { hasUnsentEdits, type LibraryEntry } from '../sync.ts';

export interface GatheredDocument {
  name: string;
  bytes: ArrayBuffer | Uint8Array;
  /** It is an encrypted document (opened here). */
  encrypted: boolean;
}

export interface GatherSources {
  /** This browser's copy, opened; null if it is damaged or gone. Throws `LockedError` while its key isn't open. */
  saved(id: string): Promise<GatheredDocument | null>;
  /** The account's version, opened; throws as `saved` does. */
  download(cloud: CloudDocument): Promise<GatheredDocument>;
  /** When something last came of a document's download (`downloadHeard`), or until when it waits as the server asked: one nothing comes of any more is given up. */
  heard?(cloudId: string): number | null;
}

export interface GatherOptions {
  /** Whether the person wants encrypted documents in the ZIP. */
  encrypted: boolean;
  /** Stops it at once, whatever it is waiting for. */
  signal: AbortSignal;
  /** Takes each document as it is read, before the next one is: all of them as stored are never held together. */
  take(entry: LibraryEntry, doc: GatheredDocument): Promise<void>;
  progress?(done: number, total: number): void;
  stalledMs?: number;
}

export interface Gathered {
  /** How many documents went in. */
  taken: number;
  /** How many encrypted documents were left out: locked, or not wanted. */
  encrypted: number;
  /** The names of those that couldn't be read here or downloaded. */
  failed: string[];
  /** The names of those that are in without the newest changes, because the version that has them couldn't be had. */
  older: string[];
  /** The names of audio and video that only the vault folder holds (`LibraryEntry.vault`), where they are files already. */
  vault: string[];
}

/** The names of the account's folders by id, as stored (sealed, if they are), from the list `sync.ts` keeps in this browser (`CATALOGUE_KEY`); none if it isn't this person's. */
export function keptFolderNames(userId: string | undefined): [string, string][] {
  try {
    const kept = JSON.parse(localStorage.getItem('wm.catalogue') ?? 'null') as { user?: string; folders?: { id: string; name: string }[] } | null;
    return userId && kept?.user === userId ? (kept.folders ?? []).map((f) => [f.id, f.name]) : [];
  } catch {
    return [];
  }
}

/** Downloads in a row that nothing came of, after which the account isn't asked for any more: each takes `STALLED_MS` to give up. */
const MAX_STALLS = 3;

class Stalled extends Error {}

/** Whether a document is encrypted, or in an encrypted folder (one its encryption hasn't reached yet, whose folders' names are hidden all the same). */
export const isEncryptedEntry = (entry: LibraryEntry): boolean => !!(entry.encrypted || entry.local?.encrypted || entry.local?.encryptedThere || entry.cloud?.encrypted) || isEncryptedFolder(entry.folderId);

/** What `work` gives; rejects as soon as `signal` stops it or, with `heard`, once nothing has come of it for `ms`. (The work itself goes on, unheeded.) */
export function whileWanted<T>(work: Promise<T>, signal: AbortSignal, heard?: () => number | null, ms: number = STALLED_MS): Promise<T> {
  let tidy = (): void => undefined;
  const givenUp = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    let last = performance.now();
    const timer = heard && setInterval(() => {
      last = Math.max(last, heard() ?? 0);
      if (performance.now() - last > ms) reject(new Stalled('nothing came'));
    }, Math.min(1000, ms / 4));
    tidy = () => {
      signal.removeEventListener('abort', stop);
      clearInterval(timer);
    };
  });
  return Promise.race([work, givenUp]).finally(() => tidy());
}

/**
 * Reads every document of the library, from this browser, or from the account when it has the only copy or a newer one. One changed in both
 * places goes in twice (unless both are the same by now), as syncing would leave it: the account's, and this browser's as a "(conflicted copy)". Null if it was stopped.
 */
export async function gatherDocuments(entries: readonly LibraryEntry[], sources: GatherSources, { encrypted, signal, take, progress, stalledMs }: GatherOptions): Promise<Gathered | null> {
  const found: Gathered = { taken: 0, encrypted: 0, failed: [], older: [], vault: [] };
  let stalls = 0;
  /** A copy as read; null if it can't be had, 'locked' if its key isn't open. */
  const read = async (from: () => Promise<GatheredDocument | null>, heard?: () => number | null): Promise<GatheredDocument | 'locked' | null> => {
    try {
      const doc = await whileWanted(from(), signal, heard, stalledMs);
      if (heard) stalls = 0;
      return doc;
    } catch (error) {
      if (error instanceof LockedError) return 'locked';
      if (error instanceof Stalled) stalls++;
      else if (heard) stalls = 0; // refused, say: it was answered
      return null;
    }
  };
  for (const [i, entry] of entries.entries()) {
    if (signal.aborted) return null;
    progress?.(i, entries.length);
    if (!encrypted && isEncryptedEntry(entry)) {
      found.encrypted++;
      continue;
    }
    if (entry.vault) {
      found.vault.push(entry.name);
      continue;
    }
    const { local, cloud } = entry;
    const here = async () => local && read(() => sources.saved(local.id));
    const there = async () => {
      if (!cloud || stalls >= MAX_STALLS) return null;
      const doc = await read(() => sources.download(cloud), () => sources.heard?.(cloud.id) ?? null);
      // A name given here that the account hasn't got yet is the one it has.
      return doc && doc !== 'locked' && local?.nameUnsent ? { ...doc, name: entry.name } : doc;
    };
    const conflict = entry.state === 'conflict';
    const accountFirst = conflict || entry.state === 'cloud-ahead';
    const first = await (accountFirst ? there() : here());
    // Locked: the other copy is no way round it (it may be a readable one, from before the document was encrypted elsewhere).
    const second = first === 'locked' || (first && !conflict) ? null : await (accountFirst ? here() : there());
    if (signal.aborted) return null;
    const docs = [first, second].filter((doc) => doc !== null && doc !== 'locked');
    // (Encrypted since the library was listed, perhaps: what was read says so.)
    if (first === 'locked' || second === 'locked' || (!encrypted && docs.some((doc) => doc.encrypted))) {
      found.encrypted++;
      continue;
    }
    const [doc, other] = docs;
    const mine = other && !sameBytes(doc!.bytes, other.bytes) ? other : null;
    if (!doc) {
      found.failed.push(entry.name);
      continue;
    }
    if (conflict ? !other : !first && (accountFirst || (local && hasUnsentEdits(local)))) found.older.push(doc.name);
    try {
      await whileWanted(take(entry, doc), signal);
      if (mine) await whileWanted(take(entry, { ...mine, name: conflictCopyName(mine.name) }), signal);
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    }
    found.taken++;
  }
  progress?.(entries.length, entries.length);
  return found;
}
