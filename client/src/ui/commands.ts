// Commands: the named things menus, toolbars and shortcuts invoke. A command either sends an
// Action to the host or runs something inside the chrome (toggling a toolbar, a dialog). Menus
// and toolbars refer to commands by id, so a label, icon, shortcut or enabled rule is defined
// once and every place that shows the command agrees.

import type { Action, ChromeHost, ChromeState } from './actions.ts';
import { FORMATS, formatAllows, worksWithoutDocument } from './formats.ts';
import { formatShortcut, loadShortcutOverrides, parseShortcut, saveShortcutOverrides, shortcutSpec, sameShortcut, type Shortcut, type ShortcutOverrides, type ShortcutSpec } from './shortcuts.ts';
import { t } from '../i18n/index.ts';
import { stripMnemonic } from './dom.ts';

export interface CommandSpec {
  id: string;
  /** Menu label, with an optional &mnemonic. */
  label: string;
  /** The menu label for the current state (Mark as Read or Mark as Unread); `label` stays the name in lists of commands. */
  labelFor?: (state: ChromeState) => string;
  /** Toolbar tooltip, when it should differ from the label. */
  tooltip?: string;
  icon?: string;
  shortcut?: ShortcutSpec;
  /**
   * The shortcut is only shown: the browser's own handling does the work (clipboard keys, which
   * must reach the hidden textarea as real copy/cut/paste events).
   */
  nativeShortcut?: boolean;
  /**
   * 'vector' or 'picture': a key of the vector editor, or of the picture's Draw tools (Photoshop's keys). It only works while a drawing (a picture) is open (and then wins
   * over a document command with the same keys), may be a bare letter, and is listed in its own
   * section of the keyboard shortcuts.
   */
  scope?: 'vector' | 'picture';
  /** The action sent to the host. */
  action?: Action | ((state: ChromeState) => Action);
  /** Runs in the chrome instead of sending an action. */
  run?: () => void;
  /** Extra condition on top of format and host support. */
  enabled?: (state: ChromeState) => boolean;
  /** When false the command is left out of menus, toolbars and the palette (Subscribe once subscribed). */
  visible?: (state: ChromeState) => boolean;
  /** For a feature that can be switched off (AI): while this is false the command doesn't exist anywhere, its shortcut and the
   *  Keyboard Shortcuts and Customize Toolbars lists included. */
  feature?: () => boolean;
  /** Shows a check (checkbox items) / pressed state (toolbar toggles). */
  checked?: (state: ChromeState) => boolean;
  /** Checked items in a group are drawn as radio bullets. */
  radio?: boolean;
  /** What it opens takes the keyboard for itself, so it is not handed back to the document afterwards (the command palette). */
  takesKeyboard?: boolean;
}

export interface Command extends CommandSpec {
  /** The shortcut in use: the user's, or the built-in one. */
  shortcutParsed: Shortcut | null;
  /** The built-in shortcut on this platform. */
  defaultShortcut: Shortcut | null;
  shortcutText: string;
  plainLabel: string;
}

export interface CommandContext {
  host: ChromeHost;
  state: () => ChromeState;
  /**
   * Keep commands the format allows but the host hasn't implemented enabled; running one
   * reports that it isn't available yet. Useful while the editor catches up with the UI.
   */
  showUnimplemented: boolean;
  /**
   * Brings the state up to date before a command runs. The state is otherwise refreshed once a frame, so a key pressed just after an
   * edit (Undo right after typing, under load) would be checked against the state from before it and quietly refused.
   */
  freshen?: () => void;
}

export class CommandRegistry {
  private readonly commands = new Map<string, Command>();
  private overrides: ShortcutOverrides = loadShortcutOverrides();

  /** Called with the id of each command that runs, from a menu, toolbar, shortcut or the palette. */
  onExecute?: (id: string) => void;

  constructor(private readonly context: CommandContext) {}

  /** The app the commands act on. */
  get host(): ChromeHost {
    return this.context.host;
  }

  add(...specs: CommandSpec[]): void {
    for (const spec of specs) {
      if (this.commands.has(spec.id)) throw new Error(`duplicate command ${spec.id}`);
      const defaultShortcut = parseShortcut(spec.shortcut);
      const custom = !spec.nativeShortcut && spec.id in this.overrides;
      const shortcutParsed = custom ? parseShortcut(this.overrides[spec.id]) : defaultShortcut;
      this.commands.set(spec.id, {
        ...spec,
        shortcutParsed,
        defaultShortcut,
        shortcutText: shortcutParsed ? formatShortcut(shortcutParsed) : '',
        plainLabel: stripMnemonic(spec.label).replace(/…$/, ''),
      });
    }
  }

  /** Takes a command away (a mode that was deleted, or renamed and added again): menus stop listing it and its keys do nothing. Its saved shortcut stays, for when it comes back. */
  remove(id: string): void {
    this.commands.delete(id);
  }

  /**
   * Gives a command a shortcut (null for none) and remembers it. Another command using the same
   * keys loses them; its label is returned.
   */
  setShortcut(id: string, shortcut: Shortcut | null): string | null {
    let taken: string | null = null;
    if (shortcut) {
      for (const other of this.commands.values()) {
        if (other.id === id || other.nativeShortcut || other.scope !== this.get(id).scope || !sameShortcut(other.shortcutParsed, shortcut)) continue;
        this.assign(other, null);
        taken = other.plainLabel;
      }
    }
    this.assign(this.get(id), shortcut);
    saveShortcutOverrides(this.overrides);
    return taken;
  }

