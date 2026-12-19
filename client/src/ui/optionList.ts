// A short list of choices dropped from a button, such as the status bar's zoom sizes and its modes: one row per choice, the one in
// use marked, a line under a row that ends a group. Arrow keys, Enter and Escape work as in every popup (popup.ts); a second press of
// the button closes it.

import { h } from './dom.ts';
import { closePopup, openPopup, popupOpenFor } from './popup.ts';

export interface OptionItem {
  label: string;
  /** The choice in use: marked, and where the keyboard starts. */
  chosen?: boolean;
  /** A group of choices ends here: a line is drawn under it. */
  groupEnd?: boolean;
  run: () => void;
}

/** Shows `items` under `owner` (a list named `label`), or closes it when it is already open. */
export function showOptionList(owner: HTMLElement, label: string, items: readonly OptionItem[]): void {
  if (popupOpenFor(owner)) return closePopup();
  const list = h('div', { class: 'wm-list', attrs: { role: 'listbox', 'aria-label': label } });
  for (const item of items) {
    const classes = ['wm-option', item.chosen && 'active', item.groupEnd && 'group-end'].filter(Boolean).join(' ');
    const row = h('div', { class: classes, text: item.label, attrs: { role: 'option', 'aria-selected': String(!!item.chosen) } });
    row.addEventListener('pointerenter', () => {
      for (const other of list.children) other.classList.toggle('active', other === row);
    });
    row.addEventListener('click', () => {
      closePopup();
      item.run();
    });
    list.append(row);
  }
  openPopup(owner, list);
}
