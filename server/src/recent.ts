// The documents the person opened lately, on any of their devices: /api/recent (the Files sidebar's Recent and File › Open Recent,
// client/src/recentDocs.ts). Stored in their own database (so, for people with sync), one row per document: opening one on the
// laptop puts it at the top of the phone's list. A row only ever moves forward in time, so two devices opening documents at once
// never lose each other's opens. Only the document's id and when it was opened are kept, never its name.

import { HttpError, json, perChunk } from './http.ts';
import { subscriptionRequired } from './subscriptions.ts';
import type { UserDb } from './userDb.ts';

/** Documents kept at most; the ones opened longest ago go first. */
export const MAX_KEPT = 200;
/** Documents one answer lists, newest first (more than the app shows, so that deleted ones it leaves out don't shorten its list). */
export const MAX_LISTED = 100;
/** Opens or removals one request may send. */
export const MAX_PER_REQUEST = 100;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Rows one statement writes: D1 binds at most 100 parameters, and a row takes two. */
const ROWS_PER_STATEMENT = 40;

export interface RecentAnswer {
  /** False without the person's own database: nothing is kept in the account. */
  kept: boolean;
  /** Newest first: each document's id in the account and when it was last opened (the server's clock). */
  opened: { id: string; at: number }[];
  /** The server's clock as it answered, to put `at` on a device's own clock. */
  now: number;
}

interface OpenRow {
  doc_id: string;
  opened_at: number;
}

function openList(value: unknown, now: number): { id: string; at: number }[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PER_REQUEST) throw new HttpError(400, 'expected a list of opens');
  return value.map((v: { id?: unknown; age?: unknown } | null) => {
    if (!v || typeof v.id !== 'string' || !ID.test(v.id)) throw new HttpError(400, 'expected { id, age } for each open');
    // A device says how long ago it opened the document rather than when, so its clock needn't agree with this one. Never in the future.
    const age = typeof v.age === 'number' && Number.isFinite(v.age) ? Math.max(0, Math.floor(v.age)) : 0;
    // An age past the epoch (a spoiled clock) counts as the oldest open, never as the newest.
    return { id: v.id, at: Math.max(1, now - age) };
  });
}

function idList(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PER_REQUEST || !value.every((v) => typeof v === 'string' && ID.test(v))) throw new HttpError(400, 'expected a list of document ids');
  return value as string[];
}

async function answer(db: UserDb | null): Promise<RecentAnswer> {
  if (!db) return { kept: false, opened: [], now: Date.now() };
  const rows = await db.all<OpenRow>('SELECT doc_id, opened_at FROM recent_opens ORDER BY opened_at DESC LIMIT ?', [MAX_LISTED]);
  return { kept: true, opened: rows.map((r) => ({ id: r.doc_id, at: r.opened_at })), now: Date.now() };
}

/**
 * GET /api/recent answers a `RecentAnswer`. POST /api/recent { opened?: [{ id, age }], remove?: [id], clear?: true } keeps each open
 * (`age` ms ago) when it is later than the one kept, forgets the documents in `remove` (Remove from Recent), or all of them first
 * (`clear`, Clear Recent), for subscribers, and answers the same as GET.
 */
/** Forgets the opens of documents deleted for good (emptied from the trash), so they no longer take the places of documents still there. */
export async function deleteRecent(db: UserDb, docIds: readonly string[]): Promise<void> {
  await db.runAll(perChunk(docIds, (marks) => `DELETE FROM recent_opens WHERE doc_id IN (${marks})`));
}

export async function handleRecent(request: Request, db: UserDb | null, syncing: boolean): Promise<Response> {
  if (request.method === 'GET') return json(await answer(db));
  if (request.method !== 'POST') throw new HttpError(405, 'method not allowed');
  if (!db || !syncing) throw subscriptionRequired();

  const body = (await request.json().catch(() => null)) as { opened?: unknown; remove?: unknown; clear?: unknown } | null;
  if (!body || typeof body !== 'object') throw new HttpError(400, 'expected { opened, remove, clear }');
  const now = Date.now();
  // One row per document: an upsert can't touch the same row twice in one statement.
  const latest = new Map<string, number>();
  for (const o of openList(body.opened, now)) latest.set(o.id, Math.max(o.at, latest.get(o.id) ?? 0));
  const opened = [...latest].map(([id, at]) => ({ id, at }));
  const remove = idList(body.remove);

  // `all`, not `run`: `run` drops the cached document lists, which opening a document has no business doing.
  if (body.clear === true) await db.all('DELETE FROM recent_opens', []);
  for (const { sql, params } of perChunk(remove, (marks) => `DELETE FROM recent_opens WHERE doc_id IN (${marks})`)) await db.all(sql, params);
  for (let i = 0; i < opened.length; i += ROWS_PER_STATEMENT) {
    const chunk = opened.slice(i, i + ROWS_PER_STATEMENT);
    await db.all(
      `INSERT INTO recent_opens (doc_id, opened_at) VALUES ${chunk.map(() => '(?, ?)').join(', ')} ON CONFLICT(doc_id) DO UPDATE SET opened_at = excluded.opened_at WHERE excluded.opened_at > recent_opens.opened_at`,
      chunk.flatMap((o) => [o.id, o.at]),
    );
  }
  // Bounded: past the limit, the documents opened longest ago are forgotten.
  if (opened.length) await db.all('DELETE FROM recent_opens WHERE doc_id IN (SELECT doc_id FROM recent_opens ORDER BY opened_at DESC LIMIT -1 OFFSET ?)', [MAX_KEPT]);
  return json(await answer(db));
}
