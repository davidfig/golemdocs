// The application chrome: menu bar plus the Standard and Formatting toolbars, in the classic
// (pre-ribbon) arrangement. This file is the catalog: which commands exist, where they appear
// and which shortcuts they take. Behavior lives in the host (see actions.ts), availability in
// the format profiles (formats.ts), mechanics in menu.ts and toolbar.ts.

import {
  DEFAULT_STATE,
  NUMBER_FORMAT_GROUPS,
  SHEET_OPS,
  MEDIA_OPS,
  type MediaOp,
  AUDIO_OPS,
  type AudioOp,
  SLIDES_OPS,
  SLIDE_ONLY_OPS,
  type Action,
  type Alignment,
  type CaseChange,
  type ChromeHost,
  type ChromeState,
  type DocumentKind,
  type ImageOp,
  type Mark,
  type TableOp,
} from './actions.ts';
import { CommandRegistry, type Command, type CommandSpec } from './commands.ts';
import { announce } from './announce.ts';
import { showToast } from './toast.ts';
import { h, isFormField, modalOpen, segmented, stripMnemonic } from './dom.ts';
import type { PopupItem } from './popupMenu.ts';
import { zoomPercent } from '../view/camera.ts';
import { sameValue } from './sameValue.ts';
import { format, getLocale, setLocale, t, type MessageKey } from '../i18n/index.ts';
import { dateTimeChoices } from './dateTimeChoices.ts';
import { LOCALES } from '../i18n/locales.ts';
import { sellsSubscriptions } from '../subscription.ts';
import { site, siteLink } from '../site.ts';
import { BRUSH_GROUPS, BRUSH_PRESETS, DASHES } from '../vector/brushPresets.ts';
import { brushPreview } from './brushPreview.ts';
import { choiceButton, dropdown, lineSample } from './dropdown.ts';
import { shapePreview } from './shapePreview.ts';
import { shapeListBox, shapeName } from './shapePicker.ts';
import { SHAPE_IDS } from '../vector/shapes.ts';
import { CONVERT_ORDER, FORMATS, PICTURE_CONVERT_ORDER, PICTURE_KINDS, VECTOR_CONVERT_ORDER, VECTOR_KINDS, convertGroups } from './formats.ts';
import { billingPanel } from './billingPanel.ts';
import { analyticsPanel } from './analyticsPanel.ts';
import { feedbackPanel, showFeedbackDialog } from './feedback.ts';
import { MenuBar, cmd, sep, sub, type MenuItem, type TopMenu } from './menu.ts';
import type { DrawerDocument, DrawerEntry } from './menuDrawer.ts';
import { closePopup, narrow, openPopup, popupOpenFor, setPopupLayer, showConfirm, showDialog } from './popup.ts';
import { showZoomList, zoomPresets } from './zoomList.ts';
import { showOptionList } from './optionList.ts';
import { IS_MAC, isUsableShortcut, matches, shortcutFromEvent, type Shortcut, type ShortcutSpec } from './shortcuts.ts';
import { inAppMenuOnMac, installFullScreen, isFullScreen, onFullScreenChange, onInAppMenuChange, setTitleRowHiddenOnMac, titleRowHiddenOnMac, toggleFullScreen } from './fullScreen.ts';
import { flowOptions, LINE_LENGTHS, setFlowOption, TYPEWRITER_POSITIONS } from './flowOptions.ts';
import { activeMode, modeName, modes, onModesChange, setActiveMode, toggleMode, WRITING_ID, type ModeValues } from './modes.ts';
import { askNewMode, showModesDialog } from './modesDialog.ts';
import { Toolbar, btn, colorButton, comboBox, control, tableGridButton, tsep, type Control, type PaletteControl, type ToolbarItem } from './toolbar.ts';
import { debugSettings } from './debugSettings.ts';
import { autoFormatOn, setAutoFormat } from './autoFormat.ts';
import { lineSpacingLabel } from './lineSpacing.ts';
import { SCREEN_READER_SHORTCUT, screenReaderOn, setScreenReader } from './screenReader.ts';
import { rowControls, type Region } from './focusRegions.ts';
import { lockGuidesOn, selectAfterPencilOn, setLockGuides, setSelectAfterPencil, setShowGuides, showGuidesOn } from './drawingOptions.ts';
import { SCHEMES, currentAppearance, currentScheme, isDark, pagesDark, setAppearance, setScheme, toggleDark, toggleDarkPages } from './theme.ts';
import { showCustomize, type CatalogItem } from './customize.ts';
import { ICONS, iconElement } from './icons.ts';
import { CommandPalette, filterEntries, type PaletteScope } from './commandPalette.ts';
import { AccountButton } from './accountButton.ts';
import { SyncButton } from './syncButton.ts';
import { DocumentTitle } from './documentTitle.ts';
import { displayDocumentName, shownExtension } from '../documentName.ts';
import { DEFAULT_LAYOUT, MOBILE_KEYS, MOBILE_PRIMARY, SEPARATOR, loadLayout, saveLayout, type ToolbarLayout } from './toolbarLayout.ts';
import { ROW_TOOLBARS, rowCut, setToolbarsOneRow, toolbarsOneRow, type RowPart } from './toolbarRow.ts';
import { desktopBridge, desktopMenu, isDesktopApp, macWindowButtons, openExternal, showInFileManagerLabel } from '../desktop/bridge.ts';
import { aiOn } from '../chat/enabled.ts';
import { anyLocked, isUnlocked } from '../encryption/session.ts';
import { decryptDocuments, documentItems, encryptDocuments, lockNow, showUnlock } from '../encryption/ui.ts';
import { NativeMenuSync } from '../desktop/nativeMenu.ts';
import { paneCommands, windowMenu } from '../panes/commands.ts';
import { HEADER } from '../panes/header.ts';
import type { PaneSystem } from '../panes/paneSystem.ts';
import './ui.css';

export interface ChromeOptions {
  host: ChromeHost;
  /**
   * Leave commands the document's format supports enabled even when the host hasn't
   * implemented them yet; they report "isn't available yet". Default false.
   */
  showUnimplemented?: boolean;
  /** Whether the signed-in user is an admin; admin-only menu items are left out otherwise. */
  isAdmin?: () => boolean;
  /** For the window title and About box. Default "Golem Docs". */
  appName?: string;
  /** What can change between frames and decides whether a command may run (what can be undone, what is selected), read just before one does. */
  liveState?: () => Partial<ChromeState>;
  /** The pane system, for the Window menu's commands (null until it is made). */
  panes?: () => PaneSystem | null;
}

const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
/** What the one-row fit leaves at the end of the row for the "…" button and the end of its toolbar (Chrome.fitRow). */
const MORE_ROOM = 34;
const DEFAULT_FONTS = ['Arial', 'Calibri', 'Cambria', 'Comic Sans MS', 'Courier New', 'Georgia', 'JetBrains Mono', 'Segoe UI', 'Times New Roman'];
const symbols = (): [string, string][] => [
  ['©', t('chrome.symbol.copyright')],
  ['®', t('chrome.symbol.registered')],
  ['™', t('chrome.symbol.trademark')],
  ['§', t('chrome.symbol.section')],
  ['¶', t('chrome.symbol.paragraph')],
  ['…', t('chrome.symbol.ellipsis')],
  ['—', t('chrome.symbol.emdash')],
  ['–', t('chrome.symbol.endash')],
  ['•', t('chrome.symbol.bullet')],
  ['°', t('chrome.symbol.degree')],
  ['±', t('chrome.symbol.plusminus')],
  ['×', t('chrome.symbol.multiply')],
  ['÷', t('chrome.symbol.divide')],
  ['€', t('chrome.symbol.euro')],
  ['£', t('chrome.symbol.pound')],
  ['¥', t('chrome.symbol.yen')],
];

/** The language picker's entries: each language by its own name. The UI is built once, so a change reloads it. */
const languageItems = (): MenuItem[] =>
  Object.entries(LOCALES).map(([id, info]) => ({
    type: 'item',
    label: info.name,
    checked: id === getLocale(),
    run: () => {
      // The language showing can still be chosen when the account's has been saved for the next load: only that is put right.
      const other = id !== getLocale();
      void setLocale(id).then(() => {
        if (other) location.reload();
      });
    },
  }));

/** The format of the document itself: a Markdown document shown as its source is still Markdown (the text editor shows it). */
const documentKind = (s: ChromeState): DocumentKind => (s.markdownSource ? 'md' : s.kind);

export class Chrome {
  /** The color the Highlight command uses: the last one picked. */
  private highlightColor = '#FFFF00';
  readonly el: HTMLDivElement;
  readonly registry: CommandRegistry;
  private state: ChromeState = DEFAULT_STATE;
  private readonly menuBar: MenuBar;
  /** The desktop app on a Mac shows the menus in the system's menu bar instead of the menu bar above the document. */
  private nativeMenu: NativeMenuSync | null = null;
  private readonly toolbars: Toolbar[] = [];
  private readonly toolbarsEl: HTMLDivElement;
  private readonly layer: HTMLDivElement;
  private fonts: string[] = DEFAULT_FONTS;
  private recentFonts: string[] = [];
  private readonly appName: string;
  /** Controls that can be placed on toolbars besides command buttons (the font box…). */
  private readonly controls = new Map<string, { label: string; category: string; icon: string; create: () => Control }>();
  private layout: ToolbarLayout[];
  /** The phone's typing bar, in the page between the document and the footer; shown while the document has the keyboard (CSS, `wm-typing` on the body). */
  private readonly keysEl = h('div', { class: 'wm-keys' });
  /** The "Format" selector at the right of the menu bar. */
  private readonly corner: HTMLElement;
  private formatChip!: Control;
  /** A format conversion is in flight. */
  private converting = false;
  /** Whether the document is saved (or, signed out, an offer to sign in), at the far right. */
  private syncButton!: SyncButton;
  private accountButton!: AccountButton;
  /** The command palette button, left of the format selector. */
  private palette!: CommandPalette;
  /** The document's name in the middle of the menu bar. */
  private docTitle!: DocumentTitle;
  /** What follows the name: the format chip and the save indicator. */
  private docMeta!: HTMLElement;
  /** The desktop app on a Mac: the row above the toolbars is the window's title bar, and can be hidden (Tools › Options). */
  private macWindow = false;
  /** That row is hidden: the panes show the document's name, the save indicator and the account (titleRowExtras). */
  private titleRowHidden = false;
  /** The height of the row the window's buttons were last centred in (placeWindowButtons); null, where macOS has them. */
  private buttonRow: number | null = null;
  private readonly titleRowListeners = new Set<() => void>();

  constructor(private readonly options: ChromeOptions) {
    const { host } = options;
    this.appName = options.appName ?? 'Golem Docs';
    this.registry = new CommandRegistry({ host, state: () => this.state, showUnimplemented: options.showUnimplemented ?? false, freshen: options.liveState && (() => this.update(options.liveState!())) });
    this.registerCommands();
    this.registry.add(...paneCommands(options.panes ?? (() => null)));
    this.defineControls();
    this.layout = loadLayout((id) => this.controls.has(id) || this.registry.has(id));

    this.layer = h('div', { class: 'wm-layer' });
    document.body.append(this.layer);
    setPopupLayer(this.layer);

    this.menuBar = new MenuBar(this.registry, this.menus(), this.layer, () => this.mobileMenu(), () => this.drawerDocument());
    const native = IS_MAC ? desktopMenu() : null;
    if (native) {
      // Both menus work: the system's always, and the one in the window too when the option asks for it (applyTitleRow, once the
      // row's parts are built below).
      this.macWindow = true;
      onInAppMenuChange(() => this.applyTitleRow());
      this.menuBar.setTitleBar(true);
      this.nativeMenu = new NativeMenuSync(this.registry, () => this.menus(), native, {
        fieldFocused: () => isFormField(document.activeElement),
        dialogOpen: modalOpen,
        editField: (edit) => void document.execCommand(edit),
      });
      void this.nativeMenu.start();
    }
    this.toolbarsEl = h('div', { class: 'wm-toolbars' });
    this.toolbarsEl.addEventListener('contextmenu', (e) => {
      // A button with a menu of its own (Go Back's list of documents) has already answered.
      if (e.defaultPrevented) return;
      e.preventDefault();
      this.customize();
    });
    new ResizeObserver(() => this.fitRow(true)).observe(this.toolbarsEl);
    narrow().addEventListener('change', () => this.fitRow(true));
    this.corner = this.buildCorner();
    this.docMeta = this.buildDocumentMeta();
    this.docTitle = new DocumentTitle(this.menuBar.el, this.corner, this.docMeta, () => host.documentRenamer(), () => host.focusEditor());
    this.el = h('div', { class: 'wm-chrome' }, this.menuBar.el, this.docTitle.el, this.corner, this.toolbarsEl);
    document.getElementById('footer')?.before(this.keysEl);
    this.trackTyping();
    this.buildToolbars();
    if (this.macWindow) this.applyTitleRow();

    window.addEventListener('keydown', (e) => this.shortcut(e), true);
    window.addEventListener('keydown', (e) => this.deferredHistoryKey(e));
    installFullScreen();
    onFullScreenChange(() => this.refresh());

    const fonts = host.fonts?.();
    if (fonts) {
      void Promise.resolve(fonts)
        .then((list) => {
          if (list.length) this.fonts = [...list].sort((a, b) => a.localeCompare(b));
        })
        .catch(() => {});
    }
    this.refresh();
  }

  /**
   * With the row above the toolbars hidden (the desktop app on a Mac, Tools › Options): what it showed that the panes show instead,
   * in their header (PaneSystem.setWindowBar): the save indicator and the account. Null while the row shows them itself.
   */
  titleRowExtras(): HTMLElement[] | null {
    return this.titleRowHidden ? [this.syncButton.el, this.accountButton.el] : null;
  }

  /**
   * With that row hidden: the format chip (".docx ▾"), which follows the document's name to its pane's tab. Null while the row
   * shows it itself. Full screen shows neither (main.ts, followTitleRow): there, Change Document Type in the palette does its job.
   */
  titleRowChip(): HTMLElement | null {
    return this.titleRowHidden ? this.formatChip.el : null;
  }

  /**
   * Convert To, as a pane tab's menu lists it for a document of `kind` (that pane's, which may not be the active one): its formats in
   * the same order and groups as the chip's and File › Convert To's, `kind` itself left out, each switching through `run`.
   */
  convertMenu(kind: DocumentKind, run: (to: DocumentKind) => void): PopupItem {
    const items: PopupItem[] = [];
    for (const { kinds } of convertGroups(kind)) {
      const shown = kinds.filter((k) => k !== kind);
      if (!shown.length) continue;
      if (items.length) items.push('separator');
      for (const to of shown) items.push({ label: this.registry.get(`file.convertTo.${to}`).plainLabel, run: () => run(to), disabled: !this.options.host.supports({ kind: 'convert', to }) });
    }
    return { label: stripMnemonic(t('chrome.file.convertTo')), items, search: t('chrome.changeType.search') };
  }

  /** Calls `listener` when the row above the toolbars is hidden or shown again (titleRowExtras changes). */
  onTitleRowChange(listener: () => void): void {
    this.titleRowListeners.add(listener);
  }

  /**
   * Follows the options for the Mac window's top row: the menus in it or only in the system's menu bar, and the row itself shown or
   * hidden. Hidden, its save indicator and account go to the panes, and the toolbars, now at the top, keep clear of the window's
   * close, minimize and zoom buttons and drag the window as the row did (ui.css, `wm-no-titlerow`).
   */
  private applyTitleRow(): void {
    const hidden = titleRowHiddenOnMac();
    this.menuBar.setNative(hidden || !inAppMenuOnMac());
    if (hidden === this.titleRowHidden) return;
    this.titleRowHidden = hidden;
    document.documentElement.classList.toggle('wm-no-titlerow', hidden);
    for (const el of [this.toolbarsEl, ...this.toolbars.map((toolbar) => toolbar.el)]) this.dragsWindow(el);
    // The panes let go of the save indicator and account before they come back here (and take them only once they are free).
    for (const listener of this.titleRowListeners) listener();
    this.placeWindowButtons();
    if (!hidden) {
      this.docMeta.append(this.formatChip.el, this.syncButton.el);
      this.corner.append(this.accountButton.el);
    }
  }

  /** `data-tauri-drag-region` moves the window from the element it is on (not from what is inside it): set while the toolbars are the window's top. */
  private dragsWindow(el: HTMLElement): void {
    if (this.titleRowHidden) el.setAttribute('data-tauri-drag-region', '');
    else el.removeAttribute('data-tauri-drag-region');
  }

  /** The parts of the chrome F6 stops at (ui/focusRegions.ts): the menu bar, then each toolbar shown. */
  regions(): Region[] {
    const bar: Region = { el: this.menuBar.el, focus: () => this.menuBar.focusFromKeyboard() };
    const rows = this.toolbars
      .filter((toolbar) => !toolbar.el.hidden)
      .map(
        (toolbar): Region => ({
          el: toolbar.el,
          focus: () => {
            const first = rowControls(toolbar.el)[0];
            first?.focus();
            return !!first && toolbar.el.contains(document.activeElement);
          },
        }),
      );
    return [bar, ...rows];
  }

  /** Merges application state; controls are refreshed only when something changed. */
  update(partial: Partial<ChromeState>): void {
    let changed = false;
    for (const key of Object.keys(partial) as (keyof ChromeState)[]) {
      const next = partial[key];
      const prev = this.state[key];
      // The frame loop passes fresh objects (draw, vector, people, format...) every frame: only a change of contents refreshes the controls.
      if (sameValue(next, prev)) continue;
      changed = true;
    }
    if (!changed) return;
    this.state = { ...this.state, ...partial };
    this.refresh();
    this.onFillChange?.();
  }

  /** Redraws the Fill popup's gradient editor while it is open. */
  private onFillChange: (() => void) | null = null;

  getState(): ChromeState {
    return this.state;
  }

  /** The zoom box's list of sizes, shown by `owner` (the status bar's zoom); a second click closes it. */
  showZoomList(owner: HTMLElement): void {
    showZoomList(owner, this.state.zoom, (to) => {
      this.registry.perform({ kind: 'zoom', to }, t('chrome.perform.zoom'));
      this.options.host.focusEditor();
    });
  }

  /**
   * The status bar's mode: a list of the modes, None, and New Mode and Edit Modes, shown by `owner`; a second click closes it. With no
   * modes, None joins the commands rather than standing alone.
   */
  showModeList(owner: HTMLElement): void {
    const label = (id: string): string => stripMnemonic(this.registry.get(id).label);
    const on = activeMode()?.id ?? null;
    const all = modes();
    // Picking the mode that is on keeps it on (its key would turn it off).
    const choose = (id: string | null) => () => {
      setActiveMode(id);
      this.options.host.focusEditor();
    };
    showOptionList(owner, t('modes.list'), [
      ...all.map((mode) => ({ label: modeName(mode), chosen: mode.id === on, run: choose(mode.id) })),
      { label: label('view.modes.none'), chosen: on === null, groupEnd: all.length > 0, run: choose(null) },
      { label: label('view.modes.new'), run: () => this.registry.execute('view.modes.new') },
      { label: label('view.modes.edit'), run: () => this.registry.execute('view.modes.edit') },
    ]);
  }

  /** Show on One Row came from the account (settingsSync.ts). */
  rereadToolbarRow(): void {
    this.refresh();
  }

  /** The saved shortcuts changed (they came from the account): menus and keys follow them. */
  rereadShortcuts(): void {
    this.registry.rereadShortcuts();
    this.refresh();
    this.nativeMenu?.schedule();
  }

  /** Who is signed in changed: the Admin menu appears or goes. */
  accountChanged(): void {
    this.menuBar.refresh();
    this.nativeMenu?.schedule();
  }

