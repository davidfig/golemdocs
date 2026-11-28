// The outline panel's list of headings (ui/outlinePanel.ts), kept apart from its DOM so it can be tested.

export interface OutlineHeading {
  level: number;
  text: string;
  /** Its index among the body's paragraphs. */
  paragraph: number;
}

/** The heading a paragraph is under: the last one at or before it, or -1 before the first. */
export function headingAt(headings: readonly OutlineHeading[], paragraph: number): number {
  let lo = 0;
  let hi = headings.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (headings[mid].paragraph <= paragraph) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Whether two lists of headings would show the same. */
export function sameHeadings(a: readonly OutlineHeading[], b: readonly OutlineHeading[]): boolean {
  return a.length === b.length && a.every((x, i) => x.level === b[i].level && x.text === b[i].text && x.paragraph === b[i].paragraph);
}
