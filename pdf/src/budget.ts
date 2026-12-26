// SPDX-License-Identifier: MIT
// An optional limit on the work a PDF may cause, for reading files where memory is short (a server). A PDF of a few kilobytes can inflate
// to hundreds of megabytes, or hold millions of tiny objects. Nothing is limited unless `withinBudget` is used.
//
// Reading a PDF is synchronous, so the budget in force can be kept here rather than passed through every parser and filter.

export interface Budget {
  /** Bytes that streams may still decode to. */
  bytes: number;
  /** Tokens that may still be read: numbers, strings, names, operators (and characters a font's map spells out). */
  tokens: number;
}

let current: Budget | null = null;

/** Runs `read` (synchronous) with a budget, which it uses up. Past it, streams and objects end early, as damaged ones do. */
export function withinBudget<T>(budget: Budget, read: () => T): T {
  const before = current;
  current = budget;
  try {
    return read();
  } finally {
    current = before;
  }
}

/** Most bytes the next stream may decode to: `most`, or what is left of the budget. */
export const bytesLeft = (most: number): number => (current ? Math.max(0, Math.min(most, current.bytes)) : most);

export function spendBytes(count: number): void {
  if (current) current.bytes -= count;
}

/** Uses up tokens; false when there are none left. */
export const spendTokens = (count: number): boolean => !current || (current.tokens -= count) >= 0;
