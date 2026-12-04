// A PDF locked with a password (docs/pdf-editing.md) stays locked. The account, the vault and every PDF download keep it
// encrypted as it came: the same passwords, permissions and encryption, written again with the file's own key (`relock` in
// @golemdocs/pdf), so neither its owner password nor anything else is ever needed. Only while it is open is it decrypted, in the
// layout worker's memory, with the password asked for when it opened (`unlockOriginal`); each save locks it again (`lockPdf`).
// One that opens without a password (owner-locked only) keeps its lock the same way, with the empty password. `mayBeEncrypted`
// (formats/source.ts) looks at the bytes first, so only a PDF that may be locked gets here. It is part of the PDF chunk
// (handlers/pdf.ts re-exports it): too small for a chunk of its own, and that chunk opens the PDF anyway.

import { PasswordError, PdfDocument, type StandardSecurityHandler } from '@golemdocs/pdf';

/** What an open locked PDF needs to be saved locked again. Kept in memory only, never saved. */
export interface PdfLock {
  /** The password it was opened with (the empty one for a PDF that is only owner-locked). */
  readonly password: string;
  readonly handler: StandardSecurityHandler;
  /** The last unencrypted original locked, and what it was locked as (so an unchanged original isn't encrypted again at each save). */
  plain: Uint8Array;
  locked: Uint8Array;
}

/** Whether the PDF needs a password to be read (one that opens with the empty password, as most owner-locked files do, doesn't). */
export function needsPassword(bytes: Uint8Array): boolean {
  try {
    PdfDocument.load(bytes);
    return false;
  } catch (e) {
    if (e instanceof PasswordError) return true;
    return false; // any other problem is the reader's to report when the file is opened
  }
}

/** Whether `password` opens the PDF (any problem other than the password is the reader's to report when it opens). */
export function opensWith(bytes: Uint8Array, password: string): boolean {
  try {
    PdfDocument.load(bytes, { password });
    return true;
  } catch (e) {
    return !(e instanceof PasswordError);
  }
}

/**
 * The PDF decrypted with `password`, to open, and its lock (null when it isn't encrypted: `plain` is then the bytes themselves).
 * Null when the password doesn't open it.
 */
export async function unlockOriginal(bytes: Uint8Array, password: string): Promise<{ plain: Uint8Array; lock: PdfLock | null } | null> {
  let doc: PdfDocument;
  try {
    doc = PdfDocument.load(bytes, { password });
  } catch (e) {
    if (e instanceof PasswordError) return null;
    throw e;
  }
  if (!doc.security) return { plain: bytes, lock: null };
  const plain = await doc.save();
  return { plain, lock: { password, handler: doc.security, plain, locked: bytes } };
}

/** `plain` (the open PDF's original, or a file written from it) encrypted as the PDF `lock` is from. `remember`: it is the original now. */
export async function lockPdf(plain: Uint8Array, lock: PdfLock, remember = false): Promise<Uint8Array> {
  if (plain === lock.plain || sameBytes(plain, lock.plain)) return lock.locked;
  const locked = await PdfDocument.load(plain).save({ encrypt: lock.handler });
  if (remember) {
    lock.plain = plain;
    lock.locked = locked;
  }
  return locked;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
