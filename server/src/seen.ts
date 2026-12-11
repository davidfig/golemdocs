// What the person has seen of their documents, on any of their devices: /api/seen and /api/changes (docs/unread.md). A document is
// unread when it changed (its `updated_at`, the server's clock) after the version they last saw. Kept in their own database, so every
// device agrees; without one (no sync) there is only this device, and nothing is unread.
//
// What counts as seen is the app's call: it marks what is open on screen, and what the person made or brought in there. Saves from
// outside the app (an agent writing in the vault folder, someone else's edit) are never marked, so they show as unread.

import { HttpError, json, perChunk } from './http.ts';
import type { UserDb } from './userDb.ts';

/** Marks kept at most; the ones seen longest ago go first (those documents fall back on the baseline). */
export const MAX_MARKS = 20_000;
/** Marks one request may send. */
export const MAX_PER_REQUEST = 500;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Comments kept per document, and in all; past either, the ones seen longest ago go first. */
export const MAX_COMMENTS_PER_DOC = 5_000;
export const MAX_COMMENTS = 100_000;
/** A comment's key (`commentKey` in client/src/unread.ts); '' only records that the document has a record. */
const COMMENT_KEY = /^[0-9a-z]{0,32}$/;
/** Rows one statement writes: D1 binds at most 100 parameters, and a row takes three. */
const ROWS_PER_STATEMENT = 30;

/** `rows` split into statements of at most ROWS_PER_STATEMENT rows: `sql` gets the `(…), (…)` list, `row` each row's parameters. */
function perRows<T>(rows: readonly T[], sql: (values: string) => string, tuple: string, row: (r: T) => unknown[]): { sql: string; params: unknown[] }[] {
  const out: { sql: string; params: unknown[] }[] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(i, i + ROWS_PER_STATEMENT);
    out.push({ sql: sql(chunk.map(() => tuple).join(', ')), params: chunk.flatMap(row) });
  }
  return out;
}

interface MarkRow {
  doc_id: string;
  version: number;
}

export interface SeenAnswer {
  /** False without the person's own database: nothing is kept, so nothing is unread. */
  kept: boolean;
  /** Everything changed before this counts as seen. */
  before: number;
  /** Per document, the version last seen; negative: marked unread since, the version last seen being its opposite (0: not known). */
  marks: Record<string, number>;
  /** The documents and folders whose updates aren't tracked: they (and all that is in those folders) never show as unread. */
  muted: string[];
  /** Changes whenever any device marks something: compare with /api/changes' `seen` to know when to read this again. */
  stamp: number;
}

function idList(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PER_REQUEST || !value.every((v) => typeof v === 'string' && ID.test(v))) throw new HttpError(400, 'expected a list of document ids');
  return value as string[];
}

function readList(value: unknown): { id: string; version: number }[] {
  if (value === undefined) return [];
  const ok =
    Array.isArray(value) &&
    value.length <= MAX_PER_REQUEST &&
    value.every((v) => v && typeof v === 'object' && typeof v.id === 'string' && ID.test(v.id) && typeof v.version === 'number' && Number.isSafeInteger(v.version) && v.version > 0);
  if (!ok) throw new HttpError(400, 'expected [{ id, version }]');
  return value as { id: string; version: number }[];
}

/** The baseline, made the first time it is asked for: everything there is already counts as seen. */
async function baseline(db: UserDb): Promise<{ before: number; changedAt: number }> {
  const now = Date.now();
  // `all`, not `run`: marks change no documents, so the cached lists stay.
  await db.all('INSERT OR IGNORE INTO seen_baseline (id, seen_before, changed_at) VALUES (1, ?, ?)', [now, now]);
  const row = await db.first<{ seen_before: number; changed_at: number }>('SELECT seen_before, changed_at FROM seen_baseline WHERE id = 1', []);
  return { before: row!.seen_before, changedAt: row!.changed_at };
}

/**
 * Whether the person had seen this version of a document (its `updated_at`): their mark is at it or later, or, with no mark, it is older
 * than the baseline. False while nothing is kept (they never asked for their marks).
 */
export async function sawVersion(db: UserDb, docId: string, version: number): Promise<boolean> {
  const mark = await db.first<{ version: number }>('SELECT version FROM seen_marks WHERE doc_id = ?', [docId]);
  // Marked unread since (negative) still saw what it saw.
  if (mark) return mark.version !== 0 && Math.abs(mark.version) >= version;
  const base = await db.first<{ seen_before: number }>('SELECT seen_before FROM seen_baseline WHERE id = 1', []);
  return !!base && version <= base.seen_before;
}

