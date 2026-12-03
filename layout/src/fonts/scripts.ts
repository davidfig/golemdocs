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

const SPACE = /\p{Z}/u;

/** Whether a character no font has is drawn as MISSING_GLYPH: anything but controls, spaces and characters meant to be invisible. */
export function showsMissing(cp: number): boolean {
  return cp > 0x20 && cp !== 0xfffc && !(cp >= 0x7f && cp <= 0x9f) && !isInvisible(cp) && !SPACE.test(String.fromCodePoint(cp));
}
