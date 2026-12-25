// Names on their way to the account. A document's name goes there on its own when only the name changed (or its room saves the rest):
// one request at a time for each document, whoever asks for it, so the last name given is the one the account ends up with.

import { renameCloudDocument, type CloudDocument } from './cloud.ts';
import { inTurn } from './moveTurns.ts';
import { getSavedName, nameSent, setSavedName } from './storage/local.ts';

/** Runs `work` once every earlier request about the name of the account's document has ended, whether or not it worked. */
export const inNameTurn = <T>(cloudId: string, work: () => Promise<T>): Promise<T> => inTurn([`name:${cloudId}`], work);

/** Names on their way, by the id of the copy here. */
const going = new Map<string, Promise<void>>();

/**
 * Gives the account's document the name its copy here has. The name is looked at again after each request, so one given meanwhile goes
 * too, and the copy counts as unsent (`SavedInfo.nameUnsent`) until the account has it. `renamed` hears of each answer.
 */
export function sendName(localId: string, cloudId: string, renamed: (doc: CloudDocument) => void): Promise<void> {
  const before = going.get(localId);
  if (before) return before;
  const sending = inNameTurn(cloudId, async () => {
    for (;;) {
      const name = await getSavedName(localId);
      if (name === null) return;
      renamed(await renameCloudDocument(cloudId, name));
      if (await nameSent(localId, name)) return;
    }
  }).finally(() => going.delete(localId));
  going.set(localId, sending);
  return sending;
}

/** Resolves once no name is on its way, or `ms` have passed. */
export async function namesSettled(ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([...going.values()]), new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

/**
 * Renames a document in the account first, then its copy here (`localId`; none for one that is only in the account), so nothing changes
 * here unless it is saved there. A name the copy was given meanwhile (its title, say) is newer: it stays, and goes to the account next.
 */
export function renameInAccount(cloudId: string, localId: string | undefined, name: string): Promise<CloudDocument> {
  return inNameTurn(cloudId, async () => {
    const was = localId === undefined ? null : await getSavedName(localId);
    const doc = await renameCloudDocument(cloudId, name);
    if (localId !== undefined && was !== null && (await getSavedName(localId)) === was) await setSavedName(localId, name);
    return doc;
  });
}
