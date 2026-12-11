// Toolbars: rows of buttons, toggle buttons, editable combo boxes (style, font, size, zoom),
// split color buttons and the table-size grid. Pressing a control never takes focus from the
// document, except the combo boxes, which hand it back when they commit or cancel.

import type { Action, ChromeState, DocumentKind } from './actions.ts';
import type { CommandRegistry } from './commands.ts';
import { t } from '../i18n/index.ts';
import { h, keepFocus, setAttr, toggleClass } from './dom.ts';
import { paletteNames } from './colorName.ts';
import { ICONS, iconElement } from './icons.ts';
import { closePopup, narrow, openPopup, popupOpenFor } from './popup.ts';
import { toolbarTitle } from './toolbarLayout.ts';
import { lastNewKind, newKindIconElement, newKindLabel, newKindList } from './newKinds.ts';
import { searchFilter } from './searchFilter.ts';
import { toolbarKeys } from './focusRegions.ts';
import { onContextMenu } from './contextMenu.ts';
import { showPopupMenu } from './popupMenu.ts';

export interface Control {
  el: HTMLElement;
  refresh(state: ChromeState): void;
  /**
   * False when the open document's format can't express what the control does: it is then
   * hidden (not just disabled), and the toolbar closes up around it.
   */
  available?(state: ChromeState): boolean;
}

export type ToolbarItem = { type: 'button'; id: string } | { type: 'separator' } | { type: 'control'; create: () => Control };

export const tsep: ToolbarItem = { type: 'separator' };
export const btn = (id: string): ToolbarItem => ({ type: 'button', id });
export const control = (create: () => Control): ToolbarItem => ({ type: 'control', create });

export class Toolbar {
  readonly el: HTMLDivElement;
  private readonly controls: Control[] = [];
  /** Every child in order, separators included (`control` is null for those). */
  private readonly entries: { el: HTMLElement; control: Control | null }[] = [];
  /** The toolbar's own visibility setting (View ▸ Toolbars); formats can only hide it further. */
  private shown = true;
  /** On a narrow screen, buttons that don't fit go in `overflow`, opened by the "…" button. */
  private readonly more: HTMLButtonElement;
  private readonly overflow: HTMLDivElement;
  private readonly resizeObserver = new ResizeObserver(() => this.fit());
  private readonly onNarrowChange = () => this.fit();
  /** With the toolbars on one row (toolbarRow.ts), the row decides what overflows rather than each toolbar. */
  rowManaged = false;
  /** Hidden because all of it went behind an earlier toolbar's "…" (the one-row fit). */
  private spilled = false;

