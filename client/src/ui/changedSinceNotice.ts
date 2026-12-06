// The changes shown in a document (docs/unread.md, "What changed"): a note at the bottom of the window, as the other notes there, saying
// how many sections changed, since the person last looked or from outside the app while the document was open (an agent at work: the
// note says it is still updating while changes keep coming). Previous and Next put the caret at each section in turn and read out what is
// in it: the way through the changes without a pointer, or without seeing them. Show Removed Text draws the gone text where it was, struck
// through, in the document itself (docs/track-changes.md); off, a small triangle marks where it was. Closing the note takes the changes
// away: the person is done with them.

import { t } from '../i18n/index.ts';
import type { ReviewSummary, SectionAt } from '../layout/protocol.ts';
import { announce } from './announce.ts';
import { CHEVRON_BACK_ICON, CHEVRON_ICON, CLOSE_ICON, h, iconButton, keepAboveFooter } from './dom.ts';
import { showNotice } from './notice.ts';
import './newVersionNotice.css';

/** How long after a change from outside the app the note says it is still updating. */
const UPDATING_MS = 4000;

export interface ChangedSinceActions {
  /** The person closed the note: the changes go too. */
  closed(): void;
  /** Puts the caret at the next section (or the one before). */
  go(backward: boolean): Promise<SectionAt | null>;
  /** Removed text is drawn where it was, struck through (or marked by a triangle). */
  showRemoved(on: boolean): void;
}

export class ChangedSinceNotice {
  readonly el = h('aside', { class: 'wm-version-notice wm-changed-since', attrs: { 'aria-label': t('dialogs.changedSince.label') } });
  private readonly message = h('p');
  private readonly position = h('span', { class: 'wm-changed-since-position' });
  private readonly previous = iconButton('wm-button wm-changed-since-step', CHEVRON_BACK_ICON, t('dialogs.changedSince.previous'));
  private readonly next = iconButton('wm-button wm-changed-since-step', CHEVRON_ICON, t('dialogs.changedSince.next'));
  private readonly removedButton = h('button', { class: 'wm-button', text: t('dialogs.changedSince.showRemoved'), attrs: { type: 'button', 'aria-pressed': 'false', title: t('dialogs.changedSince.showRemovedTip') } });
  /** Removed text is shown where it was: the person's choice, kept for every document while the app is open. */
  private removedShown = false;
  private actions: ChangedSinceActions | null = null;
  private summary: ReviewSummary | null = null;
  private updatingUntil = 0;
  private updatingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(parent: HTMLElement) {
    const close = iconButton('wm-version-notice-close', CLOSE_ICON, t('dialogs.changedSince.hide'));
    this.el.append(
      close,
      this.message,
      h('div', { class: 'wm-version-notice-actions wm-changed-since-actions' }, h('span', { class: 'wm-changed-since-steps' }, this.previous, this.position, this.next), this.removedButton),
    );
    for (const [button, backward] of [[this.previous, true], [this.next, false]] as const)
      button.addEventListener('click', async () => {
        const at = await this.actions?.go(backward);
        if (!at) return;
        this.position.textContent = t('dialogs.changedSince.position', { index: at.index + 1, count: at.count });
        announce(spoken(at));
      });
    close.addEventListener('click', () => {
      const actions = this.actions;
      this.hide();
      actions?.closed();
    });
    this.removedButton.addEventListener('click', () => {
      this.removedShown = !this.removedShown;
      this.removedButton.setAttribute('aria-pressed', String(this.removedShown));
      this.actions?.showRemoved(this.removedShown);
    });
    this.el.hidden = true;
    parent.append(this.el);
    keepAboveFooter(this.el);
  }

  /** Shows the changes `summary` tells of (again, when they changed: read out then too). */
  show(summary: ReviewSummary, actions: ChangedSinceActions): void {
    const same = this.shown && this.actions === actions && this.summary?.sections === summary.sections && this.summary.outside === summary.outside;
    // A document shown for the first time draws its removed text as the person last chose.
    if (this.actions !== actions) actions.showRemoved(this.removedShown);
    // Fewer or more sections (one accepted or rejected): the place among them is no longer known.
    if (this.summary && this.summary.sections !== summary.sections) this.position.textContent = '';
    this.actions = actions;
    this.summary = summary;
    if (summary.fresh) this.updating();
    this.render();
    if (same && !summary.fresh) return;
    // Shown again with new content: read out again (but not for each save of an agent at work, which would talk over the person).
    if (!summary.fresh || !this.shown) {
      showNotice(this.el, false);
      showNotice(this.el, true);
    }
  }

  /** Takes the note away (the document it was about is no longer the one shown, say). */
  hide(): void {
    this.actions = null;
    this.summary = null;
    this.position.textContent = '';
    if (this.updatingTimer) clearTimeout(this.updatingTimer);
    this.updatingTimer = null;
    this.updatingUntil = 0;
    showNotice(this.el, false);
  }

  get shown(): boolean {
    return !this.el.hidden;
  }

  private updating(): void {
    this.updatingUntil = performance.now() + UPDATING_MS;
    if (this.updatingTimer) clearTimeout(this.updatingTimer);
    this.updatingTimer = setTimeout(() => {
      this.updatingTimer = null;
      this.render();
    }, UPDATING_MS);
  }

  private render(): void {
    const summary = this.summary;
    if (!summary) return;
    const count = summary.sections;
    const updating = this.updatingUntil > performance.now();
    this.message.textContent = summary.outside
      ? t(updating ? 'dialogs.changedSince.outsideUpdating' : 'dialogs.changedSince.outside', { count })
      : count
        ? t('dialogs.changedSince.since', { count })
        : t('dialogs.changedSince.notText');
    this.previous.hidden = this.next.hidden = this.position.hidden = this.removedButton.hidden = !count;
    if (!count) this.position.textContent = '';
  }
}

/** What a screen reader hears on reaching a section: which one, and what is new and gone in it. */
function spoken(at: SectionAt): string {
  const parts = [t('dialogs.changedSince.position', { index: at.index + 1, count: at.count })];
  if (at.added) parts.push(t('dialogs.changedSince.addedText', { text: at.added }));
  if (at.removed) parts.push(t('dialogs.changedSince.removedText', { text: at.removed }));
  // Each part a sentence: a full stop after it, unless it ends in one of its own.
  return parts.map((part) => (/[.!?…。！？]$/.test(part) ? part : `${part}.`)).join(' ');
}
