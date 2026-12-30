// Ends encrypted folders' time in the vault folder (docs/encrypted-folders.md): Stop decrypting in vault folder, Lock, the idle timer.

import type { Left } from './vaultRemoval.ts';
import type { SyncReport } from './vaultSync.ts';

/** Syncs before giving up on a file that can't be put away: one written to at that moment only has to be looked at again. */
const TRIES = 4;

/**
 * The vault syncs while the folders are still decrypted into it, so a file changed or made there just now reaches its document, encrypted; then
 * they stop (`stop`), and it syncs again, which removes the documents' files, and no others (vaultRemoval.ts). `sync` leaves nothing for later
 * (`settle`), as the keys are about to go. Answers which files are still there, readable; null when that isn't known, as the sync failed, couldn't look at
 * the folders or took longer than `within`. Only what a sync could still put away is tried again.
 */
export async function putAway(sync: () => Promise<SyncReport | null>, stop: () => void, within = 60_000): Promise<Left | null> {
  let late = false;
  let stopped = false;
  const settled = async (): Promise<Left | null> => {
    await sync();
    if (late) return null; // (stopped then; it may have been decrypted into the vault again since)
    stopped = true;
    stop();
    for (let n = 1; ; n++) {
      const report = await sync();
      if (report && (report.left?.unsaved.length || report.leftUnsure) && n < TRIES && !late) continue;
      if (report?.wrongAccount) return null; // (the sign-in ended: it did nothing)
      return report && (report.left ?? (report.leftUnsure ? null : { folders: [], unsaved: [], unsynced: [] }));
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      late = true;
      if (!stopped) stop();
      resolve(null);
    }, within);
  });
  return Promise.race([settled(), timeout]).finally(() => clearTimeout(timer));
}
