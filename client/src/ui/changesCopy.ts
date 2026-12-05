// Every change shown in a document, in place (docs/unread.md, "What changed"): a copy of the document the layout worker made
// (`compareCopy`), new text underlined on green and gone text put back struck through in red, shown read-only in the viewer. The document
// stays as it was behind it, where the person was; closing this goes back to it.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { dialogTitleBar } from './popup.ts';
import { viewerFrame } from './viewerFrame.ts';

/** Shows `bytes` (a .docx of the copy, or null when there is nothing to show) as the changes of the document named `name`. */
export function showChangesCopy(name: string, bytes: Promise<ArrayBuffer | null>): void {
  const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const title = t('dialogs.changedSince.reviewTitle', { name });
  const status = h('p', { class: 'wm-viewer-dialog-status', attrs: { role: 'status' }, text: t('trash.loading') });
  const file = bytes.then((b) => b ?? Promise.reject(new Error(t('dialogs.changedSince.reviewNone'))));
  file.catch(() => {}); // reported once the frame asks
  const viewer = viewerFrame('wm-viewer-dialog-frame', `${name.replace(/\.[^.]+$/, '')}.docx`, file, {
    opened: () => (status.hidden = true),
    failed: (message) => (status.textContent = t('dialogs.changedSince.reviewFailed', { message })),
    escape: () => dialog.close(),
  });
  viewer.frame.title = title;
  const close = h('button', { class: 'wm-button', text: t('trash.close'), attrs: { type: 'button' } });
  const dialog = h(
    'dialog',
    { class: 'wm-dialog wm-viewer-dialog', attrs: { 'aria-label': title } },
    dialogTitleBar(title, () => dialog.close()),
    h('div', { class: 'wm-dialog-body wm-viewer-dialog-body' }, h('p', { class: 'wm-viewer-dialog-note', text: t('dialogs.changedSince.reviewKey') }), status, viewer.frame),
    h('div', { class: 'wm-dialog-buttons' }, close),
  );
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    viewer.dispose();
    dialog.remove();
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}
