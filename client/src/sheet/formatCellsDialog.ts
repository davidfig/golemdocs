// Format › Format Cells (⌘1): the selected cells' number format, picked by category (Number, Currency, Date...) with
// that category's choices (decimal places, thousands separator, symbol, how negatives look, a type) or typed as a code
// (Custom), with a sample of the active cell in it. A modal dialog of the shared parts (dialogParts.ts, the list box,
// the drop-down list); the codes come from format/formatCode.ts.

import { t, type MessageKey } from '../i18n/index.ts';
import { h } from '../ui/dom.ts';
import { choiceButton } from '../ui/dropdown.ts';
import { listBox } from '../ui/listBox.ts';
import { button, field, message, modal } from './dialogParts.ts';
import { CATEGORIES, MAX_DECIMALS, NEGATIVES, SYMBOLS, TYPES, describeCode, formatCode, switchCategory, type FormatCategory, type FormatChoice } from './format/formatCode.ts';
import { numberFormat } from './format/numberFormat.ts';

/** What a date or time type is shown with in its list: 14 March 2012, 1:30:55 PM. */
const DATE_SAMPLE = 40982.5631365741;

/** The codes Custom lists to start from. */
const CUSTOM_CODES = ['General', '0', '0.00', '#,##0', '#,##0.00', '#,##0_);(#,##0)', '"$"#,##0.00', '0%', '0.00%', '0.00E+00', '# ?/?', 'm/d/yyyy', 'd-mmm-yy', 'h:mm AM/PM', '[h]:mm:ss', '@'];

/** The value the sample shows: the active cell's number, or its text. */
export type Sample = { number: number } | { text: string } | null;

