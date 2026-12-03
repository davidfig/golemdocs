// Insert ▸ Table: how many columns and rows. A modal dialog like the others; the editor makes the
// table (see @golemdocs/editor).

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { dialogTitleBar } from './popup.ts';

/** The most a table may have (Word's own limit for columns; rows are only capped to keep the editor responsive). */
export const MAX_COLUMNS = 63;
export const MAX_ROWS = 500;

export interface TableSize {
  rows: number;
  columns: number;
}

/** Asks for a new table's size: resolves with it, or `undefined` on Cancel. */
export const showTableDialog = (initial: TableSize = { rows: 2, columns: 5 }): Promise<TableSize | undefined> => askSize(t('table.title'), initial);

/** Asks how many columns and rows to split the cell into. */
export const showSplitDialog = (): Promise<TableSize | undefined> => askSize(t('table.splitTitle'), { rows: 1, columns: 2 });

/** Whether a field's text is a whole number from 1 to `max` (an empty field is not). */
const whole = (text: string, max: number): boolean => /^\s*\d+\s*$/.test(text) && Number(text) >= 1 && Number(text) <= max;

/** The table size the fields say, or null when either is out of range or not a whole number. */
export function sizeIn(rows: string, columns: string): TableSize | null {
  return whole(rows, MAX_ROWS) && whole(columns, MAX_COLUMNS) ? { rows: Number(rows), columns: Number(columns) } : null;
}

function askSize(title: string, initial: TableSize): Promise<TableSize | undefined> {
  return new Promise((resolve) => {
    const number = (label: string, value: number, max: number) => {
      const el = h('input', { class: 'wm-input', attrs: { type: 'number', min: '1', max: String(max), step: '1', 'aria-label': label } });
      el.value = String(value);
      return el;
    };
    const columns = number(t('table.columnsLabel'), initial.columns, MAX_COLUMNS);
    const rows = number(t('table.rowsLabel'), initial.rows, MAX_ROWS);
    const message = h('div', { class: 'wm-find-message', attrs: { role: 'alert' } });
    const ok = h('button', { class: 'wm-button', text: t('table.ok'), attrs: { type: 'submit' } });
    const cancel = h('button', { class: 'wm-button', text: t('table.cancel'), attrs: { type: 'button' } });
    const form = h(
      'form',
      // The browser's own check of min and max would stop the form quietly (or with a bubble a headless page never shows): the submit handler says what is allowed.
      { attrs: { method: 'dialog', novalidate: '' } },
      h('div', { class: 'wm-dialog-body wm-link-body' }, h('label', { text: t('table.columns') }), columns, h('label', { text: t('table.rows') }), rows, message),
      h('div', { class: 'wm-dialog-buttons' }, h('span', { class: 'wm-link-actions' }, ok, cancel)),
    );
    const dialog = h('dialog', { class: 'wm-dialog wm-link wm-table', attrs: { 'aria-label': title } }, dialogTitleBar(title, () => dialog.close()), form);

    let result: TableSize | undefined;
    // Keys stay in the dialog: the document's handlers listen on the window.
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    cancel.addEventListener('click', () => dialog.close());
    /** Says what is allowed if a field is out of it (and marks that field); the size when both are right. */
    const check = (): TableSize | null => {
      const size = sizeIn(rows.value, columns.value);
      rows.toggleAttribute('aria-invalid', !size && !whole(rows.value, MAX_ROWS));
      columns.toggleAttribute('aria-invalid', !size && !whole(columns.value, MAX_COLUMNS));
      message.textContent = size ? '' : t('table.badSize', { maxRows: MAX_ROWS, maxColumns: MAX_COLUMNS });
      return size;
    };
    // Once shown, the message follows the values: it goes as soon as they are right.
    form.addEventListener('input', () => message.textContent && check());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const size = check();
      if (!size) {
        (whole(columns.value, MAX_COLUMNS) ? rows : columns).select();
        return;
      }
      result = size;
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    columns.select();
  });
}
