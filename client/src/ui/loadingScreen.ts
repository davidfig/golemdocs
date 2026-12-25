// A screen over the editor while a document is being opened, once that has taken a moment, in place of
// the document that was open before: it says which file is loading and how far along it is.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import './loadingScreen.css';

export class LoadingScreen {
  private readonly root: HTMLElement;
  private readonly name: HTMLElement;
  private readonly detail: HTMLElement;

  /** `pressed`: it covers what would have heard a press in its pane, so it says so itself. */
  constructor(parent: HTMLElement, pressed?: (screen: LoadingScreen) => void) {
    this.name = h('div', { class: 'wm-loading-name' });
    this.detail = h('div', { class: 'wm-loading-detail' });
    this.root = h('div', { class: 'wm-loading', attrs: { role: 'status', 'aria-live': 'polite' } }, h('div', { class: 'wm-loading-box' }, h('div', { class: 'wm-loading-spinner', attrs: { 'aria-hidden': 'true' } }), this.name, this.detail));
    this.root.hidden = true;
    if (pressed)
      this.root.addEventListener('mousedown', (e) => {
        e.preventDefault(); // the keyboard goes where `pressed` puts it, not to nothing
        pressed(this);
      });
    parent.append(this.root);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  /**
   * Covers the editor, saying that `name` is being opened. It shows after a moment, so a quick load just looks like the document
   * arriving; `now` shows it at once, for a load that has already kept the person waiting (the viewer's page downloaded the file first).
   * `over`: it hides what is under it at once, and only its box waits (see loadingScreen.css). `visible` is true from the start.
   */
  show(name: string, now = false, over = false): void {
    this.name.textContent = name;
    this.detail.textContent = t('app.loading', { name });
    this.root.classList.toggle('wm-loading-now', now);
    this.root.classList.toggle('wm-loading-over', over);
    this.root.hidden = false;
  }

  /** What is happening now (reading, laying out…). */
  update(text: string): void {
    if (this.visible) this.detail.textContent = text;
  }

  /** Put away, with nothing left in its live region for a screen reader to come back to. */
  hide(): void {
    this.root.hidden = true;
    this.name.textContent = '';
    this.detail.textContent = '';
  }
}