  /** Puts every shortcut back to its built-in one. */
  resetShortcuts(): void {
    this.overrides = {};
    for (const command of this.commands.values()) this.apply(command, command.defaultShortcut);
    saveShortcutOverrides(this.overrides);
  }

  /** The saved shortcuts changed (they came from the account): follows them. */
  rereadShortcuts(): void {
    this.overrides = loadShortcutOverrides();
    for (const command of this.commands.values()) {
      const custom = !command.nativeShortcut && command.id in this.overrides;
      this.apply(command, custom ? parseShortcut(this.overrides[command.id]) : command.defaultShortcut);
    }
  }

  private assign(command: Command, shortcut: Shortcut | null): void {
    this.apply(command, shortcut);
    if (sameShortcut(shortcut, command.defaultShortcut) || (!shortcut && !command.defaultShortcut)) delete this.overrides[command.id];
    else this.overrides[command.id] = shortcut ? shortcutSpec(shortcut) : '';
  }

  private apply(command: Command, shortcut: Shortcut | null): void {
    command.shortcutParsed = shortcut;
    command.shortcutText = shortcut ? formatShortcut(shortcut) : '';
  }

  state(): ChromeState {
    return this.context.state();
  }

  focusEditor(): void {
    this.context.host.focusEditor();
  }

  has(id: string): boolean {
    return this.commands.has(id);
  }

  get(id: string): Command {
    const command = this.commands.get(id);
    if (!command) throw new Error(`unknown command ${id}`);
    return command;
  }

  /** Every command, leaving out those of a feature that's switched off. */
  *all(): Iterable<Command> {
    for (const command of this.commands.values()) if (!command.feature || command.feature()) yield command;
  }

  actionOf(command: Command): Action | null {
    const { action } = command;
    if (!action) return null;
    return typeof action === 'function' ? action(this.context.state()) : action;
  }

  /** The format can express it and the host implements it (or unimplemented ones are shown). */
  isEnabled(command: Command): boolean {
    const state = this.context.state();
    if (command.feature && !command.feature()) return false;
    if (command.enabled && !command.enabled(state)) return false;
    const action = this.actionOf(command);
    if (!action) return true;
    if (!formatAllows(FORMATS[state.kind], action)) return false;
    if (state.nothingOpen && !worksWithoutDocument(action)) return false;
    return this.context.showUnimplemented || this.context.host.supports(action);
  }

  /**
   * Whether the open document's format can express the command at all. Commands it can't are
   * hidden from toolbars and menus (a plain-text document has no fonts to pick); commands it can
   * but that don't apply right now (Undo with nothing to undo) are shown disabled.
   */
  isAvailable(command: Command): boolean {
    if (command.feature && !command.feature()) return false;
    if (command.visible && !command.visible(this.context.state())) return false;
    const action = this.actionOf(command);
    return !action || formatAllows(FORMATS[this.context.state().kind], action);
  }

  /** As `isAvailable`, for value-carrying actions of combo boxes and color buttons. */
  availableFor(action: Action): boolean {
    return formatAllows(FORMATS[this.context.state().kind], action);
  }

  /** What a menu shows for the command now. */
  labelOf(command: Command): string {
    return command.labelFor?.(this.context.state()) ?? command.label;
  }

  isChecked(command: Command): boolean {
    return command.checked?.(this.context.state()) ?? false;
  }

  /** Runs a command if it's enabled. Returns whether it ran. */
  execute(id: string | Command, options: { refocus?: boolean } = {}): boolean {
    const command = typeof id === 'string' ? this.get(id) : id;
    this.context.freshen?.();
    if (!this.isEnabled(command)) return false;
    const { host } = this.context;
    this.onExecute?.(command.id);
    if (command.run) {
      command.run();
    } else {
      const action = this.actionOf(command);
      if (action) this.perform(action, command.plainLabel);
    }
    // A dialog takes the keyboard for itself, and so do the link and alt text forms, a new comment's box, a workbook's note card (over the document) and a sheet tab's name field.
    const action = this.actionOf(command);
    const kind = action?.kind;
    const opensDialog = command.takesKeyboard || kind === 'dialog' || kind === 'insertLink' || kind === 'altText' || kind === 'insertComment' || (action?.kind === 'sheet' && (action.op === 'newNote' || action.op === 'renameSheet' || action.op === 'insertFunction' || action.op === 'insertPicture' || action.op === 'insertShape' || action.op === 'protectSheet' || action.op === 'unprotectSheet' || action.op === 'goalSeek' || action.op === 'dataTable' || action.op === 'scenarioManager' || action.op === 'solver'));
    if (options.refocus !== false && !opensDialog) host.focusEditor();
    return true;
  }

  /** Sends an action (for controls like the font box whose action carries a value). */
  perform(action: Action, label: string): void {
    const { host } = this.context;
    if (!formatAllows(FORMATS[this.context.state().kind], action)) return;
    if (!host.supports(action)) {
      host.notify(t('menus.command.unavailable', { label }), 'info');
      return;
    }
    const result = host.perform(action);
    if (result instanceof Promise) result.catch((e: unknown) => host.notify(t('menus.command.failed', { label, error: e instanceof Error ? e.message : String(e) })));
  }

  /** Whether a value-carrying action is available, for combo boxes and color buttons. */
  allows(action: Action): boolean {
    const state = this.context.state();
    if (!formatAllows(FORMATS[state.kind], action)) return false;
    if (state.nothingOpen && !worksWithoutDocument(action)) return false;
    return this.context.showUnimplemented || this.context.host.supports(action);
  }
}
