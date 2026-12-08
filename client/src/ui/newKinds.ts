// The types a new document can be made in from nothing, and which was used last: New makes the
// one used last, and the list beside it shows them most recently used first.

import type { DocumentSource } from '../layout/protocol.ts';
import { sourceFromFile } from '../formats/source.ts';
import type { DocumentKind } from './actions.ts';
import type { PopupItem } from './popupMenu.ts';
import { CONVERT_ORDER, FORMATS, convertTargets, formatGroup } from './formats.ts';
import { tidyGroups } from './menuGroups.ts';
import { fileIconSvg, fileKind } from './fileIcons.ts';
import { t } from '../i18n/index.ts';

/** Every type a document can be converted to, so every one it can be made in; Word is the default of a browser that has never made another. */
export const NEW_KINDS: readonly DocumentKind[] = CONVERT_ORDER;

/** The types that open straight from an empty file; any other is made by converting a blank Word document. */
const EMPTY_TEXT = new Set<DocumentKind>(['md', 'txt', 'mediawiki', 'textile', 'tex', 'typst', 'adoc', 'rst', 'org', 'html']);

/** Kept in this browser and followed to the others (see settingsSync.ts). */
export const NEW_KINDS_KEY = 'golem.newKinds';

function stored(): DocumentKind[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(NEW_KINDS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((k): k is DocumentKind => NEW_KINDS.includes(k)) : [];
  } catch {
    return [];
  }
}

/** Every type a new document can be, the ones used before first (last used first), then the rest as listed. */
export function newKindOrder(): DocumentKind[] {
  const used = stored();
  return [...used, ...NEW_KINDS.filter((k) => !used.includes(k))].filter((k, i, all) => all.indexOf(k) === i);
}

/**
 * New's list of types (the toolbar's): the ones used last, then every other type in the groups and order Convert To lists them
 * in ('separator' between groups), so a type is where it is in that menu.
 */
export function newKindList(): (DocumentKind | 'separator')[] {
  const recent = stored().slice(0, RECENT_NEW_KINDS);
  const list: (DocumentKind | 'separator')[] = [...recent];
  let group: string | null = null;
  for (const kind of convertTargets('docx')) {
    if (!NEW_KINDS.includes(kind) || recent.includes(kind)) continue;
    if (formatGroup(kind) !== group) {
      group = formatGroup(kind);
      list.push('separator');
    }
    list.push(kind);
  }
  return tidyGroups(list);
}

/** The type New makes: the one used last. */
export const lastNewKind = (): DocumentKind => newKindOrder()[0];

/**
 * Types that are opened far more than made: opening one doesn't make New make it (a blank PDF or picture is rarely wanted, and
 * New's list would start with them while one is open). Made with New, they are remembered as any type is.
 */
const OPENED_NOT_MADE = new Set<DocumentKind>(['pdf', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz', 'epub']);

/** Notes that a document of this type was opened: New makes it next, unless it is one that is opened far more than made. */
export function rememberOpenedKind(kind: DocumentKind): void {
  if (!OPENED_NOT_MADE.has(kind)) rememberNewKind(kind);
}

/** Notes that a document of this type was made (other types, such as a large text file, aren't offered). */
export function rememberNewKind(kind: DocumentKind): void {
  if (!NEW_KINDS.includes(kind) || stored()[0] === kind) return;
  try {
    localStorage.setItem(NEW_KINDS_KEY, JSON.stringify([kind, ...stored().filter((k) => k !== kind)]));
  } catch {
    // Not remembered: New makes the same as before.
  }
}

/** A new, empty document of this type, called `name` (without its extension): a blank Word document, or the empty text file; `converted` when it is a Word one that is to be converted to `kind` once open. */
export function blankSource(kind: DocumentKind, name: string): { source: DocumentSource; converted: boolean } {
  const text = EMPTY_TEXT.has(kind) ? sourceFromFile(`${name}${FORMATS[kind].extensions[0]}`, new ArrayBuffer(0)) : null;
  return text ? { source: text, converted: false } : { source: { kind: 'blank', name }, converted: kind !== 'docx' };
}

/**
 * The name of a new document: `base` (Document) and the next number after the highest already in use, by `taken` (the names
 * in the library, with or without their extensions) and by `last` (the last number this page gave, for one not listed yet).
 * Never one that is taken, after a reload too.
 */
export function untitledNumber(base: string, taken: readonly string[], last = 0): number {
  const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)(?:\\.[^.]*)?$`, 'i');
  let highest = last;
  for (const name of taken) {
    const m = pattern.exec(name.trim());
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return highest + 1;
}

/** The label of a type in the lists of types: its name and extension. */
export const newKindLabel = (kind: DocumentKind): string => `${FORMATS[kind].label} (${FORMATS[kind].extensions[0]})`;

/** The picture of a type: the one its files show in the file lists. */
export const newKindIcon = (kind: DocumentKind): string => fileIconSvg(fileKind(`new${FORMATS[kind].extensions[0]}`));

/** The picture of a type as an icon, drawn like the toolbar's (and turned grey with them). `button`: at a toolbar button's size. */
export function newKindIconElement(kind: DocumentKind, button = false): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = button ? 'icon wm-file-icon' : 'icon';
  el.innerHTML = newKindIcon(kind);
  return el;
}

/** How many of the types used last a context menu offers straight away, before the list of all of them. */
export const RECENT_NEW_KINDS = 3;

/** Context menu rows, one per type, in New's list's order and groups (`newKindList`), so the two lists are the same. */
export const newKindItems = (make: (kind: DocumentKind) => void): PopupItem[] =>
  newKindList().map((kind): PopupItem => (kind === 'separator' ? kind : { label: newKindLabel(kind), icon: newKindIcon(kind), run: () => make(kind) }));

/** The types used last, up to `RECENT_NEW_KINDS`, last first; just the default (Word) before any has been used. */
export function recentNewKinds(): DocumentKind[] {
  const used = stored().slice(0, RECENT_NEW_KINDS);
  return used.length ? used : [lastNewKind()];
}

/** A context menu's New rows: the types used last, each its own row, then every type in a submenu. */
export function newMenuItems(make: (kind: DocumentKind) => void): PopupItem[] {
  const recent = recentNewKinds().map((kind): PopupItem => ({ label: t('panels.dashboard.newKind', { type: newKindLabel(kind) }), icon: newKindIcon(kind), run: () => make(kind) }));
  return [...recent, { label: t('panels.dashboard.newBlank'), items: newKindItems(make), search: t('panels.dashboard.searchTypes') }];
}
