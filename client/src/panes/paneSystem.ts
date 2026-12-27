// The pane system (see docs/panes.md): the window below the toolbars is split into panes, side by side and one above another,
// each group of panes a stack with tabs. It keeps the layout (panes/layout.ts), draws it, and lets the person change it: drag a
// tab onto an edge to split or onto a group to stack it, drag or arrow-key a divider, and the commands of the Window menu.
//
// Every pane's frame is placed absolutely in the workspace and never moved in the page afterwards: a move or a resize only sets
// its position. The document's canvas, an HTML page's frame and a playing video live through any change of layout that way.
// The frames are kept in reading order in the page (for screen readers and Tab) by moving the others around the document's.

import { t } from '../i18n/index.ts';
import { announce } from '../ui/announce.ts';
import { choiceButton } from '../ui/dropdown.ts';
import { CLOSE_ICON, h, iconButton } from '../ui/dom.ts';
import { focusFirst, type Region } from '../ui/focusRegions.ts';
import { narrow as narrowWindow } from '../ui/popup.ts';
import { showPopupMenu, type PopupItem } from '../ui/popupMenu.ts';
import { paneKind, paneKinds, type PaneKind, type PaneView } from './kinds.ts';
import {
  activate,
  at,
  beside,
  clone,
  DEFAULT_SIZE,
  evenOut,
  findGroup,
  findPane,
  groups,
  insert,
  move,
  neighbour,
  normalize,
  pathTo,
  panes,
  parentOf,
  parse,
  place,
  remember,
  remove,
  resize,
  swap,
  type Divider,
  type Edge,
  type Group,
  type Layout,
  type PaneRef,
  type Placed,
  type PlaceOptions,
  type Rect,
} from './layout.ts';
import { HEADER } from './header.ts';
import './panes.css';

export { HEADER };
const DIVIDER = 4;
/** How near the side of a group, in CSS pixels, a dragged pane is put beside it there whatever else is under the pointer. */
const SNAP = 24;
/** How far an arrow key moves a divider (Shift: four times as far). */
const STEP = 16;
const VERSION = 1;

/** Where a dragged tab would go. */
type Drop = { group: string; edge?: Edge; index?: number } | { root: Edge };

export interface PaneInfo {
  id: string;
  kind: string;
  title: string;
  group: string;
  /** The one with the keyboard, or the last that had it. */
  active: boolean;
  /** On the screen now. */
  visible: boolean;
  rect: Rect | null;
}

export interface PaneSystemOptions {
  /** The element the panes fill (#workspace). */
  root: HTMLElement;
  /** Where the layout is kept in this browser (per device: never synced, see settingsSync.ts). */
  storageKey: string;
  /** The layout of a browser that has none yet. */
  initial(): Layout;
  /** The layout or the active pane changed (menus, checks and the document's view follow). */
  changed(): void;
}

interface Frame {
  ref: PaneRef;
  kind: PaneKind;
  el: HTMLElement;
  view: PaneView | null;
  /** Its view being made (a kind that loads its code first): what waits for the view waits for this. */
  loading: Promise<void> | null;
  visible: boolean;
  size: string;
}

interface GroupChrome {
  header: HTMLElement;
  tabs: HTMLElement;
  lead: HTMLElement;
  actions: HTMLElement;
  /** What the window's hidden title row showed (setWindowBar): in the header of the document pane it belongs to. */
  window: HTMLElement;
  menu: HTMLButtonElement;
  close: HTMLButtonElement;
}

/** One pane Move Next To can put another beside, and the places it offers. */
export interface NextToChoice {
  id: string;
  label: string;
  places: { label: string; enabled: boolean; run: () => void }[];
}

/** The window's title row is hidden (the desktop app on a Mac): what the panes show instead. */
export interface WindowBar {
  /** The save indicator and the account, put at the right of the active document pane's header. */
  extras: HTMLElement[];
  /**
   * The document's format chip (".docx ▾"), right after the active document pane's tab, whose name then leaves out the
   * extension (PaneView.shortTitle): the tab reads as the title row did.
   */
  chip?: HTMLElement | null;
  /** How far from the window's left edge the close, minimize and zoom buttons reach: a header in that corner starts after them. */
  inset: number;
}

/** Where a pane closed by the person goes back to when it is shown again. */
type Place = { stack: string } | { beside: string; edge: Edge; size: number };

let lastId = 0;
const newId = (prefix: string): string => `${prefix}${Date.now().toString(36)}${(++lastId).toString(36)}`;

/** A pane of `kind` is in the layout already. */
const existingOfKind = (layout: Layout, kind: string): boolean => panes(layout).some((p) => p.kind === kind);

export class PaneSystem {
  private layout: Layout;
  private readonly frames = new Map<string, Frame>();
  private readonly chromes = new Map<string, GroupChrome>();
  private dividers: HTMLElement[] = [];
  private placed: Placed = { groups: new Map(), dividers: [], sizes: new Map() };
  private activeId: string;
  private maximized: string | null = null;
  private places: Record<string, Place> = {};
  /** A phone or a narrow window shows one pane at a time (the width the rest of the app calls narrow). */
  private readonly narrow = narrowWindow();
  private readonly switcherBar = h('div', { class: 'wm-pane-switcher' });
  private switcher: ReturnType<typeof choiceButton> | null = null;
  private readonly drop = h('div', { class: 'wm-pane-drop', attrs: { 'aria-hidden': 'true' } });
  private available = '';
  private saveTimer = 0;
  private drawing = false;
  private windowBar: WindowBar | null = null;
  /** The document pane the window bar's extras go in: the active one, else the last that was. */
  private lastDocument: string | null = null;

