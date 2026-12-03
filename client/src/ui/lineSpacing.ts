// The labels of the line spacing choices (Format › Line Spacing and the toolbar's list).

import { getLocale } from '../i18n/index.ts';

/** A line spacing as Word lists it: one decimal at least (1.0, 1.5, 2.0), two where it has them (1.15), in the app's language. */
export function lineSpacingLabel(lines: number, locale = getLocale()): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(lines);
}
