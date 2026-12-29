// How long opening documents took, and what each open waited for. Always recorded (the Load times overlay only shows it), so a slow open
// can be looked at after it happened: the last ones are kept in this browser, with no names, for this device only. Read them with
// `golem.openTimes()`, or Admin › Debug › Copy Load Times.

const KEY = 'golem.openTimes';
const KEEP = 50;

/** What an open may wait for, in the order it does. */
export const OPEN_STEPS = ['account', 'saving', 'copy', 'download', 'read', 'embeds', 'room', 'fonts', 'body', 'headers'] as const;
export type OpenStep = (typeof OPEN_STEPS)[number];

export interface OpenTime {
  /** When it was asked for (ms since 1970). */
  at: number;
  /** What it is edited as, and its size in bytes (0: not known). */
  kind: string;
  size: number;
  /** What was shown: this browser's copy, the account's version, or this browser's copy while a newer version was fetched. */
  from: 'copy' | 'account' | 'copy, newer on its way' | 'other';
  /** From being asked for until its first page (or all of it, for what has no pages) showed, and until all of it was there. */
  shown: number;
  total: number;
  /** How long each step took, ms. One that took no time is left out. */
  waits: Partial<Record<OpenStep, number>>;
}

/** Times one open, from when it is asked for. */
export class OpenClock {
  readonly at = Date.now();
  readonly start = performance.now();
  from: OpenTime['from'] = 'other';
  size = 0;
  private last = this.start;
  private readonly waits: OpenTime['waits'] = {};
  private shownAt: number | null = null;
  private over = false;

  /** `step` has just ended: it took the time since the step before. */
  mark(step: OpenStep): void {
    const now = performance.now();
    this.add(step, now - this.last);
    this.last = now;
  }

  add(step: OpenStep, ms: number): void {
    if (ms >= 0.5) this.waits[step] = Math.round((this.waits[step] ?? 0) + ms);
  }

  /** Its first page is there. */
  shown(): void {
    this.shownAt ??= performance.now();
  }

  /** All of it is there: kept with the others (once). */
  done(kind: string): void {
    if (this.over) return;
    this.over = true;
    const now = performance.now();
    record({ at: this.at, kind, size: this.size, from: this.from, shown: Math.round((this.shownAt ?? now) - this.start), total: Math.round(now - this.start), waits: this.waits });
  }
}

/** The last opens, oldest first. */
export function openTimes(): OpenTime[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? (kept as OpenTime[]) : [];
  } catch {
    return []; // storage unavailable or spoilt: none
  }
}

function record(time: OpenTime): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...openTimes(), time].slice(-KEEP)));
  } catch {
    // Storage full or unavailable: this one isn't kept.
  }
}

/** The last opens as a table to paste (tabs between the columns). */
export function openTimesTable(times: OpenTime[] = openTimes()): string {
  const rows = times.map((x) => [new Date(x.at).toISOString(), x.kind, x.size, x.from, x.shown, x.total, ...OPEN_STEPS.map((step) => x.waits[step] ?? 0)]);
  return [['when', 'kind', 'bytes', 'from', 'shown ms', 'all ms', ...OPEN_STEPS], ...rows].map((row) => row.join('\t')).join('\n');
}