  /** The toolbars' row goes when the toolbars are turned off, or when none of them has anything to show. */
  private syncToolbarsHidden(): void {
    this.toolbarsEl.hidden = !this.state.toolbars || this.toolbars.every((t) => t.el.hidden || t.el.classList.contains('wm-mobile-only'));
  }

  /**
   * Mac app with the title row hidden: the window's buttons sit in whatever is now at the window's top, so they are centred in it,
   * with as much room above them as below. That is the first toolbar, or with none shown, the panes' headers above their 1px
   * border, where their titles are centred (the active pane's accent line is an inset shadow over that, panes.css). With the row
   * shown, macOS places them for it.
   */
  private placeWindowButtons(): void {
    if (!this.macWindow) return;
    let row: number | null = null;
    if (this.titleRowHidden) {
      const toolbar = this.toolbarsEl.hidden ? undefined : this.toolbars.find((t) => !t.el.hidden && t.el.getClientRects().length > 0);
      const rect = toolbar?.el.getBoundingClientRect();
      row = rect && rect.height > 0 ? Math.round(2 * (rect.top + rect.height / 2)) : HEADER - 1;
    }
    if (row === this.buttonRow) return;
    this.buttonRow = row;
    macWindowButtons()?.center(row);
  }

  private modeCommands: string[] = [];

  /** A command for each mode: made again as the modes change, so a renamed one shows its new name. Writing has a key of its own. */
  private syncModeCommands(): void {
    for (const id of this.modeCommands) this.registry.remove(id);
    this.modeCommands = modes().map((mode) => `view.mode.${mode.id}`);
    this.registry.add(
      ...modes().map((mode): CommandSpec => ({
        id: `view.mode.${mode.id}`,
        label: modeName(mode),
        tooltip: t('modes.itemTip'),
        run: () => toggleMode(mode.id),
        checked: () => activeMode()?.id === mode.id,
        radio: true,
        ...(mode.id === WRITING_ID && { shortcut: 'Mod+Alt+W' }),
      })),
    );
  }

  /** The view's choices as they are now: what a new mode starts with, and a choice ticked in Edit Modes. */
  private currentModeValues(): Required<ModeValues> {
    const view = this.state.viewMode === 'flow' ? 'flow' : 'print';
    const { lineLength, focus, typewriter, typewriterAt, typewriterCaret, pageBreaks, outline } = flowOptions();
    return { view, lineLength, focus, typewriter, typewriterAt, typewriterCaret, pageBreaks, outline, toolbars: this.state.toolbars, footer: this.state.footer, fullScreen: isFullScreen() };
  }

  /**
   * What New Mode from Current View starts with: every choice as it is now, but the view only where the open document has a choice of
   * view and is shown in Flow or Print Layout (not a workbook, a picture or Page Grid, whose "view" would force Print Layout on
   * everything else while the mode is on).
   */
  private newModeValues(): ModeValues {
    const { view, ...rest } = this.currentModeValues();
    const chosen = (this.state.viewMode === 'flow' || this.state.viewMode === 'print') && this.registry.allows({ kind: 'viewMode', mode: this.state.viewMode });
    return chosen ? { view, ...rest } : rest;
  }

  /** Brings the toolbars and menus up to date with the state (their check marks, say). */
  refresh(): void {
    for (const toolbar of this.toolbars) toolbar.refresh(this.state);
    this.syncToolbarsHidden();
    this.placeWindowButtons();
    this.fitRow();
    this.menuBar.refresh();
    this.nativeMenu?.schedule();
    this.syncFormatBox();
    this.syncButton.update(this.state.sync);
    this.syncButton.el.hidden = this.state.nothingOpen;
    this.accountButton.update(this.state.sync, this.state.subscription);
    const name = this.state.documentName;
    this.docTitle.show(displayDocumentName(name, this.state.kind), this.state.renamable);
    this.docTitle.setPeople(this.state.people);
    const title = name ? `${name} - ${this.appName}` : this.appName;
    if (document.title !== title) document.title = title;
  }

  /** An arrow key outside a form field, in a document whose picked shapes take Alt and an arrow (to resize them). */
  private shapesMayClaim(e: KeyboardEvent): boolean {
    if (!e.key.startsWith('Arrow') || isFormField(e.target)) return false;
    const format = FORMATS[this.state.kind];
    return !!(format.vectorTools || format.imageTools || format.slidesEditor);
  }

