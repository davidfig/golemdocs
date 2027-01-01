// How the cleaning of an ordinary note on its way to the account (`readableCopies.toSend`, ../library.ts) may fail. The layout worker does it, which can
// be slow, stuck or gone, and the file may be unreadable: the copy then stays here, unsent and said so, and holds up no other (docs/encrypted-folders.md, *Embeds*).

import { t } from '../i18n/index.ts';

/** What cleaning a file throws when it is damaged. Anything else says nothing about the file (it is from a newer app, or the app failed). */
export class DamagedFile extends Error {}

/** A copy that can't be sent, for a reason of its own, which its message gives. `again`: it may go if it is tried again. */
export class Unsendable extends Error {
  readonly again: boolean;
  constructor(message: string, again: boolean, cause?: unknown) {
    super(message, { cause });
    this.again = again;
  }
}

/** A cleaning that takes longer than this doesn't keep the other uploads waiting. */
export const ASIDE_MS = 5_000;
/** The least a cleaning may take before it counts as failed, and how much of a file it gets through in a ms on a very slow computer. */
const TIMEOUT_MS = 120_000;
const BYTES_PER_MS = 20;

/** `work` on `size` bytes of the file `name`, or an error if it takes far too long. `slow` is told once it takes longer than others should wait. */
export async function inGoodTime<T>(work: Promise<T>, name: string, size: number, slow: () => void = () => {}, timing = { asideMs: ASIDE_MS, timeoutMs: TIMEOUT_MS + size / BYTES_PER_MS }): Promise<T> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const aside = setTimeout(slow, timing.asideMs);
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (late = setTimeout(() => reject(new Error(t('media.cantRead', { name }))), timing.timeoutMs)))]);
  } finally {
    clearTimeout(aside);
    clearTimeout(late);
  }
}

/**
 * A copy without what its live blocks hold of encrypted documents (null: as it is), the account's list asked for first when it shows any
 * and more may be encrypted than is known. All of it is one piece of work, for `inGoodTime`: any step may be stuck, the search index too.
 */
export async function blocksCleaned(steps: { mayShow(): Promise<boolean>; listed(): Promise<void>; clean(): Promise<Uint8Array | null> }): Promise<Uint8Array | null> {
  if (await steps.mayShow()) await steps.listed();
  return steps.clean();
}

/**
 * What `clean` makes of a copy to be sent (null: it goes as it is). When it fails, the copy goes as it is only if nothing is encrypted, by an account
 * list just asked for (`listed`, which throws when it can't be had): there is nothing to hide then. Otherwise it throws `Unsendable`.
 */
export async function cleanedToSend(clean: () => Promise<Uint8Array | null>, anyEncrypted: () => boolean, listed: () => Promise<void>): Promise<Uint8Array | null> {
  try {
    return await clean();
  } catch (error) {
    if (error instanceof TypeError) throw error; // the account can't be reached
    if (!anyEncrypted()) {
      await listed();
      if (!anyEncrypted()) return null;
    }
    throw new Unsendable((error as Error).message, !(error instanceof DamagedFile), error);
  }
}