async function stampOf(db: UserDb, changedAt: number): Promise<number> {
  const row = await db.first<{ latest: number | null; comments: number | null }>(
    'SELECT (SELECT MAX(seen_at) FROM seen_marks) AS latest, (SELECT MAX(seen_at) FROM seen_comments) AS comments',
    [],
  );
  return Math.max(changedAt, row?.latest ?? 0, row?.comments ?? 0);
}

async function answer(db: UserDb): Promise<SeenAnswer> {
  const { before, changedAt } = await baseline(db);
  const rows = await db.all<MarkRow>('SELECT doc_id, version FROM seen_marks', []);
  const marks: Record<string, number> = {};
  for (const row of rows) marks[row.doc_id] = row.version;
  const muted = await db.all<{ id: string }>('SELECT id FROM seen_muted ORDER BY id', []);
  return { kept: true, before, marks, muted: muted.map((m) => m.id), stamp: await stampOf(db, changedAt) };
}

/**
 * GET /api/seen: SeenAnswer. POST /api/seen { read?: [{ id, version }], unread?: [id], all?: true, mute?: [id], unmute?: [id] }: `read` marks each document seen up to
 * that version (never back), `unread` marks documents unread until they are next seen, and `all` counts everything there is now as seen
 * (it comes first, so a request can mark all and then some unread). `mute` stops tracking the updates of documents and folders, and
 * `unmute` tracks them again. Answers as GET does.
 */
export async function handleSeen(request: Request, db: UserDb | null): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(405, 'method not allowed');
  if (!db) {
    if (request.method === 'POST') await request.body?.cancel();
    return json({ kept: false, before: 0, marks: {}, muted: [], stamp: 0 } satisfies SeenAnswer);
  }
  if (request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { read?: unknown; unread?: unknown; all?: unknown; mute?: unknown; unmute?: unknown } | null;
    if (!body || typeof body !== 'object') throw new HttpError(400, 'expected { read?, unread?, all?, mute?, unmute? }');
    const read = readList(body.read);
    const unread = idList(body.unread);
    const mute = idList(body.mute);
    const unmute = idList(body.unmute);
    const now = Date.now();
    await baseline(db);
    if (body.all === true) {
      await db.all('UPDATE seen_baseline SET seen_before = ?, changed_at = ? WHERE id = 1', [now, now]);
      await db.all('DELETE FROM seen_marks', []);
      // Their comments fall back on the baseline too (client/src/unread.ts).
      await db.all('DELETE FROM seen_comments', []);
      // Nothing is unread now, so no version needs keeping as the one last seen (the history rules take them back).
      await db.all('UPDATE versions SET pinned = 0 WHERE pinned = 1', []);
    }
    // A few rows to a statement, not one each: a request may carry hundreds (`all`, not `run`: marks change no documents).
    // Only ever forward, and only a real change moves `seen_at` (which other devices watch).
    for (const { sql, params } of perRows(
      read,
      (values) =>
        `INSERT INTO seen_marks (doc_id, version, seen_at) VALUES ${values} ON CONFLICT(doc_id) DO UPDATE SET version = excluded.version, seen_at = excluded.seen_at WHERE excluded.version > seen_marks.version`,
      '(?, ?, ?)',
      (r) => [r.id, r.version, now],
    ))
      await db.all(sql, params);
    // A version kept as the one last seen goes back to the history rules once a newer one is seen.
    for (const { sql, params } of perChunk(
      [...new Set(read.map((r) => r.id))],
      (marks) =>
        `UPDATE versions SET pinned = 0 WHERE pinned = 1 AND doc_id IN (${marks}) AND version < (SELECT version FROM seen_marks WHERE seen_marks.doc_id = versions.doc_id)`,
    ))
      await db.all(sql, params);
    // Unread keeps what was seen, as its opposite: the version to compare with when it is next opened (docs/unread.md, "What changed").
    for (const { sql, params } of perRows(
      unread,
      (values) => `INSERT INTO seen_marks (doc_id, version, seen_at) VALUES ${values} ON CONFLICT(doc_id) DO UPDATE SET version = -ABS(seen_marks.version), seen_at = excluded.seen_at`,
      '(?, -(SELECT seen_before FROM seen_baseline WHERE id = 1), ?)',
      (id) => [id, now],
    ))
      await db.all(sql, params);
    if (read.length || unread.length) {
      // Bounded: past the limit, the marks made longest ago are forgotten.
      await db.all('DELETE FROM seen_marks WHERE doc_id IN (SELECT doc_id FROM seen_marks ORDER BY seen_at DESC LIMIT -1 OFFSET ?)', [MAX_MARKS]);
    }
    if (mute.length || unmute.length) {
      for (const { sql, params } of perRows(mute, (values) => `INSERT OR IGNORE INTO seen_muted (id, muted_at) VALUES ${values}`, '(?, ?)', (id) => [id, now])) await db.all(sql, params);
      for (const { sql, params } of perChunk(unmute, (marks) => `DELETE FROM seen_muted WHERE id IN (${marks})`)) await db.all(sql, params);
      await db.all('DELETE FROM seen_muted WHERE id IN (SELECT id FROM seen_muted ORDER BY muted_at DESC LIMIT -1 OFFSET ?)', [MAX_MARKS]);
      // Other devices watch this (a deleted row leaves nothing behind to watch).
      await db.all('UPDATE seen_baseline SET changed_at = MAX(?, changed_at + 1) WHERE id = 1', [now]);
    }
  }
  return json(await answer(db));
}

