// File ▸ Version History: the earlier versions of the open document, kept in this browser and (for a document in the account) by the account.
// Opening one makes a new document and leaves this one as it is, so looking back can never lose anything. The rules for what is kept and for
// how long are in history.ts and @golemdocs/ops (versionPolicy.ts); this only shows them.

import { onSessionChange } from '../encryption/session.ts';
import { getLocale, t } from '../i18n/index.ts';
import { deleteEntry, loadHistory, renameEntry, saveNamedVersion, type HistoryEntry, type HistoryTarget } from '../history.ts';
import { formatSize } from './dashboardFormat.ts';
import { confirmDelete } from './deleteDialog.ts';
import { h } from './dom.ts';
import { dialogTitleBar } from './popup.ts';
import type { ToastKind } from './toast.ts';

export interface VersionHistoryHost {
  /** The open document as history knows it, or null if it has never been saved (the welcome document, say). */
  target(): HistoryTarget | null;
  /** Whether the person may save, open or change versions (a viewer of a shared document may only look). */
  canEdit(): boolean;
  /** Makes a new document from a version of `target` (which may have been put away since) and opens it. Resolves with its name; throws (with a message for the person) if it could not. */
  openVersion(target: HistoryTarget, entry: HistoryEntry): Promise<string>;
  /** Says something short to the person (the status bar and a toast): that something went wrong, unless it is `info`. */
  tell(text: string, kind?: ToastKind): void;
  focusEditor(): void;
}

const when = (version: number): string => new Date(version).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' });

export class VersionHistoryDialog {
  private dialog: HTMLDialogElement | null = null;

  constructor(private readonly host: VersionHistoryHost) {}

