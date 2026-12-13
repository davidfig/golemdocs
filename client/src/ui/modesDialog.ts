// View › Modes › New Mode and Edit Modes (see ui/modes.ts). A new mode starts as a copy of the view as it is and comes on at once, so
// what is changed next goes into it. Edit Modes renames a mode, picks which choices it holds and deletes it; a choice ticked there
// starts with the value the view has now, and a mode's values are otherwise changed by using it.

import { t } from '../i18n/index.ts';
import { checkRow, h } from './dom.ts';
import { listBox } from './listBox.ts';
import { activeMode, addMode, deleteMode, MODE_SETTINGS, modeName, modes, onModesChange, setActiveMode, updateMode, type Mode, type ModeSetting, type ModeValues } from './modes.ts';
import { showConfirm, showDialog, showForm } from './popup.ts';

/** How a choice and its value read: "Line length: Medium (75 characters)". */
export function describeSetting(key: ModeSetting, value: ModeValues[ModeSetting]): string {
  let shown: string;
  if (typeof value === 'boolean') shown = t(value ? 'modes.value.on' : 'modes.value.off');
  else if (key === 'view') shown = t(value === 'flow' ? 'modes.value.flow' : 'modes.value.print');
  else if (key === 'lineLength') shown = t(`dialogs.options.lineLength.${value as 'narrow' | 'medium' | 'wide' | 'full'}`);
  else if (key === 'typewriterAt') shown = t(`dialogs.options.typewriterAt.${value as 'top' | 'third' | 'middle'}`);
  else shown = String(value);
  return t('modes.settingValue', { setting: t(`modes.setting.${key}`), value: shown });
}

const nameField = (value: string): { field: HTMLElement; input: HTMLInputElement } => {
  const input = h('input', { class: 'wm-input', attrs: { type: 'text', maxlength: '60', autocomplete: 'off', spellcheck: 'false' } }) as HTMLInputElement;
  input.value = value;
  return { input, field: h('label', { class: 'wm-form-field' }, h('span', { text: t('modes.name') }), input) };
};

/** Asks for a name, then adds a mode holding `current` (the view as it is) and turns it on. Resolves with it, or null if cancelled. */
export function askNewMode(current: ModeValues): Promise<Mode | null> {
  const { field, input } = nameField(t('modes.newName', { n: modes().length + 1 }));
  return showForm(t('modes.newTitle'), [h('p', { text: t('modes.newIntro') }), field], t('modes.create'), async (show) => {
    const name = input.value.trim();
    if (!name) {
      show(t('modes.nameNeeded'));
      return null;
    }
    const mode = addMode(name, current);
    setActiveMode(mode.id);
    return mode;
  });
}

/**
 * Edit Modes. `current` gives the view's choices as they are now (what a newly ticked choice starts as), `shortcut` the key a mode is
 * turned on with ('' for none).
 */
export function showModesDialog(current: () => ModeValues, shortcut: (mode: Mode) => string): void {
  let pickedId = activeMode()?.id ?? modes()[0]?.id ?? null;
  const list = listBox(t('modes.list'), {
    rows: 6,
    onPick: () => {
      pickedId = modes()[list.index]?.id ?? null;
      showPicked();
    },
  });
  const details = h('div', { class: 'wm-modes-details' });
  const add = h('button', { class: 'wm-button', text: t('modes.new'), attrs: { type: 'button' } });
  const remove = h('button', { class: 'wm-button', text: t('modes.delete'), attrs: { type: 'button' } });
  const body = h(
    'div',
    { class: 'wm-modes' },
    h('div', { class: 'wm-modes-side' }, list.el, h('div', { class: 'wm-modes-buttons' }, add, remove)),
    details,
  );

  const picked = (): Mode | null => modes().find((mode) => mode.id === pickedId) ?? null;

  function showList(): void {
    const all = modes();
    list.set(all.map((mode) => (mode.id === activeMode()?.id ? t('modes.listOn', { name: modeName(mode) }) : modeName(mode))));
    const at = all.findIndex((mode) => mode.id === pickedId);
    if (at >= 0) list.pick(at);
    else pickedId = all[0]?.id ?? null;
    remove.disabled = !picked();
  }

  function showPicked(): void {
    const mode = picked();
    remove.disabled = !mode;
    if (!mode) {
      details.replaceChildren(h('p', { class: 'wm-hint', text: t('modes.none.hint') }));
      return;
    }
    const { field, input } = nameField(modeName(mode));
    input.addEventListener('change', () => {
      const name = input.value.trim();
      if (name && name !== modeName(mode)) updateMode(mode.id, { name });
    });
    const now = current();
    const checks = MODE_SETTINGS.map((key) => {
      const held = mode.values[key];
      return checkRow(describeSetting(key, held ?? now[key]), held !== undefined, (on) => {
        const values: Record<string, unknown> = { ...mode.values };
        if (on) values[key] = now[key];
        else delete values[key];
        updateMode(mode.id, { values: values as ModeValues });
      });
    });
    const key = shortcut(mode);
    details.replaceChildren(
      field,
      h('fieldset', {}, h('legend', { text: t('modes.holds') }), ...checks),
      h('p', { class: 'wm-hint', text: key ? t('modes.shortcutIs', { key }) : t('modes.noShortcut') }),
      h('p', { class: 'wm-hint', text: t('modes.hint') }),
    );
  }

  add.addEventListener('click', () => {
    void askNewMode(current()).then((mode) => {
      if (!mode) return;
      pickedId = mode.id;
      refresh();
    });
  });
  remove.addEventListener('click', () => {
    const mode = picked();
    if (!mode) return;
    void showConfirm(t('modes.deleteTitle'), h('p', { text: t('modes.deleteAsk', { name: modeName(mode) }) }), t('modes.delete')).then((yes) => {
      if (yes) deleteMode(mode.id);
    });
  });

  // A change here or from the account (or the mode's key pressed while the dialog is open) shows at once. The name field being typed
  // in is left alone until it is done with.
  let open = true;
  function refresh(): void {
    if (!open) return;
    showList();
    const focused = document.activeElement;
    if (details.contains(focused) && focused instanceof HTMLInputElement && focused.type === 'text') return;
    // A setting just ticked by keyboard keeps the focus when the form is drawn again.
    const boxes = (): HTMLInputElement[] => [...details.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    const at = focused instanceof HTMLInputElement ? boxes().indexOf(focused) : -1;
    const shown = pickedId;
    showPicked();
    if (at >= 0 && pickedId === shown) boxes()[at]?.focus();
  }
  const stop = onModesChange(refresh);
  showList();
  showPicked();
  showDialog(t('modes.editTitle'), body, () => {
    open = false;
    stop();
  }, { className: 'wm-modes-dialog' });
  list.focus();
}