  constructor(private readonly options: PaneSystemOptions) {
    const { root } = options;
    root.classList.add('wm-panes');
    this.drop.hidden = true;
    this.switcherBar.hidden = true;
    root.append(this.switcherBar, this.drop);
    const saved = this.load();
    this.layout = saved ?? options.initial();
    this.activeId = panes(this.layout).find((p) => paneKind(p.kind)?.grows)?.id ?? panes(this.layout)[0].id;
    new ResizeObserver(() => this.draw()).observe(root);
    // A change still waiting to be kept is kept as the page goes (a reload right after moving a pane).
    window.addEventListener('pagehide', () => {
      if (!this.saveTimer) return;
      clearTimeout(this.saveTimer);
      this.saveTimer = 0;
      this.save();
    });
    this.narrow.addEventListener('change', () => this.draw());
    // The pane with the keyboard is the active one; so is the one last pressed in.
    root.addEventListener('focusin', (e) => this.touched(e.target));
    root.addEventListener('pointerdown', (e) => this.touched(e.target), true);
    // A press in a pane that leaves the keyboard nowhere (empty space, or a button WebKit won't focus) gives it to that pane,
    // so the arrow keys go on from there as they would after F6. A press that sends it somewhere (a file opened) is left alone.
    root.addEventListener('pointerup', (e) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.wm-pane') : null;
      const frame = el?.dataset.pane ? this.frames.get(el.dataset.pane) : undefined;
      if (!frame?.view || e.button !== 0) return;
      setTimeout(() => {
        const now = document.activeElement;
        if (frame.visible && (!now || now === document.body) && !frame.view?.focus()) focusFirst(frame.el);
      });
    });
    this.draw();
  }

  // --- Reading -----------------------------------------------------------------------------------------

  /** The panes, in reading order. */
  list(): PaneInfo[] {
    return groups(this.layout).flatMap((g) =>
      g.panes.map((p) => ({
        id: p.id,
        kind: p.kind,
        title: this.title(p),
        group: g.id,
        active: p.id === this.activeId,
        visible: !!this.frames.get(p.id)?.visible,
        rect: this.frames.get(p.id)?.visible ? this.frameRect(g) : null,
      })),
    );
  }

  /** The layout as kept. */
  tree(): Layout {
    return clone(this.layout);
  }

  get active(): string {
    return this.activeId;
  }

  /** Whether there is a pane of `kind` in the layout. */
  has(kind: string): boolean {
    return panes(this.layout).some((p) => p.kind === kind);
  }

  /** Whether a pane of `kind` has something to show for the open document (Comments only with comments, Layers only in a picture or drawing). */
  canShow(kind: string): boolean {
    const spec = paneKind(kind);
    return !!spec && (spec.available?.() ?? true);
  }

  /** Whether a pane of `kind` is on the screen now (in the layout, its group's shown pane, its group shown). */
  showing(kind: string): boolean {
    for (const [id, frame] of this.frames) if (frame.ref.kind === kind && frame.visible && findPane(this.layout, id)) return true;
    return false;
  }

  /** The F6 stops of the panes on the screen, in reading order: a group's tabs (when it has several panes), then its pane's own. */
  regions(): Region[] {
    const out: Region[] = [];
    for (const group of groups(this.layout)) {
      const shown = this.shownPane(group);
      if (!shown || !this.frames.get(shown.id)?.visible) continue;
      const chrome = this.chromes.get(group.id);
      if (chrome && !chrome.header.hidden && group.panes.filter((p) => this.isAvailable(p)).length > 1) out.push({ el: chrome.tabs, focus: () => this.focusTabs(group.id) });
      const frame = this.frames.get(shown.id)!;
      const own = frame.view?.regions?.();
      if (own?.length) out.push(...own);
      else out.push({ el: frame.el, focus: () => (frame.view?.focus() ?? false) || focusFirst(frame.el) });
    }
    return out;
  }

  // --- Changing ----------------------------------------------------------------------------------------

  /**
   * The window's title row is hidden (`bar`) or shown again (null). Hidden, every pane on the screen has a header, the document's
   * too (its tab names it, as the row did), with the save indicator and the account at the right of the active document's; the
   * header in the window's top left corner keeps clear of the window's buttons, and headers at the top drag the window.
   */
  setWindowBar(bar: WindowBar | null): void {
    // A chip no longer wanted leaves its header (full screen shows none; the title row takes it back itself).
    const chip = this.windowBar?.chip;
    if (chip && chip !== bar?.chip && chip.closest('.wm-pane-header')) chip.remove();
    this.windowBar = bar;
    if (!bar) for (const chrome of this.chromes.values()) chrome.window.replaceChildren();
    this.draw();
  }

  /**
   * Shows a pane of `kind`: brings one forward if there is one (a single kind), or adds it where it was last, or at its home. Its id.
   * `another`: adds one even of a single kind (a second document pane), with an id of its own.
   */
  show(kind: string, options: { focus?: boolean; state?: unknown; edge?: Edge; besidePane?: string; another?: boolean } = {}): string | null {
    const spec = paneKind(kind);
    if (!spec) return null;
    const existing = spec.single && !options.another ? panes(this.layout).find((p) => p.kind === kind) : undefined;
    if (existing) {
      this.reveal(existing.id, options.focus);
      return existing.id;
    }
    const pane: PaneRef = { id: spec.single && !existingOfKind(this.layout, kind) ? kind : newId('p'), kind, ...(options.state !== undefined && { state: options.state }) };
    const size = spec.size ?? DEFAULT_SIZE;
    const place = options.besidePane ? null : this.places[kind];
    const anchorOf = (paneId: string) => findPane(this.layout, paneId)?.group.id;
    let layout: Layout | null = null;
    if (options.besidePane && anchorOf(options.besidePane)) {
      // Another of a kind that grows (a second document) shares the room of the one it goes beside equally, sized as drawn now.
      const halves = !!options.another && !!spec.grows;
      const from = halves ? remember(this.layout, this.placed.sizes) : this.layout;
      layout = insert(from, pane, { group: anchorOf(options.besidePane)!, edge: options.edge ?? 'right' }, newId('g'), halves ? 'half' : size);
    } else if (place && 'stack' in place && anchorOf(place.stack)) {
      layout = insert(this.layout, pane, { group: anchorOf(place.stack)! }, newId('g'));
    } else if (place && 'beside' in place && anchorOf(place.beside)) {
      layout = insert(this.layout, pane, { group: anchorOf(place.beside)!, edge: place.edge }, newId('g'), place.size);
    } else {
      // Its home: beside (or, with no edge, stacked with) the first of the kinds it names that is in the layout.
      const home = (spec.home ?? []).map((h) => ({ h, pane: panes(this.layout).find((p) => p.kind === h.beside) })).find((x) => x.pane);
      layout = home ? insert(this.layout, pane, { group: anchorOf(home.pane!.id)!, edge: home.h.edge }, newId('g'), size) : this.atEdge(pane, 'right', size);
    }
    this.set(layout);
    this.reveal(pane.id, options.focus);
    announce(t('panes.announce.opened', { title: this.title(pane) }));
    return pane.id;
  }

  /** Shows or closes the pane of a single kind (View › Files). */
  toggle(kind: string): void {
    const pane = panes(this.layout).find((p) => p.kind === kind);
    // On the screen: closed. Open but out of sight (behind another tab, or another group maximized): brought forward.
    if (pane && this.frames.get(pane.id)?.visible) this.close(pane.id);
    else if (pane && this.isAvailable(pane)) this.reveal(pane.id, false);
    else if (!pane) this.show(kind, { focus: false });
    // Open with nothing to show for this document (Pages in Flow view): it stays, taking no room until it has.
  }

  /** Closes a pane (not one its kind keeps, the document). */
  close(paneId: string, byPerson = true): boolean {
    const found = findPane(this.layout, paneId);
    if (!found) return false;
    const pane = found.group.panes[found.index];
    if (this.fixed(pane)) return false;
    this.places[pane.kind] = this.placeOf(pane.id);
    const layout = remove(this.layout, paneId);
    if (!layout) return false;
    const hadFocus = this.frames.get(paneId)?.el.contains(document.activeElement);
    const title = this.title(pane);
    this.set(layout);
    if (byPerson) paneKind(pane.kind)?.closed?.();
    if (this.activeId === paneId) {
      // The group as it is now (`found` is from before the close, and would still name the closed pane).
      const group = findGroup(this.layout, found.group.id);
      const next = (group && this.shownPane(group)) ?? panes(this.layout).find((p) => paneKind(p.kind)?.grows) ?? panes(this.layout)[0];
      this.activeId = next.id;
      if (hadFocus) this.focus(next.id);
    }
    announce(t('panes.announce.closed', { title }));
    this.options.changed();
    return true;
  }

  /** Brings a pane to the front of its group (and, on a narrow window, of the window) and optionally gives it the keyboard. */
  reveal(paneId: string, focus = true): void {
    if (!findPane(this.layout, paneId)) return;
    this.set(activate(this.layout, paneId), false);
    if (this.maximized && findPane(this.layout, paneId)!.group.id !== this.maximized) this.maximized = null;
    this.activeId = paneId;
    this.draw();
    if (focus) this.focus(paneId);
    this.options.changed();
  }

  /** Gives a pane the keyboard (its view, once it has loaded). */
  focus(paneId: string): boolean {
    const frame = this.frames.get(paneId);
    if (!frame) return false;
    if (!frame.visible) this.reveal(paneId, false);
    this.activeId = paneId;
    if (!frame.view) {
      this.make(frame).then(() => frame.view?.focus());
      return true;
    }
    return frame.view.focus() || focusFirst(frame.el);
  }

  /** Moves a pane into a group, beside one, or to an edge of the window. */
  move(paneId: string, drop: Drop): boolean {
    const found = findPane(this.layout, paneId);
    const layout = this.layoutAfter(paneId, drop);
    if (!found || !layout || layout === this.layout) return false;
    const hadFocus = this.frames.get(paneId)?.el.contains(document.activeElement);
    this.maximized = null;
    this.set(layout);
    this.activeId = paneId;
    if (hadFocus) this.focus(paneId);
    announce(t('panes.announce.moved', { title: this.title(found.group.panes[found.index]) }));
    this.options.changed();
    return true;
  }

  /** The layout a move would make (the same one `move` sets), or null when it can't be made. */
  private layoutAfter(paneId: string, drop: Drop): Layout | null {
    const found = findPane(this.layout, paneId);
    if (!found) return null;
    if (!('root' in drop)) return move(this.layout, paneId, drop, newId('g'));
    const without = remove(this.layout, paneId);
    if (!without) return null;
    const sizeOf = parentOf(this.layout, found.group);
    return this.atEdge(found.group.panes[found.index], drop.root, found.group.panes.length === 1 && sizeOf ? sizeOf.split.sizes[sizeOf.index] : DEFAULT_SIZE, without);
  }

  /** Move Pane Left, Right, Up, Down: into the group on that side; with none, beside its own group (when it shares it) or to that edge of the window. */
  moveToward(paneId: string, edge: Edge): boolean {
    const found = findPane(this.layout, paneId);
    if (!found) return false;
    const next = neighbour(this.placed, found.group.id, edge);
    if (next) return this.move(paneId, { group: next });
    if (found.group.panes.length > 1) return this.move(paneId, { group: found.group.id, edge });
    if (this.atWindowEdge(found.group.id, edge)) return false;
    return this.move(paneId, { root: edge });
  }

  /** Whether Close Pane would close it (not the document). */
  canClose(paneId: string): boolean {
    const found = findPane(this.layout, paneId);
    return !!found && !this.fixed(found.group.panes[found.index]);
  }

  /**
   * It can't be closed: the first pane of a kind that can't be (the first document pane, whose id is its kind's), which the app
   * is built around; another one beside it can go.
   */
  private fixed(pane: PaneRef): boolean {
    return !!paneKind(pane.kind)?.fixed && pane.id === pane.kind;
  }

  /** Whether Move Pane toward `edge` would do anything. */
  canMoveToward(paneId: string, edge: Edge): boolean {
    const found = findPane(this.layout, paneId);
    if (!found || this.narrow.matches) return false;
    return !!neighbour(this.placed, found.group.id, edge) || found.group.panes.length > 1 || !this.atWindowEdge(found.group.id, edge);
  }

  /**
   * Move Next To: for each other pane with something to show, the places beside it this pane can go (left, right, above, below,
   * or among its tabs). Shared by the pane's own menu and Window › Move Next To.
   */
  nextToChoices(paneId: string): NextToChoice[] {
    const found = findPane(this.layout, paneId);
    if (!found || this.narrow.matches) return [];
    const places: { edge: Edge | null; label: string }[] = [
      { edge: 'left', label: t('panes.place.left') },
      { edge: 'right', label: t('panes.place.right') },
      { edge: 'top', label: t('panes.place.above') },
      { edge: 'bottom', label: t('panes.place.below') },
      { edge: null, label: t('panes.place.tab') },
    ];
    return panes(this.layout)
      .filter((p) => p.id !== paneId && this.isAvailable(p))
      .map((target) => {
        const group = findPane(this.layout, target.id)!.group;
        const own = group.id === found.group.id;
        return {
          id: target.id,
          label: this.title(target),
          places: places.map(({ edge, label }) => ({
            label,
            // Already among its tabs; and a pane can't go beside a group it alone makes up.
            enabled: edge ? !own || group.panes.length > 1 : !own,
            run: () => {
              if (edge) this.move(paneId, { group: group.id, edge });
              else this.move(paneId, { group: group.id, index: group.panes.length });
            },
          })),
        };
      });
  }

  /** Swap With: trades this pane's place with another's (Files above, Pages below becomes Pages above, Files below). */
  swapWith(paneId: string, otherId: string): boolean {
    const found = findPane(this.layout, paneId);
    if (!found) return false;
    const layout = swap(this.layout, paneId, otherId);
    if (layout === this.layout) return false;
    const hadFocus = this.frames.get(paneId)?.el.contains(document.activeElement);
    this.maximized = null;
    this.set(layout);
    this.activeId = paneId;
    if (hadFocus) this.focus(paneId);
    announce(t('panes.announce.moved', { title: this.title(found.group.panes[found.index]) }));
    this.options.changed();
    return true;
  }

  /** The panes Swap With offers: every other pane with something to show. */
  swapChoices(paneId: string): { id: string; label: string; run: () => void }[] {
    if (!findPane(this.layout, paneId) || this.narrow.matches) return [];
    return panes(this.layout)
      .filter((p) => p.id !== paneId && this.isAvailable(p))
      .map((p) => ({ id: p.id, label: this.title(p), run: () => void this.swapWith(paneId, p.id) }));
  }

  /** Split Right, Split Down: a new pane of the same kind beside it, or (for a kind of one) the pane itself out of its tabs into a group beside them. */
  split(paneId: string, edge: Edge): string | null {
    const found = findPane(this.layout, paneId);
    if (!found) return null;
    const pane = found.group.panes[found.index];
    const spec = paneKind(pane.kind);
    if (!spec) return null;
    const another = !!spec.single && !!spec.splits?.();
    if (spec.single && !another) return this.move(paneId, { group: found.group.id, edge }) ? paneId : null;
    return this.show(pane.kind, { besidePane: paneId, edge, focus: true, another });
  }

  canSplit(paneId: string): boolean {
    const found = findPane(this.layout, paneId);
    if (!found || this.narrow.matches) return false;
    const spec = paneKind(found.group.panes[found.index].kind);
    return !spec?.single || !!spec.splits?.() || found.group.panes.length > 1;
  }

  /** Next Pane and Previous Pane: the keyboard to the next pane with something to show, in reading order. */
  cycle(backward = false): void {
    const list = panes(this.layout).filter((p) => this.isAvailable(p));
    if (!list.length) return;
    const at = list.findIndex((p) => p.id === this.activeId);
    const next = list[(at + (backward ? -1 : 1) + list.length) % list.length];
    this.reveal(next.id);
    announce(t('panes.announce.active', { title: this.title(next) }));
  }

  /** Maximize Pane: its group fills the window, until it is chosen again. */
  toggleMaximized(paneId = this.activeId): void {
    const found = findPane(this.layout, paneId);
    if (!found) return;
    this.maximized = this.maximized === found.group.id ? null : found.group.id;
    this.draw();
    announce(this.maximized ? t('panes.announce.maximized', { title: this.title(found.group.panes[found.index]) }) : t('panes.announce.restored'));
    this.options.changed();
  }

  get isMaximized(): boolean {
    return this.maximized !== null;
  }

  /** Even Out Panes: every split's parts the same size. */
  evenOut(): void {
    this.set(evenOut(this.layout, undefined, this.placed.sizes));
  }

  /** Replaces the layout (the automation API's restore; a test's set-up). */
  restore(layout: unknown): boolean {
    const parsed = parse(layout, (kind) => !!paneKind(kind));
    if (!parsed) return false;
    this.maximized = null;
    this.set(this.withFixed(parsed));
    return true;
  }

  /** The divider between two panes moved by `by` px (the automation API; a test's drag). */
  resizeBetween(paneId: string, by: number): boolean {
    const found = findPane(this.layout, paneId);
    if (!found) return false;
    const holds = (d: Divider, side: 'index' | 'next') => {
      const node = d.path.reduce<Layout | null>((n, i) => (n?.type === 'split' ? n.children[i] : null), this.layout);
      return node?.type === 'split' && groups(node.children[d[side]]).includes(found.group);
    };
    // The divider after the pane's group; for the last one in its row or column, the one before it.
    const divider = this.placed.dividers.find((d) => holds(d, 'index')) ?? this.placed.dividers.find((d) => holds(d, 'next'));
    if (!divider) return false;
    this.set(resize(remember(this.layout, this.placed.sizes), divider.path, divider.index, divider.next, by, divider.sizes, (n, dir) => this.minOf(n, dir)));
    return true;
  }

  /** Called by the app as it draws (once a frame at most): a pane kind's `available` may have changed. */
  refresh(): void {
    const key = panes(this.layout).map((p) => (this.isAvailable(p) ? '1' : '0')).join('') + this.titles();
    if (key === this.available) return;
    this.available = key;
    this.draw();
  }

  // --- Drawing -----------------------------------------------------------------------------------------

  private set(layout: Layout, redraw = true): void {
    this.layout = layout;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      this.save();
    }, 300);
    if (redraw) {
      this.draw();
      this.options.changed();
    }
  }

  private draw(): void {
    if (this.drawing) return;
    this.drawing = true;
    try {
      this.drawNow();
    } finally {
      this.drawing = false;
    }
  }

  private drawNow(): void {
    const { root } = this.options;
    const width = root.clientWidth;
    const height = root.clientHeight;
    const all = groups(this.layout);
    // Frames and headers for what is new; away with what is gone.
    const live = new Set(panes(this.layout).map((p) => p.id));
    for (const [id, frame] of this.frames) {
      if (live.has(id)) continue;
      frame.view?.dispose?.();
      frame.el.remove();
      this.frames.delete(id);
    }
    for (const pane of panes(this.layout)) {
      const known = this.frames.get(pane.id);
      if (known) known.ref = pane;
      else this.frames.set(pane.id, this.frame(pane));
    }
    const groupIds = new Set(all.map((g) => g.id));
    for (const [id, chrome] of this.chromes) {
      if (groupIds.has(id)) continue;
      chrome.header.remove();
      this.chromes.delete(id);
    }
    for (const group of all) if (!this.chromes.has(group.id)) this.chromes.set(group.id, this.groupChrome(group.id));

    // Narrow: one pane fills the window, the others a choice away. Maximized: one group fills it.
    const narrow = this.narrow.matches;
    const choices = panes(this.layout).filter((p) => this.isAvailable(p));
    const top = narrow && choices.length > 1 ? HEADER : 0;
    this.switcherBar.hidden = !top;
    const box = { x: 0, y: top, width, height: height - top };
    let placed: Placed;
    if (narrow) {
      const pane = choices.find((p) => p.id === this.activeId) ?? choices.find((p) => paneKind(p.kind)?.grows) ?? choices[0];
      if (pane && pane.id !== this.activeId) this.activeId = pane.id;
      const group = pane ? findPane(this.layout, pane.id)!.group : null;
      placed = { groups: new Map(group ? [[group.id, box]] : []), dividers: [], sizes: new Map() };
      if (top) this.drawSwitcher(choices);
    } else if (this.maximized && findGroup(this.layout, this.maximized) && this.shownPane(findGroup(this.layout, this.maximized)!)) {
      placed = { groups: new Map([[this.maximized, box]]), dividers: [], sizes: new Map() };
    } else {
      this.maximized = null;
      placed = place(this.layout, box, this.placeOptions());
    }
    this.placed = placed;
    // One pane alone in the window needs no header: there is nothing beside it to tell it from or to move it among. Without the
    // window's title row, every pane has one: the document's names it, and holds what the row did (setWindowBar).
    const bar = this.windowBar;
    const shownPanes = [...placed.groups.keys()].flatMap((id) => findGroup(this.layout, id)!.panes.filter((p) => this.isAvailable(p)));
    const headers = !!bar || (!narrow && shownPanes.length > 1);
    // The document is named by the window's title: alone in its group it needs a header only beside another document.
    const titled = (p: PaneRef) => !!paneKind(p.kind)?.titledByWindow;
    const titledShown = shownPanes.filter(titled).map((p) => p.kind);
    const header = (group: Group) => {
      if (!headers) return false;
      if (bar) return true;
      const own = group.panes.filter((p) => this.isAvailable(p));
      return !(own.length === 1 && titled(own[0]) && titledShown.filter((k) => k === own[0].kind).length < 2);
    };

    // Where the workspace is in the window: a header at its very top left is under the window's buttons.
    const origin = bar ? root.getBoundingClientRect() : null;
    const corner = (x: number, y: number): number => (bar && origin && origin.top + y < 1 ? Math.max(0, bar.inset - (origin.left + x)) : 0);
    this.switcherBar.style.paddingLeft = top ? px(corner(0, 0)) : '';
    this.dragsWindow(this.switcherBar, !!top && !!origin && origin.top < 1);
    for (const group of all) {
      const rect = placed.groups.get(group.id);
      const chrome = this.chromes.get(group.id)!;
      const shown = rect ? this.shownPane(group) : null;
      const hasHeader = !!rect && header(group);
      chrome.header.hidden = !hasHeader;
      if (hasHeader) {
        setRect(chrome.header, { x: rect.x, y: rect.y, width: rect.width, height: HEADER });
        chrome.header.style.paddingLeft = px(corner(rect.x, rect.y));
        const atTop = !!origin && origin.top + rect.y < 1;
        this.dragsWindow(chrome.header, atTop);
        this.dragsWindow(chrome.tabs, atTop);
        this.drawHeader(group, chrome, shown);
        // The only document pane, with nothing open: its header stays (it holds the account), naming nothing, as the title row does. Beside
        // another document, or with other tabs, the name tells it from them.
        const own = group.panes.filter((p) => this.isAvailable(p));
        chrome.tabs.hidden = own.length === 1 && titled(own[0]) && titledShown.length < 2 && !!this.frames.get(own[0].id)?.view?.empty?.();
      }
      for (const pane of group.panes) {
        const frame = this.frames.get(pane.id)!;
        const visible = !!rect && pane.id === shown?.id;
        if (visible) {
          const r = hasHeader ? { x: rect!.x, y: rect!.y + HEADER, width: rect!.width, height: Math.max(0, rect!.height - HEADER) } : rect!;
          setRect(frame.el, r);
          const size = `${r.width}x${r.height}`;
          if (size !== frame.size) {
            frame.size = size;
            frame.view?.resized?.();
          }
        }
        if (!frame.kind.unnamed) frame.el.setAttribute('aria-label', this.title(pane));
        if (visible !== frame.visible) {
          frame.visible = visible;
          frame.el.hidden = !visible;
          if (visible && !frame.view) void this.make(frame);
          frame.view?.setVisible?.(visible);
        }
      }
    }
    this.drawDividers(placed.dividers, narrow || !!this.maximized);
    this.placeWindowBar(placed);
    this.order();
  }

  /** Puts the window bar's extras in the header of the active document pane (else the last one that was active, else the first shown, else the first pane shown). */
  private placeWindowBar(placed: Placed): void {
    const bar = this.windowBar;
    if (!bar) return this.shortenTab(null);
    const titled = (p: PaneRef | null): p is PaneRef => !!p && !!paneKind(p.kind)?.titledByWindow;
    const all = [...placed.groups.keys()].map((id) => ({ id, pane: this.shownPane(findGroup(this.layout, id)!) })).filter((g) => !this.chromes.get(g.id)!.header.hidden);
    const shown = all.filter((g) => titled(g.pane));
    const active = findPane(this.layout, this.activeId)?.group;
    if (active && titled(this.shownPane(active))) this.lastDocument = this.activeId;
    // No document pane shows (another is maximized, or the document's was closed): the first header shown has them, so the save
    // indicator and the account never go missing.
    const owner = shown.find((g) => g.pane!.id === this.lastDocument) ?? shown[0] ?? all[0];
    for (const [id, chrome] of this.chromes) if (id !== owner?.id && chrome.window.childElementCount) chrome.window.replaceChildren();
    const box = owner && this.chromes.get(owner.id)!.window;
    if (box && (box.childElementCount !== bar.extras.length || bar.extras.some((el, i) => box.children[i] !== el))) box.replaceChildren(...bar.extras);
    // The chip follows the document's name: after the tabs of the header the extras went to, when that header is a document's.
    const chip = bar.chip;
    const docGroup = owner && titled(owner.pane) ? owner : null;
    if (chip) {
      const chrome = docGroup && this.chromes.get(docGroup.id)!;
      if (chrome && chip.previousElementSibling !== chrome.tabs) chrome.tabs.after(chip);
      else if (!chrome) chip.remove();
    }
    this.shortenTab(chip && docGroup ? docGroup.pane!.id : null);
  }

  /** The tab of pane `id` shows its short title (the chip after it shows the rest); every other tab its whole title. */
  private shortenTab(id: string | null): void {
    for (const chrome of this.chromes.values()) {
      for (const label of chrome.tabs.querySelectorAll<HTMLElement>('.wm-pane-tab-label')) {
        const paneId = label.closest<HTMLElement>('.wm-pane-tab')?.dataset.pane;
        const found = paneId && findPane(this.layout, paneId);
        if (!found) continue;
        const pane = found.group.panes[found.index];
        const text = (paneId === id && this.frames.get(paneId)?.view?.shortTitle?.()) || this.title(pane);
        if (label.textContent !== text) label.textContent = text;
      }
    }
  }

  /** `data-tauri-drag-region` moves the window from the element it is on, not from what is inside it (the desktop app's title bar). */
  private dragsWindow(el: HTMLElement, on: boolean): void {
    if (on) el.setAttribute('data-tauri-drag-region', '');
    else el.removeAttribute('data-tauri-drag-region');
  }

  private frame(pane: PaneRef): Frame {
    const kind = paneKind(pane.kind)!;
    const el = h('section', { class: `wm-pane wm-pane-${pane.kind}`, attrs: { 'data-pane': pane.id, id: `wm-pane-${pane.id}` } });
    if (!kind.unnamed) el.setAttribute('role', 'region');
    el.hidden = true;
    this.options.root.append(el);
    const frame: Frame = { ref: pane, kind, el, view: null, loading: null, visible: false, size: '' };
    // A kind made at once (Files, Pages, the document) is put in its frame now, so the app can reach its view before it shows.
    void this.make(frame);
    return frame;
  }

  private make(frame: Frame): Promise<void> {
    if (frame.view) return Promise.resolve();
    return (frame.loading ??= this.build(frame));
  }

  private async build(frame: Frame): Promise<void> {
    const id = frame.ref.id;
    const host = {
      id,
      changed: () => {
        this.available = '';
        this.refresh();
      },
      save: (state: unknown) => {
        const found = findPane(this.layout, id);
        if (!found) return;
        const layout = clone(this.layout);
        findPane(layout, id)!.group.panes[found.index].state = state;
        this.set(layout, false);
      },
      reveal: () => this.reveal(id),
      close: () => this.close(id),
    };
    const made = frame.kind.create(host, frame.ref.state);
    const view = made instanceof Promise ? await made : made;
    frame.loading = null;
    frame.view = view;
    if (view.el.parentElement !== frame.el) frame.el.append(view.el);
    view.setVisible?.(frame.visible);
    if (frame.visible) view.resized?.();
    // Its actions go in the header.
    this.available = '';
    this.refresh();
  }

  private groupChrome(groupId: string): GroupChrome {
    const tabs = h('div', { class: 'wm-pane-tabs', attrs: { role: 'tablist', 'aria-label': t('panes.tabs') } });
    const lead = h('div', { class: 'wm-pane-actions wm-pane-lead' });
    const actions = h('div', { class: 'wm-pane-actions wm-pane-trail' });
    const window = h('div', { class: 'wm-pane-window' });
    const menu = iconButton('wm-pane-button', 'M2.5 6h.01M6 6h.01M9.5 6h.01', t('panes.menu'));
    menu.setAttribute('aria-haspopup', 'menu');
    const close = iconButton('wm-pane-button', CLOSE_ICON, t('panes.close'));
    const header = h('div', { class: 'wm-pane-header', attrs: { 'data-group': groupId } }, tabs, lead, actions, window, menu, close);
    menu.addEventListener('click', () => {
      const group = findGroup(this.layout, groupId);
      const pane = group && this.shownPane(group);
      if (!pane) return;
      const r = menu.getBoundingClientRect();
      this.showMenu(pane.id, r.left, r.bottom, menu);
    });
    close.addEventListener('click', () => {
      const group = findGroup(this.layout, groupId);
      const pane = group && this.shownPane(group);
      if (pane) this.close(pane.id);
    });
    tabs.addEventListener('keydown', (e) => this.tabKeys(groupId, e));
    // Dropping on the bar stacks the pane there, before the tab under the pointer.
    this.options.root.append(header);
    return { header, tabs, lead, actions, window, menu, close };
  }

  private drawHeader(group: Group, chrome: GroupChrome, shown: PaneRef | null): void {
    const list = group.panes.filter((p) => this.isAvailable(p));
    const key = list.map((p) => `${p.id}:${this.title(p)}`).join('|') + `/${shown?.id}`;
    if (chrome.tabs.dataset.key !== key) {
      chrome.tabs.dataset.key = key;
      chrome.tabs.replaceChildren(...list.map((p) => this.tab(p, p.id === shown?.id)));
      chrome.tabs.classList.toggle('wm-pane-single', list.length === 1);
    }
    // A tab whose title can be renamed says F2 does it (whether it can changes without a new title: a document opened or closed).
    for (const tab of Array.from(chrome.tabs.children) as HTMLElement[]) {
      const pane = list.find((p) => p.id === tab.dataset.pane);
      if (!pane) continue;
      const keys = [this.fixed(pane) ? '' : 'Delete', this.frames.get(pane.id)?.view?.renamable?.() ? 'F2' : ''].filter(Boolean).join(' ');
      if (keys) tab.setAttribute('aria-keyshortcuts', keys);
      else tab.removeAttribute('aria-keyshortcuts');
    }
    const view = shown && this.frames.get(shown.id)?.view;
    const lead = view?.lead ?? [];
    const actions = view?.actions ?? [];
    for (const [box, buttons] of [
      [chrome.lead, lead],
      [chrome.actions, actions],
    ] as const)
      if (buttons.length !== box.childElementCount || buttons.some((a, i) => box.children[i] !== a)) box.replaceChildren(...buttons);
    // Too narrow for the tabs and the pane's own buttons (a narrow side bar, or one kept clear of the Mac window's buttons): the
    // buttons go in the pane's menu (showMenu) instead.
    chrome.lead.hidden = chrome.actions.hidden = false;
    if ((lead.length || actions.length) && chrome.tabs.scrollWidth > chrome.tabs.clientWidth + 1) chrome.lead.hidden = chrome.actions.hidden = true;
    // Tabs keep their width and the strip scrolls: the chosen one is kept in sight.
    const chosen = chrome.tabs.querySelector<HTMLElement>('[aria-selected="true"]');
    if (chosen) {
      const strip = chrome.tabs;
      if (chosen.offsetLeft < strip.scrollLeft) strip.scrollLeft = chosen.offsetLeft;
      else if (chosen.offsetLeft + chosen.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = chosen.offsetLeft + chosen.offsetWidth - strip.clientWidth;
    }
    const spec = shown && paneKind(shown.kind);
    chrome.close.hidden = !spec || !shown || this.fixed(shown);
    if (shown) chrome.close.ariaLabel = chrome.close.title = t('panes.closeNamed', { title: this.title(shown) });
    chrome.header.classList.toggle('wm-pane-active', !!shown && shown.id === this.activeId);
  }

  private tab(pane: PaneRef, selected: boolean): HTMLElement {
    const label = h('span', { class: 'wm-pane-tab-label', text: this.title(pane) });
    const tab = h('div', { class: 'wm-pane-tab', attrs: { role: 'tab', 'aria-selected': String(selected), 'aria-controls': `wm-pane-${pane.id}`, tabindex: selected ? '0' : '-1', 'data-pane': pane.id } }, label);
    if (!this.fixed(pane)) {
      // The keyboard closes a tab with Delete (aria-keyshortcuts, set in drawHeader); the cross is for the pointer.
      const x = iconButton('wm-pane-tab-close', CLOSE_ICON, t('panes.closeNamed', { title: this.title(pane) }));
      x.tabIndex = -1;
      x.setAttribute('aria-hidden', 'true');
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close(pane.id);
      });
      tab.append(x);
    }
    tab.addEventListener('pointerdown', (e) => this.dragTab(pane.id, tab, e));
    // A document's name is renamed where it shows: double-click it (or F2 on its tab).
    tab.addEventListener('dblclick', (e) => {
      if ((e.target as HTMLElement).closest('.wm-pane-tab-close, .wm-pane-tab-input')) return;
      this.renameTab(pane.id, tab);
    });
    tab.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.showMenu(pane.id, e.clientX, e.clientY, tab);
    });
    return tab;
  }

  private drawSwitcher(choices: PaneRef[]): void {
    if (!this.switcher) {
      this.switcher = choiceButton(
        { label: t('panes.switcher'), groups: () => [{ values: panes(this.layout).filter((p) => this.isAvailable(p)).map((p) => p.id) }], name: (id) => this.titleOf(id), fill: true },
        (id) => this.reveal(id),
      );
      this.switcherBar.replaceChildren(this.switcher.el);
    }
    // Titles come in late (a document's name once it has loaded): they are part of what is compared.
    const key = `${this.activeId}/${choices.map((p) => `${p.id}:${this.title(p)}`).join('|')}`;
    if (this.switcherBar.dataset.key !== key) {
      this.switcherBar.dataset.key = key;
      this.switcher.set(this.activeId);
    }
  }

  private drawDividers(list: Divider[], none: boolean): void {
    const shown = none ? [] : list;
    while (this.dividers.length < shown.length) {
      const el = h('div', { class: 'wm-pane-divider', attrs: { role: 'separator', tabindex: '0' } });
      this.options.root.append(el);
      this.dividers.push(el);
      this.wireDivider(el, this.dividers.length - 1);
    }
    this.dividers.forEach((el, i) => {
      const d = shown[i];
      el.hidden = !d;
      if (!d) return;
      setRect(el, d.rect);
      const row = d.direction === 'row';
      el.classList.toggle('wm-pane-divider-row', row);
      el.setAttribute('aria-orientation', row ? 'vertical' : 'horizontal');
      const total = d.sizes[0] + d.sizes[1] || 1;
      el.setAttribute('aria-valuemin', '0');
      el.setAttribute('aria-valuemax', '100');
      el.setAttribute('aria-valuenow', String(Math.round((d.sizes[0] / total) * 100)));
      const names = this.dividerNames(d);
      el.ariaLabel = t('panes.resize', names);
      el.title = t('panes.resizeTip');
    });
  }

  private dividerNames(d: Divider): { first: string; second: string } {
    const split = d.path.reduce<Layout | null>((n, i) => (n?.type === 'split' ? n.children[i] : null), this.layout);
    const name = (node: Layout | undefined) => {
      const group = node && groups(node).find((g) => this.placed.groups.has(g.id));
      const pane = group && this.shownPane(group);
      return pane ? this.title(pane) : '';
    };
    return split?.type === 'split' ? { first: name(split.children[d.index]), second: name(split.children[d.next]) } : { first: '', second: '' };
  }

  /** Keeps the frames and headers in reading order in the page, moving the others around the first growing pane (the document), which never moves. */
  private order(): void {
    const { root } = this.options;
    const wanted: HTMLElement[] = [];
    for (const group of groups(this.layout)) {
      wanted.push(this.chromes.get(group.id)!.header);
      for (const pane of group.panes) wanted.push(this.frames.get(pane.id)!.el);
    }
    const current = [...root.children].filter((el) => wanted.includes(el as HTMLElement));
    if (current.length === wanted.length && current.every((el, i) => el === wanted[i])) return;
    const anchor = wanted.find((el) => this.frames.get(el.dataset.pane ?? '')?.kind.grows) ?? wanted[0];
    const at = wanted.indexOf(anchor);
    const active = document.activeElement as HTMLElement | null;
    const moved = (el: HTMLElement) => !!active && el.contains(active);
    let refocus = false;
    // Before the anchor, from it backwards: each goes just before the one after it, so none is left behind where it was.
    for (let i = at - 1; i >= 0; i--) {
      if (wanted[i].nextElementSibling === wanted[i + 1]) continue;
      refocus ||= moved(wanted[i]);
      root.insertBefore(wanted[i], wanted[i + 1]);
    }
    let after: Element = anchor;
    for (let i = at + 1; i < wanted.length; i++) {
      if (after.nextElementSibling !== wanted[i]) {
        refocus ||= moved(wanted[i]);
        after.after(wanted[i]);
      }
      after = wanted[i];
    }
    if (refocus && active?.isConnected) active.focus({ preventScroll: true });
  }

  // --- The pointer and the keyboard ------------------------------------------------------------------------

  private touched(target: EventTarget | null): void {
    const el = target instanceof Element ? target.closest<HTMLElement>('.wm-pane, .wm-pane-header') : null;
    const id = el?.classList.contains('wm-pane') ? el.dataset.pane : el ? (() => {
      const group = findGroup(this.layout, el.dataset.group ?? '');
      return group ? this.shownPane(group)?.id : undefined;
    })() : undefined;
    if (!id || id === this.activeId) return;
    this.activeId = id;
    for (const [groupId, chrome] of this.chromes) {
      const group = findGroup(this.layout, groupId);
      chrome.header.classList.toggle('wm-pane-active', !!group && this.shownPane(group)?.id === id);
    }
    this.placeWindowBar(this.placed);
    this.options.changed();
  }

  private tabKeys(groupId: string, e: KeyboardEvent): void {
    const group = findGroup(this.layout, groupId);
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
    if (!group || !tab) return;
    const list = group.panes.filter((p) => this.isAvailable(p));
    const at = list.findIndex((p) => p.id === tab.dataset.pane);
    const go = (i: number) => {
      e.preventDefault();
      const pane = list[(i + list.length) % list.length];
      this.reveal(pane.id, false);
      this.focusTabs(groupId);
    };
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        return go(at + 1);
      case 'ArrowLeft':
      case 'ArrowUp':
        return go(at - 1);
      case 'Home':
        return go(0);
      case 'End':
        return go(list.length - 1);
      case 'Enter':
      case ' ':
        e.preventDefault();
        this.focus(list[at].id);
        return;
      case 'F2':
        if (this.renameTab(list[at].id, tab)) e.preventDefault();
        return;
      case 'Delete':
        e.preventDefault();
        if (this.close(list[at].id)) this.focusTabs(groupId) || this.focus(this.activeId);
        return;
      case 'Escape':
        e.preventDefault();
        this.focus(list[at].id);
        return;
      case 'ContextMenu':
      case 'F10':
        if (e.key === 'F10' && !e.shiftKey) return;
        e.preventDefault();
        {
          const r = tab.getBoundingClientRect();
          this.showMenu(list[at].id, r.left, r.bottom, tab);
        }
    }
  }

  private focusTabs(groupId: string): boolean {
    const tab = this.chromes.get(groupId)?.tabs.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!tab || this.chromes.get(groupId)!.header.hidden) return false;
    tab.focus();
    return document.activeElement === tab;
  }

  /** The pane's menu (from its header's ⋯ button or a right click on its tab): the Window menu's commands for this pane. */
  private showMenu(paneId: string, x: number, y: number, back: HTMLElement): void {
    const item = (label: string, run: () => void, disabled = false): PopupItem => ({ label, run, disabled });
    // The pane's own buttons, when its bar has no room for them.
    const group = findPane(this.layout, paneId)?.group;
    const folded = group && this.chromes.get(group.id)?.actions.hidden && this.shownPane(group)?.id === paneId;
    const own: PopupItem[] = folded
      ? [...(this.frames.get(paneId)?.view?.lead ?? []), ...(this.frames.get(paneId)?.view?.actions ?? [])].filter((b) => !b.hidden).map((b) => item(b.getAttribute('aria-label') ?? b.title, () => b.click(), (b as HTMLButtonElement).disabled))
      : [];
    // The pane's own entries (a document's Convert To) start the menu, joined to the buttons above.
    const extra = this.frames.get(paneId)?.view?.menu?.() ?? [];
    const top = [...own, ...extra];
    const items: PopupItem[] = [
      ...top,
      // A group of their own, unless there is only one (no group of one: it joins Split's).
      ...(top.length > 1 ? (['separator'] as PopupItem[]) : []),
      item(t('panes.splitRight'), () => this.split(paneId, 'right'), !this.canSplit(paneId)),
      item(t('panes.splitDown'), () => this.split(paneId, 'bottom'), !this.canSplit(paneId)),
      'separator',
      item(t('panes.moveLeft'), () => this.moveToward(paneId, 'left'), !this.canMoveToward(paneId, 'left')),
      item(t('panes.moveRight'), () => this.moveToward(paneId, 'right'), !this.canMoveToward(paneId, 'right')),
      item(t('panes.moveUp'), () => this.moveToward(paneId, 'top'), !this.canMoveToward(paneId, 'top')),
      item(t('panes.moveDown'), () => this.moveToward(paneId, 'bottom'), !this.canMoveToward(paneId, 'bottom')),
      ...this.nextToChoices(paneId).slice(0, 1).map((): PopupItem => ({
        label: t('panes.moveNextTo'),
        items: this.nextToChoices(paneId).map((c): PopupItem => ({ label: c.label, items: c.places.map((p) => item(p.label, p.run, !p.enabled)) })),
      })),
      ...this.swapChoices(paneId).slice(0, 1).map((): PopupItem => ({
        label: t('panes.swapWith'),
        items: this.swapChoices(paneId).map((c) => item(c.label, c.run)),
      })),
      'separator',
      item(this.maximized ? t('panes.restore') : t('panes.maximize'), () => this.toggleMaximized(paneId)),
      item(t('panes.evenOut'), () => this.evenOut()),
      item(t('panes.closePane'), () => this.close(paneId), !this.canClose(paneId)),
    ];
    showPopupMenu(items, x, y, t('panes.menu'), () => {
      if (back.isConnected) back.focus();
    });
  }

  private wireDivider(el: HTMLElement, index: number): void {
    let from: { x: number; y: number; d: Divider; layout: Layout } | null = null;
    const apply = (d: Divider, base: Layout, by: number) => this.set(resize(base, d.path, d.index, d.next, by, d.sizes, (n, dir) => this.minOf(n, dir)), true);
    el.addEventListener('pointerdown', (e) => {
      const d = this.placed.dividers[index];
      if (!d || e.button !== 0) return;
      from = { x: e.clientX, y: e.clientY, d, layout: remember(this.layout, this.placed.sizes) };
      el.setPointerCapture(e.pointerId);
      el.classList.add('wm-pane-resizing');
      e.preventDefault();
      // The keyboard goes on from where the pointer left it: the arrow keys move the same divider.
      el.focus({ preventScroll: true });
    });
    el.addEventListener('pointermove', (e) => {
      if (!from) return;
      apply(from.d, from.layout, from.d.direction === 'row' ? e.clientX - from.x : e.clientY - from.y);
    });
    const end = () => {
      if (!from) return;
      from = null;
      el.classList.remove('wm-pane-resizing');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // A double click gives the split's parts the same size.
    el.addEventListener('dblclick', () => {
      const d = this.placed.dividers[index];
      if (!d) return;
      const layout = remember(this.layout, this.placed.sizes);
      const node = at(layout, d.path);
      if (node) this.set(evenOut(layout, node, this.placed.sizes));
    });
    el.addEventListener('keydown', (e) => {
      const d = this.placed.dividers[index];
      if (!d) return;
      const row = d.direction === 'row';
      const back = row ? 'ArrowLeft' : 'ArrowUp';
      const forward = row ? 'ArrowRight' : 'ArrowDown';
      const step = e.shiftKey ? STEP * 4 : STEP;
      let by = e.key === back ? -step : e.key === forward ? step : e.key === 'Home' ? -100000 : e.key === 'End' ? 100000 : 0;
      if (e.key === 'Enter') {
        // Enter evens out the two sides.
        by = (d.sizes[1] - d.sizes[0]) / 2;
      }
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      apply(d, remember(this.layout, this.placed.sizes), by);
      el.focus();
    });
  }

  /**
   * Puts a field over the title of tab `tab` (pane `paneId`) to rename what it shows, when its view can be renamed: Enter or a press
   * elsewhere keeps the new name, Escape leaves it as it was. The pane gets the keyboard back after Enter or Escape.
   */
  private renameTab(paneId: string, tab: HTMLElement): boolean {
    const view = this.frames.get(paneId)?.view;
    const label = tab.querySelector<HTMLElement>('.wm-pane-tab-label');
    if (!view?.renamable?.() || !view.rename || !label || tab.querySelector('.wm-pane-tab-input')) return false;
    const before = label.textContent ?? '';
    const input = h('input', { class: 'wm-pane-tab-input', attrs: { type: 'text', spellcheck: 'false', autocomplete: 'off', maxlength: '120', 'aria-label': t('chrome.title.label') } });
    input.value = before;
    // As wide as the name was, and wider as it is typed, within the room the header gives the tab.
    const fit = () => {
      input.style.width = '0';
      input.style.width = `${Math.max(48, input.scrollWidth + 2)}px`;
    };
    let done = false;
    const finish = (keep: boolean, refocus: boolean) => {
      if (done) return;
      done = true;
      const value = input.value;
      input.replaceWith(label);
      if (keep && value.trim() && value !== before) view.rename!(value);
      this.refresh();
      if (refocus) this.focus(paneId);
    };
    // The field is not a handle to drag the pane by, and its keys are its own (not the tab strip's).
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        finish(e.key === 'Enter', true);
      }
    });
    input.addEventListener('input', fit);
    label.replaceWith(input);
    fit();
    input.focus();
    input.select();
    input.addEventListener('blur', () => finish(true, false));
    return true;
  }

  /** Dragging a tab: onto an edge of a group to split it there, onto its middle or its tabs to stack it, onto an edge of the window to put it along that side. */
  private dragTab(paneId: string, tab: HTMLElement, e: PointerEvent): void {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.wm-pane-tab-close')) return;
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    let target: Drop | null = null;
    let ghost: HTMLElement | null = null;
    const pointer = e.pointerId;
    tab.setPointerCapture(pointer);
    const moveTo = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
        dragging = true;
        ghost = h('div', { class: 'wm-pane-ghost', text: this.titleOf(paneId), attrs: { 'aria-hidden': 'true' } });
        document.body.append(ghost);
        this.options.root.classList.add('wm-pane-dragging');
      }
      ghost!.style.left = `${ev.clientX + 12}px`;
      ghost!.style.top = `${ev.clientY + 8}px`;
      target = this.dropAt(ev.clientX, ev.clientY);
      this.showDrop(target, paneId);
    };
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      tab.removeEventListener('pointermove', moveTo);
      tab.removeEventListener('pointerup', up);
      tab.removeEventListener('pointercancel', cancel);
      tab.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('keydown', escape, true);
      if (tab.hasPointerCapture(pointer)) tab.releasePointerCapture(pointer);
      ghost?.remove();
      this.drop.hidden = true;
      this.options.root.classList.remove('wm-pane-dragging');
      if (!dragging) {
        // A press without a drag: the tab is chosen.
        if (commit) this.reveal(paneId);
        return;
      }
      if (commit && target) this.move(paneId, target);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      dragging = false;
      finish(false);
    };
    tab.addEventListener('pointermove', moveTo);
    tab.addEventListener('pointerup', up);
    tab.addEventListener('pointercancel', cancel);
    // The tab redrawn away mid-drag (its title changed) loses the pointer: the drag ends rather than staying stuck.
    tab.addEventListener('lostpointercapture', cancel);
    window.addEventListener('keydown', escape, true);
  }

  /** Where a tab dropped at a point (in the window) would go. */
  private dropAt(clientX: number, clientY: number): Drop | null {
    const box = this.options.root.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    // Along a side of the window: only its outermost few pixels, so a group's own edge there (the bottom of Files, say) stays
    // its own; for the bottom, past the panes too (onto the status bar), where there is room to aim.
    const EDGE = 6;
    const BELOW = 40;
    if (x < 0 || y < 0 || x > box.width || y > box.height + BELOW) return null;
    if (y > box.height - EDGE) return { root: 'bottom' };
    if (x < EDGE) return { root: 'left' };
    if (x > box.width - EDGE) return { root: 'right' };
    for (const [id, r] of this.placed.groups) {
      // The divider between two groups counts as the edge of each, so the drop never goes blank on the way across it.
      if (x < r.x - DIVIDER || x > r.x + r.width + DIVIDER || y < r.y - DIVIDER || y > r.y + r.height + DIVIDER) continue;
      // Near a side that another group is on the far side of (the divider between them, header and all): beside it there. Aiming
      // for the line between two panes is how one is put between them, and a tab is dragged along the headers, where the rest of a
      // group's width stacks it.
      const inner = (edge: Edge) => (edge === 'left' ? r.x > EDGE : edge === 'right' ? r.x + r.width < box.width - EDGE : edge === 'top' ? r.y > EDGE : r.y + r.height < box.height - EDGE);
      const near: [Edge, number][] = [
        ['left', x - r.x],
        ['right', r.x + r.width - x],
        ['bottom', r.y + r.height - y],
      ];
      const side = near.filter(([edge, d]) => d < SNAP && inner(edge)).sort((a, b) => a[1] - b[1])[0];
      if (side) return { group: id, edge: side[0] };
      if (x < r.x || x > r.x + r.width || y < r.y || y > r.y + r.height) continue;
      // On the tabs: stacked there, before the tab under the pointer.
      const top = this.chromes.get(id)?.header.hidden ? 0 : HEADER;
      if (top && y < r.y + HEADER) {
        const tabs = [...(this.chromes.get(id)?.tabs.children ?? [])] as HTMLElement[];
        const index = tabs.findIndex((tab) => {
          const tr = tab.getBoundingClientRect();
          return clientX < tr.left + tr.width / 2;
        });
        const group = findGroup(this.layout, id)!;
        const before = index < 0 ? undefined : group.panes.findIndex((p) => p.id === tabs[index].dataset.pane);
        return { group: id, index: before };
      }
      const fx = (x - r.x) / r.width;
      const fy = (y - r.y - top) / Math.max(1, r.height - top);
      const edges: [Edge, number][] = [
        ['left', fx],
        ['right', 1 - fx],
        ['top', fy],
        ['bottom', 1 - fy],
      ];
      const [edge, distance] = edges.sort((a, b) => a[1] - b[1])[0];
      return distance < 0.25 ? { group: id, edge } : { group: id };
    }
    return null;
  }

  /**
   * The box showing where a dragged pane would land: onto tabs, the group it joins; beside a group or along the window's edge,
   * where the pane itself would be drawn once dropped, at the size it would have there.
   */
  private showDrop(drop: Drop | null, paneId?: string): void {
    const r = drop && this.dropRect(drop, paneId);
    this.drop.hidden = !r;
    if (r) setRect(this.drop, r);
  }

  /** How groups are laid out: one with nothing to show takes no room, none goes under its minimum, the document takes the rest. */
  private placeOptions(): PlaceOptions {
    return {
      hidden: (g) => !g.panes.some((p) => this.isAvailable(p)),
      min: (g) => this.groupMin(g),
      grows: (g) => g.panes.some((p) => this.isAvailable(p) && paneKind(p.kind)?.grows),
      divider: DIVIDER,
    };
  }

  private dropRect(drop: Drop, paneId?: string): Rect | null {
    if (!('root' in drop) && !drop.edge) return this.placed.groups.get(drop.group) ?? null;
    const layout = paneId ? this.layoutAfter(paneId, drop) : null;
    if (!layout || layout === this.layout) return null;
    const { root } = this.options;
    const width = root.clientWidth;
    const height = root.clientHeight;
    const placed = place(layout, { x: 0, y: 0, width, height }, this.placeOptions());
    const group = findPane(layout, paneId!)?.group;
    const r = (group && placed.groups.get(group.id)) ?? null;
    return r && !('root' in drop) ? straddle(r, this.placed.groups.get(drop.group), drop.edge!, width, height, DIVIDER) : r;
  }


  // --- Helpers -------------------------------------------------------------------------------------------

  private isAvailable(pane: PaneRef | undefined): boolean {
    if (!pane) return false;
    const spec = paneKind(pane.kind);
    return !!spec && (spec.available?.() ?? true);
  }

  /** The pane a group shows: its active one, or, when that has nothing to show now, the first that has. */
  private shownPane(group: Group): PaneRef | null {
    const active = group.panes[group.active];
    if (this.isAvailable(active)) return active;
    return group.panes.find((p) => this.isAvailable(p)) ?? null;
  }

  private title(pane: PaneRef): string {
    const frame = this.frames.get(pane.id);
    return frame?.view?.title?.() ?? paneKind(pane.kind)?.title() ?? pane.kind;
  }

  private titleOf(paneId: string): string {
    const found = findPane(this.layout, paneId);
    return found ? this.title(found.group.panes[found.index]) : '';
  }

  private titles(): string {
    return panes(this.layout).map((p) => this.title(p)).join('|');
  }

  private groupMin(group: Group): { width: number; height: number } {
    const shown = group.panes.filter((p) => this.isAvailable(p));
    return {
      width: Math.max(0, ...shown.map((p) => paneKind(p.kind)?.min.width ?? 0)),
      height: HEADER + Math.max(0, ...shown.map((p) => paneKind(p.kind)?.min.height ?? 0)),
    };
  }

  private minOf(node: Layout, direction: 'row' | 'column'): number {
    if (node.type === 'group') {
      const m = this.groupMin(node);
      return direction === 'row' ? m.width : m.height;
    }
    const kids = node.children.map((c) => this.minOf(c, direction));
    return node.direction === direction ? kids.reduce((s, m) => s + m, 0) : Math.max(0, ...kids);
  }

  private frameRect(group: Group): Rect | null {
    const r = this.placed.groups.get(group.id);
    if (!r) return null;
    const chrome = this.chromes.get(group.id);
    return chrome && !chrome.header.hidden ? { x: r.x, y: r.y + HEADER, width: r.width, height: r.height - HEADER } : r;
  }

  /** Whether a group already runs along the window's `edge`, the whole of it. */
  private atWindowEdge(groupId: string, edge: Edge): boolean {
    const r = this.placed.groups.get(groupId);
    if (!r) return true;
    const { root } = this.options;
    const w = root.clientWidth;
    const ht = root.clientHeight;
    if (edge === 'left') return r.x <= 0 && r.height >= ht - 1;
    if (edge === 'right') return r.x + r.width >= w - 1 && r.height >= ht - 1;
    if (edge === 'top') return r.y <= 0 && r.width >= w - 1;
    return r.y + r.height >= ht - 1 && r.width >= w - 1;
  }

  /** `pane` in a new group along an edge of the whole window. */
  private atEdge(pane: PaneRef, edge: Edge, size: number, layout = this.layout): Layout {
    const root = clone(layout);
    const group: Group = { type: 'group', id: newId('g'), panes: [pane], active: 0 };
    return normalize(beside(root, root, group, edge, size))!;
  }

  /** Where a pane is, to put it back there: stacked with a pane it shares its group with, or beside the group next to its own. */
  private placeOf(paneId: string): Place {
    const { group } = findPane(this.layout, paneId)!;
    const other = group.panes.find((p) => p.id !== paneId);
    if (other) return { stack: other.id };
    const parent = parentOf(this.layout, group);
    if (!parent) return { beside: '', edge: 'right', size: DEFAULT_SIZE };
    const { split, index } = parent;
    const drawn = this.placed.sizes.get(pathTo(this.layout, split)?.join('/') ?? '')?.[index] || split.sizes[index];
    const after = split.children[index + 1];
    const sibling = after ?? split.children[index - 1];
    const anchor = groups(sibling)[0].panes[0].id;
    const row = split.direction === 'row';
    const edge: Edge = after ? (row ? 'left' : 'top') : row ? 'right' : 'bottom';
    return { beside: anchor, edge, size: drawn };
  }

  /** A layout always keeps the panes that can't be closed (the document). */
  private withFixed(layout: Layout): Layout {
    let out = layout;
    for (const { id: kind } of paneKinds().filter((k) => k.fixed)) {
      if (panes(out).some((p) => p.id === kind)) continue;
      const root = clone(out);
      const group: Group = { type: 'group', id: newId('g'), panes: [{ id: kind, kind }], active: 0 };
      out = normalize(beside(root, root, group, 'right', 600))!;
    }
    return out;
  }

  private load(): Layout | null {
    try {
      const raw = localStorage.getItem(this.options.storageKey);
      if (!raw) return null;
      const saved = JSON.parse(raw) as { version?: number; layout?: unknown; places?: Record<string, Place> };
      if (saved.version !== VERSION) return null;
      if (saved.places && typeof saved.places === 'object') this.places = saved.places;
      const layout = parse(saved.layout, (kind) => !!paneKind(kind));
      return layout && this.withFixed(layout);
    } catch {
      return null;
    }
  }

  private save(): void {
    try {
      localStorage.setItem(this.options.storageKey, JSON.stringify({ version: VERSION, layout: remember(this.layout, this.placed.sizes), places: this.places }));
    } catch {
      // Storage unavailable: the layout lasts for this session only.
    }
  }
}