  open(): void {
    if (this.dialog) return;
    const target = this.host.target();
    const list = h('ul', { class: 'wm-history-list', attrs: { 'aria-label': t('history.title') } });
    const notes = h('div', { class: 'wm-history-notes' });
    const body = h('div', { class: 'wm-dialog-body wm-history-body' }, h('p', { class: 'wm-history-intro', text: t('history.intro') }));

    const close = h('button', { class: 'wm-button', text: t('history.close'), attrs: { type: 'button' } });
    const dialog = h('dialog', { class: 'wm-dialog wm-history', attrs: { 'aria-label': t('history.title') } }, dialogTitleBar(t('history.title'), () => dialog.close()), body, h('div', { class: 'wm-dialog-buttons' }, close));
    // Keys stay in the dialog: the document's handlers listen on the window.
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      stopWatching();
      dialog.remove();
      this.dialog = null;
      this.host.focusEditor();
    });
    this.dialog = dialog;
    let stopWatching = () => {};

    if (!target) {
      body.append(h('p', { class: 'wm-history-empty', text: t('history.unsaved') }));
    } else {
      const canEdit = this.host.canEdit();
      if (canEdit) body.append(this.nameRow(target, () => void refresh()));
      else body.append(h('p', { class: 'wm-history-note', text: t('history.viewerNote') }));
      body.append(notes, list);
      let busy = false;
      let latest = 0;
      const refresh = async () => {
        const mine = ++latest;
        list.replaceChildren(h('li', { class: 'wm-history-empty', text: t('history.loading') }));
        notes.replaceChildren();
        const { entries, unreachable } = await loadHistory(target);
        if (this.dialog !== dialog || mine !== latest) return;
        for (const source of unreachable) notes.append(h('p', { class: 'wm-history-note wm-history-warning', text: t(source === 'account' ? 'history.accountUnreachable' : 'history.deviceUnreachable') }));
        list.replaceChildren(...(entries.length ? entries.map((entry) => this.row(target, entry, canEdit, () => busy, (v) => (busy = v), () => void refresh())) : [h('li', { class: 'wm-history-empty', text: t('history.empty') })]));
      };
      void refresh();
      // Encrypted names go as soon as their key does (the idle lock, say), and show when it is entered.
      stopWatching = onSessionChange(() => void refresh());
    }
    document.body.append(dialog);
    dialog.showModal();
    (dialog.querySelector<HTMLElement>('.wm-history-name input') ?? close).focus();
  }

  /** The row that keeps the document as it is now under a name. */
  private nameRow(target: HistoryTarget, refresh: () => void): HTMLElement {
    const field = h('input', { class: 'wm-input', attrs: { type: 'text', 'aria-label': t('history.nameLabel'), placeholder: t('history.nameHint'), maxlength: '120', autocomplete: 'off' } });
    const save = h('button', { class: 'wm-button', text: t('history.save'), attrs: { type: 'submit' } });
    save.disabled = true;
    field.addEventListener('input', () => (save.disabled = !field.value.trim()));
    const form = h('form', { class: 'wm-history-name', attrs: { method: 'dialog' } }, h('label', { text: t('history.nameLabel') }), h('div', { class: 'wm-history-name-row' }, field, save));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = field.value.trim();
      if (!name) return;
      save.disabled = true;
      saveNamedVersion(target, name).then(
        () => {
          field.value = '';
          refresh();
        },
        (error: unknown) => {
          this.host.tell(t('history.saveFailed', { message: (error as Error).message }));
          save.disabled = false;
        },
      );
    });
    return form;
  }

  private row(target: HistoryTarget, entry: HistoryEntry, canEdit: boolean, busy: () => boolean, setBusy: (busy: boolean) => void, refresh: () => void): HTMLElement {
    const label = when(entry.version);
    const title = entry.name !== null ? h('span', { class: 'wm-history-name-text', text: entry.name }) : null;
    const meta = h('span', { class: 'wm-history-meta', text: `${label} · ${formatSize(entry.size)}` });
    const source = h('span', { class: 'wm-history-source', text: t(entry.source === 'account' ? 'history.account' : 'history.device') });
    const info = h('div', { class: 'wm-history-info' }, title, meta, source);
    const actions = h('div', { class: 'wm-history-actions' });
    // Each row's buttons say which version they are for: two rows may share a time (one kept here, one in the account).
    const version = t('history.rowName', { when: label, where: t(entry.source === 'account' ? 'history.account' : 'history.device') });
    const named = (action: string) => ({ type: 'button', 'aria-label': t('history.actionLabel', { action, version }) });
    if (canEdit) {
      const open = h('button', { class: 'wm-button', text: t('history.open'), attrs: named(t('history.open')) });
      open.addEventListener('click', () => {
        if (busy()) return;
        setBusy(true);
        open.disabled = true;
        this.host.openVersion(target, entry).then(
          (name) => {
            this.host.tell(t('history.opened', { name }), 'info');
            this.dialog?.close();
          },
          (error: unknown) => {
            this.host.tell(t('history.openFailed', { message: (error as Error).message || t('history.gone') }));
            open.disabled = false;
            setBusy(false);
          },
        );
      });
      const rename = h('button', { class: 'wm-button', text: t('history.rename'), attrs: named(t('history.rename')) });
      rename.addEventListener('click', () => this.editName(target, entry, info, refresh));
      const remove = h('button', { class: 'wm-button', text: t('history.delete'), attrs: named(t('history.delete')) });
      remove.addEventListener('click', () => {
        void confirmDelete(t('history.deleteTitle'), [entry.name !== null ? `${entry.name} (${label})` : label]).then(async (yes) => {
          if (!yes) return;
          await deleteEntry(target, entry).catch((error: unknown) => this.host.tell((error as Error).message));
          refresh();
        });
      });
      actions.append(open, rename, remove);
    }
    return h('li', { class: 'wm-history-row', attrs: { 'aria-label': version } }, info, actions);
  }

  /** Replaces the row's text with a field for the version's name. */
  private editName(target: HistoryTarget, entry: HistoryEntry, info: HTMLElement, refresh: () => void): void {
    const field = h('input', { class: 'wm-input', attrs: { type: 'text', 'aria-label': t('history.renameField'), maxlength: '120', autocomplete: 'off' } });
    // A locked name can't be shown, so there is nothing to start from.
    field.value = entry.locked ? '' : (entry.name ?? '');
    const ok = h('button', { class: 'wm-button', text: t('history.renameOk'), attrs: { type: 'button' } });
    const cancel = h('button', { class: 'wm-button', text: t('history.renameCancel'), attrs: { type: 'button' } });
    const done = h('div', { class: 'wm-history-name-row' }, field, ok, cancel);
    info.replaceChildren(done);
    field.focus();
    const commit = () => {
      if (entry.locked && !field.value.trim()) return refresh(); // nothing typed: the name it has stays
      // Empty lets the version be thinned like the others again.
      renameEntry(target, entry, field.value.trim() || null).then(refresh, (error: unknown) => {
        this.host.tell((error as Error).message);
        refresh();
      });
    };
    ok.addEventListener('click', commit);
    cancel.addEventListener('click', refresh);
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        // Not the dialog's own Escape, which would close it with the name half typed.
        e.preventDefault();
        e.stopPropagation();
        refresh();
      }
    });
  }
}
