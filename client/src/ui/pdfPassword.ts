// Asks for the password of a PDF that is locked with one, until it opens it or the person gives up (see formats/pdfUnlock.ts).

import { mayBeEncrypted } from '../formats/source.ts';
import { readWdoc } from '../formats/wdoc.ts';
import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { passwordField, showForm } from './popup.ts';

/** Asks for `name`'s password: resolves with what `open` makes of the right one, or null when the person cancels. A wrong one asks again. */
export function askPdfPassword<T>(name: string, open: (password: string) => Promise<T | null>): Promise<T | null> {
  const { field, input } = passwordField(t('dialogs.pdfPassword.label'), 'current-password');
  return showForm(t('dialogs.pdfPassword.title'), [h('p', { text: t('dialogs.pdfPassword.intro', { name }) }), field], t('dialogs.pdfPassword.open'), async (show) => {
    const opened = await open(input.value);
    if (opened === null) {
      show(t('dialogs.pdfPassword.wrong'));
      input.select();
    }
    return opened;
  });
}

/**
 * The password to open a PDF locked with one with, asked for unless `known` opens it: none for a PDF that opens without one, null when
 * the person gave up. A .wdoc keeps the PDF it was made from as it came (`originals/source.pdf`, stored uncompressed, so `mayBeEncrypted`
 * sees its /Encrypt too): one made from a locked PDF asks the same way. The file stays locked (formats/pdfUnlock.ts): the layout worker
 * opens it with the password and locks it again whenever it is saved or downloaded. Used by the editor and the read-only viewer;
 * `beforeAsk` runs just before the dialog shows (to take a loading screen away).
 */
export async function pdfPasswordFor(name: string, kind: string, bytes: Uint8Array, known?: string, beforeAsk?: () => void): Promise<{ password?: string } | null> {
  if ((kind !== 'pdf' && kind !== 'wdoc') || !mayBeEncrypted(bytes)) return {};
  let pdf = bytes;
  if (kind === 'wdoc') {
    const original = (await readWdoc(bytes).catch(() => null))?.original;
    if (!original || !mayBeEncrypted(original)) return {};
    pdf = original;
  }
  const { needsPassword, opensWith } = await import('../formats/handlers/pdf.ts'); // the PDF chunk, needed to open it anyway
  if (!needsPassword(pdf)) return {};
  if (known !== undefined && opensWith(pdf, known)) return { password: known };
  beforeAsk?.();
  return askPdfPassword(name, async (password) => (opensWith(pdf, password) ? { password } : null));
}
