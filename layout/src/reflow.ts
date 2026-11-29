// SPDX-License-Identifier: MIT
// Flow view: the text reflows to the window instead of the sheet. While a width is set, every
// section is laid out as one column, with no headers or footers; the page height stays as it was,
// so the document is cut into pieces drawn edge to edge, with no margin at the cuts, and page and
// section breaks are ignored: it reads as one continuous page.
//
// The text is a column at most `measure` characters wide (measured in the document's body text
// size), so a wide screen doesn't get lines too long to read. The pieces are as wide as that column
// and its slim sides (or the window, when the window is narrower), and the app centres them: a zoom
// that leaves the column narrower than the window only scales what is drawn, with no new layout.
// Where a page or section break would start a page, a faint dashed rule can be drawn (`breaks`).

/** How Flow lays text out, as set by the app. */
export interface ReflowSettings {
  /** The window's width in points, or null for the document's own page sizes (Flow off). */
  width: number | null;
  /** The longest line, in characters of body text; null fills the window. */
  measure?: number | null;
  /** Draw a rule where a page or section break falls. */
  breaks?: boolean;
}

/** Flow's settings as they apply: every field known. A document can have its own (`LayoutSession.reflow`, one per pane). */
export interface Reflow {
  width: number | null;
  measure: number | null;
  breaks: boolean;
}

let width: number | null = null;
let measure: number | null = null;
let breaks = false;

/** The width in points to lay sections out at, or null for the document's own page sizes. */
export const reflowWidth = (): number | null => width;

/** The longest line in characters, or null to fill the window. */
export const reflowMeasure = (): number | null => measure;

/** Whether page and section breaks show as a rule. */
export const reflowBreaks = (): boolean => breaks;

/** The settings set with `setReflow`: what a document without settings of its own is laid out with. */
export const reflowDefaults = (): Reflow => ({ width, measure, breaks });

/** `settings` applied over `base`, as `setReflow` applies them: a field left out stays as it was. */
export function withReflow(base: Reflow, settings: ReflowSettings): Reflow {
  return {
    width: settings.width === null ? null : Math.max(settings.width, 144),
    measure: settings.measure === undefined ? base.measure : settings.measure === null ? null : Math.max(20, Math.round(settings.measure)),
    breaks: settings.breaks ?? base.breaks,
  };
}

/** Turns reflow on (a width in points) or off (null). The caller lays the document out again. */
export function setReflowWidth(value: number | null): void {
  width = value === null ? null : Math.max(value, 144);
}

/** Sets everything Flow needs at once. The caller lays the document out again. */
export function setReflow(settings: ReflowSettings): void {
  ({ width, measure, breaks } = withReflow(reflowDefaults(), settings));
}

/** Least space left and right of the text, in points. */
export const REFLOW_SIDE = 24;
/** Space above the first piece, in points: a full window gets more room, as a reading page would. */
export const REFLOW_VERTICAL = 12;
export const REFLOW_VERTICAL_MEASURED = 48;
/** Room a break rule takes: half above it, half below. */
export const REFLOW_BREAK_GAP = 18;

/**
 * An average character's width as a share of the font size. Latin body faces average about half an
 * em per character, spaces included, so 70 characters of 11 pt text is about 385 pt.
 */
const CHAR_EM = 0.5;

/**
 * How wide the pieces are for body text of `bodySize` points: the window's width, or with a measure, at most the column and its
 * sides. Null while Flow is off. Two settings that give the same width lay the document out the same way.
 */
export function reflowPieceWidth(bodySize: number, flow: Reflow = reflowDefaults()): number | null {
  if (flow.width === null) return null;
  if (flow.measure === null) return flow.width;
  return Math.min(flow.width, Math.max(36, Math.ceil(flow.measure * bodySize * CHAR_EM)) + 2 * REFLOW_SIDE);
}
