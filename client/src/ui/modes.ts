// Modes (View › Modes): a named set of view choices, such as Writing (Flow, a medium line, focus mode and typewriter scrolling),
// turned on and off with one key. A mode is a layer over the saved choices, never a change to them: while it is on, the choices it
// holds win, and a change to one of them (a narrower line chosen while writing) goes to the mode. Turning it off takes the layer
// away, so the view is again exactly as it was. The modes follow the account (MODES_KEY, settingsSync.ts); which one is on is this
// device's (ACTIVE_MODE_KEY), so writing on a laptop changes nothing on another computer.
//
// Flow's choices read the layer through `setFlowLayer` (flowOptions.ts), Print Layout or Flow through `setViewLayer` (viewMode.ts);
// the toolbars, the status bar and full screen are main.ts's, which asks `modeValue` and hands changes to `setModeValue`.

import { t } from '../i18n/index.ts';
import { LINE_LENGTHS, rereadFlowOptions, setFlowLayer, TYPEWRITER_POSITIONS, type FlowOptions, type LineLength, type TypewriterAt } from './flowOptions.ts';
import { setViewLayer, type SavedViewMode } from './viewMode.ts';

export const MODES_KEY = 'golem.modes';
export const ACTIVE_MODE_KEY = 'golem.activeMode';

/** What a mode may hold, in the order the Edit Modes dialog lists them. */
export const MODE_SETTINGS = ['view', 'lineLength', 'focus', 'typewriter', 'typewriterAt', 'typewriterCaret', 'pageBreaks', 'outline', 'toolbars', 'footer', 'fullScreen'] as const;
export type ModeSetting = (typeof MODE_SETTINGS)[number];

export interface ModeValues {
  view?: SavedViewMode;
  lineLength?: LineLength;
  focus?: boolean;
  typewriter?: boolean;
  typewriterAt?: TypewriterAt;
  typewriterCaret?: boolean;
  pageBreaks?: boolean;
  outline?: boolean;
  toolbars?: boolean;
  footer?: boolean;
  fullScreen?: boolean;
}

export interface Mode {
  id: string;
  /** The name the person gave it; '' for the built-in Writing mode's own (translated) name. */
  name: string;
  values: ModeValues;
}

/** The mode every account starts with. */
export const WRITING_ID = 'writing';
export const writingMode = (): Mode => ({ id: WRITING_ID, name: '', values: { view: 'flow', lineLength: 'medium', focus: true, typewriter: true } });

const FLOW_SETTINGS = ['lineLength', 'focus', 'typewriter', 'typewriterAt', 'typewriterCaret', 'pageBreaks', 'outline'] as const satisfies readonly (keyof FlowOptions & ModeSetting)[];
const BOOLEANS = new Set<ModeSetting>(['focus', 'typewriter', 'typewriterCaret', 'pageBreaks', 'outline', 'toolbars', 'footer', 'fullScreen']);

/** A value a mode may hold for `key`, or undefined for anything else. */
function validValue(key: ModeSetting, value: unknown): ModeValues[ModeSetting] | undefined {
  if (BOOLEANS.has(key)) return typeof value === 'boolean' ? value : undefined;
  if (key === 'view') return value === 'flow' || value === 'print' ? value : undefined;
  if (key === 'lineLength') return LINE_LENGTHS.includes(value as LineLength) ? (value as LineLength) : undefined;
  if (key === 'typewriterAt') return TYPEWRITER_POSITIONS.includes(value as TypewriterAt) ? (value as TypewriterAt) : undefined;
  return undefined;
}

/** The values of a mode as kept, leaving out anything that isn't one. */
export function parseValues(raw: unknown): ModeValues {
  const values: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object') return values;
  for (const key of MODE_SETTINGS) {
    const value = validValue(key, (raw as Record<string, unknown>)[key]);
    if (value !== undefined) values[key] = value;
  }
  return values as ModeValues;
}

/** The modes as kept: with nothing kept, the built-in Writing mode; an unreadable entry is left out. */
export function parseModes(raw: string | null): Mode[] {
  if (raw === null) return [writingMode()];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [writingMode()];
  }
  if (!Array.isArray(list)) return [writingMode()];
  const out: Mode[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, name, values } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: typeof name === 'string' ? name : '', values: parseValues(values) });
  }
  return out;
}

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const store = (key: string, value: string | null): void => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the change lasts for this session only.
  }
};