  constructor(
    readonly name: string,
    registry: CommandRegistry,
    items: ToolbarItem[],
  ) {
    this.el = h('div', { class: 'wm-toolbar', attrs: { role: 'toolbar', 'aria-label': toolbarTitle(name), 'data-toolbar': name } });
    for (const item of items) {
      if (item.type === 'separator') {
        const el = h('span', { class: 'wm-tsep', attrs: { role: 'separator' } });
        this.entries.push({ el, control: null });
        this.el.append(el);
        continue;
      }
      const c = item.type === 'button' ? (item.id === 'file.new' ? newButton(registry) : item.id === 'file.back' || item.id === 'file.forward' ? historyButton(registry, item.id) : commandButton(registry, item.id)) : item.create();
      this.controls.push(c);
      this.entries.push({ el: c.el, control: c });
      this.el.append(c.el);
    }
    this.more = h('button', { class: 'wm-tbutton wm-more', title: t('menus.toolbar.more'), attrs: { type: 'button', tabindex: '-1', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': t('menus.toolbar.more') } }, '…');
    this.more.hidden = true;
    keepFocus(this.more);
    this.overflow = h('div', { class: 'wm-overflow' });
    this.more.addEventListener('click', () => (popupOpenFor(this.more) ? closePopup() : openPopup(this.more, this.overflow)));
    this.el.append(this.more);
    // From the keyboard (F6 brings it here): arrows between the controls, Escape back to the document.
    this.el.addEventListener('keydown', (e) => toolbarKeys(this.el, e, () => registry.focusEditor()));
    this.resizeObserver.observe(this.el);
    narrow().addEventListener('change', this.onNarrowChange);
  }

  /** Stops watching the window for a toolbar that has been replaced (the layout was customized). */
  dispose(): void {
    this.resizeObserver.disconnect();
    narrow().removeEventListener('change', this.onNarrowChange);
    if (popupOpenFor(this.more)) closePopup();
    this.el.remove();
  }

  /** Moves the buttons that don't fit into the overflow panel (all of them stay in the row when it is wide). */
  private fit(): void {
    if (this.rowManaged && !narrow().matches) return;
    if (this.el.hidden || !this.el.clientWidth || popupOpenFor(this.more)) return;
    // Only move buttons back when some are in the overflow: moving a hovered button out of the row and back
    // drops its :hover, so its outline would flicker on every refresh.
    if (this.overflow.childElementCount) for (const { el } of this.entries) this.el.insertBefore(el, this.more);
    this.more.hidden = true;
    if (!narrow().matches || this.el.scrollWidth <= this.el.clientWidth) return;
    this.more.hidden = false;
    let kept = this.entries.length;
    const push = () => this.overflow.prepend(this.entries[--kept].el);
    while (kept > 0 && this.el.scrollWidth > this.el.clientWidth) push();
    // A separator left dangling at the end of the row goes with the rest.
    while (kept > 0 && !this.entries[kept - 1].control) push();
  }

  /** Whether the user has this toolbar turned on (it can still be empty for the format). */
  setShown(shown: boolean): void {
    this.shown = shown;
    this.syncHidden();
  }

  private syncHidden(): void {
    this.el.hidden = !this.shown || this.empty || this.spilled;
  }

  /** What the one-row fit depends on: whether this toolbar shows, and which of its parts do. */
  rowKey(): string {
    return `${this.shown && !this.empty}:${this.entries.map(({ el }) => (el.hidden ? 0 : 1)).join('')}`;
  }

  /** The row's parts in order, separators included, for the one-row fit. */
  parts(): readonly { el: HTMLElement; separator: boolean }[] {
    return this.entries.map(({ el, control }) => ({ el, separator: !control }));
  }

  /** Whether the "…" panel is open (the one-row fit leaves the row alone meanwhile). */
  overflowOpen(): boolean {
    return popupOpenFor(this.more);
  }

  /** Puts back in the row whatever the one-row fit moved out. Only the moved parts move, so a hovered button keeps its hover. */
  restore(): void {
    for (const { el } of this.entries) if (el.parentElement !== this.el) this.el.insertBefore(el, this.more);
    this.overflow.replaceChildren();
    this.more.hidden = true;
    if (this.spilled) {
      this.spilled = false;
      this.syncHidden();
    }
  }

  /**
   * The one-row fit: this toolbar's parts from `from` on go behind its "…" button, followed by `later`, the parts of
   * the toolbars after it (which are then hidden with setSpilled), a separator before each toolbar's.
   */
  spill(from: number, later: readonly HTMLElement[][]): void {
    for (const { el } of this.entries.slice(from)) this.overflow.append(el);
    for (const parts of later) {
      if (!parts.length) continue;
      if (this.overflow.childElementCount) this.overflow.append(h('span', { class: 'wm-tsep', attrs: { role: 'separator' } }));
      this.overflow.append(...parts);
    }
    // Parts the format hides go too, but only something shown is worth a "…".
    this.more.hidden = ![...this.overflow.children].some((el) => !(el as HTMLElement).hidden && !el.classList.contains('wm-tsep'));
  }

  /** Hides this toolbar, all of whose parts went behind an earlier one's "…". */
  setSpilled(): void {
    this.spilled = true;
    this.syncHidden();
  }

  private empty = false;

  refresh(state: ChromeState): void {
    for (const c of this.controls) {
      c.refresh(state);
      c.el.hidden = c.available ? !c.available(state) : false;
    }
    // Close up: no separator at either end or doubled, and no toolbar with nothing on it.
    let pending: HTMLElement | null = null;
    let seen = false;
    let visible = 0;
    for (const { el, control } of this.entries) {
      if (!control) {
        el.hidden = true;
        if (seen && !pending) pending = el;
        continue;
      }
      if (control.el.hidden) continue;
      if (pending) pending.hidden = false;
      pending = null;
      seen = true;
      visible++;
    }
    this.empty = visible === 0;
    this.syncHidden();
    this.fit();
  }
}

export function tooltip(label: string, shortcut: string): string {
  return shortcut ? `${label} (${shortcut})` : label;
}

/** A button for a command: pressed when the command is checked. */
export function commandButton(registry: CommandRegistry, id: string): Control {
  const command = registry.get(id);
  const el = h(
    'button',
    { class: 'wm-tbutton', title: tooltip(command.tooltip ?? command.plainLabel, command.shortcutText), attrs: { type: 'button', tabindex: '-1', 'aria-label': command.plainLabel } },
    command.icon ? iconElement(command.icon) : null,
  );
  // Commands without a picture show their name, as classic toolbars did.
  if (!command.icon) {
    el.classList.add('text');
    el.append(command.plainLabel);
  }
  keepFocus(el);
  el.addEventListener('click', () => registry.execute(command));
  return {
    el,
    available: () => registry.isAvailable(command),
    refresh() {
      el.disabled = !registry.isEnabled(command);
      el.title = tooltip(command.tooltip ?? command.plainLabel, command.shortcutText);
      if (command.checked) setAttr(el, 'aria-pressed', String(registry.isChecked(command)));
    },
  };
}

/** How long the mouse is held on Back or Forward before it lists where it can go, as a browser's do. */
const HISTORY_HOLD_MS = 450;

/**
 * Go Back or Go Forward: a click goes one document that way; holding it down, a right click, a long press or Shift+F10 lists the
 * documents that way, nearest first, to go straight to one.
 */
export function historyButton(registry: CommandRegistry, id: 'file.back' | 'file.forward'): Control {
  const control = commandButton(registry, id);
  const el = control.el as HTMLButtonElement;
  const direction = id === 'file.back' ? -1 : 1;
  const command = registry.get(id);
  el.setAttribute('aria-haspopup', 'menu');
  /** The list opened from this press: the click that ends it goes nowhere. */
  let listed = false;
  const list = (x: number, y: number) => {
    const steps = registry.host.history?.(direction) ?? [];
    if (!steps.length) return;
    listed = true;
    let chosen = false;
    const items = steps.map((step) => ({
      label: step.label,
      run: () => {
        chosen = true;
        registry.host.goHistory?.(step.delta);
      },
    }));
    // Closed without a pick (Escape, a press elsewhere), the focus goes back to the button it came from.
    showPopupMenu(items, x, y, command.plainLabel, () => (chosen || !el.isConnected ? registry.focusEditor() : el.focus()));
  };
  const below = () => {
    const box = el.getBoundingClientRect();
    return [box.left, box.bottom] as const;
  };
  let timer = 0;
  // Only a click that ends the press that opened the list is dropped: a key (Enter, Space) or a new press always counts.
  el.addEventListener('keydown', () => (listed = false));
  el.addEventListener('pointerdown', (e) => {
    listed = false;
    if (e.pointerType !== 'mouse' || e.button !== 0 || el.disabled) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => list(...below()), HISTORY_HOLD_MS);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const) el.addEventListener(type, () => window.clearTimeout(timer));
  // The button's own click (commandButton's) runs the command; one that ends a press that opened the list is dropped first.
  el.addEventListener(
    'click',
    (e) => {
      if (!listed) return;
      listed = false;
      e.stopImmediatePropagation();
    },
    { capture: true },
  );
  // Under the button, however it was asked for, as the held press shows it.
  onContextMenu(el, () => list(...below()));
  return control;
}

/** File › New as a split button: the picture makes a document of the type used last; the arrow lists the types, last used first. */
export function newButton(registry: CommandRegistry): Control {
  const command = registry.get('file.new');
  const main = h('button', { class: 'wm-tbutton wm-split-main', attrs: { type: 'button', tabindex: '-1', 'aria-label': command.plainLabel } });
  // The picture is the type New makes (the one used last), so what it makes is no surprise.
  let shown: DocumentKind | null = null;
  const showKind = () => {
    const kind = lastNewKind();
    if (kind === shown) return;
    shown = kind;
    main.replaceChildren(newKindIconElement(kind, true));
    main.title = tooltip(t('panels.dashboard.newKind', { type: newKindLabel(kind) }), command.shortcutText);
  };
  showKind();
  const arrow = h('button', { class: 'wm-tbutton wm-split-arrow', title: command.plainLabel, attrs: { type: 'button', tabindex: '-1', 'aria-label': t('menus.split.options', { label: command.plainLabel }), 'aria-haspopup': 'listbox' } });
  arrow.innerHTML = ICONS.dropdown;
  keepFocus(main);
  keepFocus(arrow);
  const el = h('div', { class: 'wm-split' }, main, arrow);
  const listKinds = () => {
    if (popupOpenFor(el)) return closePopup();
    const list = h('div', { class: 'wm-list', attrs: { role: 'listbox', 'aria-label': command.plainLabel } });
    for (const kind of newKindList()) {
      if (kind === 'separator') {
        // A list box may only hold options (and groups): its dividers are only seen, never read out.
        list.append(h('div', { class: 'wm-sep', attrs: { role: 'presentation', 'aria-hidden': 'true' } }));
        continue;
      }
      const row = h('div', { class: 'wm-option wm-new-kind', attrs: { role: 'option' } }, newKindIconElement(kind), h('span', { text: newKindLabel(kind) }));
      row.addEventListener('pointerenter', () => {
        list.querySelector('.active')?.classList.remove('active');
        row.classList.add('active');
      });
      row.addEventListener('click', () => {
        closePopup();
        registry.perform({ kind: 'new', docKind: kind }, command.plainLabel);
        registry.focusEditor();
      });
      list.append(row);
    }
    // The types are many: a box at the top finds one by typing, and has the keyboard as the list opens.
    const search = searchFilter({ placeholder: t('panels.dashboard.searchTypes'), list, rowSelector: '[role="option"]', escape: () => closePopup() });
    list.prepend(search.el);
    openPopup(el, list);
    if (narrow().matches) return;
    // Searching leaves fewer rows: the list keeps the width it opened with.
    list.style.width = `${list.offsetWidth}px`;
    search.input.focus({ preventScroll: true });
  };
  // On a phone there is no arrow to hit: the button itself lists the types, in a sheet.
  main.addEventListener('click', () => (narrow().matches ? listKinds() : registry.execute(command)));
  arrow.addEventListener('click', listKinds);
  return {
    el,
    available: () => registry.isAvailable(command),
    refresh() {
      main.disabled = arrow.disabled = !registry.isEnabled(command);
      showKind();
    },
  };
}

// --- Combo box ---------------------------------------------------------------------------

export interface ComboSpec {
  label: string;
  /** CSS width of the text field. */
  width: number;
  options(state: ChromeState): string[];
  /** Text shown for the current state ('' when mixed/unknown). */
  value(state: ChromeState): string;
  enabled(state: ChromeState): boolean;
  /** Applies typed or picked text. Returns false if it wasn't valid (the box reverts). */
  commit(text: string): boolean;
  /** Per-option inline style (font previews). */
  optionStyle?(option: string): string;
  /** A separator after these options (the "recently used" group). */
  headerCount?(state: ChromeState): number;
  /** A heading before an option, when it starts a new group. */
  groupLabel?(option: string): string | undefined;
  /** A pick-only list: the text field can't be typed in (a "select"). */
  readOnly?: boolean;
  /** Tooltip for the current state (defaults to the label). */
  title?(state: ChromeState): string;
}

export function comboBox(spec: ComboSpec, getState: () => ChromeState, focusEditor: () => void): Control {
  const input = h('input', {
    class: 'wm-combo-input',
    attrs: { type: 'text', role: 'combobox', 'aria-label': spec.label, 'aria-autocomplete': 'list', 'aria-expanded': 'false', spellcheck: 'false', autocomplete: 'off' },
  });
  input.style.width = `${spec.width}px`;
  if (spec.readOnly) {
    input.readOnly = true;
    input.classList.add('readonly');
  }
  const arrow = h('button', { class: 'wm-combo-arrow', attrs: { type: 'button', tabindex: '-1', 'aria-label': t('menus.combo.list', { label: spec.label }) } });
  arrow.innerHTML = ICONS.dropdown;
  keepFocus(arrow);
  const el = h('div', { class: 'wm-combo', title: spec.label }, input, arrow);
  let shown = '';
  let list: HTMLElement | null = null;
  let options: string[] = [];
  let highlighted = -1;

  const revert = () => {
    input.value = shown;
  };
  const done = () => {
    closePopup();
    focusEditor();
  };
  const commit = (text: string) => {
    text = text.trim();
    if (text && text !== shown && !spec.commit(text)) revert();
    else if (!text) revert();
    done();
  };

  let rows: HTMLElement[] = [];
  const highlight = (i: number, scroll = true) => {
    if (!list) return;
    rows[highlighted]?.classList.remove('active');
    highlighted = i;
    const row = rows[i];
    row?.classList.add('active');
    if (row && scroll) row.scrollIntoView({ block: 'nearest' });
  };

  const openList = () => {
    const state = getState();
    options = spec.options(state);
    const headers = spec.headerCount?.(state) ?? 0;
    list = h('div', { class: 'wm-list', attrs: { role: 'listbox', 'aria-label': spec.label } });
    rows = [];
    let group: string | undefined;
    options.forEach((option, i) => {
      const heading = spec.groupLabel?.(option);
      if (heading !== group) {
        group = heading;
        if (heading) list!.append(h('div', { class: 'wm-list-heading', text: heading, attrs: { role: 'presentation' } }));
      }
      const row = h('div', { class: 'wm-option', text: option, attrs: { role: 'option' } });
      if (i === headers - 1) row.classList.add('group-end');
      const style = spec.optionStyle?.(option);
      if (style) row.setAttribute('style', style);
      row.addEventListener('pointerenter', () => highlight(i, false));
      row.addEventListener('click', () => {
        input.value = option;
        commit(option);
      });
      rows.push(row);
      list!.append(row);
    });
    const current = options.findIndex((o) => o.toLowerCase() === input.value.trim().toLowerCase());
    openPopup(el, list, () => {
      list = null;
      input.setAttribute('aria-expanded', 'false');
    });
    input.setAttribute('aria-expanded', 'true');
    highlighted = -1;
    highlight(current >= 0 ? current : 0);
  };

  arrow.addEventListener('click', () => {
    if (arrow.disabled) return;
    if (popupOpenFor(el)) closePopup();
    else {
      openList();
    }
  });

  input.addEventListener('focus', () => {
    if (!spec.readOnly) input.select();
  });
  input.addEventListener('click', () => {
    if (!spec.readOnly || input.disabled) return;
    if (popupOpenFor(el)) closePopup();
    else openList();
  });
  input.addEventListener('blur', () => {
    if (!list) revert();
  });
  input.addEventListener('input', () => {
    if (!list) openList();
    const typed = input.value.trim().toLowerCase();
    const i = options.findIndex((o) => o.toLowerCase().startsWith(typed));
    if (i >= 0) highlight(i);
  });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (!list) return openList();
        const n = options.length;
        const i = highlighted + (e.key === 'ArrowDown' ? 1 : -1);
        highlight(Math.min(Math.max(i, 0), n - 1));
        input.value = options[highlighted] ?? input.value;
        if (!spec.readOnly) input.select();
        return;
      }
      case 'Enter': {
        e.preventDefault();
        if (spec.readOnly && !list) return openList();
        commit(input.value);
        return;
      }
      case 'Escape':
        e.preventDefault();
        revert();
        done();
        return;
      case 'Tab':
        closePopup();
        return;
    }
  });

  return {
    el,
    refresh(state) {
      const enabled = spec.enabled(state);
      input.disabled = !enabled;
      arrow.disabled = !enabled;
      toggleClass(el, 'disabled', !enabled);
      shown = enabled ? spec.value(state) : '';
      if (document.activeElement !== input && input.value !== shown) input.value = shown;
      el.title = spec.title?.(state) ?? spec.label;
    },
  };
}

