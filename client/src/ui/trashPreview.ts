// A document in the trash, shown read-only so it can be looked at before it is brought back: a dialog holding the embeddable viewer
// in a frame (the site's /view?frame, viewer/host.ts), sent the document's bytes by message as any host sends them. The open document
// stays as it was behind it. Restore and Delete Forever are beside it. See docs/history.md.

import { t } from '../i18n/index.ts';
import type { TrashItem } from '../trash.ts';
import { h } from './dom.ts';
import { dialogTitleBar } from './popup.ts';
import type { TrashActions } from './trashActions.ts';
import { viewerFrame } from './viewerFrame.ts';

export function showTrashPreview(item: TrashItem, actions: TrashActions): void {
  const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // Fetched while the frame loads.
  const bytes = actions.store.read(item);
  bytes.catch(() => {}); // reported once the frame asks
  const status = h('p', { class: 'wm-viewer-dialog-status', attrs: { role: 'status' }, text: t('trash.loading') });
  const viewer = viewerFrame('wm-viewer-dialog-frame', item.name, bytes, {
    opened: () => (status.hidden = true),
    failed: (message) => (status.textContent = t('trash.openFailed', { name: item.name, message })),
    // Escape in the frame (with its find bar closed) closes this, as it would outside it.
    escape: () => dialog.close(),
  });
  const meta = h('p', { class: 'wm-viewer-dialog-note', text: `${actions.meta(item)} · ${actions.source(item)}` });
  const restore = h('button', { class: 'wm-button wm-primary', text: t('trash.restore'), attrs: { type: 'button' } });
  const forever = h('button', { class: 'wm-button wm-danger', text: t('trash.deleteForever'), attrs: { type: 'button' } });
  const close = h('button', { class: 'wm-button', text: t('trash.close'), attrs: { type: 'button' } });
  const dialog = h(
    'dialog',
    { class: 'wm-dialog wm-viewer-dialog', attrs: { 'aria-label': item.name } },
    dialogTitleBar(item.name, () => dialog.close()),
    h('div', { class: 'wm-dialog-body wm-viewer-dialog-body' }, meta, status, viewer.frame),
    h('div', { class: 'wm-dialog-buttons spread' }, h('span', { class: 'wm-trash-preview-actions' }, restore, forever), close),
  );
  dialog.addEventListener('keydown', (e) => e.stopPropagation());

  restore.addEventListener('click', async () => {
    restore.disabled = forever.disabled = true;
    if (await actions.restore(item)) dialog.close();
    else restore.disabled = forever.disabled = false;
  });
  forever.addEventListener('click', async () => {
    if (await actions.deleteForever(item)) dialog.close();
  });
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
