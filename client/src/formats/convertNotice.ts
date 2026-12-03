// What File › Convert To says once the document opens in its new format: what the document keeps, and what a downloaded
// file of that format leaves out. It must be true of every format (see docs/formats.md), so each one is placed here by what its
// writer really leaves out.

/** Formats whose file holds the text and its structure but not pictures (each writer leaves them out). */
const NO_PICTURES: ReadonlySet<string> = new Set(['tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2', 'ipynb']);

/** The message key (under `app.`) said after converting to `to`. */
export function switchedNoticeKey(to: string): string {
  if (to === 'pdf') return 'app.switchedPdf';
  if (to === 'md') return 'app.switchedMd';
  // Plain text keeps only the words, in the document as well as in a file: asked first (see `app.convertTxtBody`).
  if (to === 'txt') return 'app.switchedTxt';
  if (to === 'html') return 'app.switchedHtml';
  if (to === 'opml') return 'app.switchedOutline';
  // A CSV or TSV is a sheet made from the document's first table, as an Excel workbook is.
  if (to === 'csv' || to === 'tsv') return 'app.switchedDelimited';
  if (NO_PICTURES.has(to)) return 'app.switchedMarkup';
  if (to === 'jpeg' || to === 'webp') return 'app.switchedPictureLossy';
  return 'app.switchedLossless';
}

/** Whether converting from `from` to `to` throws something away for good, so the person is asked first. */
export function convertLosesContent(from: string, to: string): boolean {
  return to === 'txt' && from !== 'txt';
}
