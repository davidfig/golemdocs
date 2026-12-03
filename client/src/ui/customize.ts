// Customize Toolbars: choose a toolbar, then add, remove and reorder its buttons from the list
// of every command (by the buttons, double-click, or dragging). Changes apply as they're made.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { choiceButton } from './dropdown.ts';
import { pickOption } from './listBox.ts';
import { dialogTitleBar } from './popup.ts';
import { SEPARATOR, cloneLayout, toolbarTitle, type ToolbarLayout } from './toolbarLayout.ts';

export interface CatalogItem {
  id: string;
  /** Its name, as in the menus. */
  label: string;
  /** What it does, shown when the pointer rests on its row (its toolbar tip); the name when it has none. */
  tip?: string;
  category: string;
}

export interface CustomizeOptions {
  layout(): ToolbarLayout[];
  defaults: readonly ToolbarLayout[];
  catalog: CatalogItem[];
  icon(id: string): HTMLElement;
  apply(layout: ToolbarLayout[]): void;
  onClose(): void;
}

/** Stands for "every category" (shown as a translated label, never compared as text). */
const ALL = '\u0000all';
type Drag = { from: 'catalog'; id: string } | { from: 'toolbar'; index: number };

export function showCustomize(options: CustomizeOptions): void {
  let layout = cloneLayout(options.layout());
  let current = 0;
  let category = ALL;
  let catalogSelection: string | null = null;
  let toolbarSelection = -1;
  let drag: Drag | null = null;

  const labelOf = new Map(options.catalog.map((item) => [item.id, item.label]));
  const tipOf = new Map(options.catalog.map((item) => [item.id, item.tip ?? item.label]));
  const categories = [ALL, ...new Set(options.catalog.map((item) => item.category))];
  const items = () => layout[current].items;

  // --- Controls ---
  const toolbarSelect = choiceButton({ label: t('menus.customize.toolbar'), groups: () => [{ values: layout.map((_, i) => String(i)) }], name: (v) => toolbarTitle(layout[Number(v)].name), width: 180 }, (v) => {
    toolbarSelect.set(v);
    current = Number(v);
    toolbarSelection = -1;
    render();
  });
  toolbarSelect.set('0');
  const visible = h('input', { attrs: { type: 'checkbox' } });
  const categorySelect = choiceButton({ label: t('menus.customize.category'), groups: () => [{ values: categories }], name: (v) => (v === ALL ? t('menus.customize.allCommands') : v), width: 180 }, (v) => {
    categorySelect.set(v);
    category = v;
    catalogList.scrollTop = 0;
    render();
  });
  categorySelect.set(ALL);
  const catalogList = h('div', { class: 'wm-clist', attrs: { role: 'listbox', tabindex: '0', 'aria-label': t('menus.customize.commandsList') } });
  const toolbarList = h('div', { class: 'wm-clist', attrs: { role: 'listbox', tabindex: '0', 'aria-label': t('menus.customize.buttonsList') } });

  const button = (text: string, onClick: () => void, title?: string) => {
    const b = h('button', { class: 'wm-button', text, title, attrs: { type: 'button' } });
    b.addEventListener('click', onClick);
    return b;
  };
  const addButton = button(t('menus.customize.add'), () => add(catalogSelection));
  const removeButton = button(t('menus.customize.remove'), () => remove());
  const upButton = button(t('menus.customize.moveUp'), () => move(-1));
  const downButton = button(t('menus.customize.moveDown'), () => move(1));
  const separatorButton = button(t('menus.customize.separator'), () => insert(SEPARATOR), t('menus.customize.separatorTip'));
  const resetButton = button(t('menus.customize.reset'), () => reset(), t('menus.customize.resetTip'));
  const closeButton = button(t('menus.customize.close'), () => dialog.close());

  // --- Editing ---
  const commit = () => {
    options.apply(cloneLayout(layout));
    render();
  };
  const insert = (id: string, at = toolbarSelection >= 0 ? toolbarSelection + 1 : items().length) => {
    items().splice(at, 0, id);
    toolbarSelection = at;
    commit();
  };
  const add = (id: string | null) => {
    if (id && !items().includes(id)) insert(id);
  };
  const remove = () => {
    if (toolbarSelection < 0) return;
    items().splice(toolbarSelection, 1);
    toolbarSelection = Math.min(toolbarSelection, items().length - 1);
    commit();
  };
  const move = (delta: number) => {
    const i = toolbarSelection;
    const j = i + delta;
    if (i < 0 || j < 0 || j >= items().length) return;
    [items()[i], items()[j]] = [items()[j], items()[i]];
    toolbarSelection = j;
    commit();
  };
  const reset = () => {
    const fallback = options.defaults.find((bar) => bar.name === layout[current].name);
    if (fallback) layout[current] = { ...fallback, items: [...fallback.items] };
    toolbarSelection = -1;
    commit();
  };
  /** Drop at `index` in the toolbar list (from the catalog or within the toolbar). */
  const drop = (index: number) => {
    if (!drag) return;
    if (drag.from === 'catalog') {
      if (!items().includes(drag.id)) insert(drag.id, index);
    } else {
      const [id] = items().splice(drag.index, 1);
      const at = drag.index < index ? index - 1 : index;
      items().splice(at, 0, id);
      toolbarSelection = at;
      commit();
    }
    drag = null;
  };

  // --- Rendering ---
  const row = (id: string, text: string) => h('div', { class: 'wm-crow', title: tipOf.get(id) ?? text, attrs: { role: 'option', 'aria-selected': 'false' } }, id === SEPARATOR ? h('span', { class: 'wm-crow-sep' }) : options.icon(id), h('span', { text }));

  const renderCatalog = () => {
    catalogList.replaceChildren();
    const onToolbar = new Set(items());
    let lastCategory = '';
    let picked: HTMLElement | null = null;
    for (const item of options.catalog) {
      if (category !== ALL && item.category !== category) continue;
      if (category === ALL && item.category !== lastCategory) {
        catalogList.append(h('div', { class: 'wm-cheader', text: item.category, attrs: { role: 'presentation' } }));
        lastCategory = item.category;
      }
      const el = row(item.id, item.label);
      const used = onToolbar.has(item.id);
      if (used) {
        el.classList.add('used');
        el.title = t('menus.customize.alreadyOn', { toolbar: toolbarTitle(layout[current].name) });
        // Said too, not only greyed: it can't be added again.
        el.setAttribute('aria-description', el.title);
      }
      if (item.id === catalogSelection) {
        el.classList.add('selected');
        picked = el;
      }
      el.draggable = !used;
      el.addEventListener('click', () => {
        catalogSelection = item.id;
        render();
      });
      el.addEventListener('dblclick', () => add(item.id));
      el.addEventListener('dragstart', (e) => {
        drag = { from: 'catalog', id: item.id };
        e.dataTransfer?.setData('text/plain', item.id);
      });
      catalogList.append(el);
    }
    // The list keeps the focus; the picked row is read as the arrows move (aria-activedescendant).
    pickOption(catalogList, picked);
  };

  const renderToolbar = () => {
    toolbarList.replaceChildren();
    items().forEach((id, index) => {
      const el = row(id, id === SEPARATOR ? t('menus.customize.separator') : (labelOf.get(id) ?? id));
      if (id === SEPARATOR) el.classList.add('separator');
      if (index === toolbarSelection) el.classList.add('selected');
      el.draggable = true;
      el.addEventListener('click', () => {
        toolbarSelection = index;
        render();
      });
      el.addEventListener('dblclick', () => {
        toolbarSelection = index;
        remove();
      });
      el.addEventListener('dragstart', (e) => {
        drag = { from: 'toolbar', index };
        e.dataTransfer?.setData('text/plain', id);
      });
      el.addEventListener('dragover', (e) => {
        if (!drag) return;
        e.preventDefault();
        const box = el.getBoundingClientRect();
        const after = e.clientY > box.top + box.height / 2;
        el.classList.toggle('drop-before', !after);
        el.classList.toggle('drop-after', after);
      });
      el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const after = el.classList.contains('drop-after');
        el.classList.remove('drop-before', 'drop-after');
        drop(after ? index + 1 : index);
      });
      toolbarList.append(el);
    });
    pickOption(toolbarList, toolbarList.querySelector<HTMLElement>('.selected'));
    toolbarList.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  };

  const render = () => {
    visible.checked = layout[current].visible;
    renderCatalog();
    renderToolbar();
    addButton.disabled = !catalogSelection || items().includes(catalogSelection);
    removeButton.disabled = toolbarSelection < 0;
    upButton.disabled = toolbarSelection <= 0;
    downButton.disabled = toolbarSelection < 0 || toolbarSelection >= items().length - 1;
  };

  // Dropping on the list's empty space appends.
  toolbarList.addEventListener('dragover', (e) => drag && e.preventDefault());
  toolbarList.addEventListener('drop', (e) => {
    e.preventDefault();
    drop(items().length);
  });
  // Dragging a toolbar button back onto the command list removes it.
  catalogList.addEventListener('dragover', (e) => drag?.from === 'toolbar' && e.preventDefault());
  catalogList.addEventListener('drop', (e) => {
    e.preventDefault();
    if (drag?.from === 'toolbar') {
      toolbarSelection = drag.index;
      remove();
    }
    drag = null;
  });

  visible.addEventListener('change', () => {
    layout[current].visible = visible.checked;
    commit();
  });

  // Arrow keys move the selection in whichever list has focus; Delete removes.
  toolbarList.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (e.altKey) return move(e.key === 'ArrowDown' ? 1 : -1);
      toolbarSelection = Math.max(0, Math.min(items().length - 1, toolbarSelection + (e.key === 'ArrowDown' ? 1 : -1)));
      render();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove();
    }
  });
  catalogList.addEventListener('keydown', (e) => {
    const visibleIds = options.catalog.filter((i) => category === ALL || i.category === category).map((i) => i.id);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const i = catalogSelection ? visibleIds.indexOf(catalogSelection) : -1;
      catalogSelection = visibleIds[Math.max(0, Math.min(visibleIds.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))] ?? null;
      render();
      catalogList.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      add(catalogSelection);
    }
  });

  // --- Dialog ---
  const dialog = h('dialog', { class: 'wm-dialog wm-customize', attrs: { 'aria-label': t('menus.customize.title') } });
  dialog.append(
    dialogTitleBar(t('menus.customize.title'), () => dialog.close()),
    h(
      'div',
      { class: 'wm-dialog-body' },
      h('div', { class: 'wm-customize-top' }, h('label', {}, t('menus.customize.toolbarField'), toolbarSelect.el), h('label', {}, visible, t('menus.customize.showToolbar'))),
      h(
        'div',
        { class: 'wm-customize-lists' },
        h('div', { class: 'wm-customize-pane' }, h('label', {}, t('menus.customize.commandsField'), categorySelect.el), catalogList),
        h('div', { class: 'wm-customize-buttons' }, addButton, removeButton, h('span', { class: 'wm-gap' }), upButton, downButton, separatorButton),
        h('div', { class: 'wm-customize-pane' }, h('div', { class: 'wm-pane-title', text: t('menus.customize.onToolbar') }), toolbarList),
      ),
      h('p', { class: 'wm-hint', text: t('menus.customize.hint') }),
    ),
    h('div', { class: 'wm-dialog-buttons spread' }, resetButton, closeButton),
  );
  // Keys stay in the dialog: the document's handlers listen on the window.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => {
    dialog.remove();
    options.onClose();
  });
  document.body.append(dialog);
  render();
  dialog.showModal();
  closeButton.focus();
}
