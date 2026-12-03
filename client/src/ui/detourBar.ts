// A small bar at the top of the view while something from a document is edited away from its text, in the look of the bar for
// a document someone else holds: a picture in the image editor (the document is put away, and comes back with the picture when
// this says Done) or a drawing in the vector editor over its page. Done keeps the change, Cancel drops it.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import './watchBanner.css';

export class DetourBar {
  readonly el = h('div', { class: 'wm-detour', attrs: { role: 'status', hidden: '' } });
  private readonly message = h('span', { class: 'wm-detour-message' });

  constructor(parent: HTMLElement, done: () => void, cancel: () => void) {
    const doneButton = h('button', { class: 'wm-button', text: t('picture.detour.done'), attrs: { type: 'button' } });
    const cancelButton = h('button', { class: 'wm-button', text: t('picture.detour.cancel'), attrs: { type: 'button' } });
    doneButton.addEventListener('click', done);
    cancelButton.addEventListener('click', cancel);
    // A press on the bar is not a press on the page (which would leave an embedded drawing before the button is clicked).
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el.append(this.message, doneButton, cancelButton);
    parent.append(this.el);
  }

  /** Shows the bar with `message`, or takes it away (null). */
  update(message: string | null): void {
    this.el.hidden = message === null;
    if (message !== null && this.message.textContent !== message) this.message.textContent = message;
  }
}
