// What a pane can show (see docs/panes.md): each kind registers once, and the pane system asks it for a view when a pane of that
// kind first needs one. The core knows nothing of any kind: a new one (the AI chat and the list of chats, say) only registers
// itself here, from its own module, and every split, move, tab, F6 stop and automation call works for it at once.

import type { Region } from '../ui/focusRegions.ts';
import type { PopupItem } from '../ui/popupMenu.ts';

/** What the pane system offers a pane's view. */
export interface PaneHost {
  /** The pane's id in the layout. */
  readonly id: string;
  /** Its title, icon or what it shows changed: its header and the layout are brought up to date. */
  changed(): void;
  /** Keeps `state` as the pane's, to be given back when the layout is restored. */
  save(state: unknown): void;
  /** Brings the pane to the front of its group (and the window) and gives it the keyboard. */
  reveal(): void;
  /** Closes the pane. */
  close(): void;
}

/** A pane's content, made by its kind. */
export interface PaneView {
  /** Put into the pane's frame once and never moved again (an iframe or video in it keeps playing through any move). */
  readonly el: HTMLElement;
  /** Buttons for the pane's header, at its right end beside its menu (Files' Collapse All): the header is the pane's only bar. */
  readonly actions?: readonly HTMLElement[];
  /** Buttons right after its title (Files' New Folder), apart from the ones at the right end so the two can't be mistaken for each other. */
  readonly lead?: readonly HTMLElement[];
  /** The title shown on its tab; the kind's own when left out. */
  title?(): string;
  /** Its title without what the window bar's chip beside it shows (a document's name without its extension, see WindowBar.chip). */
  shortTitle?(): string;
  /** It shows nothing now (a document pane whose document was closed), so there is nothing to name. */
  empty?(): boolean;
  /** Entries of its own at the top of its tab's menu (a document's Convert To). */
  menu?(): PopupItem[];
  /** Whether its title can be renamed in place, from its tab (double-click, or F2): a document's name. */
  renamable?(): boolean;
  /** Takes the name typed on its tab (asked only while `renamable`). */
  rename?(name: string): void;
  /** Gives it the keyboard; false when it has nothing to focus. */
  focus(): boolean;
  /** Its F6 stops, in order; one stop, the whole pane, when left out. */
  regions?(): Region[];
  /** It is on the screen (the shown pane of a group that is shown) or not. */
  setVisible?(visible: boolean): void;
  /** Its frame changed size. */
  resized?(): void;
  /** Called before the pane is closed for good (not when it is moved or hidden). */
  dispose?(): void;
}

export interface PaneKind {
  id: string;
  /** Its name, for a tab, the switcher and the screen reader (called each time: the language may change). */
  title(): string;
  /** An icon from ui/icons.ts for its tab. */
  icon?: string;
  /** The least room it needs, in CSS px. */
  min: { width: number; height: number };
  /** The width (or height) it starts with beside another pane. */
  size?: number;
  /** It takes the room the others leave, as a document does. */
  grows?: boolean;
  /** At most one pane of this kind (Files, Pages): showing it again brings that one forward. */
  single?: boolean;
  /** Its first pane can't be closed (the first document pane); others of the kind can. */
  fixed?: boolean;
  /**
   * A kind of one that Split Right and Split Down still make another of, beside it (the document pane, while several can be open):
   * asked each time. Otherwise splitting a kind of one moves it out of its tabs.
   */
  splits?: () => boolean;
  /** Its frame is not a named region: what it shows names its own landmarks (the document's page, player or page view). */
  unnamed?: boolean;
  /**
   * The window's title already names it (the document): alone in its group, it gets no header unless another pane of its kind is
   * showing, which the header then tells it from.
   */
  titledByWindow?: boolean;
  /** Whether it has anything to show now (Pages for a document with pages, Layers for a picture). A group none of whose panes has takes no room. */
  available?(): boolean;
  /**
   * Where a new pane of this kind goes when it was never placed: beside the first of these kinds in the layout, on `edge`, or
   * stacked with it as a tab when there is no edge. With none of them there, along the right of the window.
   */
  home?: readonly { beside: string; edge?: 'left' | 'right' | 'top' | 'bottom' }[];
  /** Makes the view for a pane; may load its code first. */
  create(host: PaneHost, state: unknown): PaneView | Promise<PaneView>;
  /** The pane was closed by the person (Close Pane): a kind with a setting of its own turns it off. */
  closed?(): void;
}

const kinds = new Map<string, PaneKind>();
const listeners = new Set<(kind: PaneKind) => void>();

/** Adds a kind; a layout waiting for it shows its panes. */
export function registerPaneKind(kind: PaneKind): void {
  kinds.set(kind.id, kind);
  for (const listener of listeners) listener(kind);
}

export function paneKind(id: string): PaneKind | undefined {
  return kinds.get(id);
}

export function paneKinds(): PaneKind[] {
  return [...kinds.values()];
}

/** Hears of kinds registered from now on. */
export function onPaneKind(listener: (kind: PaneKind) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
