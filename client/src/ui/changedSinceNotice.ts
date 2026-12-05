// What changed in a document since the person last looked (docs/unread.md, "What changed"): a note at the bottom of the window, as the other
// notes there, saying how much is new (highlighted on the page) and how much is gone, with the gone text a click away. Closing it takes the
// highlights away too; so does typing in the document (the layout worker's call).

import { t } from '../i18n/index.ts';
import { CLOSE_ICON, h, iconButton, keepAboveFooter } from './dom.ts';
import { showNotice } from './notice.ts';
import { showDialog } from './popup.ts';
import './newVersionNotice.css';

export interface ChangedSince {
  /** How many stretches of new text are highlighted. */
  added: number;
  /** The passages that are gone, as text. */
  removed: string[];
}

export class ChangedSinceNotice {
  readonly el = h('aside', { class: 'wm-version-notice wm-changed-since', attrs: { 'aria-label': t('dialogs.changedSince.label') } });
  private readonly message = h('p');
  private readonly showRemoved = h('button', { class: 'wm-button', text: t('dialogs.changedSince.showRemoved'), attrs: { type: 'button' } });
  private removed: string[] = [];
  /** Called when it is closed by the person: the highlights go too. */
  private closed: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    const close = iconButton('wm-version-notice-close', CLOSE_ICON, t('dialogs.changedSince.hide'));
    this.el.append(close, this.message, h('div', { class: 'wm-version-notice-actions' }, this.showRemoved));
    close.addEventListener('click', () => {
      const closed = this.closed;
      this.hide();
      closed?.();
    });
    this.showRemoved.addEventListener('click', () => this.openRemoved());
    this.el.hidden = true;
    parent.append(this.el);
    keepAboveFooter(this.el);
  }

  /** Shows what changed; `closed` runs if the person closes the note. */
  show(changes: ChangedSince, closed: () => void): void {
    this.removed = changes.removed;
    this.closed = closed;
    const parts = [
      ...(changes.added ? [t('dialogs.changedSince.added', { count: changes.added })] : []),
      ...(changes.removed.length ? [t('dialogs.changedSince.removed', { count: changes.removed.length })] : []),
    ];
    this.message.textContent = parts.length ? parts.join(' ') : t('dialogs.changedSince.notText');
    this.showRemoved.hidden = !changes.removed.length;
    // Shown again with new content: read out again.
    showNotice(this.el, false);
    showNotice(this.el, true);
  }

  /** Takes the note away (the document it was about is no longer the one shown, say). */
  hide(): void {
    this.closed = null;
    showNotice(this.el, false);
  }

  get shown(): boolean {
    return !this.el.hidden;
  }

  private openRemoved(): void {
    const list = h('ul', { class: 'wm-delete-list', attrs: { 'aria-label': t('dialogs.changedSince.removedList'), tabindex: '0' } }, ...this.removed.map((text) => h('li', { text })));
    showDialog(t('dialogs.changedSince.removedTitle'), list, undefined, { className: 'wm-removed-since' });
  }
}
