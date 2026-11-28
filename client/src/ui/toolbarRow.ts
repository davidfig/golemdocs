// View › Toolbars › Show on One Row (on by default): the Standard and Formatting toolbars share one row, and whatever
// doesn't fit goes behind a "…" button at its end, in one panel, as on a phone. Off, they wrap onto as many rows as
// they need. A format's own toolbars (Sheet, Picture, Draw, Drawing) keep their rows either way. The fitting itself is
// Chrome.fitRow (chrome.ts) with Toolbar.spill (toolbar.ts); what stays in the row is decided here.

const KEY = 'word.toolbarsOneRow';

/** The toolbars that share the row; the others are a format's own and keep theirs. */
export const ROW_TOOLBARS: readonly string[] = ['Standard', 'Formatting'];

export function toolbarsOneRow(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setToolbarsOneRow(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
}

/** A part of the row: where its right edge falls (from the row's left), null when it is hidden, and whether it is a separator. */
export interface RowPart {
  right: number | null;
  separator: boolean;
}

/**
 * How many parts, from the start, stay in the row when it ends at `limit`: every part if they all fit, otherwise
 * those up to the last one that ends within it, without a separator (or hidden parts) left at the end.
 */
export function rowCut(parts: readonly RowPart[], limit: number): number {
  if (parts.every((p) => p.right === null || p.right <= limit)) return parts.length;
  let kept = 0;
  for (let i = 0; i < parts.length; i++) {
    const right = parts[i].right;
    if (right === null) continue;
    if (right > limit) break;
    kept = i + 1;
  }
  while (kept > 0 && (parts[kept - 1].separator || parts[kept - 1].right === null)) kept--;
  return kept;
}
