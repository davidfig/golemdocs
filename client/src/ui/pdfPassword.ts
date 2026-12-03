// Asks for the password of a PDF that is locked with one, until it opens it or the person gives up (see formats/pdfUnlock.ts).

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