/**
 * GET /api/seen/comments?doc=<id>: { kept, doc, recorded, keys }, the comments seen in that document, by key; `recorded` says whether the
 * document has a record at all (the app counts a comment dated before the version last seen as seen only when it has none). POST
 * /api/seen/comments { doc, keys }: adds those keys (an empty list makes the record). Answers as GET does.
 */
export async function handleSeenComments(request: Request, url: URL, db: UserDb | null): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(405, 'method not allowed');
  let doc = url.searchParams.get('doc') ?? '';
  let keys: string[] = [];
  if (request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { doc?: unknown; keys?: unknown } | null;
    if (!body || typeof body !== 'object' || typeof body.doc !== 'string') throw new HttpError(400, 'expected { doc, keys }');
    doc = body.doc;
    const ok = Array.isArray(body.keys) && body.keys.length <= MAX_PER_REQUEST && body.keys.every((k) => typeof k === 'string' && COMMENT_KEY.test(k));
    if (!ok) throw new HttpError(400, 'expected a list of comment keys');
    keys = body.keys as string[];
  }
  if (!ID.test(doc)) throw new HttpError(400, 'expected a document id');
  if (!db) return json({ kept: false, doc, recorded: false, keys: [] });
  if (request.method === 'POST') {
    const now = Date.now();
    // '' first: an empty list still makes the record. Only a new key moves `seen_at` (which other devices watch).
    for (const { sql, params } of perRows(['', ...new Set(keys)], (values) => `INSERT OR IGNORE INTO seen_comments (doc_id, key, seen_at) VALUES ${values}`, '(?, ?, ?)', (key) => [doc, key, now]))
      await db.all(sql, params);
    await db.all(
      "DELETE FROM seen_comments WHERE doc_id = ? AND key <> '' AND key IN (SELECT key FROM seen_comments WHERE doc_id = ? AND key <> '' ORDER BY seen_at DESC LIMIT -1 OFFSET ?)",
      [doc, doc, MAX_COMMENTS_PER_DOC],
    );
    // A document's record ('') stays: without it, its comments dated before the version last seen would count as seen.
    await db.all("DELETE FROM seen_comments WHERE rowid IN (SELECT rowid FROM seen_comments WHERE key <> '' ORDER BY seen_at DESC LIMIT -1 OFFSET ?)", [MAX_COMMENTS]);
  }
  const rows = await db.all<{ key: string }>('SELECT key FROM seen_comments WHERE doc_id = ?', [doc]);
  return json({ kept: true, doc, recorded: rows.length > 0, keys: rows.map((r) => r.key).filter((k) => k !== '') });
}

/**
 * GET /api/changes: { changes, seen }, both counters that only go up: `changes` moves when the person's documents or folders change (a
 * save, a move, a new one), `seen` when any device marks something seen or unread. A device asks this often and cheaply, and lists again
 * (or reads /api/seen again) only when one moved.
 */
export async function handleChanges(request: Request, db: UserDb | null): Promise<Response> {
  if (request.method !== 'GET') throw new HttpError(405, 'method not allowed');
  if (!db) return json({ changes: 0, seen: 0 });
  const row = await db.first<{ changed_at: number }>('SELECT changed_at FROM seen_baseline WHERE id = 1', []);
  return json({ changes: await db.changeCount(), seen: await stampOf(db, row?.changed_at ?? 0) });
}