// --- Color split button ------------------------------------------------------------------

/** The classic 40-color palette, row by row. */
export const PALETTE = [
  ['#000000', '#993300', '#333300', '#003300', '#003366', '#000080', '#333399', '#333333'],
  ['#800000', '#FF6600', '#808000', '#008000', '#008080', '#0000FF', '#666699', '#808080'],
  ['#FF0000', '#FF9900', '#99CC00', '#339966', '#33CCCC', '#3366FF', '#800080', '#969696'],
  ['#FF00FF', '#FFCC00', '#FFFF00', '#00FF00', '#00FFFF', '#00CCFF', '#993366', '#C0C0C0'],
  ['#FF99CC', '#FFCC99', '#FFFF99', '#CCFFCC', '#CCFFFF', '#99CCFF', '#CC99FF', '#FFFFFF'],
];

/** Word's 15 highlight colors. */
const HIGHLIGHTS = [
  ['#FFFF00', '#00FF00', '#00FFFF', '#FF00FF', '#0000FF'],
  ['#FF0000', '#000080', '#008080', '#008000', '#800080'],
  ['#800000', '#808000', '#808080', '#C0C0C0', '#000000'],
];

/** The insides of a color popup: the "none" choice, the palette, the colors the document uses and More Colors. */
export function paletteContents(o: { noneLabel: string; noneEmpty?: boolean; noneStyle?: string; color: string | null; rows: readonly (readonly string[])[]; used: readonly string[]; more: boolean; choose(color: string | null): void }): { nodes: HTMLElement[]; cells: HTMLElement[] } {
  const cells: HTMLElement[] = [];
  const nodes: HTMLElement[] = [];
  const none = h('button', { class: 'wm-palette-wide', attrs: { type: 'button' } }, h('span', { class: o.noneEmpty ? 'wm-chip wm-chip-none' : 'wm-chip', attrs: o.noneStyle ? { style: o.noneStyle } : {} }), o.noneLabel);
  none.addEventListener('click', () => o.choose(null));
  nodes.push(none);
  const gridOf = (colors: readonly string[]) => {
    const grid = h('div', { class: 'wm-palette-grid' });
    grid.style.setProperty('--palette-columns', String(o.rows[0].length));
    const names = paletteNames(colors);
    for (const [i, c] of colors.entries()) {
      // Said by its name ("dark blue"), not its code, each one differently, and the one in use is said to be current.
      const cell = h('button', { class: 'wm-swatch', title: c, attrs: { type: 'button', 'aria-label': names[i] } });
      cell.style.background = c;
      if (o.color && c.toLowerCase() === o.color.toLowerCase()) markCurrent(cell, true);
      cell.addEventListener('click', () => o.choose(c));
      cells.push(cell);
      grid.append(cell);
    }
    return grid;
  };
  nodes.push(gridOf(o.rows.flat()));
  if (o.used.length > 0) nodes.push(h('div', { class: 'wm-palette-label', text: t('menus.palette.document') }), gridOf(o.used));
  if (o.more) {
    const picker = h('input', { attrs: { type: 'color', value: o.color ?? '#000000', tabindex: '-1' } });
    picker.className = 'wm-hidden-picker';
    picker.addEventListener('change', () => o.choose(picker.value));
    const more = h('button', { class: 'wm-palette-wide', text: t('menus.palette.more'), attrs: { type: 'button' } });
    more.addEventListener('click', () => picker.click());
    nodes.push(more, picker);
  }
  return { nodes, cells };
}

