// What a sync has seen of the folder. A sync lists the folder once, at its start, and can run for a while after; the listing taken at its end
// also holds what a person, or another program, did meanwhile. Taken for seen, that waited for the next look at the account, a minute later.

import type { LocalFile } from './vaultPlan.ts';
import type { VaultDisk } from './vaultSync.ts';

export interface Listing {
  files: readonly LocalFile[];
  folders: readonly string[];
}

/** A disk that remembers what was first listed through it, and what was done through it. */
export function watched<T extends VaultDisk>(disk: T): { disk: T; unseen(now: Listing): boolean } {
  let files: Map<string, LocalFile> | null = null;
  let folders: Set<string> | null = null;
  /** Files written, with the time they have since (null: not known, as it failed or was cut short), and those removed. */
  const own = new Map<string, number | null | 'removed'>();
  /** Folders made, removed, or that came and went with a file in them. */
  const ownFolders = new Set<string>();
  const touchFolder = (path: string) => {
    for (let at = path; at; at = at.slice(0, Math.max(at.lastIndexOf('/'), 0))) ownFolders.add(at);
  };
  const touch = (path: string, mtimeMs: number | null | 'removed') => {
    if (/(^|\/)\./.test(path)) return; // the shell lists no hidden file, such as the vault's own state
    own.set(path, mtimeMs);
    touchFolder(path.slice(0, Math.max(path.lastIndexOf('/'), 0)));
  };
  const watch: Partial<VaultDisk> = {
    async scan() {
      const listed = await disk.scan();
      files ??= new Map(listed.map((f) => [f.path, f]));
      return listed;
    },
    async write(path, bytes) {
      touch(path, null); // also when it fails halfway
      const mtimeMs = await disk.write(path, bytes);
      touch(path, mtimeMs);
      return mtimeMs;
    },
    async remove(path) {
      touch(path, null);
      await disk.remove(path);
      touch(path, 'removed');
    },
    async folders() {
      const listed = await disk.folders!();
      folders ??= new Set(listed ?? []);
      return listed;
    },
    async makeFolder(path) {
      touchFolder(path);
      await disk.makeFolder!(path);
    },
    async removeFolder(path) {
      touchFolder(path);
      return disk.removeFolder!(path);
    },
    async setTimes(path, times) {
      const mtimeMs = await disk.setTimes!(path, times);
      // A creation date leaves the time of change as it was: one that is new is someone else's change.
      if (mtimeMs !== null && times.modified !== undefined) touch(path, mtimeMs);
      return mtimeMs;
    },
  };
  return {
    // (Through a proxy, so a method that an older shell lacks is missing here too.)
    disk: new Proxy(disk, {
      get(object, key) {
        const value: unknown = Reflect.get(object, key);
        if (typeof value !== 'function') return value;
        return Object.hasOwn(watch, key) ? watch[key as keyof VaultDisk] : value.bind(object);
      },
    }),
    /** Whether the folder, as listed now, has something that was neither there at the first listing nor done through this disk. */
    unseen(now) {
      if (files) {
        const here = new Set<string>();
        for (const file of now.files) {
          here.add(file.path);
          const mine = own.get(file.path);
          if (mine === null || mine === file.mtimeMs) continue;
          if (mine === 'removed') return true; // there again
          const was = files.get(file.path);
          if (!was || was.size !== file.size || was.mtimeMs !== file.mtimeMs) return true;
        }
        for (const path of files.keys()) if (!here.has(path) && !own.has(path)) return true;
        for (const [path, mtimeMs] of own) if (typeof mtimeMs === 'number' && !here.has(path)) return true;
      }
      if (folders) {
        const here = new Set(now.folders);
        for (const path of here) if (!folders.has(path) && !ownFolders.has(path)) return true;
        for (const path of folders) if (!here.has(path) && !ownFolders.has(path)) return true;
      }
      return false;
    },
  };
}