let list: Mode[] = parseModes(stored(MODES_KEY));
let activeId: string | null = stored(ACTIVE_MODE_KEY);
const listeners = new Set<() => void>();

const findMode = (id: string | null): Mode | null => (id === null ? null : (list.find((mode) => mode.id === id) ?? null));

/** The name a mode shows by. */
export const modeName = (mode: Mode): string => mode.name.trim() || (mode.id === WRITING_ID ? t('modes.writing') : t('modes.untitled'));

/** Every mode, in the order the menu lists them. */
export const modes = (): readonly Mode[] => list;

/** The mode that is on, or null. */
export const activeMode = (): Mode | null => findMode(activeId);

/** Calls `listener` whenever a mode changes, is added or taken away, or is turned on or off, here or from the account. Returns what stops it. */
export function onModesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function changed(): void {
  // Flow's choices are a layer of the mode's: they are read again, and their own listeners told.
  rereadFlowOptions();
  for (const listener of listeners) listener();
}

function save(): void {
  store(MODES_KEY, JSON.stringify(list));
}

/** Turns a mode on (null: none). */
export function setActiveMode(id: string | null): void {
  const next = findMode(id)?.id ?? null;
  if (next === (activeMode()?.id ?? null)) return;
  activeId = next;
  store(ACTIVE_MODE_KEY, next);
  changed();
}

/** A mode's key: turns it on, or off when it already is. */
export function toggleMode(id: string): void {
  setActiveMode(activeMode()?.id === id ? null : id);
}

/** The value the mode that is on holds for `key`, or undefined (no mode is on, or it leaves this one alone). */
export function modeValue<K extends ModeSetting>(key: K): ModeValues[K] | undefined {
  return activeMode()?.values[key];
}

/** A change to `key` while a mode is on that holds it: kept in the mode (true). False leaves it to the saved choices. */
export function setModeValue<K extends ModeSetting>(key: K, value: ModeValues[K]): boolean {
  const mode = activeMode();
  if (!mode || mode.values[key] === undefined) return false;
  if (mode.values[key] === value) return true;
  updateMode(mode.id, { values: { ...mode.values, [key]: value } });
  return true;
}

/** Adds a mode and returns it. */
export function addMode(name: string, values: ModeValues): Mode {
  const ids = new Set(list.map((mode) => mode.id));
  let id = `mode-${Date.now().toString(36)}`;
  for (let n = 2; ids.has(id); n++) id = `mode-${Date.now().toString(36)}-${n}`;
  const mode: Mode = { id, name, values: parseValues(values) };
  list = [...list, mode];
  save();
  changed();
  return mode;
}

/** Renames a mode or changes what it holds. */
export function updateMode(id: string, change: { name?: string; values?: ModeValues }): void {
  const mode = findMode(id);
  if (!mode) return;
  const next: Mode = { ...mode, ...(change.name !== undefined && { name: change.name }), ...(change.values && { values: parseValues(change.values) }) };
  list = list.map((m) => (m.id === id ? next : m));
  save();
  changed();
}

/** Takes a mode away (turning it off first if it is on). */
export function deleteMode(id: string): void {
  if (!findMode(id)) return;
  if (activeId === id) {
    activeId = null;
    store(ACTIVE_MODE_KEY, null);
  }
  list = list.filter((mode) => mode.id !== id);
  save();
  changed();
}

/** The modes changed in the account: follows them. A mode that is on but was taken away elsewhere is turned off here. */
export function rereadModes(): void {
  list = parseModes(stored(MODES_KEY));
  if (activeId !== null && !findMode(activeId)) {
    activeId = null;
    store(ACTIVE_MODE_KEY, null);
  }
  changed();
}

// The layers. A mode's view holds for every kind of file that has both views; what can't show Flow (a picture, a PDF's own pages)
// ignores it, as it ignores a saved Flow.
setFlowLayer({
  values() {
    const values = activeMode()?.values;
    if (!values) return {};
    const out: Partial<FlowOptions> = {};
    for (const key of FLOW_SETTINGS) if (values[key] !== undefined) (out as Record<string, unknown>)[key] = values[key];
    return out;
  },
  set: (key, value) => (FLOW_SETTINGS as readonly string[]).includes(key) && setModeValue(key as (typeof FLOW_SETTINGS)[number], value as never),
});
setViewLayer({
  view: () => modeValue('view') ?? null,
  set: (view) => setModeValue('view', view),
});
