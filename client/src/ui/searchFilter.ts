// A search box at the top of a long list of choices (the types New can make, in the toolbar's list and the right-click
// menus' submenu): typing keeps only the rows whose label has the text, Down or Up goes to the rows, Enter picks the first one
// left. Typing on a row types in the box. One implementation, so every such list searches the same way.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';

/** Whether a row's label has the text searched for (any case, any accents). */
export function filterMatches(label: string, query: string): boolean {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  const q = fold(query.trim());
  return q === '' || fold(label).includes(q);
}

export interface SearchFilterOptions {
  /** The box's placeholder and accessible name. */
  placeholder: string;
  /** The list the box filters: its children are its rows and separators. */
  list: HTMLElement;
  /** Which children are rows (the rest that are `[role="separator"]`, or `.wm-sep` in a list box, where a separator has no role, are separators). */
  rowSelector: string;
  /** A row's text to match; its text content when not given. */
  labelOf?: (row: HTMLElement) => string;
  /** Runs on each change of the text, before the rows are filtered (a menu closes its open submenu). */
  typed?: () => void;
  /** Runs after the rows are filtered (a submenu moves back beside its row as it shrinks). */
  filtered?: () => void;
  /** Escape in the box, when the list's own handlers don't see it. */
  escape?: () => void;
}

/** The box (to put first in `list`) and its text field. */
export function searchFilter(options: SearchFilterOptions): { el: HTMLElement; input: HTMLInputElement } {
  const { list, rowSelector, placeholder } = options;
  const labelOf = options.labelOf ?? ((row: HTMLElement) => row.textContent ?? '');
  const input = h('input', { class: 'wm-input', attrs: { type: 'search', spellcheck: 'false', autocomplete: 'off', placeholder, 'aria-label': placeholder } });
  const empty = h('div', { class: 'wm-search-filter-empty', text: t('dialogs.find.noMatches'), attrs: { role: 'status' } });
  empty.hidden = true;
  const el = h('div', { class: 'wm-search-filter' }, input, empty);
  const rows = () => [...list.querySelectorAll<HTMLElement>(`:scope > ${rowSelector}`)];
  const shown = () => rows().filter((row) => !row.hidden && row.getAttribute('aria-disabled') !== 'true');
  input.addEventListener('input', () => {
    options.typed?.();
    let any = false;
    for (const row of rows()) {
      row.hidden = !filterMatches(labelOf(row), input.value);
      row.classList.remove('active');
      any ||= !row.hidden;
    }
    // A separator stays only between two groups that both still have rows.
    let seen = false;
    let pending: HTMLElement | null = null;
    for (const child of Array.from(list.children) as HTMLElement[]) {
      if (child === el) continue;
      if (child.getAttribute('role') === 'separator' || child.classList.contains('wm-sep')) {
        child.hidden = true;
        if (seen) pending = child;
      } else if (child.matches(rowSelector) && !child.hidden) {
        if (pending) pending.hidden = false;
        pending = null;
        seen = true;
      }
    }
    empty.hidden = any;
    options.filtered?.();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      shown()[0]?.click();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const left = shown();
      left[e.key === 'ArrowDown' ? 0 : left.length - 1]?.focus({ preventScroll: false });
    } else if (e.key === 'Escape' && options.escape) {
      e.preventDefault();
      options.escape();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      return;
    }
    // Left, Right, Home, End and the rest edit the text; none goes to the list's or the document's handlers.
    e.stopPropagation();
  });
  // Typing on a row types in the box; Up on the first row goes back to it.
  list.addEventListener('keydown', (e) => {
    if (e.target === input || e.ctrlKey || e.metaKey || e.altKey) return;
    const first = shown()[0];
    if (e.key.length === 1 && e.key !== ' ') input.focus({ preventScroll: true });
    else if (e.key === 'ArrowUp' && e.target === first) {
      e.preventDefault();
      e.stopPropagation();
      input.focus({ preventScroll: true });
    }
  }, true);
  return { el, input };
}