export interface ColorSpec {
  label: string;
  icon: string;
  /** "Automatic" (font color) or "No Color" (highlight): the null choice. */
  noneLabel: string;
  initial: string;
  palette: 'full' | 'highlight';
  /** Colors the open document already uses, shown under the palette. */
  documentColors?(state: ChromeState): string[];
  /** A section shown above the palette (the fill's solid or gradient choice). */
  header?(state: ChromeState, palette: PaletteControl): HTMLElement | null;
  /** Whether picking a colour leaves the popup open (a gradient's stops are coloured one after another). */
  keepOpen?(state: ChromeState): boolean;
  /** The "none" choice is drawn as an empty (crossed) chip rather than a black one. */
  emptyNone?: boolean;
  /** What the button's icon shows for the current state: the selection's own paint (a gradient is its first and last colour) rather than the last colour picked. */
  shown?(state: ChromeState): { color: string | null; gradient?: [string, string] };
  /** Whether what is selected has the color already: the button is shown pressed, and a press of it takes the color away. */
  active?(state: ChromeState): boolean;
  /** Told of each color picked. */
  picked?(color: string | null): void;
  /** The command that does what the button does: its shortcut is in the button's tooltip. */
  command?: string;
  action(color: string | null): Action;
}

/** What a popup's header can do with the palette under it. */
export interface PaletteControl {
  close(): void;
  /** Marks a colour as the current one (the stop picked in the header). */
  setColor(color: string | null): void;
}

