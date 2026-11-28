// The outline panel: the document's headings in a column beside it, indented by level (View › Outline). A click, or Enter on a
// focused heading, puts the caret at that heading and brings it into view; the heading the caret is under is marked. The arrow
// keys, Home and End move between headings, and Escape gives the keyboard back to the document. It wears the pages panel's
// frame (title bar, close button, width the person drags), so the two side panels look the same.

import { t } from '../i18n/index.ts';
import { CLOSE_ICON, h, iconButton } from './dom.ts';
import { makeResizable } from './sidebarResize.ts';
import { headingAt, sameHeadings, type OutlineHeading } from './outlineHeadings.ts';
import './outlinePanel.css';

export interface OutlinePanelHost {
  /** Puts the caret at the start of paragraph `paragraph` and brings it into view. */
  go(paragraph: number): void;
  close(): void;
  /** Gives the keyboard back to the document. */
  focusEditor(): void;
}

export class OutlinePanel {
  readonly el = h('aside', { class: 'wm-pages wm-outline', attrs: { 'aria-label': t('panels.outline.label') } });
  private readonly list = h('ul', { class: 'wm-outline-list', attrs: { 'aria-label': t('panels.outline.label') } });
  private readonly empty = h('p', { class: 'wm-outline-empty', text: t('panels.outline.empty') });
  private headings: readonly OutlineHeading[] = [];
  private buttons: HTMLButtonElement[] = [];
  private current = -1;

  constructor(parent: HTMLElement, private readonly host: OutlinePanelHost) {
    this.el.hidden = true;
    const close = iconButton('wm-pages-close', CLOSE_ICON, t('panels.outline.close'));
    close.addEventListener('click', () => host.close());
    this.el.append(h('header', { class: 'wm-pages-bar' }, h('h2', { text: t('panels.outline.label') }), close), this.empty, this.list);
    // Keys typed here stay here: the document's handlers listen on the window, and would take the arrows as moving the caret.
    this.el.addEventListener('keydown', (e) => this.key(e));
    parent.append(this.el);
    makeResizable(this.el, { key: 'word.outlineWidth', min: 140, max: 480, initial: 220 });
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
  }

  /** The headings, in order. The list is only built again when they changed. */
  setHeadings(headings: readonly OutlineHeading[]): void {
    if (sameHeadings(headings, this.headings)) return;
    const focused = this.buttons.indexOf(document.activeElement as HTMLButtonElement);
    this.headings = headings;
    this.empty.hidden = headings.length > 0;
    // The shallowest level in the document is the outline's first: a document whose headings start at Heading 2 isn't indented for nothing.
    const top = headings.reduce((min, x) => Math.min(min, x.level), 9);
    this.buttons = headings.map((heading, i) => {
      const button = h('button', { class: 'wm-outline-item', text: heading.text, title: heading.text, attrs: { type: 'button', tabindex: '-1' } });
      button.style.setProperty('--depth', String(Math.min(heading.level - top, 5)));
      button.addEventListener('click', () => this.host.go(this.headings[i].paragraph));
      return button;
    });
    this.list.replaceChildren(...this.buttons.map((b) => h('li', {}, b)));
    this.current = -1;
    this.mark(this.currentIndex);
    if (focused >= 0) this.buttons[Math.min(focused, this.buttons.length - 1)]?.focus();
  }

  private currentIndex = -1;

  /** Marks the heading paragraph `paragraph` is under (the caret's), and scrolls the panel to it unless the pointer is over the panel. */
  setCaret(paragraph: number | null): void {
    this.mark(paragraph === null ? -1 : headingAt(this.headings, paragraph));
  }

  private mark(index: number): void {
    this.currentIndex = index;
    if (index === this.current && this.buttons[index]?.getAttribute('aria-current')) return;
    this.buttons[this.current]?.removeAttribute('aria-current');
    this.current = index;
    // The one Tab lands on: the current heading, else the first.
    for (const [i, b] of this.buttons.entries()) b.tabIndex = i === Math.max(index, 0) ? 0 : -1;
    const button = this.buttons[index];
    if (!button) return;
    button.setAttribute('aria-current', 'location');
    if (!this.el.hidden && !this.el.matches(':hover') && !this.el.contains(document.activeElement)) button.scrollIntoView({ block: 'nearest' });
  }

  /** Focuses the current heading (F6 into the panel); false when there is none to focus. */
  focus(): boolean {
    const button = this.buttons[Math.max(this.current, 0)];
    if (!button || this.el.hidden) return false;
    button.focus();
    return document.activeElement === button;
  }

  private key(e: KeyboardEvent): void {
    const at = this.buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = (i: number) => {
      e.preventDefault();
      const button = this.buttons[Math.min(Math.max(i, 0), this.buttons.length - 1)];
      if (!button) return;
      for (const b of this.buttons) b.tabIndex = b === button ? 0 : -1;
      button.focus();
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      this.host.focusEditor();
    } else if (at < 0) return;
    else if (e.key === 'ArrowDown') to(at + 1);
    else if (e.key === 'ArrowUp') to(at - 1);
    else if (e.key === 'Home') to(0);
    else if (e.key === 'End') to(this.buttons.length - 1);
    else return;
    e.stopPropagation();
  }
}