  /** Go Back or Go Forward on a key the shapes had first (shapesMayClaim) and left alone. */
  private deferredHistoryKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing || this.menuBar.active || modalOpen() || !this.shapesMayClaim(e)) return;
    for (const id of ['file.back', 'file.forward']) {
      const command = this.registry.get(id);
      if (!command.shortcutParsed || !matches(command.shortcutParsed, e)) continue;
      e.preventDefault();
      this.registry.execute(command);
      return;
    }
  }

  private shortcut(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing || this.menuBar.active) return;
    if (modalOpen()) return;
    // Go Back, Go Forward and Today's Diary Entry work everywhere, the Documents screen and a search box included; their keys never
    // edit text (⌃- on a Mac; Alt+← and Alt+→ elsewhere, a browser's own Back and Forward; ⌃⌘J or Alt+Shift+J).
    for (const id of ['file.back', 'file.forward', 'file.today']) {
      const command = this.registry.get(id);
      if (!command.shortcutParsed || !matches(command.shortcutParsed, e)) continue;
      // Alt+← and Alt+→ also resize picked shapes in a drawing, a picture or a deck: there the shapes have the key first, and it goes
      // Back or Forward only if they leave it (deferredHistoryKey).
      if (this.shapesMayClaim(e)) break;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.registry.execute(command);
      return;
    }
    if (isFormField(e.target)) return;
    // The Documents screen covers the editor and has its own keys (Ctrl/Cmd+A selects its cards).
    if (document.querySelector('.wm-dashboard:not([hidden])')) return;
    // A list that picks all of its rows with Ctrl/Cmd+A (the Files sidebar, `data-own-select-all`) keeps the key; elsewhere it is Select All.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && e.target instanceof Element && e.target.closest('[data-own-select-all]')) return;
    // The vector editor's own keys come first and may be bare letters (V, P…); they only claim a
    // key they can act on, so typing elsewhere is never swallowed.
    const scope = FORMATS[this.state.kind].vectorTools ? 'vector' : FORMATS[this.state.kind].imageTools ? 'picture' : null;
    if (scope && !e.repeat) {
      for (const command of this.registry.all()) {
        if (command.scope !== scope || !command.shortcutParsed || !matches(command.shortcutParsed, e)) continue;
        if (!this.registry.isAvailable(command) || !this.registry.isEnabled(command)) continue;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.registry.execute(command);
        return;
      }
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\d+$/.test(e.key)) return;
    for (const command of this.registry.all()) {
      if (command.scope || !command.shortcutParsed || command.nativeShortcut || !matches(command.shortcutParsed, e)) continue;
      if ((command.id === 'file.back' || command.id === 'file.forward') && this.shapesMayClaim(e)) return;
      // The key belongs to the command even when it's disabled: the browser mustn't act on it
      // (Ctrl+B, Ctrl+P…) and neither must the document (Ctrl+Enter isn't a paragraph break).
      e.preventDefault();
      e.stopImmediatePropagation();
      this.registry.execute(command);
      return;
    }
  }

  // --- Commands ----------------------------------------------------------------------------

  private registerCommands(): void {
    const r = this.registry;
    const a = (id: string, label: string, action: Action, extra: Partial<CommandSpec> = {}): CommandSpec => ({ id, label, action, ...extra });
    const dialog = (id: string, label: string, name: Extract<Action, { kind: 'dialog' }>['name'], extra: Partial<CommandSpec> = {}) =>
      a(id, label, { kind: 'dialog', name }, extra);

    // File
    r.add(
      a('file.new', t('chrome.file.new'), { kind: 'new' }, { icon: 'new', tooltip: t('chrome.file.new.tip') }),
      a('file.newRecording', t('chrome.file.newRecording'), { kind: 'newRecording' }, { icon: 'audioRecord' }),
      a('file.newChat', t('chat.newMenu'), { kind: 'newChat' }, { icon: 'comment', tooltip: t('chat.newTip'), feature: aiOn }),
      // ⇧⌘N only in the desktop app: a browser keeps it for a new private window.
      a('file.newFolder', t('chrome.file.newFolder'), { kind: 'newFolder' }, { icon: 'newFolder', ...(isDesktopApp() && { shortcut: 'Mod+Shift+N' }) }),
      a('file.newProject', t('chat.project.newMenu'), { kind: 'newProject' }, { tooltip: t('chat.project.newTip'), feature: aiOn }),
      a('file.today', t('diary.menu'), { kind: 'openToday' }, { tooltip: t('diary.menu.tip'), shortcut: { mac: 'Ctrl+Mod+J', other: 'Alt+Shift+J' }, takesKeyboard: true }),
      a('file.open', t('chrome.file.open'), { kind: 'open' }, { icon: 'open', shortcut: 'Mod+O', tooltip: t('chrome.file.open.tip') }),
      // The documents opened before and after this one (navHistory.ts). ⌃- and ⌃⇧- on a Mac (⌘[ is Shrink Font), Alt+← and Alt+→
      // elsewhere, which a browser takes for its own Back and Forward: either way the same history is stepped through.
      { id: 'file.back', label: t('chrome.file.back'), tooltip: t('chrome.file.back.tip'), icon: 'navBack', shortcut: { mac: 'Ctrl+-', other: 'Alt+ArrowLeft' }, run: () => this.goHistory(-1), enabled: () => this.options.host.canGoHistory?.(-1) ?? false, visible: () => !!this.options.host.history },
      { id: 'file.forward', label: t('chrome.file.forward'), tooltip: t('chrome.file.forward.tip'), icon: 'navForward', shortcut: { mac: 'Ctrl+Shift+-', other: 'Alt+ArrowRight' }, run: () => this.goHistory(1), enabled: () => this.options.host.canGoHistory?.(1) ?? false, visible: () => !!this.options.host.history },
      // Only the desktop app gets Mod+W: in a browser the key closes the tab, and a page can't take it.
      a('file.close', t('chrome.file.close'), { kind: 'close' }, { tooltip: t('chrome.file.close.tip'), ...(isDesktopApp() && { shortcut: 'Mod+W' }) }),
      a('file.import', t('chrome.file.import'), { kind: 'import' }, { tooltip: t('chrome.file.import.tip') }),
      a('file.importFolder', t('chrome.file.importFolder'), { kind: 'importFolder' }, { tooltip: t('chrome.file.importFolder.tip') }),
      a('file.download', t('chrome.file.download'), { kind: 'download' }, { tooltip: t('chrome.file.download.tip') }),
      a('file.livePdf', t('chrome.file.livePdf'), { kind: 'livePdf' }, { tooltip: t('chrome.file.livePdf.tip') }),
      a('file.downloadAll', t('chrome.file.downloadAll'), { kind: 'downloadAll' }, { tooltip: t('chrome.file.downloadAll.tip') }),
      a('file.openSelection', t('chrome.file.openSelection'), { kind: 'openSelection' }, { tooltip: t('chrome.file.openSelection.tip'), visible: (s) => s.kind === 'largetext', enabled: (s) => s.hasSelection }),
      a('file.share', t('chrome.file.share'), { kind: 'share' }, { icon: 'share', tooltip: t('chrome.file.share.tip') }),
      // As in Mail: one key marks the open document read or unread, whichever it isn't.
      a('file.toggleRead', t('chrome.file.toggleRead'), { kind: 'toggleRead' }, {
        labelFor: (s) => (s.unread ? t('panels.files.markRead') : t('panels.files.markUnread')),
        shortcut: 'Mod+Shift+U',
        visible: (s) => s.unread !== undefined,
      }),
      dialog('file.pageSetup', t('chrome.file.pageSetup'), 'pageSetup'),
      a('file.printPreview', t('chrome.file.printPreview'), { kind: 'printPreview' }, { icon: 'printPreview' }),
      a('file.print', t('chrome.file.print'), { kind: 'print' }, { icon: 'print', shortcut: 'Mod+P' }),
      { id: 'file.rename', label: t('chrome.file.rename'), tooltip: t('chrome.file.rename.tip'), run: () => this.renameDocument(), enabled: (s) => s.renamable },
      dialog('file.properties', t('chrome.file.properties'), 'properties', { icon: 'properties' }),
      dialog('file.versionHistory', t('history.menu'), 'versionHistory', { tooltip: t('history.menu.tip') }),
      dialog('file.trash', t('history.trashMenu'), 'trash', { tooltip: t('history.trashMenu.tip') }),
      dialog('file.vault', t('vault.menu'), 'vault', { tooltip: t('vault.menu.tip'), visible: () => desktopBridge() !== null }),
      // Encrypted folders (docs/encrypted-folders.md): made in File › Open; unlocked and locked for the session.
      // The open document's Encrypt… or Decrypt…, offered where its menus in the Files pane and File › Open offer them (encryption/ui.ts).
      { id: 'file.encryptDocument', label: t('encryption.encryptDocument'), run: () => void encryptDocuments(this.openEncryptable('encrypt')), takesKeyboard: true, visible: () => this.openEncryptable('encrypt').length > 0 },
      { id: 'file.decryptDocument', label: t('encryption.decryptDocument'), run: () => void decryptDocuments(this.openEncryptable('decrypt')), takesKeyboard: true, visible: () => this.openEncryptable('decrypt').length > 0 },
      { id: 'file.unlockEncrypted', label: t('encryption.unlockMenu'), run: () => void showUnlock(), takesKeyboard: true, visible: () => anyLocked() },
      { id: 'file.lockEncrypted', label: t('encryption.lock'), run: () => void lockNow(), visible: () => isUnlocked() },
      { id: 'file.showInVault', label: showInFileManagerLabel(), tooltip: t('vault.reveal.menu.tip'), run: () => this.options.host.showInVault?.(), visible: () => this.options.host.canShowInVault?.() ?? false, enabled: (s) => !s.nothingOpen },
      { id: 'file.copyNoteLink', label: t('vault.link.menu'), tooltip: t('vault.link.menu.tip'), run: () => this.options.host.copyNoteLink?.(), visible: () => desktopBridge() !== null, enabled: (s) => !s.nothingOpen },
      a('file.clearLocalData', t('chrome.file.clearLocalData'), { kind: 'clearLocalData' }, { tooltip: t('chrome.file.clearLocalData.tip') }),
      // Signed out, Subscribe signs in first. Once subscribed, the same place manages it. Neither is in the phone apps.
      a('file.subscribe', t('chrome.file.subscribe'), { kind: 'subscribe' }, { tooltip: t('chrome.file.subscribe.tip'), visible: (s) => s.subscription !== 'active' && sellsSubscriptions() }),
      a('file.manageSubscription', t('chrome.file.manageSubscription'), { kind: 'manageSubscription' }, { tooltip: t('chrome.file.manageSubscription.tip'), visible: (s) => s.subscription === 'active' && sellsSubscriptions() }),
    );
    for (const kind of new Set([...CONVERT_ORDER, ...PICTURE_CONVERT_ORDER, ...VECTOR_CONVERT_ORDER])) {
      const profile = FORMATS[kind];
      r.add(a(`file.convertTo.${kind}`, `${profile.label} (${profile.extensions[0]})`, { kind: 'convert', to: kind }, { enabled: (s) => s.kind !== kind }));
    }

    // Edit
    r.add(
      a('edit.undo', t('chrome.edit.undo'), { kind: 'undo' }, { icon: 'undo', shortcut: 'Mod+Z', enabled: (s) => s.canUndo }),
      a('edit.redo', t('chrome.edit.redo'), { kind: 'redo' }, { icon: 'redo', shortcut: { mac: 'Mod+Shift+Z', other: 'Mod+Y' }, enabled: (s) => s.canRedo }),
      a('edit.cut', t('chrome.edit.cut'), { kind: 'cut' }, { icon: 'cut', shortcut: 'Mod+X', nativeShortcut: true, enabled: (s) => s.hasSelection }),
      a('edit.copy', t('chrome.edit.copy'), { kind: 'copy' }, { icon: 'copy', shortcut: 'Mod+C', nativeShortcut: true, enabled: (s) => s.hasSelection }),
      a('edit.copyLiveLink', t('chrome.edit.copyLiveLink'), { kind: 'copyLiveLink' }),
      a('edit.copyMomentLink', t('chrome.edit.copyMomentLink'), { kind: 'copyMomentLink' }),
      a('edit.paste', t('chrome.edit.paste'), { kind: 'paste' }, { icon: 'paste', shortcut: 'Mod+V', nativeShortcut: true, enabled: (s) => !s.media || (!!s.media.editing && !s.media.readOnly) }),
      dialog('edit.pasteSpecial', t('chrome.edit.pasteSpecial'), 'pasteSpecial'),
      a('edit.selectAll', t('chrome.edit.selectAll'), { kind: 'selectAll' }, { shortcut: 'Mod+A', enabled: (s) => !s.media || !!s.media.editing }),
      dialog('edit.find', t('chrome.edit.find'), 'find', { icon: 'find', shortcut: 'Mod+F' }),
      // A PDF shown as its pages is searched, not replaced in (its Find dialog has no Replace tab either).
      dialog('edit.replace', t('chrome.edit.replace'), 'replace', { shortcut: { other: 'Mod+H', mac: 'Ctrl+H' }, visible: (s) => s.kind !== 'pdf' }),
      // A picture or a drawing is one page with no comments, and its ⌘G is Group: there is nowhere to go to.
      dialog('edit.goTo', t('chrome.edit.goTo'), 'goTo', { shortcut: 'Mod+G', visible: (s) => !PICTURE_KINDS.includes(s.kind) && !VECTOR_KINDS.includes(s.kind) }),
      a('edit.nextHeading', t('a11y.nextHeading'), { kind: 'jump', to: 'heading', backward: false }, { shortcut: 'Mod+Alt+PageDown' }),
      a('edit.previousHeading', t('a11y.previousHeading'), { kind: 'jump', to: 'heading', backward: true }, { shortcut: 'Mod+Alt+PageUp' }),
      a('edit.nextTable', t('a11y.nextTable'), { kind: 'jump', to: 'table', backward: false }, { shortcut: 'Mod+Alt+Shift+PageDown' }),
      a('edit.previousTable', t('a11y.previousTable'), { kind: 'jump', to: 'table', backward: true }, { shortcut: 'Mod+Alt+Shift+PageUp' }),
      dialog('edit.searchAll', t('chrome.edit.searchAll'), 'searchAll', { icon: 'searchAll', shortcut: 'Mod+Shift+F' }),
    );

    // View
    const mode = (id: string, label: string, m: ChromeState['viewMode']) =>
      a(id, label, { kind: 'viewMode', mode: m }, { checked: (s) => s.viewMode === m, radio: true });
    r.add(
      mode('view.print', t('chrome.view.print'), 'print'),
      mode('view.flow', t('chrome.view.flow'), 'flow'),
      // A radio with the others, but a toggle: choosing it again (or Alt+G) goes back to the view before it.
      a('view.grid', t('chrome.view.grid'), { kind: 'toggleGrid' }, { shortcut: 'Alt+G', checked: (s) => s.viewMode === 'grid', radio: true }),
      a('view.markdownSource', t('chrome.view.markdownSource'), { kind: 'toggleMarkdownSource' }, {
        shortcut: 'Mod+/',
        tooltip: t('chrome.view.markdownSource.tip'),
        checked: (s) => s.markdownSource,
        visible: (s) => s.kind === 'md' || s.markdownSource,
      }),
      ...(['page', 'document', 'source'] as const).map((view) =>
        a(`view.html.${view}`, t(`pages.menu.${view}`), { kind: 'htmlView', view }, { tooltip: t('pages.menu.tip'), checked: (s) => s.htmlView === view, radio: true, visible: (s) => s.htmlView !== null }),
      ),
      a('view.fillForm', t('chrome.view.fillForm'), { kind: 'setFormMode', mode: 'fill' }, { checked: (s) => s.formMode === 'fill', radio: true, tooltip: t('chrome.view.fillForm.tip') }),
      a('view.editForm', t('chrome.view.editForm'), { kind: 'setFormMode', mode: 'edit' }, { checked: (s) => s.formMode === 'edit', radio: true, tooltip: t('chrome.view.editForm.tip') }),
      a('view.pagesPanel', t('chrome.view.pagesPanel'), { kind: 'togglePagesPanel' }, { shortcut: 'Alt+P', checked: (s) => s.pagesPanel }),
      // ⌃⌘S is a Mac's Show Sidebar (Finder, Mail, Notes); Ctrl+Shift+L is free in the app and in every browser.
      a('view.filesPanel', t('chrome.view.filesPanel'), { kind: 'toggleFilesPanel' }, { shortcut: { mac: 'Ctrl+Mod+S', other: 'Mod+Shift+L' }, checked: (s) => s.filesPanel }),
      a('view.chatPanel', t('chat.panelMenu'), { kind: 'toggleChat' }, { shortcut: 'Mod+Shift+K', checked: (s) => s.chatPanel, tooltip: t('chat.panelTip'), feature: aiOn }),
      a('window.chats', t('chat.chatsMenu'), { kind: 'toggleChats' }, { checked: (s) => s.chatsPanel, tooltip: t('chat.chatsTip'), feature: aiOn }),
      a('window.newChatPane', t('chat.newPaneMenu'), { kind: 'newChatPane' }, { tooltip: t('chat.newPaneTip'), feature: aiOn }),
      a('view.toolbars', t('chrome.view.showToolbars'), { kind: 'toggleToolbars' }, { checked: (s) => s.toolbars }),
      a('view.footer', t('chrome.view.footer'), { kind: 'toggleFooter' }, { checked: (s) => s.footer }),
      a('view.ruler', t('chrome.view.ruler'), { kind: 'toggleRuler' }, { checked: (s) => s.rulerVisible }),
      a('view.collapsePages', t('chrome.view.collapsePages'), { kind: 'toggleCollapsePages' }, {
        checked: (s) => s.collapsePages,
        // Only Print layout shows pages one under another (main.ts: wordView).
        enabled: (s) => s.viewMode === 'print' && !PICTURE_KINDS.includes(s.kind) && !VECTOR_KINDS.includes(s.kind),
        tooltip: t('chrome.view.collapsePages.tip'),
      }),
      a('view.formattingMarks', t('chrome.view.formattingMarks'), { kind: 'toggleFormattingMarks' }, {
        icon: 'paragraphMarks',
        tooltip: t('chrome.view.formattingMarks.tip'),
        shortcut: 'Mod+Shift+8',
        checked: (s) => s.formattingMarks,
      }),
      {
        id: 'view.fullScreen',
        label: t('chrome.view.fullScreen'),
        run: toggleFullScreen,
        checked: isFullScreen,
      },
      a('view.zoomIn', t('chrome.view.zoomIn'), { kind: 'zoomBy', factor: 1.25 }, { shortcut: 'Mod+=' }),
      a('view.zoomOut', t('chrome.view.zoomOut'), { kind: 'zoomBy', factor: 0.8 }, { shortcut: 'Mod+-' }),
      a('view.zoom100', t('chrome.view.zoom100'), { kind: 'zoom', to: 1 }, { shortcut: 'Mod+0' }),
      a('view.pageWidth', t('chrome.view.pageWidth'), { kind: 'zoom', to: 'pageWidth' }),
      a('view.wholePage', t('chrome.view.wholePage'), { kind: 'zoom', to: 'wholePage' }),
      a('view.allPages', t('chrome.view.allPages'), { kind: 'zoom', to: 'allPages' }, { shortcut: { mac: 'Alt+F' } }),
    );
    // Flow's options (View › Flow Options, and Tools › Options › View): they are preferences, so they can be set in any view.
    for (const length of LINE_LENGTHS) {
      r.add({ id: `view.lineLength.${length}`, label: t(`chrome.view.lineLength.${length}`), run: () => setFlowOption('lineLength', length), checked: () => flowOptions().lineLength === length, radio: true });
    }
    // Where typewriter scrolling keeps the line: choosing one turns typewriter scrolling on too, since that is what it is for.
    for (const at of TYPEWRITER_POSITIONS) {
      r.add({
        id: `view.typewriterAt.${at}`,
        label: t(`chrome.view.typewriterAt.${at}`),
        run: () => {
          setFlowOption('typewriterAt', at);
          setFlowOption('typewriter', true);
        },
        checked: () => flowOptions().typewriterAt === at,
        radio: true,
      });
    }
    r.add(
      { id: 'view.flowPageBreaks', label: t('chrome.view.flowPageBreaks'), tooltip: t('chrome.view.flowPageBreaks.tip'), run: () => setFlowOption('pageBreaks', !flowOptions().pageBreaks), checked: () => flowOptions().pageBreaks },
      { id: 'view.focusMode', label: t('chrome.view.focusMode'), tooltip: t('chrome.view.focusMode.tip'), run: () => setFlowOption('focus', !flowOptions().focus), checked: () => flowOptions().focus },
      { id: 'view.typewriter', label: t('chrome.view.typewriter'), tooltip: t('chrome.view.typewriter.tip'), run: () => setFlowOption('typewriter', !flowOptions().typewriter), checked: () => flowOptions().typewriter },
      { id: 'view.outline', label: t('chrome.view.outline'), run: () => setFlowOption('outline', !flowOptions().outline), checked: () => flowOptions().outline },
      {
        // The caret stays still across as well as down: turning it on turns typewriter scrolling on too, since that is what it is part of.
        id: 'view.typewriterCaret',
        label: t('chrome.view.typewriterCaret'),
        tooltip: t('chrome.view.typewriterCaret.tip'),
        run: () => {
          const on = !flowOptions().typewriterCaret;
          setFlowOption('typewriterCaret', on);
          if (on) setFlowOption('typewriter', true);
        },
        checked: () => flowOptions().typewriterCaret,
      },
    );
    // View › Modes (ui/modes.ts): a command for each mode (made again whenever the modes change), None, and the two that make and edit them.
    r.add(
      { id: 'view.modes.none', label: t('modes.noneItem'), run: () => setActiveMode(null), checked: () => !activeMode(), radio: true, visible: () => modes().length > 0 },
      { id: 'view.modes.new', label: t('modes.newItem'), tooltip: t('modes.newTip'), run: () => void askNewMode(this.newModeValues()) },
      { id: 'view.modes.edit', label: t('modes.editItem'), run: () => showModesDialog(() => this.currentModeValues(), (mode) => this.registry.get(`view.mode.${mode.id}`).shortcutText) },
    );
    this.syncModeCommands();
    onModesChange(() => {
      this.syncModeCommands();
      this.refresh();
    });
    for (const name of ['Standard', 'Formatting']) {
      r.add({
        id: `view.toolbar.${name.toLowerCase()}`,
        label: name === 'Standard' ? t('chrome.view.toolbar.standard') : t('chrome.view.toolbar.formatting'),
        run: () => this.toggleToolbar(name),
        checked: () => this.layout.find((t) => t.name === name)?.visible ?? false,
      });
    }
    r.add({
      id: 'view.toolbarsOneRow',
      label: t('chrome.view.toolbarsOneRow'),
      tooltip: t('chrome.view.toolbarsOneRow.tip'),
      run: () => {
        setToolbarsOneRow(!toolbarsOneRow());
        this.refresh();
      },
      checked: toolbarsOneRow,
    });
    // The Mac app's title bar (the row with the document's name): the same choice as in Tools › Options › View.
    r.add({
      id: 'view.titleBar',
      label: t('chrome.view.titleBar'),
      tooltip: t('chrome.view.titleBar.tip'),
      run: () => {
        setTitleRowHiddenOnMac(!titleRowHiddenOnMac());
        this.refresh();
      },
      checked: () => !titleRowHiddenOnMac(),
      feature: () => this.macWindow,
    });
    for (const { id, label } of SCHEMES) {
      r.add({ id: `view.theme.${id}`, label, run: () => setScheme(id), checked: () => currentScheme() === id, radio: true });
    }
    r.add(
      { id: 'view.darkMode', label: t('chrome.view.darkMode'), run: toggleDark, checked: isDark },
      { id: 'view.darkPages', label: t('chrome.view.darkPages'), run: toggleDarkPages, checked: pagesDark },
      {
        id: 'view.matchSystem',
        label: t('chrome.view.matchSystem'),
        run: () => setAppearance(currentAppearance() === 'auto' ? (isDark() ? 'dark' : 'light') : 'auto'),
        checked: () => currentAppearance() === 'auto',
      },
    );
    r.add({ id: 'tools.commandPalette', label: t('chrome.palette.label'), icon: IS_MAC ? 'commandPalette' : 'commandPaletteCtrl', shortcut: 'Mod+Shift+P', run: () => this.palette.toggle(), takesKeyboard: true });
    // The formats to switch to, in the palette: the way to change a document's type with no title row or menus (full screen).
    r.add({ id: 'file.changeType', label: t('chrome.file.changeType'), tooltip: t('chrome.file.changeType.tip'), run: () => this.palette.chooseType(this.typeChoices()), takesKeyboard: true, enabled: (s) => !s.nothingOpen });
    r.add({ id: 'view.customizeToolbars', label: t('chrome.view.customizeToolbars'), run: () => this.customize() });

    // Insert
    r.add(
      a('insert.pageBreak', t('chrome.insert.pageBreak'), { kind: 'insertBreak', break: 'page' }, { icon: 'pageBreak', shortcut: 'Mod+Enter' }),
      a('insert.columnBreak', t('chrome.insert.columnBreak'), { kind: 'insertBreak', break: 'column' }, { shortcut: 'Mod+Shift+Enter' }),
      a('insert.lineBreak', t('chrome.insert.lineBreak'), { kind: 'insertBreak', break: 'line' }, { shortcut: 'Shift+Enter', nativeShortcut: true }),
      a('insert.sectionNext', t('chrome.insert.sectionNext'), { kind: 'insertBreak', break: 'sectionNextPage' }),
      a('insert.sectionContinuous', t('chrome.insert.sectionContinuous'), { kind: 'insertBreak', break: 'sectionContinuous' }),
      dialog('insert.pageNumbers', t('chrome.insert.pageNumbers'), 'pageNumbers'),
      a('insert.comment', t('chrome.insert.comment'), { kind: 'insertComment' }, { icon: 'comment', shortcut: 'Mod+Alt+M' }),
      a('insert.footnote', t('chrome.insert.footnote'), { kind: 'insertFootnote' }, { shortcut: 'Mod+Alt+F' }),
      a('insert.image', t('chrome.insert.image'), { kind: 'insertImage' }, { icon: 'image' }),
      a('insert.drawing', t('chrome.insert.drawing'), { kind: 'insertDrawing' }, { icon: 'shapes', tooltip: t('chrome.insert.drawing.tip') }),
      a('insert.textBox', t('chrome.insert.textBox'), { kind: 'insertTextBox' }),
      a('insert.table', t('chrome.insert.table'), { kind: 'insertTable' }, { icon: 'table', tooltip: t('chrome.insert.table.tip') }),
      a('insert.horizontalRule', t('chrome.insert.horizontalRule'), { kind: 'insertHorizontalRule' }),
      a('insert.codeBlock', t('chrome.insert.codeBlock'), { kind: 'insertCodeBlock' }),
      a('insert.link', t('chrome.insert.link'), { kind: 'insertLink' }, { icon: 'link', shortcut: 'Mod+K', tooltip: t('chrome.insert.link.tip') }),
      a('insert.bookmark', t('chrome.insert.bookmark'), { kind: 'insertBookmark' }),
      a('insert.liveBlock', t('chrome.insert.liveBlock'), { kind: 'insertLiveBlock' }),
      a('insert.math', t('math.insert'), { kind: 'insertMath' }, { icon: 'math', tooltip: t('math.insert.tip') }),
    );

    // Format: character
    const mark = (m: Mark, label: string, shortcut?: CommandSpec['shortcut']) =>
      a(`format.${m}`, label, { kind: 'toggleMark', mark: m }, { icon: m, shortcut, checked: (s) => !!s.format.marks?.[m] });
    r.add(
      mark('bold', t('chrome.format.bold'), 'Mod+B'),
      mark('italic', t('chrome.format.italic'), 'Mod+I'),
      mark('underline', t('chrome.format.underline'), 'Mod+U'),
      mark('strikethrough', t('chrome.format.strikethrough'), { other: 'Alt+Shift+5', mac: 'Mod+Shift+X' }),
      {
        id: 'format.highlight',
        label: t('chrome.format.highlight'),
        icon: 'highlight',
        shortcut: 'Mod+Shift+H',
        // On text already highlighted it takes the highlight away; otherwise the last color picked in the toolbar.
        action: (s) => ({ kind: 'setHighlight', color: s.format.highlight ? null : this.highlightColor }),
        checked: (s) => !!s.format.highlight,
      },
      mark('superscript', t('chrome.format.superscript'), 'Mod+.'),
      // Mod+, is Tools › Options (a Mac's Settings key), so subscript takes it with Shift, beside superscript's Mod+.
      mark('subscript', t('chrome.format.subscript'), 'Mod+Shift+,'),
      mark('code', t('chrome.format.code')),
      a('format.growFont', t('chrome.format.growFont'), { kind: 'growFont' }, { icon: 'growFont', shortcut: 'Mod+]' }),
      a('format.shrinkFont', t('chrome.format.shrinkFont'), { kind: 'shrinkFont' }, { icon: 'shrinkFont', shortcut: 'Mod+[' }),
      // ⌘Space is Spotlight on a Mac, which a web page never sees: the web uses ⌘\\ / Ctrl+\\, as other online editors do.
      a('format.clear', t('chrome.format.clear'), { kind: 'clearFormatting' }, { icon: 'clearFormatting', shortcut: isDesktopApp() ? 'Mod+Space' : 'Mod+\\' }),
      a('format.painter', t('chrome.format.painter'), { kind: 'formatPainter' }, { icon: 'formatPainter', tooltip: t('chrome.format.painter.tip'), checked: (s) => s.painting }),
      dialog('format.font', t('chrome.format.font'), 'font', { shortcut: 'Mod+D' }),
    );
    const cases: [CaseChange, string][] = [
      ['sentence', t('chrome.format.case.sentence')],
      ['lower', t('chrome.format.case.lower')],
      ['upper', t('chrome.format.case.upper')],
      ['title', t('chrome.format.case.title')],
      ['toggle', t('chrome.format.case.toggle')],
    ];
    for (const [to, label] of cases) r.add(a(`format.case.${to}`, label, { kind: 'changeCase', to }));

    // Format: paragraph
    const align = (to: Alignment, label: string, icon: string, shortcut: string) =>
      a(`format.align.${to}`, label, { kind: 'setAlignment', align: to }, { icon, shortcut, checked: (s) => s.format.align === to, radio: true });
    r.add(
      align('left', t('chrome.format.align.left'), 'alignLeft', 'Mod+L'),
      align('center', t('chrome.format.align.center'), 'alignCenter', 'Mod+E'),
      align('right', t('chrome.format.align.right'), 'alignRight', 'Mod+R'),
      align('justify', t('chrome.format.align.justify'), 'justify', 'Mod+J'),
      a('format.bullets', t('chrome.format.bullets'), { kind: 'toggleList', list: 'bullet' }, { icon: 'bullets', checked: (s) => s.format.list === 'bullet' }),
      a('format.numbering', t('chrome.format.numbering'), { kind: 'toggleList', list: 'number' }, { icon: 'numbering', checked: (s) => s.format.list === 'number' }),
      a('format.checklist', t('chrome.format.checklist'), { kind: 'toggleList', list: 'task' }, { icon: 'checklist', checked: (s) => s.format.list === 'task' }),
      a('format.indent', t('chrome.format.indent'), { kind: 'indent', direction: 'increase' }, { icon: 'indentIncrease', shortcut: { other: 'Mod+M' } }),
      a('format.outdent', t('chrome.format.outdent'), { kind: 'indent', direction: 'decrease' }, { icon: 'indentDecrease', shortcut: { other: 'Mod+Shift+M' } }),
      dialog('format.paragraph', t('chrome.format.paragraph'), 'paragraph'),
      dialog('format.bulletsAndNumbering', t('chrome.format.bulletsAndNumbering'), 'bulletsAndNumbering'),
      dialog('format.borders', t('chrome.format.borders'), 'bordersAndShading', { icon: 'borders' }),
      dialog('format.columns', t('chrome.format.columns'), 'columns', { icon: 'columns' }),
      dialog('format.tabs', t('chrome.format.tabs'), 'tabs'),
      dialog('format.styles', t('chrome.format.styles'), 'styles'),
      a('format.altText', t('a11y.alt.menu'), { kind: 'altText' }, { enabled: (s) => !!s.pictureSelected }),
    );
    for (const lines of [1, 1.15, 1.5, 2, 2.5, 3]) {
      r.add(a(`format.spacing.${lines}`, lineSpacingLabel(lines), { kind: 'setLineSpacing', lines }));
    }

    // Tools
    r.add(
      dialog('tools.spelling', t('chrome.tools.spelling'), 'spelling', { icon: 'spelling', shortcut: 'F7' }),
      dialog('tools.thesaurus', t('chrome.tools.thesaurus'), 'thesaurus', { shortcut: 'Shift+F7' }),
      dialog('tools.wordCount', t('chrome.tools.wordCount'), 'wordCount', { icon: 'wordCount' }),
      a('tools.trackChanges', t('chrome.tools.trackChanges'), { kind: 'toggleTrackChanges' }, { icon: 'trackChanges', shortcut: 'Mod+Shift+E', checked: (s) => s.trackChanges }),
      dialog('tools.options', t('chrome.tools.options'), 'options', { shortcut: 'Mod+,' }),
      a('tools.runScript', t('chrome.tools.runScript'), { kind: 'runScript' }, { tooltip: t('chrome.tools.runScript.tip') }),
      a('tools.scripts', t('chrome.tools.scripts'), { kind: 'scripts' }, { tooltip: t('chrome.tools.scripts.tip') }),
      // Autoformat is for typing: a picture, a recording or a PDF's own pages have none.
      { id: 'tools.autoFormat', label: t('chrome.tools.autoFormat'), tooltip: t('chrome.tools.autoFormat.tip'), run: () => setAutoFormat(!autoFormatOn()), checked: autoFormatOn, visible: () => r.availableFor({ kind: 'insertText', text: '' }) },
      { id: 'tools.screenReader', label: t('a11y.mode'), tooltip: t('a11y.mode.tip'), shortcut: SCREEN_READER_SHORTCUT, run: () => setScreenReader(!screenReaderOn()), checked: screenReaderOn },
    );

    // Table
    // Row, column and cell commands work on the table the selection is in.
    const table = (op: TableOp, label: string) => a(`table.${op}`, label, { kind: 'table', op }, { enabled: (s) => s.inTable });
    r.add(
      table('insertRowAbove', t('chrome.table.insertRowAbove')),
      table('insertRowBelow', t('chrome.table.insertRowBelow')),
      table('insertColumnLeft', t('chrome.table.insertColumnLeft')),
      table('insertColumnRight', t('chrome.table.insertColumnRight')),
      table('deleteTable', t('chrome.table.deleteTable')),
      table('deleteRows', t('chrome.table.deleteRows')),
      table('deleteColumns', t('chrome.table.deleteColumns')),
      table('mergeCells', t('chrome.table.mergeCells')),
      table('splitCells', t('chrome.table.splitCells')),
      table('selectTable', t('chrome.table.selectTable')),
      table('properties', t('chrome.table.properties')),
    );

    // Picture
    const picture = (op: ImageOp, label: string, icon: string, extra: Partial<CommandSpec> = {}) => a(`image.${op}`, label, { kind: 'image', op }, { icon, ...extra });
    r.add(
      picture('rotateLeft', t('picture.rotateLeft'), 'rotateLeft'),
      picture('rotateRight', t('picture.rotateRight'), 'rotateRight'),
      picture('rotate180', t('picture.rotate180'), 'rotate180'),
      picture('flipHorizontal', t('picture.flipHorizontal'), 'flipHorizontal'),
      picture('flipVertical', t('picture.flipVertical'), 'flipVertical'),
      picture('crop', t('picture.crop'), 'crop', { scope: 'picture', shortcut: PICTURE_KEYS.crop }),
      picture('resize', t('picture.resize'), 'resize', { scope: 'picture', shortcut: PICTURE_KEYS.resize }),
      picture('canvasSize', t('picture.canvas.menu'), 'resize', { scope: 'picture', shortcut: PICTURE_KEYS.canvasSize }),
      picture('background', t('picture.background.menu'), 'background', { scope: 'picture' }),
      picture('adjust', t('picture.adjust'), 'adjust'),
      picture('autoLevels', t('picture.autoLevels'), 'autoLevels'),
      picture('grayscale', t('picture.grayscale'), 'grayscale'),
      picture('sepia', t('picture.sepia'), 'sepia'),
      picture('invert', t('picture.invert'), 'invert', { scope: 'picture', shortcut: PICTURE_KEYS.invert }),
      picture('blur', t('picture.blur'), 'blur'),
      picture('sharpen', t('picture.sharpen'), 'sharpen'),
    );

    // Draw: the tools stay picked until Done, so they show as pressed. The keys are Photoshop's.
    for (const tool of ['move', 'pen', 'marker', 'smudge', 'mixer', 'blurBrush', 'sharpenBrush', 'dodge', 'burn', 'eraser', 'line', 'arrow', 'rectangle', 'ellipse', 'shape', 'text', 'bubble', 'step', 'pixelate', 'eyedropper', 'bucket'] as const) {
      r.add(a(`image.${tool}`, t(`picture.draw.${tool}`), { kind: 'image', op: tool }, { icon: tool === 'shape' ? 'shapes' : tool, scope: 'picture', shortcut: PICTURE_KEYS[tool], checked: (s) => s.draw.tool === tool }));
    }
    // What the picked shapes and layers can be given (the Layers panel's buttons and menu).
    const onShapes = (s: ChromeState): boolean => s.draw.hasSelection;
    for (const [op, label, icon, enabled] of [
      ['newLayer', t('vector.newLayer'), 'newLayer', undefined],
      ['duplicate', t('vector.duplicate'), 'copy', onShapes],
      ['group', t('vector.group'), 'group', onShapes],
      ['ungroup', t('vector.ungroup'), 'ungroup', onShapes],
      ['front', t('vector.front'), 'toFront', onShapes],
      ['forward', t('vector.forward'), 'forward', onShapes],
      ['backward', t('vector.backward'), 'backward', onShapes],
      ['back', t('vector.back'), 'toBack', onShapes],
      ['delete', t('vector.delete'), 'trash', onShapes],
      ['selectAll', t('vector.selectAll'), undefined, undefined],
      ['deselect', t('picture.deselect'), undefined, onShapes],
      ['sizeUp', t('picture.draw.sizeUp'), undefined, undefined],
      ['sizeDown', t('picture.draw.sizeDown'), undefined, undefined],
    ] as const) {
      r.add(a(`image.${op}`, label, { kind: 'image', op }, { ...(icon && { icon }), scope: 'picture', shortcut: PICTURE_KEYS[op], ...(enabled && { enabled }) }));
    }
    r.add(a('image.layers', t('vector.layers'), { kind: 'image', op: 'layers' }, { icon: 'layersStack', scope: 'picture', shortcut: PICTURE_KEYS.layers, checked: (s) => s.draw.layers }));
    // An animated GIF's frames (the Frames panel's buttons and menu); only a GIF has them.
    const gif = (s: ChromeState): boolean => s.kind === 'gif';
    const frames = (s: ChromeState): number => s.draw.frameCount;
    r.add(
      a('image.frames', t('picture.frames.title'), { kind: 'image', op: 'frames' }, { scope: 'picture', visible: gif, checked: (s) => s.draw.frames }),
      a('image.playFrames', t('picture.frames.play'), { kind: 'image', op: 'playFrames' }, { scope: 'picture', visible: gif, checked: (s) => s.draw.playing, enabled: (s) => frames(s) > 1 }),
      a('image.duplicateFrame', t('picture.frames.duplicate'), { kind: 'image', op: 'duplicateFrame' }, { scope: 'picture', visible: gif }),
      a('image.frameTiming', t('picture.frames.timingMenu'), { kind: 'image', op: 'frameTiming' }, { scope: 'picture', visible: gif }),
      a('image.frameEarlier', t('picture.frames.earlier'), { kind: 'image', op: 'frameEarlier' }, { scope: 'picture', visible: gif, enabled: (s) => s.draw.frame > 0 }),
      a('image.frameLater', t('picture.frames.later'), { kind: 'image', op: 'frameLater' }, { scope: 'picture', visible: gif, enabled: (s) => s.draw.frame < frames(s) - 1 }),
      a('image.deleteFrame', t('picture.frames.delete'), { kind: 'image', op: 'deleteFrame' }, { scope: 'picture', visible: gif, enabled: (s) => frames(s) > 1 }),
    );

    // Spreadsheets: the Sheet menu (the editor's own keys and context menus do the rest; see sheet/view.ts).
    const SHEET_ICONS: Partial<Record<(typeof SHEET_OPS)[number], string>> = {
      numberCurrency: 'sheetCurrency',
      numberPercent: 'sheetPercent',
      increaseDecimals: 'sheetMoreDecimals',
      decreaseDecimals: 'sheetFewerDecimals',
      borderBottom: 'borders',
      borderAll: 'sheetBorderAll',
      borderNone: 'sheetBorderNone',
      mergeCenter: 'sheetMergeCenter',
      wrapText: 'sheetWrap',
      alignTop: 'sheetAlignTop',
      alignMiddle: 'sheetAlignMiddle',
      alignBottom: 'sheetAlignBottom',
      sortAscending: 'sheetSortAscending',
      sortDescending: 'sheetSortDescending',
      filter: 'sheetFilter',
    };
    // Audio and video: the Playback menu (the player's own keys do the same: see media/viewer.ts).
    const MEDIA_ICONS: Partial<Record<MediaOp, string>> = { playPause: 'mediaPlay', back: 'mediaBack', forward: 'mediaForward', mute: 'mediaMute', captions: 'mediaCaptions', fullScreen: 'mediaFullScreen' };
    const MEDIA_CHECKED: Partial<Record<MediaOp, (s: ChromeState) => boolean>> = { mute: (s) => !!s.media?.muted, captions: (s) => !!s.media?.captions };
    const notEditing = (s: ChromeState): boolean => !s.media?.editing;
    const MEDIA_ENABLED: Partial<Record<MediaOp, (s: ChromeState) => boolean>> = { captions: (s) => !!s.media?.hasCaptions && !s.media.editing, fullScreen: (s) => !!s.media?.video, mute: notEditing, slower: notEditing, faster: notEditing, normalSpeed: notEditing };
    for (const op of MEDIA_OPS) {
      r.add(a(`media.${op}`, t(`media.op.${op}`), { kind: 'media', op }, { ...(MEDIA_ICONS[op] && { icon: MEDIA_ICONS[op] }), ...(MEDIA_CHECKED[op] && { checked: MEDIA_CHECKED[op] }), ...(MEDIA_ENABLED[op] && { enabled: MEDIA_ENABLED[op] }) }));
    }

    // Audio: the Audio menu (see media/edit/audioEditor.ts).
    const AUDIO_ICONS: Partial<Record<AudioOp, string>> = {
      edit: 'pencil',
      save: 'save',
      record: 'audioRecord',
      delete: 'trash',
      trim: 'crop',
      silence: 'mediaMute',
      label: 'audioLabel',
      zoomIn: 'audioZoomIn',
      zoomOut: 'audioZoomOut',
      zoomSelection: 'audioZoomSelection',
      zoomAll: 'audioZoomAll',
      spectrogram: 'audioSpectrogram',
    };
    const AUDIO_VIEW = new Set<AudioOp>(['zoomIn', 'zoomOut', 'zoomSelection', 'zoomAll', 'spectrogram', 'noiseSample']);
    const AUDIO_SELECTED = new Set<AudioOp>(['delete', 'trim', 'silence', 'noiseSample', 'zoomSelection']);
    const AUDIO_CHECKED: Partial<Record<AudioOp, (s: ChromeState) => boolean>> = { edit: (s) => !!s.media?.editing, record: (s) => !!s.media?.recording, spectrogram: (s) => !!s.media?.spectrogram };
    for (const op of AUDIO_OPS) {
      const enabled = (s: ChromeState): boolean => {
        if (op === 'edit') return !!s.media?.canEdit || !!s.media?.editing;
        if (!s.media?.editing) return false;
        if (op === 'record' && s.media.recording) return true;
        if (op === 'save' && !s.media.unsaved) return false;
        return (AUDIO_VIEW.has(op) || !s.media.readOnly) && (!AUDIO_SELECTED.has(op) || !!s.media.selected);
      };
      r.add(a(`audio.${op}`, t(`media.audio.${op}`), { kind: 'audio', op }, { ...(AUDIO_ICONS[op] && { icon: AUDIO_ICONS[op] }), enabled, ...(AUDIO_CHECKED[op] && { checked: AUDIO_CHECKED[op] }) }));
    }

    // Excel's Ctrl+T makes a table (Control on a Mac too, where ⌘T is the browser's). A browser elsewhere keeps Ctrl+T for a
    // new tab and never hands it to the page, so there only the desktop app has it.
    // Format Cells is ⌘1 (Ctrl+1), as in Excel; a browser keeps those keys for its tabs, so there it is ⌘⇧1 (Ctrl+Shift+1).
    const SHEET_KEYS: Partial<Record<(typeof SHEET_OPS)[number], ShortcutSpec>> = {
      insertTable: { mac: 'Ctrl+T', ...(isDesktopApp() && { other: 'Ctrl+T' }) },
      insertFunction: 'Shift+F3',
      formatCells: isDesktopApp() ? 'Mod+1' : 'Mod+Shift+1',
    };
    for (const op of SHEET_OPS) r.add(a(`sheet.${op}`, t(`sheet.op.${op}`), { kind: 'sheet', op }, { ...(SHEET_ICONS[op] && { icon: SHEET_ICONS[op] }), ...(SHEET_KEYS[op] && { shortcut: SHEET_KEYS[op] }) }));

    // Slides: the Slide menu, Insert's slide items and View's (the editor's own keys and context menus do the rest; see slides/view.ts).
    const SLIDE_ICONS: Partial<Record<(typeof SLIDES_OPS)[number], string>> = { textBox: 'text', picture: 'image', table: 'table', shape: 'shapes' };
    for (const op of SLIDES_OPS) {
      if (op === 'cut' || op === 'copy' || op === 'paste') continue;
      // The show, the notes pane and the lists of layouts, shapes and table sizes take the keyboard: it is not handed back to the slides.
      const takesKeyboard = op === 'presentStart' || op === 'presentCurrent' || op === 'notes' || op === 'layout' || op === 'shape' || op === 'table' || op === 'picture' || op === 'background' || op === 'theme';
      // Master view shows masters and layouts, not slides: the commands about slides themselves wait until it is closed.
      const slideOnly = SLIDE_ONLY_OPS.has(op);
      r.add(
        a(`slides.${op}`, t(`slides.op.${op}`), { kind: 'slides', op }, {
          ...(SLIDE_ICONS[op] && { icon: SLIDE_ICONS[op] }),
          ...(takesKeyboard && { takesKeyboard }),
          ...(op === 'editMaster' && { checked: (s: ChromeState) => !!s.slidesMaster }),
          ...(slideOnly && { enabled: (s: ChromeState) => !s.slidesMaster }),
        }),
      );
    }

    // Drawing (vector): the tools stay picked, so they show as pressed; the rest act on the selection.
    for (const [tool, icon] of [['select', 'select'], ['rect', 'rectangle'], ['ellipse', 'ellipse'], ['shape', 'shapes'], ['line', 'line'], ['pen', 'penTool'], ['pencil', 'pencil'], ['nudge', 'nudge'], ['text', 'text'], ['canvas', 'canvasTool']] as const) {
      r.add(a(`vector.${tool}`, t(`vector.${tool}`), { kind: 'vector', op: tool }, { icon, scope: 'vector', shortcut: VECTOR_TOOL_KEYS[tool], checked: (s) => s.vector.tool === tool }));
    }
    const vectorOps = { delete: 'trash', duplicate: 'copy', group: 'group', ungroup: 'ungroup', front: 'toFront', forward: 'forward', backward: 'backward', back: 'toBack' } as const;
    for (const op of ['delete', 'duplicate', 'group', 'ungroup', 'front', 'forward', 'backward', 'back'] as const) {
      r.add(a(`vector.${op}`, t(`vector.${op}`), { kind: 'vector', op }, { icon: vectorOps[op], scope: 'vector', shortcut: VECTOR_KEYS[op], enabled: (s) => s.vector.hasSelection }));
    }
    const vectorBooleans = { unite: 'unite', intersect: 'intersect', subtract: 'subtract', exclude: 'exclude' } as const;
    for (const op of ['unite', 'intersect', 'subtract', 'exclude'] as const) {
      r.add(a(`vector.${op}`, t(`vector.${op}`), { kind: 'vector', op }, { icon: vectorBooleans[op], scope: 'vector', enabled: (s) => s.vector.multiple }));
    }
    r.add(a('vector.makeClip', t('vector.makeClip'), { kind: 'vector', op: 'makeClip' }, { icon: 'clipMask', scope: 'vector', shortcut: 'Mod+7', enabled: (s) => s.vector.multiple }));
    r.add(a('vector.releaseClip', t('vector.releaseClip'), { kind: 'vector', op: 'releaseClip' }, { scope: 'vector', shortcut: 'Alt+Mod+7', enabled: (s) => s.vector.clipped }));
    r.add(a('vector.makeMask', t('vector.makeMask'), { kind: 'vector', op: 'makeMask' }, { scope: 'vector', enabled: (s) => s.vector.multiple }));
    r.add(a('vector.releaseMask', t('vector.releaseMask'), { kind: 'vector', op: 'releaseMask' }, { scope: 'vector', enabled: (s) => s.vector.masked }));
    r.add(a('vector.newLayer', t('vector.newLayer'), { kind: 'vector', op: 'newLayer' }, { icon: 'newLayer', scope: 'vector' }));
    r.add(a('vector.newGroup', t('vector.newGroup'), { kind: 'vector', op: 'newGroup' }, { icon: 'newGroup', scope: 'vector' }));
    r.add(a('vector.canvasSize', t('vector.canvasSize'), { kind: 'vector', op: 'canvasSize' }, { scope: 'vector', shortcut: 'Alt+Mod+P' }));
    r.add(a('vector.guideV', t('vector.guideV'), { kind: 'vector', op: 'guideV' }, { scope: 'vector' }));
    r.add(a('vector.guideH', t('vector.guideH'), { kind: 'vector', op: 'guideH' }, { scope: 'vector' }));
    // Drawing settings run directly (they are not actions the format gates), so they are shown where there is a drawing to edit.
    const forVectors = (s: ChromeState): boolean => FORMATS[s.kind].vectorTools;
    r.add({ id: 'vector.showGuides', label: t('vector.showGuides'), run: () => setShowGuides(!showGuidesOn()), checked: showGuidesOn, scope: 'vector', visible: forVectors });
    r.add({ id: 'vector.lockGuides', label: t('vector.lockGuides'), run: () => setLockGuides(!lockGuidesOn()), checked: lockGuidesOn, scope: 'vector', visible: forVectors });
    r.add(a('vector.clearGuides', t('vector.clearGuides'), { kind: 'vector', op: 'clearGuides' }, { scope: 'vector' }));
    r.add(a('vector.layers', t('vector.layers'), { kind: 'vector', op: 'layers' }, { scope: 'vector', shortcut: 'F7', checked: (s) => s.vector.layers }));
    r.add({ id: 'vector.selectAfterPencil', label: t('vector.selectAfterPencil'), tooltip: t('dialogs.options.selectAfterPencil'), run: () => setSelectAfterPencil(!selectAfterPencilOn()), checked: selectAfterPencilOn, scope: 'vector', visible: forVectors });
    r.add(a('vector.snap', t('vector.snap'), { kind: 'vector', op: 'snap' }, { scope: 'vector', shortcut: 'Mod+U', checked: (s) => s.vector.snap }));
    r.add(a('vector.selectAll', t('vector.selectAll'), { kind: 'vector', op: 'selectAll' }, { scope: 'vector', shortcut: 'Mod+A' }));

    r.add({ id: 'image.fill', label: t('picture.draw.fill'), icon: 'fill', action: (s) => ({ kind: 'drawStyle', fill: !s.draw.fill }), checked: (s) => s.draw.fill });
    r.add({ id: 'image.noStroke', label: t('picture.draw.noStroke'), action: (s) => ({ kind: 'drawStyle', noStroke: !s.draw.noStroke }), checked: (s) => s.draw.noStroke });
    r.add({ id: 'image.contiguous', label: t('picture.draw.contiguous'), action: (s) => ({ kind: 'drawStyle', contiguous: !s.draw.contiguous }), checked: (s) => s.draw.contiguous });

    // Help
    r.add(
      { id: 'help.shortcuts', label: t('chrome.help.shortcuts'), icon: 'help', shortcut: 'F1', run: () => this.showShortcuts() },
      // The welcome document says what the app is and where its name comes from.
      { id: 'help.feedback', label: t('chrome.help.feedback'), run: () => this.sendFeedback() },
      a('help.about', t('chrome.help.about', { name: this.options.appName ?? 'Golem Docs' }), { kind: 'openSample', id: 'welcome' }),
      // The marketing site (public/home), a page of its own outside the app, unless this server names its own (site.ts).
      { id: 'help.website', label: t('chrome.help.website', { name: this.options.appName ?? 'Golem Docs' }), run: () => void openExternal(siteLink('website', '/home')).catch((e: Error) => showToast(e.message)) },
      // The website's download page, for someone using the app in a browser. Not in the desktop or iOS app
      // (already installed), nor on a server that names its own website (its installers aren't golemdocs.com's).
      { id: 'help.download', label: t('chrome.help.download'), run: () => void window.open('/home/download', '_blank', 'noopener'), visible: () => !isDesktopApp() && !site().links.website },
      // The built-in documents, or this server's own pages when it names them.
      { id: 'help.privacy', label: t('chrome.help.privacy'), run: () => this.openLegal('privacy', t('chrome.help.privacy')) },
      { id: 'help.terms', label: t('chrome.help.terms'), run: () => this.openLegal('terms', t('chrome.help.terms')) },
      a('help.changelog', t('chrome.help.changelog'), { kind: 'openSample', id: 'changelog' }),
      dialog('help.updates', t('update.menu'), 'updates', { visible: () => isDesktopApp() }),
    );
  }

  /** The privacy policy or terms: this server's page if it names one (site.ts), else the built-in document. */
  private openLegal(page: 'privacy' | 'terms', label: string): void {
    const link = site().links[page];
    if (link) void openExternal(link).catch((e: Error) => showToast(e.message));
    else this.registry.perform({ kind: 'openSample', id: page }, label);
  }

  /** Go Back (`-1`) or Go Forward (`1`): to the nearest document that way. */
  private goHistory(direction: -1 | 1): void {
    const step = this.options.host.history?.(direction)[0];
    if (step) this.options.host.goHistory?.(step.delta);
  }

  private openRecentItem(): MenuItem {
    const host = this.options.host;
    return sub(t('chrome.file.openRecent'), () => {
      const saved = host.saved?.() ?? [];
      if (!saved.length) return [{ type: 'item', label: t('chrome.none'), enabled: false, run: () => {} }];
      return saved.map((s) => ({ type: 'item', label: s.label, ...(s.unread && { hint: t('panels.dashboard.newBadge') }), run: () => this.registry.perform({ kind: 'openSaved', id: s.id }, s.label) }));
    });
  }

  private convertToItem(): MenuItem {
    // The same kinds, order and group headings as the format box.
    return sub(t('chrome.file.convertTo'), () => {
      const items: MenuItem[] = [];
      for (const { group, kinds } of convertGroups(this.state.kind)) {
        items.push({ type: 'heading', label: t(`menus.format.group.${group}`) });
        for (const kind of kinds) items.push(cmd(`file.convertTo.${kind}`));
      }
      return items;
    });
  }

  /** The open document's name at the top of the phone's menu: tapping it renames the document, when that can be done. */
  private drawerDocument(): DrawerDocument | null {
    const { documentName, kind, renamable } = this.state;
    if (!documentName) return null;
    return { name: displayDocumentName(documentName, kind), rename: renamable ? () => this.registry.execute('file.rename') : null };
  }

  /** The open document, in a list, if its menus offer this (Encrypt… or Decrypt…); empty otherwise. */
  private openEncryptable(change: 'encrypt' | 'decrypt'): import('../sync.ts').LibraryEntry[] {
    const entry = this.options.host.openEntry?.() ?? null;
    if (!entry || entry.locked) return [];
    const offered = documentItems(entry);
    const label = change === 'encrypt' ? t('encryption.encrypt') : t('encryption.decrypt');
    return offered.some((item) => item !== 'separator' && item.label === label) ? [entry] : [];
  }

  /**
   * The phone's menu: not the desktop menus behind a button but one list of what is used on a
   * phone, grouped under small headings, with the full menus last for everything else.
   */
  private mobileMenu(): DrawerEntry[] {
    const heading = (label: string): DrawerEntry => ({ type: 'heading', label });
    return [
      heading(t('chrome.menu.file')),
      cmd('file.new'),
      cmd('file.open'),
      this.openRecentItem(),
      cmd('file.today'),
      cmd('file.back'),
      cmd('file.forward'),
      cmd('file.openSelection'),
      cmd('file.close'),
      cmd('file.toggleRead'),
      cmd('file.import'),
      cmd('file.share'),
      this.convertToItem(),
      cmd('file.download'),
      cmd('file.livePdf'),
      cmd('file.downloadAll'),
      cmd('file.copyNoteLink'),
      cmd('file.print'),
      cmd('file.rename'),
      cmd('file.subscribe'),
      cmd('file.manageSubscription'),
      heading(t('chrome.menu.edit')),
      cmd('edit.find'),
      cmd('edit.replace'),
      cmd('edit.searchAll'),
      cmd('edit.copy'),
      cmd('edit.selectAll'),
      cmd('edit.pasteSpecial'),
      heading(t('chrome.menu.insert')),
      cmd('insert.image'),
      cmd('insert.drawing'),
      cmd('insert.table'),
      cmd('format.bullets'),
      cmd('format.numbering'),
      cmd('format.checklist'),
      cmd('insert.link'),
      cmd('insert.comment'),
      cmd('insert.footnote'),
      cmd('insert.pageBreak'),
      cmd('insert.horizontalRule'),
      heading(t('chrome.menu.view')),
      cmd('view.print'),
      cmd('view.flow'),
      cmd('view.grid'),
      cmd('view.markdownSource'),
      cmd('view.html.page'),
      cmd('view.html.document'),
      cmd('view.html.source'),
      cmd('view.formattingMarks'),
      cmd('view.outline'),
      cmd('view.focusMode'),
      cmd('view.pageWidth'),
      cmd('view.darkMode'),
      cmd('view.darkPages'),
      cmd('view.fullScreen'),
      heading(t('chrome.menu.tools')),
      cmd('tools.spelling'),
      cmd('tools.thesaurus'),
      cmd('tools.wordCount'),
      cmd('tools.trackChanges'),
      cmd('tools.autoFormat'),
      cmd('tools.runScript'),
      cmd('tools.scripts'),
      cmd('file.pageSetup'),
      cmd('file.properties'),
      cmd('file.versionHistory'),
      cmd('file.trash'),
      cmd('file.vault'),
      cmd('tools.options'),
      cmd('tools.screenReader'),
      heading(t('chrome.menu.help')),
      cmd('help.shortcuts'),
      cmd('help.feedback'),
      cmd('help.about'),
      { type: 'separator' },
      sub(t('menus.drawer.all'), () => this.menus().map((menu) => sub(menu.label, menu.items))),
    ];
  }

  // --- Menus -------------------------------------------------------------------------------

  private menus(): TopMenu[] {
    const isAdmin = () => this.options.isAdmin?.() ?? false;
    const host = this.options.host;
    const r = this.registry;
    const canType = () => r.availableFor({ kind: 'insertText', text: '' });
    const inSheet = () => !!FORMATS[this.state.kind].sheetEditor;
    const insertText = (text: string, label: string, hint?: string): MenuItem => ({
      type: 'item',
      label,
      hint,
      enabled: r.allows({ kind: 'insertText', text }),
      available: () => r.availableFor({ kind: 'insertText', text }),
      run: () => r.perform({ kind: 'insertText', text }, t('chrome.perform.insert')),
    });

    return [
      {
        label: t('chrome.menu.file'),
        items: [
          cmd('file.new'),
          cmd('file.newFolder'),
          cmd('file.newRecording'),
          cmd('file.newChat'),
          cmd('file.newProject'),
          sep,
          cmd('file.open'),
          this.openRecentItem(),
          cmd('file.today'),
          cmd('file.back'),
          cmd('file.forward'),
          cmd('file.openSelection'),
          cmd('file.close'),
          cmd('file.toggleRead'),
          sep,
          cmd('file.import'),
          cmd('file.importFolder'),
          sub(t('chrome.sub.encryption'), [cmd('file.encryptDocument'), cmd('file.decryptDocument'), sep, cmd('file.unlockEncrypted'), cmd('file.lockEncrypted')]),
          sep,
          cmd('file.share'),
          this.convertToItem(),
          cmd('file.download'),
          cmd('file.livePdf'),
          cmd('file.downloadAll'),
          sep,
          // The desktop app's own: where the document is as a file.
          cmd('file.copyNoteLink'),
          cmd('file.showInVault'),
          sep,
          cmd('file.pageSetup'),
          cmd('file.printPreview'),
          cmd('file.print'),
          sep,
          cmd('file.rename'),
          cmd('file.properties'),
          cmd('file.versionHistory'),
          sep,
          cmd('file.trash'),
          cmd('file.vault'),
          sep,
          cmd('file.subscribe'),
          cmd('file.manageSubscription'),
          cmd('file.clearLocalData'),
        ],
      },
      {
        label: t('chrome.menu.edit'),
        items: [
          cmd('edit.undo'),
          cmd('edit.redo'),
          sep,
          cmd('edit.cut'),
          cmd('edit.copy'),
          cmd('edit.paste'),
          cmd('edit.pasteSpecial'),
          cmd('edit.selectAll'),
          sep,
          cmd('edit.copyLiveLink'),
          cmd('edit.copyMomentLink'),
          sep,
          cmd('edit.find'),
          cmd('edit.replace'),
          cmd('edit.searchAll'),
          sep,
          cmd('edit.goTo'),
          sub(t('chrome.sub.headingsTables'), [cmd('edit.nextHeading'), cmd('edit.previousHeading'), sep, cmd('edit.nextTable'), cmd('edit.previousTable')]),
        ],
      },
      {
        label: t('chrome.menu.view'),
        items: [
          cmd('view.print'),
          cmd('view.flow'),
          cmd('view.grid'),
          cmd('slides.sorter'),
          cmd('slides.editMaster'),
          cmd('view.markdownSource'),
          sub(
            t('chrome.view.flowOptions'),
            [...LINE_LENGTHS.map((length) => cmd(`view.lineLength.${length}`)), sep, cmd('view.flowPageBreaks'), cmd('view.focusMode'), cmd('view.typewriter'), sep, ...TYPEWRITER_POSITIONS.map((at) => cmd(`view.typewriterAt.${at}`)), cmd('view.typewriterCaret')],
            undefined,
            () => r.isAvailable(r.get('view.flow')),
          ),
          sub(t('modes.menu'), () => [...modes().map((mode) => cmd(`view.mode.${mode.id}`)), cmd('view.modes.none'), sep, cmd('view.modes.new'), cmd('view.modes.edit')]),
          sep,
          cmd('view.html.page'),
          cmd('view.html.document'),
          cmd('view.html.source'),
          sep,
          sub(t('chrome.view.toolbars'), [cmd('view.toolbars'), sep, cmd('view.toolbar.standard'), cmd('view.toolbar.formatting'), sep, cmd('view.toolbarsOneRow'), cmd('view.customizeToolbars')]),
          sub(t('chrome.view.colorScheme'), [...SCHEMES.map(({ id }) => cmd(`view.theme.${id}`)), sep, cmd('view.darkMode'), cmd('view.darkPages'), cmd('view.matchSystem')]),
          sep,
          // What shows around and on the pages: Status Bar stays here whatever else a kind hides.
          cmd('view.titleBar'),
          cmd('view.ruler'),
          cmd('view.collapsePages'),
          cmd('view.formattingMarks'),
          cmd('slides.notes'),
          cmd('view.footer'),
          sep,
          cmd('view.fillForm'),
          cmd('view.editForm'),
          sep,
          sub(
            t('chrome.view.zoom'),
            () => [
              ...zoomPresets().filter((p) => typeof p.to === 'number').map(
                (p): MenuItem => ({
                  type: 'item',
                  label: p.label,
                  checked: Math.abs(this.state.zoom - (p.to as number)) < 0.005,
                  run: () => r.perform({ kind: 'zoom', to: p.to }, t('chrome.perform.zoom')),
                }),
              ),
              sep,
              cmd('view.pageWidth'),
              cmd('view.wholePage'),
              cmd('view.allPages'),
              sep,
              cmd('view.zoomIn'),
              cmd('view.zoomOut'),
              cmd('view.zoom100'),
            ],
            'zoom',
          ),
          cmd('view.fullScreen'),
        ],
      },
      {
        label: t('chrome.menu.insert'),
        items: [
          // Spreadsheets: cells first, in the Sheet menu's order.
          sub(t('chrome.sub.rowsColumns'), [cmd('sheet.insertRowsAbove'), cmd('sheet.insertRowsBelow'), sep, cmd('sheet.insertColumnsLeft'), cmd('sheet.insertColumnsRight')]),
          cmd('sheet.addSheet'),
          sep,
          sub(t('chrome.insert.break'), [cmd('insert.pageBreak'), cmd('insert.columnBreak'), cmd('insert.lineBreak'), sep, cmd('insert.sectionNext'), cmd('insert.sectionContinuous')], 'pageBreak'),
          cmd('insert.pageNumbers'),
          // Built when opened: left out where text can't be typed (a picture, a drawing, a PDF's own pages).
          sub(t('chrome.insert.dateTime'), () => dateTimeChoices(new Date(), getLocale()).map((text) => insertText(text, text)), undefined, canType),
          sub(t('chrome.insert.symbol'), () => symbols().map(([c, name]) => insertText(c, `${c}   ${name}`)), 'symbol', canType),
          sep,
          cmd('insert.comment'),
          cmd('insert.footnote'),
          sep,
          cmd('insert.image'),
          cmd('insert.drawing'),
          cmd('insert.textBox'),
          cmd('insert.table'),
          cmd('slides.textBox'),
          cmd('slides.shape'),
          cmd('slides.picture'),
          cmd('slides.table'),
          cmd('sheet.insertTable'),
          cmd('sheet.insertPivot'),
          cmd('sheet.insertPicture'),
          cmd('sheet.insertShape'),
          cmd('sheet.insertTextBox'),
          sub(t('sheet.chart'), [cmd('sheet.chartColumn'), cmd('sheet.chartBar'), cmd('sheet.chartLine'), cmd('sheet.chartArea'), cmd('sheet.chartPie'), cmd('sheet.chartDoughnut'), cmd('sheet.chartScatter')]),
          sub(t('sheet.sparklines'), [cmd('sheet.sparklineLine'), cmd('sheet.sparklineColumn'), cmd('sheet.sparklineWinLoss'), sep, cmd('sheet.clearSparklines')]),
          sep,
          cmd('sheet.insertFunction'),
          cmd('sheet.newNote'),
          cmd('sheet.insertPageBreak'),
          sep,
          cmd('insert.horizontalRule'),
          cmd('insert.codeBlock'),
          sub(t('chrome.sub.list'), [cmd('format.bullets'), cmd('format.numbering'), cmd('format.checklist')], 'bullets'),
          sep,
          cmd('insert.link'),
          cmd('insert.bookmark'),
          cmd('insert.liveBlock'),
          cmd('insert.math'),
        ],
      },
      {
        label: t('chrome.menu.format'),
        items: [
          // A spreadsheet's cells (these are hidden in other documents, and the document's are hidden in a spreadsheet).
          cmd('sheet.formatCells'),
          sub(
            t('sheet.numberFormat'),
            NUMBER_FORMAT_GROUPS.flatMap((group, i) => [...(i ? [sep] : []), ...group.map((op) => cmd(`sheet.${op}`))]),
          ),
          sub(t('sheet.borders'), [
            cmd('sheet.borderAll'),
            cmd('sheet.borderOutside'),
            cmd('sheet.borderThickOutside'),
            sep,
            cmd('sheet.borderTop'),
            cmd('sheet.borderBottom'),
            cmd('sheet.borderLeft'),
            cmd('sheet.borderRight'),
            cmd('sheet.borderDoubleBottom'),
            sep,
            cmd('sheet.borderNone'),
          ]),
          // Across and up and down in one submenu: the document's Align (across only) is left out in a spreadsheet.
          sub(t('sheet.sub.alignment'), [cmd('format.align.left'), cmd('format.align.center'), cmd('format.align.right'), sep, cmd('sheet.alignTop'), cmd('sheet.alignMiddle'), cmd('sheet.alignBottom'), sep, cmd('sheet.wrapText')], 'alignLeft', inSheet),
          sub(t('sheet.sub.merge'), [cmd('sheet.merge'), cmd('sheet.mergeCenter'), cmd('sheet.unmerge')]),
          sep,
          cmd('format.font'),
          cmd('format.paragraph'),
          cmd('format.bulletsAndNumbering'),
          cmd('format.borders'),
          cmd('format.columns'),
          cmd('format.tabs'),
          sep,
          sub(t('chrome.format.character'), [
            cmd('format.bold'),
            cmd('format.italic'),
            cmd('format.underline'),
            cmd('format.strikethrough'),
            cmd('format.highlight'),
            sep,
            cmd('format.superscript'),
            cmd('format.subscript'),
            cmd('format.code'),
            sep,
            cmd('format.growFont'),
            cmd('format.shrinkFont'),
          ]),
          sub(t('chrome.format.align'), [cmd('format.align.left'), cmd('format.align.center'), cmd('format.align.right'), cmd('format.align.justify')], 'alignLeft', () => !inSheet()),
          sub(t('chrome.format.lineSpacing'), [1, 1.15, 1.5, 2, 2.5, 3].map((n) => cmd(`format.spacing.${n}`)), 'lineSpacing'),
          sub(t('chrome.format.changeCase'), ['sentence', 'lower', 'upper', 'title', 'toggle'].map((c) => cmd(`format.case.${c}`))),
          sep,
          cmd('format.styles'),
          cmd('format.altText'),
          cmd('format.painter'),
          cmd('format.clear'),
        ],
      },
      {
        label: t('chrome.menu.tools'),
        items: [cmd('tools.spelling'), cmd('tools.thesaurus'), cmd('tools.wordCount'), sep, cmd('tools.trackChanges'), cmd('tools.autoFormat'), sep, cmd('tools.runScript'), cmd('tools.scripts'), cmd('tools.commandPalette'), sep, sub(t('chrome.tools.language'), languageItems), cmd('tools.screenReader'), sep, cmd('view.customizeToolbars'), cmd('tools.options')],
      },
      {
        label: t('chrome.menu.table'),
        items: [
          cmd('insert.table'),
          sub(t('chrome.table.insert'), [cmd('table.insertRowAbove'), cmd('table.insertRowBelow'), cmd('table.insertColumnLeft'), cmd('table.insertColumnRight')]),
          sub(t('chrome.table.delete'), [cmd('table.deleteTable'), cmd('table.deleteRows'), cmd('table.deleteColumns')]),
          sep,
          cmd('table.mergeCells'),
          cmd('table.splitCells'),
          sep,
          cmd('table.selectTable'),
          cmd('table.properties'),
        ],
      },
      {
        label: t('sheet.menu'),
        // Long runs of one kind go in submenus, so the menu fits a laptop's screen.
        items: [
          sub(t('sheet.sub.insert'), [cmd('sheet.insertRowsAbove'), cmd('sheet.insertRowsBelow'), cmd('sheet.insertColumnsLeft'), cmd('sheet.insertColumnsRight')]),
          sub(t('sheet.sub.delete'), [cmd('sheet.deleteRows'), cmd('sheet.deleteColumns')]),
          sub(t('sheet.sub.clear'), [cmd('sheet.clearContents'), cmd('sheet.clearFormats'), cmd('sheet.clearAll')]),
          sub(t('sheet.pasteSpecial'), [cmd('sheet.pasteValues'), cmd('sheet.pasteFormulas'), cmd('sheet.pasteFormats'), cmd('sheet.pasteTranspose')]),
          sep,
          sub(t('sheet.sub.hideUnhide'), [cmd('sheet.hideRows'), cmd('sheet.unhideRows'), cmd('sheet.hideColumns'), cmd('sheet.unhideColumns')]),
          sub(t('sheet.sub.freeze'), [cmd('sheet.freezePanes'), cmd('sheet.freezeTopRow'), cmd('sheet.freezeFirstColumn'), cmd('sheet.unfreezePanes')]),
          sub(t('sheet.group'), [cmd('sheet.groupRows'), cmd('sheet.ungroupRows'), cmd('sheet.groupColumns'), cmd('sheet.ungroupColumns')]),
          sep,
          cmd('sheet.sortAscending'),
          cmd('sheet.sortDescending'),
          cmd('sheet.filter'),
          sub(t('sheet.pivot'), [cmd('sheet.pivotFields'), cmd('sheet.refreshPivots')]),
          sub(t('sheet.whatIf'), [cmd('sheet.scenarioManager'), cmd('sheet.goalSeek'), cmd('sheet.dataTable'), cmd('sheet.solver')]),
          sep,
          cmd('sheet.newNote'),
          cmd('sheet.deleteNote'),
          sub(t('sheet.protection'), [cmd('sheet.protectSheet'), cmd('sheet.unprotectSheet'), cmd('sheet.lockCells'), cmd('sheet.unlockCells')]),
          sub(t('sheet.printArea'), [cmd('sheet.setPrintArea'), cmd('sheet.clearPrintArea')]),
          sub(t('sheet.pageBreaks'), [cmd('sheet.insertPageBreak'), cmd('sheet.removePageBreak'), cmd('sheet.resetPageBreaks')]),
          sep,
          cmd('sheet.addSheet'),
          cmd('sheet.renameSheet'),
          cmd('sheet.deleteSheet'),
          cmd('sheet.nextSheet'),
          cmd('sheet.previousSheet'),
        ],
      },
      {
        label: t('media.menu'),
        items: [cmd('media.playPause'), cmd('media.back'), cmd('media.forward'), cmd('media.start'), sep, cmd('media.mute'), cmd('media.slower'), cmd('media.faster'), cmd('media.normalSpeed'), sep, cmd('media.captions'), cmd('media.fullScreen')],
      },
      {
        label: t('media.audio.menu'),
        items: [
          cmd('audio.edit'),
          cmd('audio.save'),
          cmd('audio.record'),
          sep,
          cmd('audio.delete'),
          cmd('audio.trim'),
          cmd('audio.silence'),
          cmd('audio.label'),
          sub(t('media.audio.generate'), [cmd('audio.generateSilence'), cmd('audio.generateTone')]),
          sub(t('media.audio.effects'), [
            cmd('audio.gain'),
            cmd('audio.normalize'),
            cmd('audio.fadeIn'),
            cmd('audio.fadeOut'),
            cmd('audio.reverse'),
            sep,
            cmd('audio.speed'),
            cmd('audio.equalizer'),
            cmd('audio.compressor'),
            sep,
            cmd('audio.noiseSample'),
            cmd('audio.noise'),
          ]),
          sep,
          cmd('audio.zoomIn'),
          cmd('audio.zoomOut'),
          cmd('audio.zoomSelection'),
          cmd('audio.zoomAll'),
          cmd('audio.spectrogram'),
        ],
      },
      {
        label: t('slides.menu'),
        items: [
          cmd('slides.newSlide'),
          cmd('slides.duplicateSlide'),
          cmd('slides.deleteSlide'),
          cmd('slides.hideSlide'),
          sep,
          cmd('slides.moveSlideUp'),
          cmd('slides.moveSlideDown'),
          cmd('slides.layout'),
          cmd('slides.resetSlide'),
          sep,
          cmd('slides.background'),
          cmd('slides.theme'),
          cmd('slides.editMaster'),
          sep,
          cmd('slides.duplicateShape'),
          cmd('slides.deleteShape'),
          sub(t('slides.arrange'), [cmd('slides.bringToFront'), cmd('slides.bringForward'), cmd('slides.sendBackward'), cmd('slides.sendToBack')]),
          sep,
          cmd('slides.presentStart'),
          cmd('slides.presentCurrent'),
        ],
      },
      {
        label: t('picture.menu'),
        // Parallel to the Drawing menu: the tools, then the picture itself, its layers, what is selected.
        items: [
          sub(t('chrome.sub.tools'), [
            cmd('image.move'),
            sep,
            cmd('image.pen'),
            cmd('image.marker'),
            cmd('image.smudge'),
            cmd('image.mixer'),
            cmd('image.blurBrush'),
            cmd('image.sharpenBrush'),
            cmd('image.dodge'),
            cmd('image.burn'),
            cmd('image.eraser'),
            sep,
            cmd('image.line'),
            cmd('image.arrow'),
            cmd('image.rectangle'),
            cmd('image.ellipse'),
            cmd('image.shape'),
            cmd('image.fill'),
            cmd('image.noStroke'),
            sep,
            cmd('image.text'),
            cmd('image.bubble'),
            cmd('image.step'),
            sep,
            cmd('image.pixelate'),
            cmd('image.eyedropper'),
            cmd('image.bucket'),
            cmd('image.contiguous'),
          ]),
          sep,
          cmd('image.crop'),
          cmd('image.resize'),
          cmd('image.canvasSize'),
          cmd('image.background'),
          sub(t('chrome.sub.rotateFlip'), [cmd('image.rotateLeft'), cmd('image.rotateRight'), cmd('image.rotate180'), sep, cmd('image.flipHorizontal'), cmd('image.flipVertical')]),
          sub(t('chrome.sub.adjustments'), [
            cmd('image.adjust'),
            sep,
            cmd('image.autoLevels'),
            cmd('image.grayscale'),
            cmd('image.sepia'),
            cmd('image.invert'),
            sep,
            cmd('image.blur'),
            cmd('image.sharpen'),
          ]),
          sep,
          cmd('image.layers'),
          cmd('image.newLayer'),
          cmd('image.frames'),
          sub(t('picture.frames.animation'), [
            cmd('image.playFrames'),
            cmd('image.duplicateFrame'),
            cmd('image.frameTiming'),
            sep,
            cmd('image.frameEarlier'),
            cmd('image.frameLater'),
            cmd('image.deleteFrame'),
          ]),
          sep,
          cmd('image.group'),
          cmd('image.ungroup'),
          cmd('image.duplicate'),
          cmd('image.delete'),
          sub(t('slides.arrange'), [cmd('image.front'), cmd('image.forward'), cmd('image.backward'), cmd('image.back')]),
          sep,
          cmd('image.selectAll'),
          cmd('image.deselect'),
        ],
      },
      {
        label: t('vector.menu'),
        items: [
          sub(t('chrome.sub.tools'), [
            cmd('vector.select'),
            cmd('vector.nudge'),
            sep,
            cmd('vector.rect'),
            cmd('vector.ellipse'),
            cmd('vector.shape'),
            cmd('vector.line'),
            sep,
            cmd('vector.pen'),
            cmd('vector.pencil'),
            cmd('vector.selectAfterPencil'),
            sep,
            cmd('vector.text'),
            cmd('vector.canvas'),
          ]),
          sep,
          cmd('vector.canvasSize'),
          sub(t('dialogs.options.guides'), [cmd('vector.guideV'), cmd('vector.guideH'), cmd('vector.clearGuides'), sep, cmd('vector.showGuides'), cmd('vector.lockGuides')]),
          cmd('vector.snap'),
          sep,
          cmd('vector.layers'),
          cmd('vector.newLayer'),
          cmd('vector.newGroup'),
          sep,
          cmd('vector.selectAll'),
          cmd('vector.group'),
          cmd('vector.ungroup'),
          cmd('vector.duplicate'),
          cmd('vector.delete'),
          sub(t('slides.arrange'), [cmd('vector.front'), cmd('vector.forward'), cmd('vector.backward'), cmd('vector.back')]),
          sep,
          sub(t('chrome.sub.combineShapes'), [cmd('vector.unite'), cmd('vector.intersect'), cmd('vector.subtract'), cmd('vector.exclude')]),
          sub(t('chrome.sub.masks'), [cmd('vector.makeClip'), cmd('vector.releaseClip'), sep, cmd('vector.makeMask'), cmd('vector.releaseMask')]),
        ],
      },
      {
        label: t('panes.menu.window'),
        role: 'window',
        items: windowMenu(this.options.panes ?? (() => null)),
      },
      {
        label: t('chrome.menu.help'),
        items: [
          cmd('help.shortcuts'),
          sub(t('chrome.file.openSample'), () => {
            const samples = host.samples?.() ?? [];
            if (!samples.length) return [{ type: 'item', label: t('chrome.none'), enabled: false, run: () => {} }];
            return samples.map((s) => ({ type: 'item', label: s.label, run: () => r.perform({ kind: 'openSample', id: s.id }, s.label) }));
          }),
          sep,
          cmd('help.changelog'),
          cmd('help.updates'),
          cmd('help.feedback'),
          sep,
          cmd('help.about'),
          cmd('help.website'),
          cmd('help.download'),
          cmd('help.privacy'),
          cmd('help.terms'),
        ],
      },
      {
        // For admins only: the whole menu is left out for everyone else (see MenuBar.refresh).
        label: t('chrome.menu.admin'),
        // Grouped: what people do and say, then what it costs and developer tools.
        items: [
          { type: 'item', label: t('chrome.admin.analytics'), run: () => this.showAnalytics(), available: isAdmin },
          { type: 'item', label: t('chrome.admin.feedback'), run: () => this.showFeedback(), available: isAdmin },
          sep,
          { type: 'item', label: t('chrome.admin.billing'), run: () => this.showBilling(), available: isAdmin },
          { type: 'item', label: t('chrome.admin.debug'), run: () => this.showDebug(), available: isAdmin },
        ],
      },
    ];
  }

  // --- Toolbars ----------------------------------------------------------------------------

  /** Toolbar controls other than command buttons, by id (see toolbarLayout.ts). */
  private defineControls(): void {
    const r = this.registry;
    const state = () => this.state;
    const focus = () => this.options.host.focusEditor();
    const profile = () => FORMATS[this.state.kind];
    const define = (id: string, label: string, category: string, icon: string, create: () => Control) => this.controls.set(id, { label, category, icon, create });
    /** A control the open format can't use is hidden, not just disabled. */
    const gated = (c: Control, available: () => boolean): Control => ({ ...c, available });

    define('control.zoom', t('chrome.control.zoomBox'), t('chrome.category.view'), 'zoom', () =>
      comboBox(
        {
          label: t('chrome.control.zoom'),
          width: 52,
          options: () => zoomPresets().map((p) => p.label),
          value: (s) => `${zoomPercent(s.zoom)}%`,
          enabled: () => true,
          commit: (text) => {
            const preset = zoomPresets().find((p) => p.label.toLowerCase() === text.toLowerCase());
            const percent = parseFloat(text);
            const to = preset?.to ?? (percent > 0 ? percent / 100 : NaN);
            if (typeof to === 'number' && !(to > 0)) return false;
            r.perform({ kind: 'zoom', to }, t('chrome.perform.zoom'));
            return true;
          },
        },
        state,
        focus,
      ),
    );

    define('control.style', t('chrome.control.styleBox'), t('chrome.category.format'), 'combo', () =>
      gated(
        comboBox(
          {
            label: t('chrome.control.style'),
            width: 96,
            options: () => [...profile().styles],
            value: (s) => s.format.style ?? '',
            enabled: () => profile().editable && profile().styles.length > 0 && r.allows({ kind: 'setStyle', style: profile().styles[0] }),
            optionStyle: (style) => styleOptionCss(style),
            commit: (text) => {
              const style = profile().styles.find((s) => s.toLowerCase() === text.toLowerCase());
              if (!style) {
                this.options.host.notify(t('chrome.control.noStyle', { name: text }));
                return false;
              }
              r.perform({ kind: 'setStyle', style }, t('chrome.perform.style'));
              return true;
            },
          },
          state,
          focus,
        ),
        () => profile().styles.length > 0,
      ),
    );

    define('control.font', t('chrome.control.fontBox'), t('chrome.category.format'), 'combo', () =>
      gated(
        comboBox(
          {
            label: t('chrome.control.font'),
            width: 128,
            options: () => [...this.recentFonts, ...this.fonts],
            headerCount: () => this.recentFonts.length,
            value: (s) => s.format.font ?? '',
            enabled: () => r.allows({ kind: 'setFont', family: 'Calibri' }),
            optionStyle: (font) => `font-family:${JSON.stringify(font)},system-ui;font-size:13px`,
            commit: (text) => {
              const known = this.fonts.find((f) => f.toLowerCase() === text.toLowerCase());
              const family = known ?? text;
              this.recentFonts = [family, ...this.recentFonts.filter((f) => f !== family)].slice(0, 3);
              r.perform({ kind: 'setFont', family }, t('chrome.perform.font'));
              // A font that isn't here is kept, as Word keeps it (another app may have it), but it is said that it is shown in another.
              if (!known && this.fonts.length) this.options.host.notify(t('chrome.control.fontSubstituted', { font: family }));
              return true;
            },
          },
          state,
          focus,
        ),
        () => profile().fonts,
      ),
    );

    define('control.size', t('chrome.control.sizeBox'), t('chrome.category.format'), 'combo', () =>
      gated(
        comboBox(
          {
            label: t('chrome.control.size'),
            width: 30,
            options: () => FONT_SIZES.map(String),
            value: (s) => (s.format.size ? String(s.format.size) : ''),
            enabled: () => r.allows({ kind: 'setFontSize', points: 11 }),
            commit: (text) => {
              const points = Math.round(parseFloat(text) * 2) / 2;
              if (!(points >= 1 && points <= 1638)) {
                this.options.host.notify(t('chrome.control.badSize'));
                return false;
              }
              r.perform({ kind: 'setFontSize', points }, t('chrome.perform.fontSize'));
              return true;
            },
          },
          state,
          focus,
        ),
        () => profile().fontSizes,
      ),
    );

    define('control.highlight', t('chrome.control.highlight'), t('chrome.category.format'), 'highlight', () =>
      gated(
        colorButton({ label: t('chrome.control.highlight'), icon: 'highlight', noneLabel: t('chrome.control.noHighlight'), initial: '#FFFF00', palette: 'highlight', active: (s) => !!s.format.highlight, picked: (color) => color && (this.highlightColor = color), command: 'format.highlight', action: (color) => ({ kind: 'setHighlight', color }) }, r),
        () => profile().highlight,
      ),
    );
    define('control.fontColor', t('chrome.control.fontColor'), t('chrome.category.format'), 'fontColor', () =>
      gated(
        colorButton({ label: t('chrome.control.fontColor'), icon: 'fontColor', noneLabel: t('chrome.control.automaticColor'), initial: '#FF0000', palette: 'full', documentColors: (state) => state.format.documentColors ?? [], action: (color) => ({ kind: 'setColor', color }) }, r),
        () => profile().colors,
      ),
    );
    define('control.drawColor', t('picture.draw.color'), t('picture.menu').replace('&', ''), 'drawColor', () =>
      gated(
        colorButton({ label: t('picture.draw.color'), icon: 'drawColor', noneLabel: t('picture.draw.black'), initial: '#E5322D', palette: 'full', action: (color) => ({ kind: 'drawStyle', color: color ?? '#000000' }) }, r),
        () => profile().imageTools,
      ),
    );
    define('control.vectorFill', t('vector.fill'), t('vector.toolbar'), 'fill', () =>
      gated(
        colorButton({ label: t('vector.fill'), icon: 'vectorFill', documentColors: (state) => state.vector.documentColors, shown: (state) => ({ color: state.vector.fill, gradient: state.vector.gradient ? [state.vector.gradient.stops[0].color, state.vector.gradient.stops[state.vector.gradient.stops.length - 1].color] : undefined }), noneLabel: t('vector.noFill'), initial: '#5B8DEF', palette: 'full', emptyNone: true, header: (_state, palette) => this.fillHeader(palette), keepOpen: (state) => state.vector.gradient !== null, action: (color) => ({ kind: 'vectorStyle', fill: color }) }, r),
        () => profile().vectorTools,
      ),
    );
    define('control.vectorStroke', t('vector.stroke'), t('vector.toolbar'), 'drawColor', () =>
      gated(
        colorButton({ label: t('vector.stroke'), icon: 'vectorStroke', documentColors: (state) => state.vector.documentColors, shown: (state) => ({ color: state.vector.stroke }), noneLabel: t('vector.noStroke'), initial: '#2E3148', palette: 'full', emptyNone: true, action: (color) => ({ kind: 'vectorStyle', stroke: color }) }, r),
        () => profile().vectorTools,
      ),
    );
    define('control.vectorFillType', t('vector.fillType'), t('vector.toolbar'), 'fill', () => gated(this.vectorFillTypeBox(), () => profile().vectorTools));
    define('control.vectorShape', t('vector.shapes'), t('vector.toolbar'), 'shapes', () => gated(this.vectorShapeBox(), () => profile().vectorTools));
    define('control.vectorStrokeStyle', t('vector.strokeStyle'), t('vector.toolbar'), 'line', () => gated(this.vectorStrokeStyleBox(), () => profile().vectorTools));
    define('control.vectorStrokeWidth', t('vector.strokeWidth'), t('vector.toolbar'), 'line', () => gated(this.vectorWidthBox(), () => profile().vectorTools));
    define('control.drawSize', t('picture.draw.size'), t('picture.menu').replace('&', ''), 'line', () => gated(this.drawSizeBox(), () => profile().imageTools));
    const draw = t('picture.draw.toolbar');
    define('control.drawFill', t('picture.draw.fillColor'), draw, 'fill', () =>
      gated(
        colorButton({
          label: t('picture.draw.fillColor'),
          icon: 'vectorFill',
          noneLabel: t('picture.draw.fillSame'),
          initial: '#5B8DEF',
          palette: 'full',
          shown: (state) => ({ color: state.draw.fillColor ?? state.draw.color, gradient: state.draw.fillType === 'solid' ? undefined : [state.draw.fillColor ?? state.draw.color, state.draw.gradientTo] }),
          header: (_state, palette) => this.drawFillHeader(palette),
          keepOpen: (state) => state.draw.fillType !== 'solid',
          // With a gradient, the palette colours whichever end is picked in the popup's header.
          action: (color) => (this.fillEnd === 'to' && this.state.draw.fillType !== 'solid' ? { kind: 'drawStyle', gradientTo: color ?? '#ffffff', fill: true } : { kind: 'drawStyle', fillColor: color, fill: true }),
        }, r),
        () => profile().imageTools,
      ),
    );
    define('control.drawOpacity', t('picture.draw.opacity'), draw, 'fill', () =>
      gated(
        this.drawSelect(t('picture.draw.opacity'), ['100', '75', '50', '25', '10'].map((v): [string, string] => [v, `${v}%`]), (s) => String(s.draw.opacity), (value) => ({ kind: 'drawStyle', opacity: Number(value) })),
        () => profile().imageTools,
      ),
    );
    define('control.drawDash', t('picture.draw.dash'), draw, 'line', () =>
      gated(this.strokeStyleList(t('picture.draw.dash'), (state) => state.draw.strokeStyle, (value) => ({ kind: 'drawStyle', strokeStyle: value })), () => profile().imageTools),
    );
    define('control.drawStrength', t('picture.draw.strength'), draw, 'smudge', () =>
      gated(
        this.drawSelect(t('picture.draw.strength'), ['10', '25', '50', '75', '100'].map((v): [string, string] => [v, `${v}%`]), (s) => String(s.draw.strength), (value) => ({ kind: 'drawStyle', strength: Number(value) })),
        () => profile().imageTools,
      ),
    );
    define('control.drawTolerance', t('picture.draw.tolerance'), draw, 'bucket', () =>
      gated(
        this.drawSelect(t('picture.draw.tolerance'), ['0', '10', '20', '35', '50', '75'].map((v): [string, string] => [v, `${t('picture.draw.toleranceShort')} ${v}%`]), (s) => String(s.draw.tolerance), (value) => ({ kind: 'drawStyle', tolerance: Number(value) })),
        () => profile().imageTools,
      ),
    );
    define('control.drawShape', t('vector.shapes'), draw, 'shapes', () => gated(this.drawShapeBox(), () => profile().imageTools));
  }

  /** Which end of a picture shape's gradient the Fill popup's palette colours. */
  private fillEnd: 'from' | 'to' = 'from';

  /**
   * The top of the picture's fill popup, like the vector editor's: Solid, Linear or Radial, and for a gradient a bar showing the two
   * colours with a marker at each end (click one to colour it from the palette under it), the angle of a linear one, and a button
   * that swaps the two colours.
   */
  private drawFillHeader(palette: PaletteControl): HTMLElement {
    const r = this.registry;
    const box = h('div', { class: 'wm-fill-gradient' });
    const change = (action: Extract<Action, { kind: 'drawStyle' }>) => r.perform(action, t('picture.draw.fillType'));
    const render = (): void => {
      const state = this.state.draw;
      box.replaceChildren();
      const types = segmented(
        t('picture.draw.fillType'),
        (['solid', 'linear', 'radial'] as const).map((type) => ({ value: type, text: t(`vector.fill.${type}`), title: t(`vector.fillType.${type}`), icon: h('span', { class: `wm-fill-sample wm-fill-sample-${type}`, attrs: { 'aria-hidden': 'true' } }) })),
        (type) => change({ kind: 'drawStyle', fillType: type, fill: true }),
      );
      types.set(state.fillType);
      types.el.classList.add('wm-fill-types');
      box.append(types.el);
      if (state.fillType === 'solid') {
        this.fillEnd = 'from';
        return;
      }
      const from = state.fillColor ?? state.color;
      palette.setColor(this.fillEnd === 'to' ? state.gradientTo : from);
      const bar = h('div', { class: 'wm-grad-bar' });
      bar.style.backgroundImage = state.fillType === 'linear' ? `linear-gradient(to right, ${from}, ${state.gradientTo})` : `radial-gradient(circle, ${from}, ${state.gradientTo})`;
      const track = h('div', { class: 'wm-grad-track', attrs: { 'aria-label': t('vector.gradientBar') } });
      (['from', 'to'] as const).forEach((end, index) => {
        const marker = h('button', { class: this.fillEnd === end ? 'wm-grad-stop current' : 'wm-grad-stop', attrs: { type: 'button', 'aria-label': t('vector.stopN', { n: index + 1 }), 'aria-pressed': String(this.fillEnd === end) } });
        marker.style.left = `${index * 100}%`;
        marker.style.setProperty('--stop', end === 'from' ? from : state.gradientTo);
        marker.addEventListener('click', () => {
          this.fillEnd = end;
          render();
        });
        track.append(marker);
      });
      const parts: (HTMLElement | string)[] = [];
      if (state.fillType === 'linear') {
        const angle = h('input', { class: 'wm-grad-position', attrs: { type: 'number', min: '0', max: '360', step: '15', 'aria-label': t('picture.paint.angle') } });
        angle.value = String(state.gradientAngle);
        angle.addEventListener('change', () => {
          const value = Number(angle.value);
          if (Number.isFinite(value)) change({ kind: 'drawStyle', gradientAngle: ((Math.round(value) % 360) + 360) % 360 });
        });
        parts.push(h('label', { class: 'wm-grad-label' }, t('picture.paint.angle'), angle, '°'));
      }
      const reverse = h('button', { class: 'wm-fill-action', text: t('vector.gradientReverse'), attrs: { type: 'button' } });
      reverse.addEventListener('click', () => change({ kind: 'drawStyle', fillColor: state.gradientTo, gradientTo: from }));
      parts.push(reverse);
      box.append(h('div', { class: 'wm-fill-stops' }, bar, track, h('div', { class: 'wm-grad-row' }, ...parts)), h('div', { class: 'wm-palette-label', text: t('vector.stopColor') }));
    };
    const shown = () => JSON.stringify([this.state.draw.fillType, this.state.draw.fillColor ?? this.state.draw.color, this.state.draw.gradientTo, this.state.draw.gradientAngle]);
    let drawn = shown();
    this.onFillChange = () => {
      if (!box.isConnected) return void (this.onFillChange = null);
      if (shown() === drawn) return;
      drawn = shown();
      render();
    };
    render();
    return box;
  }

  /**
   * The top of the fill popup: Solid, Linear or Radial, and for a gradient its editor: a bar showing
   * the colours with a marker for each stop (click a marker to pick it, drag it to move it, click the
   * bar to add one), the stop's position, and buttons to delete a stop or reverse the gradient. The
   * palette under it colours the picked stop.
   */
  private fillHeader(palette: PaletteControl): HTMLElement {
    const r = this.registry;
    const box = h('div', { class: 'wm-fill-gradient' });
    const gradient = (change: Extract<Action, { kind: 'vectorGradient' }>) => r.perform(change, t('vector.fillType'));
    // While a marker is dragged the header is not redrawn (that would take the marker from under the pointer).
    let dragging = false;
    const render = (): void => {
      const state = this.state.vector;
      box.replaceChildren();
      // Each kind of fill with a small sample of it: flat, fading across, fading out from the middle.
      const types = segmented(
        t('vector.fillType'),
        (['solid', 'linear', 'radial'] as const).map((type) => ({ value: type, text: t(`vector.fill.${type}`), title: t(`vector.fillType.${type}`), icon: h('span', { class: `wm-fill-sample wm-fill-sample-${type}`, attrs: { 'aria-hidden': 'true' } }) })),
        (type) => r.perform({ kind: 'vectorStyle', fillType: type }, t('vector.fillType')),
      );
      types.set(state.fillType);
      types.el.classList.add('wm-fill-types');
      box.append(types.el);
      const g = state.gradient;
      if (!g) return;
      palette.setColor(g.stops[g.stop].color);
      const css = (stops: readonly { offset: number; color: string }[]) => `linear-gradient(to right, ${stops.map((s) => `${s.color} ${s.offset * 100}%`).join(', ')})`;
      const bar = h('div', { class: 'wm-grad-bar' });
      bar.style.backgroundImage = css(g.stops);
      const track = h('div', { class: 'wm-grad-track', attrs: { 'aria-label': t('vector.gradientBar') } });
      const at = (e: PointerEvent): number => {
        const box = track.getBoundingClientRect();
        return Math.max(0, Math.min(1, (e.clientX - box.left) / (box.width || 1)));
      };
      g.stops.forEach((stop, index) => {
        const marker = h('button', { class: index === g.stop ? 'wm-grad-stop current' : 'wm-grad-stop', title: `${Math.round(stop.offset * 100)}%`, attrs: { type: 'button', 'aria-label': t('vector.stopN', { n: index + 1 }), 'aria-pressed': String(index === g.stop) } });
        marker.style.left = `${stop.offset * 100}%`;
        marker.style.setProperty('--stop', stop.color);
        const removable = g.stops.length > 2;
        marker.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          marker.setPointerCapture(e.pointerId);
          dragging = true;
          const start = e.clientX;
          let moved: number | null = null;
          const drag = (ev: PointerEvent) => {
            // A few pixels before it is a drag, so that a click is never a move.
            if (moved === null && Math.abs(ev.clientX - start) < 3) return;
            moved = at(ev);
            marker.style.left = `${moved * 100}%`;
            bar.style.backgroundImage = css(g.stops.map((s, i) => (i === index ? { ...s, offset: moved! } : s)).sort((a, b) => a.offset - b.offset));
          };
          const drop = () => {
            marker.removeEventListener('pointermove', drag);
            marker.removeEventListener('pointerup', drop);
            marker.removeEventListener('pointercancel', drop);
            dragging = false;
            // A drag is one change (one undo step); a click only picks the stop.
            if (moved !== null && Math.abs(moved - stop.offset) > 0.002) gradient({ kind: 'vectorGradient', op: 'move', index, offset: moved });
            else if (index !== g.stop) gradient({ kind: 'vectorGradient', op: 'select', index });
            else render();
          };
          marker.addEventListener('pointermove', drag);
          marker.addEventListener('pointerup', drop);
          marker.addEventListener('pointercancel', drop);
        });
        marker.addEventListener('keydown', (e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && removable) {
            e.preventDefault();
            gradient({ kind: 'vectorGradient', op: 'remove', index });
          }
        });
        track.append(marker);
      });
      // A click on the bar or on the empty part of the track adds a stop there.
      const add = (e: PointerEvent) => {
        if (e.target !== track && e.target !== bar) return;
        gradient({ kind: 'vectorGradient', op: 'add', offset: at(e) });
      };
      track.addEventListener('pointerdown', add);
      bar.addEventListener('pointerdown', add);
      bar.title = t('vector.gradientHint');
      const stopsBox = h('div', { class: 'wm-fill-stops' }, bar, track);

      const position = h('input', { class: 'wm-grad-position', attrs: { type: 'number', min: '0', max: '100', step: '1', 'aria-label': t('vector.stopPosition') } });
      position.value = String(Math.round(g.stops[g.stop].offset * 100));
      position.addEventListener('change', () => {
        const value = Number(position.value);
        if (Number.isFinite(value)) gradient({ kind: 'vectorGradient', op: 'move', index: g.stop, offset: value / 100 });
      });
      const remove = h('button', { class: 'wm-fill-action', text: t('vector.stopRemove'), attrs: { type: 'button' } });
      remove.disabled = g.stops.length <= 2;
      remove.addEventListener('click', () => {
        gradient({ kind: 'vectorGradient', op: 'remove', index: g.stop });
      });
      const reverse = h('button', { class: 'wm-fill-action', text: t('vector.gradientReverse'), attrs: { type: 'button' } });
      reverse.addEventListener('click', () => {
        gradient({ kind: 'vectorGradient', op: 'reverse' });
      });
      stopsBox.append(h('div', { class: 'wm-grad-row' }, h('label', { class: 'wm-grad-label' }, t('vector.stopPosition'), position, '%'), remove, reverse));
      box.append(stopsBox, h('div', { class: 'wm-palette-label', text: t('vector.stopColor') }));
    };
    // The state follows the change a frame later: the popup shows it as soon as the chrome does.
    // Only a change to the fill redraws it: a redraw for anything else (the save status, say) could land
    // between a button's press and release, which loses the click.
    const shown = () => JSON.stringify([this.state.vector.fillType, this.state.vector.gradient]);
    let drawn = shown();
    this.onFillChange = () => {
      if (!box.isConnected) return void (this.onFillChange = null);
      if (dragging || shown() === drawn) return;
      drawn = shown();
      render();
    };
    render();
    return box;
  }

  /** Solid colour, or a linear or radial gradient. */
  private vectorFillTypeBox(): Control {
    return dropdown(
      {
        label: t('vector.fillType'),
        groups: () => [{ values: ['solid', 'linear', 'radial'] }],
        current: (state) => state.vector.fillType,
        name: (value) => t(`vector.fillType.${value}` as MessageKey),
        sample: (value) => h('span', { class: `wm-fill-sample wm-fill-sample-${value}`, attrs: { 'aria-hidden': 'true' } }),
        action: (value) => ({ kind: 'vectorStyle', fillType: value as 'solid' | 'linear' | 'radial' }),
        width: 110,
      },
      this.registry,
    );
  }

  /** The list of ways a line can be drawn: dashes, then the brushes in groups, each drawn as a sample. */
  /** The Shapes tool as a split button: the picture picks the tool, drawing the shape last used; the arrow opens the list of shapes. */
  private vectorShapeBox(): Control {
    const r = this.registry;
    const label = t('vector.shapes');
    const main = h('button', { class: 'wm-tbutton wm-split-main', attrs: { type: 'button', tabindex: '-1', 'aria-label': label } });
    const caret = h('button', { class: 'wm-tbutton wm-split-arrow', title: label, attrs: { type: 'button', tabindex: '-1', 'aria-label': label, 'aria-haspopup': 'listbox' } });
    caret.innerHTML = ICONS.dropdown;
    const el = h('span', { class: 'wm-split' }, main, caret);
    let current: string = SHAPE_IDS[0];
    main.addEventListener('click', () => {
      r.perform({ kind: 'vector', op: 'shape' }, label);
      r.focusEditor();
    });
    caret.addEventListener('click', () => {
      if (popupOpenFor(el)) return closePopup();
      const list = shapeListBox(SHAPE_IDS, current, label, (id) => {
        closePopup();
        r.perform({ kind: 'vector', op: `shape:${id}` }, label);
        r.focusEditor();
      });
      openPopup(el, list);
    });
    return {
      el,
      refresh: (state) => {
        current = state.vector.shape;
        main.replaceChildren(shapePreview(current as (typeof SHAPE_IDS)[number]));
        main.title = `${label}: ${shapeName(current as (typeof SHAPE_IDS)[number])}`;
        main.setAttribute('aria-pressed', String(state.vector.tool === 'shape'));
        main.disabled = caret.disabled = !r.allows({ kind: 'vector', op: 'shape' });
      },
    };
  }

  private vectorStrokeStyleBox(): Control {
    return this.strokeStyleList(t('vector.strokeStyle'), (state) => state.vector.strokeStyle, (value) => ({ kind: 'vectorStyle', strokeStyle: value }));
  }

  /** The list of ways a line can be drawn, the same one for a drawing and for a picture: dashes, then the brushes in groups, each drawn as a sample. */
  private strokeStyleList(label: string, current: (state: ChromeState) => string, action: (value: string) => Action): Control {
    return dropdown(
      {
        label,
        groups: () => [
          { heading: t('vector.brushGroup.dashes'), values: DASHES.map((d) => `dash:${d.id}`) },
          ...BRUSH_GROUPS.map((g) => ({ heading: t(`vector.brushGroup.${g}`), values: BRUSH_PRESETS.filter((p) => p.group === g).map((p) => `brush:${p.id}`) })),
        ],
        current,
        name: (value) => (value.startsWith('dash:') ? t(`vector.dash.${value.slice(5)}` as MessageKey) : t(`vector.brush.${value.slice(6)}` as MessageKey)),
        sample: (value) => brushPreview(value),
        action,
      },
      this.registry,
    );
  }

  /** The outline width of the selected shapes: a list of widths, each drawn as a line (the same list as the stroke style's), and the shape's own when it is another. */
  private vectorWidthBox(): Control {
    const widths = [0.5, 1, 2, 4, 8, 16, 32];
    return dropdown(
      {
        label: t('vector.strokeWidth'),
        groups: (current) => [{ values: (widths.includes(Number(current)) ? widths : [...widths, Number(current)].sort((x, y) => x - y)).map(String) }],
        current: (state) => String(Math.round(state.vector.strokeWidth * 100) / 100),
        name: (value) => value,
        sample: (value) => lineSample(Number(value)),
        action: (value) => ({ kind: 'vectorStyle', strokeWidth: Number(value) }),
        width: 96,
      },
      this.registry,
    );
  }

  /** A drop-down list of choices for one of the Draw tools' settings: it shows the current one and sends the picked one. */
  private drawSelect(label: string, options: readonly (readonly [string, string])[], current: (state: ChromeState) => string, action: (value: string) => Action, sample?: (value: string) => Node | null): Control {
    const names = new Map(options);
    return dropdown({ label, groups: () => [{ values: options.map(([value]) => value) }], current, name: (value) => names.get(value) ?? value, action, width: 100, ...(sample && { sample }) }, this.registry);
  }

  /** The picture's Shapes tool as a split button, like the vector editor's: the picture picks the tool, the arrow opens the list of shapes. */
  private drawShapeBox(): Control {
    const r = this.registry;
    const label = t('vector.shapes');
    const main = h('button', { class: 'wm-tbutton wm-split-main', attrs: { type: 'button', tabindex: '-1', 'aria-label': label } });
    const caret = h('button', { class: 'wm-tbutton wm-split-arrow', title: label, attrs: { type: 'button', tabindex: '-1', 'aria-label': label, 'aria-haspopup': 'listbox' } });
    caret.innerHTML = ICONS.dropdown;
    const el = h('span', { class: 'wm-split' }, main, caret);
    let current: string = SHAPE_IDS[0];
    main.addEventListener('click', () => {
      r.perform({ kind: 'image', op: 'shape' }, label);
      r.focusEditor();
    });
    caret.addEventListener('click', () => {
      if (popupOpenFor(el)) return closePopup();
      const list = shapeListBox(SHAPE_IDS, current, label, (id) => {
        closePopup();
        r.perform({ kind: 'image', op: `shape:${id}` }, label);
        r.focusEditor();
      });
      openPopup(el, list);
    });
    return {
      el,
      refresh: (state) => {
        current = state.draw.shape;
        main.replaceChildren(shapePreview(current as (typeof SHAPE_IDS)[number]));
        main.title = `${label}: ${shapeName(current as (typeof SHAPE_IDS)[number])}`;
        main.setAttribute('aria-pressed', String(state.draw.tool === 'shape'));
        main.disabled = caret.disabled = !r.allows({ kind: 'image', op: 'shape' });
      },
    };
  }

  /** The line thickness to draw with: a small list of steps. */
  private drawSizeBox(): Control {
    const names = ['thin', 'medium', 'thick', 'huge'] as const;
    return dropdown(
      {
        label: t('picture.draw.size'),
        groups: () => [{ values: names.map((_, step) => String(step)) }],
        current: (state) => String(state.draw.size),
        name: (value) => t(`picture.draw.size.${names[Number(value)]}`),
        sample: (value) => lineSample([1.5, 3, 6, 10][Number(value)]),
        action: (value) => ({ kind: 'drawStyle', size: Number(value) }),
        width: 130,
      },
      this.registry,
    );
  }

  // --- Format selector ---------------------------------------------------------------------

  /**
   * The document's format, as its extension after its name (".docx ▾") that lists the formats to switch to (Action 'convert'), and the save
   * indicator: both say something about the open document, so they sit beside its name (DocumentTitle), not in the corner.
   */
  private buildDocumentMeta(): HTMLElement {
    const { host } = this.options;
    const chip = choiceButton(
      {
        label: t('chrome.formatBox.label'),
        groups: () => convertGroups(documentKind(this.state)).map(({ group, kinds }) => ({ heading: t(`menus.format.group.${group}`), values: kinds })),
        name: (kind) => FORMATS[kind as DocumentKind].label,
        // The open document's own extension when it is one of its kind's (a .wav is audio, whose first extension is .mp3).
        short: (kind) => (kind === documentKind(this.state) ? shownExtension(this.state.documentName ?? '', FORMATS[kind as DocumentKind].extensions, kind === 'page' ? '.html' : '.txt') : (FORMATS[kind as DocumentKind].extensions[0] ?? '').toLowerCase()) || `.${kind}`,
      },
      (value) => {
        const to = value as DocumentKind;
        if (to === documentKind(this.state)) return host.focusEditor();
        const action: Action = { kind: 'convert', to };
        if (!host.supports(action)) {
          host.notify(t('chrome.formatBox.unavailable', { format: FORMATS[to].label }));
          return host.focusEditor();
        }
        this.converting = true;
        this.formatChip.refresh(this.state);
        Promise.resolve(host.perform(action))
          .catch((e: unknown) => host.notify(t('chrome.formatBox.failed', { error: e instanceof Error ? e.message : String(e) })))
          .finally(() => {
            this.converting = false;
            this.formatChip.refresh(this.state);
            host.focusEditor();
          });
      },
    );
    chip.el.classList.add('wm-format-chip');
    chip.el.addEventListener('mousedown', (e) => e.preventDefault()); // keep the document's focus
    this.formatChip = {
      el: chip.el,
      refresh: (s) => {
        const kind = documentKind(s);
        chip.set(kind);
        chip.el.disabled = this.converting || s.nothingOpen;
        // With nothing open there is no format (nor save state) to show, wherever it is: beside the name, or in a pane's header.
        chip.el.hidden = s.nothingOpen;
        const tip = FORMATS[kind].editable ? t('chrome.formatBox.editableTip') : t('chrome.formatBox.readOnlyTip');
        chip.el.title = `${FORMATS[kind].label}\n${tip}`;
      },
    };
    this.syncButton = new SyncButton(host);
    return h('div', { class: 'wm-doctitle-meta' }, chip.el, this.syncButton.el);
  }

  /** The corner at the right of the menu bar: the command palette, and the account (or Sign in). */
  private buildCorner(): HTMLElement {
    this.accountButton = new AccountButton(this.options.host);
    this.palette = new CommandPalette(this.registry, (command) => this.commandInfo(command, command.plainLabel), () => this.options.host.documents?.() ?? []);
    return h('div', { class: 'wm-corner' }, this.palette.el, this.accountButton.el);
  }

  /**
   * File ▸ Rename: edits the name in the menu bar, or asks in a dialog when there is no room to show it there. A touch screen
   * always asks in the dialog: its field takes the focus during the tap, which is the only time iOS brings up the keyboard.
   */
  private renameDocument(): void {
    // After the menu has closed and handed the keyboard back to the document.
    if (this.docTitle.visible && !matchMedia('(hover: none)').matches) return void setTimeout(() => this.docTitle.focus(), 0);
    const input = h('input', { attrs: { type: 'text', maxlength: '120', 'aria-label': t('chrome.title.label') }, class: 'wm-rename-input' });
    const shown = displayDocumentName(this.state.documentName, this.state.kind);
    input.value = shown;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') input.closest('dialog')?.querySelector<HTMLElement>('.wm-dialog-buttons button:last-child')?.click();
    });
    void showConfirm(t('chrome.rename.title'), input, t('chrome.rename.action')).then((ok) => {
      // Left as it was, it is no new name: "docker-compose.prod" would be taken for one with an extension of its own.
      if (ok && input.value.trim() && input.value !== shown) this.options.host.renameDocument(input.value);
      this.options.host.focusEditor();
    });
    input.focus();
    input.select();
  }

  /** What Change Document Type lists: File › Convert To's commands, under its headings. */
  private typeChoices(): PaletteScope {
    return {
      label: stripMnemonic(t('chrome.file.changeType')),
      placeholder: t('chrome.changeType.search'),
      groups: convertGroups(documentKind(this.state)).map(({ group, kinds }) => ({ heading: t(`menus.format.group.${group}`), ids: kinds.map((k) => `file.convertTo.${k}`) })),
    };
  }

  /** Lists the formats (plus the current one if it isn't switchable) and shows the current one. */
  private syncFormatBox(): void {
    this.formatChip.refresh(this.state);
  }

  /**
   * Marks the body while the caret is down in the document (a click or tap put it there, and the document
   * still has focus), which shows the phone's typing bar. A command handing focus back doesn't count.
   */
  private trackTyping(): void {
    const input = document.getElementById('input');
    let timer = 0;
    const typing = (on: boolean) => document.body.classList.toggle('wm-typing', on);
    document.addEventListener('wm-caret', () => {
      clearTimeout(timer);
      typing(true);
    });
    document.addEventListener('wm-caret-off', () => typing(false));
    document.addEventListener('focusout', (e) => {
      if (e.target !== input) return;
      // Focus moves out and back in when a command hands it back to the document: not a flicker.
      timer = window.setTimeout(() => typing(document.activeElement === input && document.body.classList.contains('wm-typing')), 150);
    });
  }

  /**
   * View › Toolbars › Show on One Row (toolbarRow.ts): Standard and Formatting stay on one row, and the parts that don't
   * fit go behind a "…" at the end of the last of them that still shows something, Formatting's included. A format's own
   * toolbars keep their rows, and a phone has its own (Toolbar.fit).
   */
  private fitRow(force = false): void {
    const bars = this.toolbars.filter((bar) => ROW_TOOLBARS.includes(bar.name) && !bar.el.classList.contains('wm-mobile-only'));
    if (bars.some((bar) => bar.overflowOpen())) return;
    const on = toolbarsOneRow() && !narrow().matches;
    // A refresh runs on every caret move and every frame of a zoom: the row is only measured again when what it holds, or its
    // width, changed (the ResizeObserver forces it for anything else that moves).
    const key = `${on}|${this.toolbarsEl.hidden}|${bars.map((bar) => bar.rowKey()).join('|')}`;
    if (!force && key === this.rowKey) return;
    this.rowKey = key;
    for (const bar of bars) {
      bar.rowManaged = on;
      bar.restore();
    }
    const row = this.toolbarsEl;
    row.classList.toggle('wm-one-row', on);
    const shown = bars.filter((bar) => !bar.el.hidden);
    // Not displayed (an ancestor hidden, or not yet in the page): nothing can be measured; the ResizeObserver fits it once it shows.
    if (!on || row.hidden || !shown.length || !row.clientWidth) return;
    const style = getComputedStyle(row);
    const gap = parseFloat(style.columnGap) || 0;
    const rowLeft = row.getBoundingClientRect().left;
    const end = row.clientWidth - (parseFloat(style.paddingRight) || 0);
    // Where each part would end with the toolbars side by side on one line, whether or not Formatting has wrapped.
    const owners: { bar: Toolbar; index: number }[] = [];
    const parts: RowPart[] = [];
    let x = shown[0].el.getBoundingClientRect().left - rowLeft;
    for (const bar of shown) {
      const left = bar.el.getBoundingClientRect().left;
      bar.parts().forEach(({ el, separator }, index) => {
        owners.push({ bar, index });
        parts.push({ right: el.getClientRects().length ? x + el.getBoundingClientRect().right - left : null, separator });
      });
      x += bar.el.offsetWidth + gap;
    }
    if (x - gap <= end) return;
    const spill = (cut: number) => {
      const last = cut > 0 ? owners[cut - 1] : { bar: shown[0], index: -1 };
      const after = shown.slice(shown.indexOf(last.bar) + 1);
      last.bar.spill(last.index + 1, after.map((bar) => bar.parts().map((p) => p.el)));
      for (const bar of after) bar.setSpilled();
    };
    const fits = () => {
      const visible = shown.filter((bar) => !bar.el.hidden);
      const top = visible[0].el.offsetTop;
      return visible.every((bar) => bar.el.offsetTop === top) && visible[visible.length - 1].el.getBoundingClientRect().right - rowLeft <= end + 0.5;
    };
    // Room for the "…" button and the end of its toolbar; if that guess was short, one part less until it fits.
    let cut = rowCut(parts, end - MORE_ROOM);
    for (;;) {
      spill(cut);
      if (cut === 0 || fits()) return;
      for (const bar of shown) bar.restore();
      cut--;
      while (cut > 0 && (parts[cut - 1].separator || parts[cut - 1].right === null)) cut--;
    }
  }

  /** What the one-row fit last measured (fitRow). */
  private rowKey = '';

  /** (Re)creates the toolbars from the layout. */
  private buildToolbars(): void {
    const r = this.registry;
    const item = (id: string): ToolbarItem => {
      if (id === SEPARATOR) return tsep;
      const c = this.controls.get(id);
      if (c) return control(c.create);
      // Insert Table gets the drag-out size grid.
      if (id === 'insert.table') return control(() => ({ ...tableGridButton(r, id), available: () => r.isAvailable(r.get(id)) }));
      return btn(id);
    };
    for (const toolbar of this.toolbars) toolbar.dispose();
    this.toolbars.length = 0;
    this.toolbarsEl.replaceChildren();
    this.rowKey = ''; // new toolbars: the row is fitted afresh
    for (const t of this.layout) {
      const toolbar = new Toolbar(t.name, r, t.items.map(item));
      toolbar.setShown(t.visible && t.items.length > 0);
      this.toolbars.push(toolbar);
      this.toolbarsEl.append(toolbar.el);
      this.dragsWindow(toolbar.el);
    }
    // On a phone there are two rows instead. The top one is for the file; the Formatting toolbar's buttons
    // go to the typing bar above the keyboard, and every other button is behind the top row's "…".
    const used = new Set([...MOBILE_PRIMARY, ...MOBILE_KEYS]);
    const visible = this.layout.filter((t) => t.visible);
    const rest = (formatting: boolean) => visible.filter((t) => (t.name === 'Formatting') === formatting).flatMap((t) => [SEPARATOR, ...t.items.filter((id) => !used.has(id))]);
    const mobile = new Toolbar('Standard', r, [...MOBILE_PRIMARY, ...rest(false)].map(item));
    mobile.el.classList.add('wm-mobile-only');
    mobile.setShown(this.layout.some((t) => t.visible && t.items.length > 0));
    this.toolbars.push(mobile);
    this.toolbarsEl.append(mobile.el);
    const keys = new Toolbar('Formatting', r, [...MOBILE_KEYS, ...rest(true)].map(item));
    keys.el.classList.add('wm-mobile-only');
    keys.setShown(visible.some((t) => t.name === 'Formatting'));
    this.toolbars.push(keys);
    this.keysEl.replaceChildren(keys.el);
    // The document area changes size; the canvas's ResizeObserver takes it from there.
    this.syncToolbarsHidden();
    this.refresh();
  }

  private setLayout(layout: ToolbarLayout[]): void {
    closePopup();
    this.layout = layout;
    saveLayout(layout);
    this.buildToolbars();
  }

  private toggleToolbar(name: string): void {
    this.setLayout(this.layout.map((t) => (t.name === name ? { ...t, visible: !t.visible } : t)));
  }

  /** A command's category (its menu) and its label, given its own name for it, as lists of every command show it. */
  private commandInfo(command: Command, own: string): { label: string; category: string } {
    const categories: Record<string, string> = {
      file: t('chrome.category.file'),
      edit: t('chrome.category.edit'),
      view: t('chrome.category.view'),
      insert: t('chrome.category.insert'),
      format: t('chrome.category.format'),
      tools: t('chrome.category.tools'),
      table: t('chrome.category.table'),
      help: t('chrome.category.help'),
    };
    // Each prefix is a whole message with the command's own label as {label}.
    const prefixes: [string, string][] = [
      ['file.convertTo.', t('chrome.catalog.convertTo')],
      ['format.case.', t('chrome.catalog.changeCase')],
      ['format.spacing.', t('chrome.catalog.lineSpacing')],
      ['table.', t('chrome.catalog.table')],
      ['view.toolbar.', t('chrome.catalog.toolbar')],
    ];
    const category = categories[command.id.split('.')[0]] ?? t('chrome.category.other');
    const prefix = prefixes.find(([p]) => command.id.startsWith(p))?.[1];
    return { label: prefix ? format(prefix, { label: own }) : own, category };
  }

  /** Everything that can go on a toolbar, grouped by menu. */
  private catalog(): CatalogItem[] {
    const items: CatalogItem[] = [];
    const byCategory = new Map<string, CatalogItem[]>();
    for (const command of this.registry.all()) {
      if (command.id === 'view.customizeToolbars' || command.id === 'view.toolbars') continue;
      // Listed by name, as in the menus; what it does is its row's tip.
      const { label, category } = this.commandInfo(command, command.plainLabel);
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category)!.push({ id: command.id, label, ...(command.tooltip && { tip: command.tooltip }), category });
    }
    for (const [id, c] of this.controls) byCategory.get(c.category)?.unshift({ id, label: c.label, category: c.category });
    for (const list of byCategory.values()) items.push(...list);
    return items;
  }

  /** The fonts on offer, for dialogs. */
  fontNames(): readonly string[] {
    return this.fonts;
  }

  private customize(): void {
    this.menuBar.close(false);
    closePopup();
    // Opened from a dialog (Tools › Options › View): the keyboard goes back there, as the document is inert under it.
    const opener = document.activeElement instanceof HTMLElement && document.activeElement.closest('dialog[open]') ? document.activeElement : null;
    showCustomize({
      layout: () => this.layout,
      defaults: DEFAULT_LAYOUT,
      catalog: this.catalog(),
      icon: (id) => {
        const c = this.controls.get(id);
        return iconElement(c ? c.icon : this.registry.get(id).icon);
      },
      apply: (layout) => this.setLayout(layout),
      onClose: () => (opener?.isConnected && opener.closest('dialog[open]') ? opener.focus() : this.options.host.focusEditor()),
    });
  }

  private showDebug(): void {
    this.menuBar.close(false);
    closePopup();
    showDialog(t('chrome.debug.title'), debugSettings(), () => this.options.host.focusEditor());
  }

  private showBilling(): void {
    this.menuBar.close(false);
    closePopup();
    showDialog(t('chrome.billing.title'), billingPanel(), () => this.options.host.focusEditor());
  }

  private showAnalytics(): void {
    this.menuBar.close(false);
    closePopup();
    showDialog(t('chrome.analytics.title'), analyticsPanel(), () => this.options.host.focusEditor());
  }

  private showFeedback(): void {
    this.menuBar.close(false);
    closePopup();
    showDialog(t('chrome.feedback.title'), feedbackPanel(), () => this.options.host.focusEditor());
  }

  // --- Help ----------------------------------------------------------------------------------

  private sendFeedback(): void {
    this.menuBar.close(false);
    closePopup();
    void showFeedbackDialog().then((sent) => {
      if (sent) this.options.host.notify(t('chrome.feedback.thanks'));
      this.options.host.focusEditor();
    });
  }

  private showShortcuts(): void {
    const table = h('table', { class: 'wm-shortcuts' });
    const status = h('div', { class: 'wm-shortcuts-status', attrs: { role: 'status' } });
    const reset = h('button', { class: 'wm-button', text: t('chrome.shortcuts.default'), attrs: { type: 'button' } });
    const search = h('input', { class: 'wm-input wm-shortcuts-search', attrs: { type: 'search', placeholder: t('chrome.shortcuts.search'), 'aria-label': t('chrome.shortcuts.search') } });
    let recording: (() => void) | null = null;

    // Every command is listed, so any of them can be given a key: the document's under the menu they come from, then the
    // vector editor's and the picture tools' own.
    const sectionName = (command: Command, category: string) => (command.scope === 'picture' ? t('chrome.shortcuts.picture') : command.scope === 'vector' ? t('chrome.shortcuts.vector') : category);
    const entries = () => {
      const all = [...this.registry.all()].map((command) => {
        const { label, category } = this.commandInfo(command, command.plainLabel);
        return { id: command.id, label, category: sectionName(command, category), command };
      });
      const order = [...new Set(all.filter((e) => !e.command.scope).map((e) => e.category))];
      const rank = (e: (typeof all)[number]) => (e.command.scope === 'vector' ? order.length : e.command.scope === 'picture' ? order.length + 1 : order.indexOf(e.category));
      return all.map((e, i) => [rank(e), i, e] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    };

    const render = () => {
      recording = null;
      table.replaceChildren();
      const all = entries();
      const shown = new Set(filterEntries(all, search.value).map((e) => e.id));
      let section: string | null = null;
      for (const { command, label, category } of all) {
        if (!shown.has(command.id)) continue;
        const vector = command.scope !== undefined;
        if (category !== section) {
          section = category;
          table.append(h('tr', { class: 'wm-shortcuts-section' }, h('th', { text: category, attrs: { colspan: '2', scope: 'colgroup' } })));
          if (command.scope) {
            const picture = command.scope === 'picture';
            table.append(h('tr', {}, h('td', { class: 'wm-shortcuts-note', text: t(picture ? 'chrome.shortcuts.pictureHint' : 'chrome.shortcuts.vectorHint'), attrs: { colspan: '2' } })));
          }
        }
        const key = h('button', {
          class: 'wm-shortcut-key',
          attrs: { type: 'button', 'aria-label': t('chrome.shortcuts.change', { label }) },
        });
        const show = () => {
          key.classList.remove('recording');
          key.textContent = command.shortcutText || t('chrome.shortcuts.none');
          key.classList.toggle('none', !command.shortcutText);
          // Its name says the key it has now, which its label would otherwise hide.
          key.setAttribute('aria-label', t('a11y.withValue', { label: t('chrome.shortcuts.change', { label }), value: key.textContent }));
        };
        show();
        if (command.nativeShortcut) {
          // The browser handles these keys itself (clipboard), so they are shown but fixed.
          key.disabled = true;
        } else {
          const stop = () => {
            key.removeEventListener('keydown', onKey);
            key.removeEventListener('blur', stop);
            recording = null;
            show();
          };
          const onKey = (e: KeyboardEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Tab') return stop();
            const bare = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
            if (bare && e.key === 'Escape') return stop();
            let shortcut: Shortcut | null = null;
            if (bare && (e.key === 'Backspace' || e.key === 'Delete')) {
              status.textContent = '';
            } else {
              shortcut = shortcutFromEvent(e);
              if (!shortcut) return; // a modifier on its own: wait for the rest
              if (!isUsableShortcut(shortcut, vector)) {
                status.textContent = t(vector ? 'chrome.shortcuts.needKey' : 'chrome.shortcuts.needModifier');
                return;
              }
            }
            const taken = this.registry.setShortcut(command.id, shortcut);
            status.textContent = taken ? t('chrome.shortcuts.moved', { label: taken }) : '';
            this.refresh();
            const focused = command.id;
            render();
            table.querySelector<HTMLElement>(`[data-command="${focused}"]`)?.focus();
          };
          key.dataset.command = command.id;
          key.addEventListener('click', () => {
            recording?.();
            key.classList.add('recording');
            key.textContent = t('chrome.shortcuts.press');
            status.textContent = '';
            announce(t('chrome.shortcuts.press'));
            recording = stop;
            key.addEventListener('keydown', onKey);
            key.addEventListener('blur', stop);
          });
        }
        table.append(h('tr', {}, h('td', { text: label }), h('td', {}, key)));
      }
      if (!shown.size) table.append(h('tr', {}, h('td', { class: 'wm-shortcuts-note', text: t('chrome.shortcuts.noMatch'), attrs: { colspan: '2' } })));
    };
    render();
    search.addEventListener('input', render);
    reset.addEventListener('click', () => {
      this.registry.resetShortcuts();
      this.refresh();
      status.textContent = '';
      render();
    });

    const footer = h('div', { class: 'wm-shortcuts-footer' }, h('span', { class: 'wm-shortcuts-hint', text: t('chrome.shortcuts.hint') }), reset);
    showDialog(t('chrome.shortcuts.title'), h('div', {}, footer, search, status, h('div', { class: 'wm-scroll' }, table)), () => this.options.host.focusEditor());
  }
}