/** The swatch of the colour in use: drawn as such, and said to be (aria-current). */
function markCurrent(cell: HTMLElement, on: boolean): void {
  toggleClass(cell, 'current', on);
  setAttr(cell, 'aria-current', on ? 'true' : null);
}

export function colorButton(spec: ColorSpec, registry: CommandRegistry): Control {
  let color: string | null = spec.initial;
  const main = h('button', { class: 'wm-tbutton wm-split-main', title: spec.label, attrs: { type: 'button', tabindex: '-1', 'aria-label': spec.label } }, iconElement(spec.icon));
  const arrow = h('button', { class: 'wm-tbutton wm-split-arrow', title: spec.label, attrs: { type: 'button', tabindex: '-1', 'aria-label': t('menus.split.options', { label: spec.label }), 'aria-haspopup': 'true' } });
  arrow.innerHTML = ICONS.dropdown;
  keepFocus(main);
  keepFocus(arrow);
  const el = h('div', { class: 'wm-split' }, main, arrow);
  // With `shown`, the icon follows the state (refresh) rather than the last colour picked.
  const paint = () => {
    if (!spec.shown) main.style.setProperty('--swatch', color ?? 'transparent');
  };
  paint();

  const apply = (c: string | null) => {
    color = c;
    paint();
    spec.picked?.(c);
    closePopup();
    registry.perform(spec.action(c), spec.label);
    registry.focusEditor();
  };

  main.addEventListener('click', () => {
    if (!spec.active?.(registry.state())) return apply(color);
    registry.perform(spec.action(null), spec.label);
    registry.focusEditor();
  });
  arrow.addEventListener('click', () => {
    if (popupOpenFor(el)) return closePopup();
    const panel = h('div', { class: `wm-palette${spec.emptyNone ? ' wm-fill-palette' : ''}${spec.header ? ' wm-palette-flow' : ''}`, attrs: { role: 'dialog', 'aria-label': spec.label } });
    // The popup opens on the colour the selection really has.
    if (spec.shown) color = spec.shown(registry.state()).color ?? color;
    const cells: HTMLElement[] = [];
    const mark = () => cells.forEach((cell) => markCurrent(cell, !!color && cell.title.toLowerCase() === color.toLowerCase()));
    const header = spec.header?.(registry.state(), {
      close: closePopup,
      setColor: (c) => {
        color = c;
        paint();
        mark();
      },
    });
    if (header) panel.append(header);
    // A popup that stays open applies the colour without closing (the header shows the result when the state follows).
    const choose = (c: string | null) => {
      if (!spec.keepOpen?.(registry.state())) return apply(c);
      color = c;
      paint();
      mark();
      registry.perform(spec.action(c), spec.label);
    };
    const contents = paletteContents({
      noneLabel: spec.noneLabel,
      noneEmpty: spec.emptyNone,
      noneStyle: spec.emptyNone ? undefined : `background:${spec.palette === 'full' ? '#000' : 'transparent'}`,
      color,
      rows: spec.palette === 'full' ? PALETTE : HIGHLIGHTS,
      used: spec.documentColors?.(registry.state()) ?? [],
      more: spec.palette === 'full',
      choose,
    });
    cells.push(...contents.cells);
    panel.append(...contents.nodes);
    openPopup(el, panel);
  });

  return {
    el,
    refresh(state) {
      if (spec.shown) {
        const now = spec.shown(state);
        main.style.setProperty('--swatch', now.gradient ? 'url(#wm-swatch-gradient)' : (now.color ?? 'transparent'));
        main.style.setProperty('--grad-a', now.gradient?.[0] ?? 'transparent');
        main.style.setProperty('--grad-b', now.gradient?.[1] ?? 'transparent');
        main.style.setProperty('--none', now.color === null && !now.gradient ? '1' : '0');
      }
      if (spec.active) setAttr(main, 'aria-pressed', String(spec.active(state)));
      if (spec.command) main.title = tooltip(spec.label, registry.get(spec.command).shortcutText);
      const enabled = registry.allows(spec.action(color));
      main.disabled = !enabled;
      arrow.disabled = !enabled;
    },
  };
}

