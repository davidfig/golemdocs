// SPDX-License-Identifier: MIT
// The script pages: symbols and the writing systems no family's font has (Arabic, Hebrew, Thai, the Indic scripts,
// Armenian, Georgian...), one Noto Sans font per page (scripts/fonts/sources.ts). They are every run's last fallback
// before the CJK and emoji pages, whatever its font, and a page loads only for a document using one of its characters.

import { isInvisible } from './emoji.ts';

/** The font page group the script pages are in (ManifestFamily.page.group). */
export const SCRIPTS_GROUP = 'scripts';

/**
 * What a character no loaded font has is drawn as: a white square (in every core atlas of the fallback family), so the
 * text visibly holds something rather than a blank gap.
 */
export const MISSING_GLYPH = 0x25a1;

/**
 * Whether a script page holds symbols (Noto Sans Math, Symbols, Symbols 2) rather than a writing system. Their line
 * metrics are sized for tall operators (Noto Sans Math's win ascent and descent add up to 5.6em), so a line using one
 * of their characters grows only as far as that glyph's ink, not to the font's line height.
 */
export function isSymbolPage(familyId: string): boolean {
  return familyId.startsWith('noto-sans-math') || familyId.startsWith('noto-sans-symbols');
}

const SPACE = /\p{Z}/u;

/** Whether a character no font has is drawn as MISSING_GLYPH: anything but controls, spaces and characters meant to be invisible. */
export function showsMissing(cp: number): boolean {
  return cp > 0x20 && cp !== 0xfffc && !(cp >= 0x7f && cp <= 0x9f) && !isInvisible(cp) && !SPACE.test(String.fromCodePoint(cp));
}