/** The picture tools' built-in keys, as in Photoshop (a tool is a bare key; Mod is ⌘ or Ctrl). */
const PICTURE_KEYS: Partial<Record<string, string>> = {
  move: 'V',
  pen: 'B',
  marker: 'Shift+B',
  eraser: 'E',
  line: 'L',
  arrow: 'Shift+L',
  rectangle: 'U',
  ellipse: 'Shift+U',
  shape: 'Alt+U',
  text: 'T',
  bubble: 'Shift+T',
  step: 'Shift+I',
  pixelate: 'X',
  smudge: 'R',
  blurBrush: 'Shift+R',
  sharpenBrush: 'Alt+R',
  mixer: 'Alt+B',
  dodge: 'O',
  burn: 'Shift+O',
  eyedropper: 'I',
  bucket: 'G',
  crop: 'C',
  resize: 'Alt+Mod+I',
  canvasSize: 'Alt+Mod+C',
  invert: 'Mod+I',
  layers: 'F7',
  newLayer: 'Shift+Mod+N',
  duplicate: 'Mod+J',
  group: 'Mod+G',
  ungroup: 'Shift+Mod+G',
  front: 'Shift+Mod+]',
  forward: 'Mod+]',
  backward: 'Mod+[',
  back: 'Shift+Mod+[',
  selectAll: 'Mod+A',
  deselect: 'Mod+D',
  sizeDown: '[',
  sizeUp: ']',
};

