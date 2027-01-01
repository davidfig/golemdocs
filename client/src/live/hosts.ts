// Which files may hold live blocks or embeds, by name: only these are read to find out. A document of any text format can (all are kept as the
// one model once edited, a CSV file too), and so can a workbook, a drawing and a PDF (storedUpdate.ts). What can't is listed, so that an ending
// that isn't known ("Notes for J.Smith", "Plan v1.2") counts as one that can: pictures, sound, slides, and files that aren't documents here.

import { isMediaName } from '../media/mediaFiles.ts';

const CANNOT =
  /\.(png|jpe?g|webp|gif|bmp|ico|icns|heic|heif|avif|tiff?|jxl|psd|psb|xcf|kra|eps|dng|cr2|cr3|nef|arw|pptx|pptm|potx|potm|ppsx|ppsm|ppt|odp|ods|xls|xlsb|zip|7z|rar|tar|t?gz|bz2|xz|zst|dmg|pkg|iso|exe|msi|apk|ipa|jar|wasm|sqlite|ttf|otf|ttc|woff2?|aiff?|wma|mid|midi|avi|wmv|mpe?g|3gp)$/i;
const NO_EMBEDS = /\.(xlsx|xlsm|xltx|xltm|svgz?|pdf)$/i;

/** Whether a document of this name may have live blocks. */
export const mayHoldLive = (name: string): boolean => !CANNOT.test(name) && !isMediaName(name);

/** Whether a document of this name may be text with other notes embedded in it. */
export const mayHoldEmbeds = (name: string): boolean => mayHoldLive(name) && !NO_EMBEDS.test(name);
