// Flow view's choices (Tools › Options › View, and View › Flow Options): how long a line may get, whether page breaks show as a
// rule, focus mode, typewriter scrolling, and the outline panel. The choices of look follow the account (settingsSync.ts), kept
// as one JSON value under FLOW_KEY; a choice missing from it (an older copy, or none at all) takes its default. Whether the
// outline panel is open is this screen's layout, as the pages panel's is, so it stays on this device, under OUTLINE_KEY.

export const FLOW_KEY = 'word.flow';
export const OUTLINE_KEY = 'word.outline';

/** How long a line of body text may get in Flow, in characters; 'full' fills the window as Flow did before. */
export type LineLength = 'narrow' | 'medium' | 'wide' | 'full';
export const LINE_LENGTHS: readonly LineLength[] = ['narrow', 'medium', 'wide', 'full'];
const CHARACTERS: Record<LineLength, number | null> = { narrow: 60, medium: 75, wide: 95, full: null };

export interface FlowOptions {
  lineLength: LineLength;
  /** A faint rule where a page or section break falls. */
  pageBreaks: boolean;
  /** Fade everything but the paragraph being written. */
  focus: boolean;
  /** Keep the line being written at the middle of the window. */
  typewriter: boolean;
  /** The outline panel, beside the document, lists its headings. */
  outline: boolean;
}

export const FLOW_DEFAULTS: FlowOptions = { lineLength: 'full', pageBreaks: true, focus: false, typewriter: false, outline: false };

/** The options as kept, any missing or unreadable one taking its default. */
export function parseFlowOptions(raw: string | null): FlowOptions {
  let saved: Partial<Record<keyof FlowOptions, unknown>> = {};
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (value && typeof value === 'object') saved = value;
  } catch {
    // Unreadable: the defaults.
  }
  const flag = (key: 'pageBreaks' | 'focus' | 'typewriter' | 'outline') => (typeof saved[key] === 'boolean' ? saved[key] : FLOW_DEFAULTS[key]);
  return {
    lineLength: LINE_LENGTHS.includes(saved.lineLength as LineLength) ? (saved.lineLength as LineLength) : FLOW_DEFAULTS.lineLength,
    pageBreaks: flag('pageBreaks'),
    focus: flag('focus'),
    typewriter: flag('typewriter'),
    outline: flag('outline'),
  };
}

/** The longest line in characters for a line length, or null to fill the window. */
export const lineCharacters = (length: LineLength): number | null => CHARACTERS[length];

const read = (): FlowOptions => {
  try {
    return { ...parseFlowOptions(localStorage.getItem(FLOW_KEY)), outline: localStorage.getItem(OUTLINE_KEY) === '1' };
  } catch {
    return { ...FLOW_DEFAULTS };
  }
};

let options = read();
const listeners = new Set<() => void>();

export const flowOptions = (): Readonly<FlowOptions> => options;

/** Calls `listener` whenever a choice changes, here or from the account. */
export const onFlowOptionsChange = (listener: () => void): void => void listeners.add(listener);

/** The saved choices changed (they came from the account): follows them. */
export function rereadFlowOptions(): void {
  options = read();
  for (const listener of listeners) listener();
}

export function setFlowOption<K extends keyof FlowOptions>(key: K, value: FlowOptions[K]): void {
  if (options[key] === value) return;
  options = { ...options, [key]: value };
  try {
    if (key === 'outline') localStorage.setItem(OUTLINE_KEY, value ? '1' : '0');
    else {
      const { outline: _, ...synced } = options;
      localStorage.setItem(FLOW_KEY, JSON.stringify(synced));
    }
  } catch {
    // The choice is not kept.
  }
  for (const listener of listeners) listener();
}