/** The number format chosen (its code), or null if the dialog was cancelled. */
export function askNumberFormat(current: string, sample: Sample): Promise<string | null> {
  return new Promise((resolve) => {
    let choice: FormatChoice = describeCode(current);
    let chosen: string | null = null;

    const show = (code: string, value: number): string => {
      try {
        return numberFormat(code).format(value).text.trim();
      } catch {
        return '';
      }
    };
    const sampleBox = h('div', { class: 'wm-format-sample', attrs: { 'aria-live': 'polite', 'aria-label': t('sheet.formatCells.sample') } });
    const problem = message();

    // The category's own choices, each built once and shown when its category is.
    const decimals = h('input', { class: 'wm-input', attrs: { type: 'number', min: '0', max: String(MAX_DECIMALS), step: '1', 'aria-label': t('sheet.formatCells.decimals') } });
    const thousands = h('input', { attrs: { type: 'checkbox' } });
    const symbol = choiceButton({ label: t('sheet.formatCells.symbol'), fill: true, groups: () => [{ values: [...SYMBOLS] }], name: (v) => v || t('sheet.formatCells.none') }, (v) => {
      symbol.set(v);
      update({ symbol: v });
    });
    const negatives = listBox(t('sheet.formatCells.negative'), { rows: 4, onPick: () => update({ negative: NEGATIVES[negatives.index] ?? 0 }), onChoose: () => finish() });
    const types = listBox(t('sheet.formatCells.type'), { rows: 7, onPick: () => pickType(), onChoose: () => finish() });
    const custom = field(t('sheet.formatCells.code'));
    const customs = listBox(t('sheet.formatCells.type'), { rows: 6, onPick: (code) => {
        custom.value = code;
        update({ custom: code });
      }, onChoose: () => finish() });
    customs.set(CUSTOM_CODES.map((choice) => ({ choice })));
    const note = h('p', { class: 'wm-format-note' });

    const row = (label: string, control: HTMLElement) => h('div', { class: 'wm-format-row' }, h('label', { text: label }), control);
    const parts = {
      decimals: row(t('sheet.formatCells.decimals'), decimals),
      thousands: h('label', { class: 'wm-format-row' }, thousands, ' ', t('sheet.formatCells.thousands')),
      symbol: row(t('sheet.formatCells.symbol'), symbol.el),
      negatives: row(t('sheet.formatCells.negative'), negatives.el),
      types: row(t('sheet.formatCells.type'), types.el),
      custom: h('div', { class: 'wm-format-row' }, h('label', { text: t('sheet.formatCells.code') }), custom, customs.el),
      note,
    };
    const USES: Record<FormatCategory, (keyof typeof parts)[]> = {
      general: ['note'],
      number: ['decimals', 'thousands', 'negatives'],
      currency: ['decimals', 'symbol', 'negatives'],
      accounting: ['decimals', 'symbol', 'note'],
      date: ['types'],
      time: ['types'],
      percent: ['decimals'],
      fraction: ['types'],
      scientific: ['decimals'],
      text: ['note'],
      custom: ['custom'],
    };
    const NOTES: Partial<Record<FormatCategory, MessageKey>> = { general: 'sheet.formatCells.note.general', accounting: 'sheet.formatCells.note.accounting', text: 'sheet.formatCells.note.text' };
    const options = h('div', { class: 'wm-format-options' }, ...Object.values(parts));

    const typeList = (category: FormatCategory): readonly string[] => (category === 'date' || category === 'time' || category === 'fraction' ? TYPES[category] : []);
    const typeName = (category: FormatCategory, code: string, i: number): string => (category === 'fraction' ? t(`sheet.formatCells.fraction.${i}` as MessageKey) : show(code, DATE_SAMPLE));
    const pickType = () => {
      const code = typeList(choice.category)[types.index];
      if (code) update({ type: code });
    };

    /** The value shown in the sample, in the code picked. */
    const showSample = () => {
      const code = formatCode(choice);
      let text = '';
      let error = false;
      try {
        const format = numberFormat(code);
        if (sample && 'text' in sample) text = format.formatText(sample.text).text;
        else if (sample) text = format.format(sample.number).text.trim();
        // An empty cell: how a number would look.
        else text = format.format(choice.category === 'date' || choice.category === 'time' ? DATE_SAMPLE : 1234.5).text.trim();
      } catch {
        error = true;
      }
      sampleBox.textContent = text || ' ';
      problem.textContent = error ? t('sheet.formatCells.badCode') : '';
    };

    /** How negatives look, each shown as it would be (its colour said in words), with `picked` picked. */
    const fillNegatives = (picked: number) => {
      negatives.set(
        NEGATIVES.map((negative) => {
          const code = formatCode({ ...choice, negative });
          const text = show(code, -1234.1);
          return { choice: numberFormat(code).format(-1).color ? t('sheet.formatCells.inRed', { value: text }) : text };
        }),
      );
      negatives.pick(picked);
    };

    /** Shows the choices of the category picked, set to `choice`. */
    const showCategory = () => {
      const uses = USES[choice.category];
      for (const [name, el] of Object.entries(parts)) el.hidden = !uses.includes(name as keyof typeof parts);
      decimals.value = String(choice.decimals);
      thousands.checked = choice.thousands;
      symbol.set(choice.symbol);
      fillNegatives(choice.negative);
      const list = typeList(choice.category);
      if (list.length) {
        types.set(list.map((code, i) => ({ choice: typeName(choice.category, code, i) })));
        types.pick(Math.max(0, list.indexOf(choice.type)));
      }
      custom.value = choice.custom;
      const noteKey = NOTES[choice.category];
      note.textContent = noteKey ? t(noteKey) : '';
      showSample();
    };

    const update = (change: Partial<FormatChoice>) => {
      choice = { ...choice, ...change };
      // The negatives' samples follow the decimals, separator and symbol.
      if (change.decimals !== undefined || change.thousands !== undefined || change.symbol !== undefined) fillNegatives(choice.negative);
      showSample();
    };

    decimals.addEventListener('input', () => {
      const n = Math.round(Number(decimals.value));
      if (decimals.value === '' || !Number.isFinite(n)) return;
      update({ decimals: Math.max(0, Math.min(MAX_DECIMALS, n)) });
    });
    thousands.addEventListener('change', () => update({ thousands: thousands.checked }));
    custom.addEventListener('input', () => update({ custom: custom.value }));

    const categories = listBox(t('sheet.formatCells.category'), {
      rows: 11,
      onPick: () => {
        choice = switchCategory(choice, CATEGORIES[categories.index] ?? 'general');
        showCategory();
      },
      onChoose: () => finish(),
    });
    categories.set(CATEGORIES.map((c) => ({ choice: t(`sheet.formatCells.cat.${c}` as MessageKey) })));
    categories.pick(CATEGORIES.indexOf(choice.category));

    const ok = button(t('sheet.fn.ok'), true);
    const cancel = button(t('sheet.fn.cancel'));
    const dialog = modal(
      t('sheet.formatCells.title'),
      [
        h(
          'div',
          { class: 'wm-format-cells' },
          h('div', { class: 'wm-format-categories' }, h('label', { text: t('sheet.formatCells.category') }), categories.el),
          h('div', { class: 'wm-format-side' }, h('label', { text: t('sheet.formatCells.sample') }), sampleBox, options),
        ),
        problem,
      ],
      [ok, cancel],
      () => resolve(chosen),
    );
    dialog.classList.add('wm-format-dialog');
    const finish = () => {
      const code = formatCode(choice);
      try {
        numberFormat(code);
      } catch {
        problem.textContent = t('sheet.formatCells.badCode');
        return;
      }
      chosen = code;
      dialog.close();
      resolve(chosen);
    };
    // Enter in a field is OK, as in the other dialogs.
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') {
        e.preventDefault();
        finish();
      }
    });
    ok.addEventListener('click', finish);
    cancel.addEventListener('click', () => dialog.close());
    showCategory();
    categories.focus();
  });
}