// --- Insert Table grid ---------------------------------------------------------------------

/** The "drag out a table size" drop-down. */
export function tableGridButton(registry: CommandRegistry, commandId: string): Control {
  const command = registry.get(commandId);
  const label = command.tooltip ?? command.plainLabel;
  const el = h('button', { class: 'wm-tbutton', title: tooltip(label, command.shortcutText), attrs: { type: 'button', tabindex: '-1', 'aria-label': label, 'aria-haspopup': 'true' } }, iconElement(command.icon));
  keepFocus(el);
  el.addEventListener('click', () => {
    if (popupOpenFor(el)) return closePopup();
    let rows = 4;
    let columns = 5;
    const grid = h('div', { class: 'wm-tablegrid' });
    const caption = h('div', { class: 'wm-tablegrid-caption', text: t('menus.tableGrid.cancel') });
    const panel = h('div', { class: 'wm-tablegrid-panel' }, grid, caption);
    let pick = { rows: 0, columns: 0 };
    const cells: HTMLElement[][] = [];
    const paint = () => {
      cells.forEach((row, r) => row.forEach((cell, c) => toggleClass(cell, 'on', r < pick.rows && c < pick.columns)));
      caption.textContent = pick.rows ? t('menus.tableGrid.size', { rows: pick.rows, columns: pick.columns }) : t('menus.tableGrid.cancel');
    };
    const draw = () => {
      grid.replaceChildren();
      cells.length = 0;
      grid.style.gridTemplateColumns = `repeat(${columns}, 16px)`;
      for (let r = 1; r <= rows; r++) {
        const row: HTMLElement[] = [];
        for (let c = 1; c <= columns; c++) {
          const cell = h('div', { class: 'wm-tablecell' });
          cell.addEventListener('pointerenter', () => {
            pick = { rows: r, columns: c };
            // The grid grows as the pointer reaches its edge, as in Word.
            const grownRows = Math.min(Math.max(rows, r + 1), 12);
            const grownColumns = Math.min(Math.max(columns, c + 1), 12);
            if (grownRows !== rows || grownColumns !== columns) {
              rows = grownRows;
              columns = grownColumns;
              draw();
            }
            paint();
          });
          cell.addEventListener('click', () => {
            closePopup();
            registry.perform({ kind: 'insertTable', rows: r, columns: c }, command.plainLabel);
            registry.focusEditor();
          });
          row.push(cell);
          grid.append(cell);
        }
        cells.push(row);
      }
    };
    draw();
    openPopup(el, panel);
  });
  return {
    el,
    refresh() {
      el.disabled = !registry.isEnabled(command);
    },
  };
}