function setRect(el: HTMLElement, r: Rect): void {
  el.style.left = `${r.x}px`;
  el.style.top = `${r.y}px`;
  el.style.width = `${r.width}px`;
  el.style.height = `${r.height}px`;
}

/**
 * The drop box for a pane put beside `target` on `edge`: where it will be, but when another group is on the far side of that edge,
 * centred on the line between the two, so it plainly goes between them rather than reading as a smaller copy of one (it keeps the
 * size it will have, and stays in the window).
 */
export function straddle(r: Rect, target: Rect | undefined, edge: Edge, width: number, height: number, divider = 0): Rect {
  if (!target) return r;
  const across = edge === 'left' || edge === 'right';
  // The middle of the divider: the same line whichever of the two groups the pointer is over, so the box doesn't jump as it crosses.
  const half = divider / 2;
  const line = edge === 'left' ? target.x - half : edge === 'right' ? target.x + target.width + half : edge === 'top' ? target.y - half : target.y + target.height + half;
  // At the window's own side there is nothing beyond to share the line with: the box stays where the pane will be.
  if (line <= 1 + half || line >= (across ? width : height) - 1 - half) return r;
  if (across) return { ...r, x: Math.max(0, Math.min(width - r.width, line - r.width / 2)) };
  return { ...r, y: Math.max(0, Math.min(height - r.height, line - r.height / 2)) };
}

/** A padding in pixels, or none. */
const px = (n: number): string => (n > 0 ? `${n}px` : '');
