// Print Layout or Flow, as the person last chose it for each kind of file (View › Print Layout / Flow, or the status bar's
// buttons): Markdown can open in Flow while Word documents open in Print Layout. Remembered in this browser (and the account,
// settingsSync.ts) and followed by the editor and the site's viewer pages. The third view, the page grid, is never remembered. A mode
// that is on and holds a view (ui/modes.ts) is a layer over these: its view wins, and a choice made under it goes to it.

import type { DocumentKind, ViewMode } from './actions.ts';

export type SavedViewMode = Exclude<ViewMode, 'grid'>;

/** The view chosen for each kind of file, as JSON: `{ "md": "flow", "docx": "print" }`. */
export const VIEWS_KEY = 'word.viewModes';
/** The single view every document shared before views were kept per kind; still the default for a paged kind with none of its own. */
export const LEGACY_VIEW_KEY = 'word.viewMode';

/** Kinds that have no pages of their own, so they open in Flow until another view is chosen for them. */
const FLOW_FIRST = new Set<DocumentKind>(['md', 'txt', 'largetext', 'html', 'mhtml', 'eml', 'ipynb', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'epub', 'fb2']);

/** A layer over the saved views (a mode that is on, ui/modes.ts): its view wins for every kind, and a choice made while it holds one goes to it. */
export interface ViewLayer {
  view(): SavedViewMode | null;
  /** Takes the choice if the layer holds a view (true). */
  set(view: SavedViewMode): boolean;
}

let layer: ViewLayer | null = null;

export function setViewLayer(next: ViewLayer | null): void {
  layer = next;
}

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function storage(): Store | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function parseView(value: unknown): SavedViewMode | null {
  // 'normal' is Flow's earlier name.
  if (value === 'flow' || value === 'normal') return 'flow';
  if (value === 'print') return 'print';
  return null;
}

/** The views saved per kind, leaving out anything that isn't one. */
export function readViewModes(store: Store | null = storage()): Partial<Record<DocumentKind, SavedViewMode>> {
  const views: Partial<Record<DocumentKind, SavedViewMode>> = {};
  try {
    const parsed: unknown = JSON.parse(store?.getItem(VIEWS_KEY) ?? 'null');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [kind, value] of Object.entries(parsed)) {
        const view = parseView(value);
        if (view) views[kind as DocumentKind] = view;
      }
    }
  } catch {
    // Unreadable: as if nothing were saved.
  }
  return views;
}

/**
 * The view a file of this kind opens in: the one chosen for its kind; with none, Flow for a kind with no pages of its own, and
 * for the others the single view chosen before views were kept per kind. With nothing saved at all, a phone-sized screen starts
 * in Flow (a page shrunk to fit is unreadable there) and a larger one in Print Layout.
 */
export function savedViewMode(kind: DocumentKind, store: Store | null = storage(), narrow = narrowScreen()): SavedViewMode {
  const forced = layer?.view();
  if (forced) return forced;
  const own = readViewModes(store)[kind];
  if (own) return own;
  if (FLOW_FIRST.has(kind)) return 'flow';
  let legacy: SavedViewMode | null = null;
  try {
    legacy = parseView(store?.getItem(LEGACY_VIEW_KEY) ?? null);
  } catch {
    // Storage unavailable.
  }
  return legacy ?? (narrow ? 'flow' : 'print');
}

/** Remembers the view chosen for this kind of file, leaving the other kinds as they are. */
export function saveViewMode(kind: DocumentKind, view: SavedViewMode, store: Store | null = storage()): void {
  if (layer?.set(view)) return;
  try {
    store?.setItem(VIEWS_KEY, JSON.stringify({ ...readViewModes(store), [kind]: view }));
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
}

function narrowScreen(): boolean {
  try {
    return window.matchMedia('(max-width: 720px)').matches;
  } catch {
    return false;
  }
}
