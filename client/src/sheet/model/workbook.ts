// A workbook: its sheets, the strings and styles they share, its theme and defined names, and the package it was read from
// (so the writer can copy every part nothing changed). See docs/spreadsheets.md.

import type { OpcPackage, XmlElement } from '@golemdocs/docx';
import { StringPool } from './strings.ts';
import { StyleTable } from './styles.ts';
import { OFFICE_THEME } from './theme.ts';
import type { Theme } from './theme.ts';
import type { Worksheet } from './worksheet.ts';
import type { ExternalBook } from '../externals.ts';
import type { LeftOut } from '../xlsx/removed.ts';

export interface DefinedName {
  name: string;
  /** The formula it stands for (A1 style, without `=`, with the file's prefixes). */
  formula: string;
  /** The sheet it belongs to (index in the workbook's sheet list), or undefined for the whole workbook. */
  sheet?: number;
  hidden?: boolean;
  /** Other attributes of `<definedName>`, as written. */
  attrs?: Record<string, string>;
}

/** A sheet that is not a grid of cells (a chart sheet, a dialog or macro sheet): kept and written back as it was. */
export interface OtherSheet {
  kind: 'chartsheet' | 'dialogsheet' | 'macrosheet';
  name: string;
  sheetId: number;
  state: 'visible' | 'hidden' | 'veryHidden';
}

export type AnySheet = Worksheet | OtherSheet;

export const isWorksheet = (sheet: AnySheet): sheet is Worksheet => !('kind' in sheet);

export class Workbook {
  sheets: AnySheet[] = [];
  strings = new StringPool();
  styles = new StyleTable();
  theme: Theme = OFFICE_THEME;
  names: DefinedName[] = [];
  /** The other workbooks its formulas read, with the values last seen there (externals.ts). */
  externals: ExternalBook[] = [];
  /** Dates count from 1904-01-01 (old Mac workbooks) instead of 1900-01-00. */
  date1904 = false;
  /** The file asks for everything to be calculated when it is opened (`calcPr fullCalcOnLoad`): its values may be stale
   * or missing (a file written by a program that does not calculate). */
  fullCalcOnLoad = false;
  /** Texts written in their cells rather than among the shared strings, with a look of their own for some of their letters or
   * with furigana, by string: what their cells' `<is>` holds, written back as it was. */
  richTexts = new Map<number, string>();
  /** Its results may be older than its cells: a version of this app before 0.71.3 saved it, which left the formulas on
   * sheets it did not write as they were. Calculated once when it is opened; a file saved with this still set is not
   * marked as up to date (`UP_TO_DATE`, write.ts). */
  stale = false;
  activeSheet = 0;
  /** The theme part's XML (colours, fonts and styles a drawing's shapes refer to), or null. */
  themeXml: string | null = null;
  /** Pictures added here and not yet written, by the name their relationship has for them until then (`media:<n>.<ext>`). */
  media = new Map<string, Uint8Array>();
  /** What it was read from, and where each part is in it; null for a workbook made here. */
  source: {
    pkg: OpcPackage;
    /** The main part (xl/workbook.xml) as parsed, written back with the model's changes. */
    workbookPart: string;
    workbookXml: XmlElement;
    /** Each sheet's part name, relationship id, and whether its cells have been read yet. A sheet keeps its one entry
     * while it is deleted, so what a save or a read says in it is known when an undo brings the sheet back. */
    parts: { part: string; rId: string; loaded: boolean }[];
    stylesPart: string | null;
    stringsPart: string | null;
    /** Strings with an id below this are sharedStrings.xml's; the rest were added since and are written inline. */
    sharedCount: number;
    /** Parts sheets here have had, by the kind of the workbook's relationship to them ('' until it is known). Those of
     * sheets not in the workbook (deleted, or their adding undone) are left out of the file; an undo brings them back. */
    had?: Map<string, string>;
    /** A tab with no part in the file was deleted here: the parts nothing points to may have been its (the writer's `looseSheets`). */
    lostDeleted?: boolean;
    /** Two tabs had one part when it was read: parts nothing points to are kept for good. */
    shared?: boolean;
    /** A cell names a shared string that is not there: which strings are in use is not certain. */
    badIndex?: boolean;
    /** The names of the sheets deleted here, in lower case. */
    deleted?: Set<string>;
    /** What nothing in the workbook has any more, left out of the file it was last written as (xlsx/removed.ts). */
    leftOut?: LeftOut;
  } | null = null;
  /** The workbook's own structure changed (sheets added, renamed, moved; names; the 1904 setting). */
  dirty = false;
}