/** The vector editor's built-in keys, as in Illustrator (a tool is a bare key; Mod is ⌘ or Ctrl). */
const VECTOR_TOOL_KEYS: Partial<Record<ChromeState['vector']['tool'], string>> = { select: 'V', rect: 'M', ellipse: 'L', shape: 'S', line: '\\', pen: 'P', pencil: 'N', nudge: 'B', text: 'T', canvas: 'C' };
const VECTOR_KEYS: Partial<Record<string, string>> = {
  duplicate: 'Mod+D',
  group: 'Mod+G',
  ungroup: 'Shift+Mod+G',
  front: 'Shift+Mod+]',
  forward: 'Mod+]',
  backward: 'Mod+[',
  back: 'Shift+Mod+[',
};

/** A hint of each style's look in the style list. */
function styleOptionCss(style: string): string {
  const heading = /^Heading (\d)$/.exec(style);
  if (heading) return `font-weight:700;font-size:${Math.max(11, 17 - Number(heading[1]) * 1.5)}px`;
  switch (style) {
    case 'Title':
      return 'font-size:17px';
    case 'Subtitle':
      return 'font-style:italic;color:#555';
    case 'Quote':
    case 'Intense Quote':
      return 'font-style:italic';
    case 'Code':
      return 'font-family:ui-monospace,monospace';
  }
  return '';
}

export function mountChrome(parent: HTMLElement, options: ChromeOptions): Chrome {
  const chrome = new Chrome(options);
  parent.append(chrome.el);
  return chrome;
}
