// The trash: a deleted document keeps its files in R2 (and its history) for 30 days, and its catalogue row moves to the owner's `trash`
// table. Its owner and share rows are forgotten at once (see deleteDocuments in documents.ts), so nobody can open it meanwhile, and
// restoring it makes it the owner's again, unshared.
//
// There is no scheduler: what is older than 30 days is purged whenever the owner lists their trash or deletes something. Deleting
// for good (emptying the trash) purges at once.

import { CHUNKED_FROM, deleteChunks } from './fileStore.ts';
import { indexKey, mcpSearchKey, pageKey, thumbKey } from './keys.ts';
import { perChunk } from './http.ts';
import type { Env } from './cf.ts';
import { deleteMedia } from './roomMedia.ts';
import { deleteHistory, TRASH_MS } from './versions.ts';
import { deleteWordCounts } from './wordCounts.ts';
import { deleteRecent } from './recent.ts';
import type { UserDb } from './userDb.ts';

export interface TrashRow {
  id: string;
  name: string;
  size: number;
  r2_key: string;
  created_at: number;
  updated_at: number;
  thumb_at: number | null;
  folder_id: string | null;
  deleted_at: number;
  /** 1 for an encrypted document (sealed.ts): its name is sealed, with this key. */
  encrypted?: number | null;
  wrapped_key?: string | null;
}

/** The `deleted_at` of a trashed document a purge has started on: it may be missing some of its files, so it is not shown or restored. */
export const PURGING = 0;

/** What the client sees of a document in the trash. */
export const describeTrashed = (row: TrashRow) => ({
  id: row.id,
  name: row.name,
  size: row.size,
  updatedAt: row.updated_at,
  thumbAt: row.thumb_at ?? null,
  deletedAt: row.deleted_at,
  purgeAt: row.deleted_at + TRASH_MS,
  // Where it was (only its owner lists their trash): a folder being encrypted finds what was deleted from it, still readable.
  folderId: row.folder_id ?? null,
  ...(row.encrypted ? { encrypted: true, ...(row.wrapped_key ? { wrappedKey: row.wrapped_key } : {}) } : {}),
});

/** Moves catalogue rows to the trash: the statements to run in the same transaction as their deletion. */
export function trashStatements(ids: readonly string[], now: number): { sql: string; params: unknown[] }[] {
  return perChunk(ids, (marks) => `INSERT OR REPLACE INTO trash (id, name, size, r2_key, created_at, updated_at, thumb_at, folder_id, deleted_at, encrypted, wrapped_key, outside) SELECT id, name, size, r2_key, created_at, updated_at, thumb_at, folder_id, ?, encrypted, wrapped_key, CASE WHEN outside IS NULL AND (created_by IS NOT NULL OR saved_by IS NOT NULL) THEN 1 ELSE outside END FROM documents WHERE id IN (${marks})`, [now]);
}

/**
 * Takes a document out of the trash and back among the documents, in `folderId`, in one transaction. False if a purge has it (or it isn't
 * in the trash): each takes only a row the other hasn't, so a document is restored whole or not at all.
 */
export async function untrash(db: UserDb, id: string, folderId: string | null): Promise<boolean> {
  await db.runAll([
    {
      sql: `INSERT INTO documents (id, name, size, r2_key, created_at, updated_at, thumb_at, folder_id, encrypted, wrapped_key, outside) SELECT id, name, size, r2_key, created_at, updated_at, thumb_at, ?, COALESCE(encrypted, 0), wrapped_key, outside FROM trash WHERE id = ? AND deleted_at <> ${PURGING}`,
      params: [folderId, id],
    },
    { sql: `DELETE FROM trash WHERE id = ? AND deleted_at <> ${PURGING}`, params: [id] },
  ]);
  return (await db.first('SELECT 1 FROM documents WHERE id = ?', [id])) !== null;
}

/**
 * Deletes trashed documents for good: their files, history and chunks, then their trash rows. The rows go last because they are what
 * a later purge finds: if anything before fails, the next purge finishes the job. Meanwhile they are marked as going (`deleted_at` 0,
 * see `PURGING`), which makes them expired for that purge and keeps them out of the trash listing and from being restored half-deleted.
 * Only what could be marked is deleted: one restored a moment ago is no longer in the trash (or was put there after `before`).
 */
export async function purge(env: Env, ownerId: string, db: UserDb, asked: readonly Pick<TrashRow, 'id' | 'r2_key' | 'size'>[], before = Number.MAX_SAFE_INTEGER): Promise<void> {
  const marked = new Set<string>();
  for (const { sql, params } of perChunk(asked.map((r) => r.id), (marks) => `UPDATE trash SET deleted_at = ${PURGING} WHERE deleted_at < ? AND id IN (${marks}) RETURNING id`, [before])) {
    for (const r of await db.run<{ id: string }>(sql, params)) marked.add(r.id);
  }
  const rows = asked.filter((r) => marked.has(r.id));
  if (!rows.length) return;
  const ids = rows.map((r) => r.id);
  // R2 refuses an empty list and more than 1000 keys at once.
  const keys = rows.flatMap((row) => [row.r2_key, thumbKey(ownerId, row.id), indexKey(ownerId, row.id), pageKey(ownerId, row.id)]);
  // The connector for AI apps keeps the text it searches in one object, which is made again when next needed (mcp/search.ts).
  keys.push(mcpSearchKey(ownerId));
  for (let i = 0; i < keys.length; i += 1000) await env.FILES.delete(keys.slice(i, i + 1000));
  for (const row of rows) await deleteMedia(env, ownerId, row.id);
  // Chunks: a document kept as chunks has some, and a checkpoint may still name some of a document that is whole now.
  // Asked a few ids at a time: D1 takes at most 100 bound values in a statement.
  const chunkedVersions = new Set<string>();
  for (const { sql, params } of perChunk(ids, (marks) => `SELECT DISTINCT doc_id FROM versions WHERE chunked = 1 AND doc_id IN (${marks})`)) {
    for (const r of await db.all<{ doc_id: string }>(sql, params)) chunkedVersions.add(r.doc_id);
  }
  for (const row of rows) if (row.size >= CHUNKED_FROM || chunkedVersions.has(row.id)) await deleteChunks(env, ownerId, row.id);
  await deleteHistory(env, ownerId, db, ids);
  await deleteWordCounts(db, ids);
  await deleteRecent(db, ids);
  await db.runAll(perChunk(ids, (marks) => `DELETE FROM trash WHERE id IN (${marks})`));
}

/** Purges what has been in the trash for 30 days. Failing is not the caller's problem (it will be tried again). */
export async function purgeExpired(env: Env, ownerId: string, db: UserDb, now = Date.now()): Promise<void> {
  try {
    const old = await db.all<TrashRow>('SELECT * FROM trash WHERE deleted_at < ?', [now - TRASH_MS]);
    await purge(env, ownerId, db, old, now - TRASH_MS);
  } catch (error) {
    console.error('purging the trash failed', error);
  }
}
