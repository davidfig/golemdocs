// A PDF locked with a password (docs/pdf-editing.md): it is decrypted once, when it is opened with its password, and edited and saved
// unencrypted from then on. `mayBeEncrypted` (formats/source.ts) looks at the bytes first, so only a PDF that may be locked asks. It
// is part of the PDF chunk (handlers/pdf.ts re-exports it): too small for a chunk of its own, and that chunk opens the PDF anyway.

import { PasswordError, PdfDocument } from '@golemdocs/pdf';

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

/** The PDF decrypted with `password`, saved without encryption; null when the password is not right. */
export async function decryptPdf(bytes: Uint8Array, password: string): Promise<Uint8Array | null> {
  let doc: PdfDocument;
  try {
    doc = PdfDocument.load(bytes, { password });
  } catch (e) {
    if (e instanceof PasswordError) return null;
    throw e;
  }
  return doc.save();
}
