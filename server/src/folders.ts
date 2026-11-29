// The user's folders: /api/folders[/:id], and the checks a move into one needs. A folder is a row in
// the user's own database; documents point at theirs with `folder_id` (null: the top level).

import { cleanName, failure, HttpError, ID, idList, json, MAX_BATCH } from './http.ts';
import { encryptedInside, requireEncryptedInto, sealedName, wrappedKey } from './sealed.ts';
import { isSealedName, sameFolderName } from '@golemdocs/ops';
import { subscriptionRequired } from './subscriptions.ts';
import type { UserDb } from './userDb.ts';

export interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  created_at: number;
  updated_at: number;
  /** Who added it, when that was not the owner (docs/folder-sharing.md). */
  created_by?: string | null;
  /** 1 in an encrypted tree (docs/encrypted-folders.md, sealed.ts). */
  encrypted?: number | null;
  /** On the top of an encrypted tree: its folder key, wrapped by the person's own key. */
  wrapped_key?: string | null;
}

export function describeFolder(row: FolderRow) {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.encrypted ? { encrypted: true } : {}),
    ...(row.wrapped_key ? { wrappedKey: row.wrapped_key } : {}),
  };
}

export const MAX_FOLDER_DEPTH = 32;

/**
 * /api/folders[/:id]: the user's folders. Clients make the ids, so a folder made offline can be
 * sent as it is (PUT is create-or-update).
 */
export async function handleFolders(request: Request, id: string | undefined, db: UserDb | null, syncing: boolean, forget: (ids: string[]) => Promise<void> = async () => {}): Promise<Response> {
  if (id === undefined) {
    // GET /api/folders
    if (request.method === 'GET') return json(db ? (await db.cachedList('folders', () => db.all<FolderRow>('SELECT * FROM folders ORDER BY name'))).map(describeFolder) : []);

    // PUT /api/folders { folders: [{ id, name, parentId }] }: creates or updates several, in order
    // (so a folder may go inside one made earlier in the list). Each is reported on its own. An
    // update may leave out the name or the parent, to keep it.
    if (request.method === 'PUT') {
      if (!db || !syncing) throw subscriptionRequired();
      const body = (await request.json().catch(() => null)) as { folders?: unknown } | null;
      if (!Array.isArray(body?.folders) || body.folders.length > MAX_BATCH) throw new HttpError(400, `expected { folders: [{ id, name, parentId }] } of at most ${MAX_BATCH}`);
      const { ok, failed } = await putFolders(db, body.folders as FolderInput[]);
      await forget(encryptedNow(ok));
      return json({ ok: ok.map((r) => r.folder), failed: failed.map((f) => failure(f.id, f.cause)) });
    }

    // DELETE /api/folders { ids }: removes the folders only; what was in each moves up.
    if (request.method === 'DELETE') {
      if (!db) throw new HttpError(404, 'not found');
      const { ok, failed } = await removeFolders(db, idList(await request.json().catch(() => null)));
      // What was shared from them is not under them any more.
      await forget(ok);
      return json({ ok, failed: failed.map((f) => failure(f.id, f.cause)) });
    }
    throw new HttpError(405, 'method not allowed');
  }

  // PUT /api/folders/:id { name, parentId }: creates it, or renames and moves it.
  if (request.method === 'PUT') {
    if (!db || !syncing) throw subscriptionRequired();
    const body = (await request.json().catch(() => null)) as FolderInput | null;
    const { ok, failed } = await putFolders(db, [{ ...body, id }]);
    if (failed[0]) throw failed[0].cause;
    await forget(encryptedNow(ok));
    return json(ok[0]!.folder, ok[0]!.created ? 201 : 200);
  }

  // DELETE /api/folders/:id: removes the folder only. What was in it moves up to where it was.
  if (request.method === 'DELETE') {
    if (!db) throw new HttpError(404, 'not found');
    const { failed } = await removeFolders(db, [id]);
    if (failed[0]) throw failed[0].cause;
    await forget([id]);
    return new Response(null, { status: 204 });
  }

  throw new HttpError(405, 'method not allowed');
}

/**
 * The folders a PUT has just encrypted: what was shared from them (shares, public links) ends, so decrypting one later gives nobody access
 * again (docs/encrypted-folders.md).
 */
const encryptedNow = (ok: readonly { folder: { id: string }; encryptedNow: boolean }[]): string[] => ok.filter((r) => r.encryptedNow).map((r) => r.folder.id);

/**
 * One folder of a PUT: `name` and `parentId` may be left out of an update to keep them. `encrypted` (with `wrappedKey`, the folder's own
 * key) turns encryption on for what goes into it, or (false) off again; inside an encrypted folder a folder is always encrypted and its name
 * sealed (docs/encrypted-folders.md). A new `wrappedKey` on an encrypted folder replaces its key: the person changed theirs.
 *
 * `reuse` (a folder made because a path names it, `AI/Conversations/Chat.md`): if a folder of that name is already in that place, it is
 * answered instead and nothing is made, so two sessions saving into the same new path at once end up with one folder, not two. A later
 * item of the same request whose `parentId` is the id asked for goes into the folder answered. Not inside an encrypted folder, where
 * names are sealed and can't be compared here (the client still finds one it knows by name).
 */
export type FolderInput = { id?: unknown; name?: unknown; parentId?: unknown; encrypted?: unknown; wrappedKey?: unknown; reuse?: unknown };

/** The folder in `parentId` that a path naming `name` means: the oldest of that name there, if any. */
function namedIn<T extends Pick<FolderRow, 'id' | 'name' | 'parent_id' | 'created_at'>>(rows: Iterable<T>, parentId: string | null, name: string): T | undefined {
  let best: T | undefined;
  for (const row of rows) {
    if (row.parent_id !== parentId || !sameFolderName(row.name, name)) continue;
    if (!best || row.created_at < best.created_at || (row.created_at === best.created_at && row.id < best.id)) best = row;
  }
  return best;
}

/** An item that did not go through, and why (`failure` turns it into what the client sees). */
export interface Refused {
  id: string;
  cause: unknown;
}

/**
 * Creates or updates folders, in order (so one may go inside a folder made earlier in the list).
 * The folder table is read once and every parent and cycle is checked against that copy, then all
 * the changes go in one request to Cloudflare: two requests however many folders, where walking
 * each one's ancestors in the database cost a request per level per folder.
 */
export async function putFolders(db: UserDb, items: FolderInput[]): Promise<{ ok: { folder: ReturnType<typeof describeFolder>; created: boolean; encryptedNow: boolean }[]; failed: Refused[] }> {
  const folders = new Map((await db.all<FolderRow>('SELECT * FROM folders')).map((row) => [row.id, row]));
  const ok: { folder: ReturnType<typeof describeFolder>; created: boolean; encryptedNow: boolean }[] = [];
  const failed: Refused[] = [];
  const statements: { sql: string; params: unknown[] }[] = [];
  const now = Date.now();
  // Ids asked for by `reuse` items, to the folder each was answered with.
  const reused = new Map<string, string>();
  // `reuse` items that made a folder: another request may have made the same one meanwhile, so which one stands is read once they are in.
  const settle: { at: number; asked: string; name: string; parentId: string | null }[] = [];
  for (const item of items) {
    const id = typeof item?.id === 'string' ? item.id : '';
    try {
      if (!ID.test(id)) throw new HttpError(400, 'expected an id');
      const existing = folders.get(id);
      const askedParent = item.parentId === undefined ? (existing?.parent_id ?? null) : item.parentId;
      const parentId = typeof askedParent === 'string' ? (reused.get(askedParent) ?? askedParent) : askedParent;
      if (parentId !== null && typeof parentId !== 'string') throw new HttpError(400, 'expected { name, parentId }');
      // Encryption (sealed.ts): an encrypted folder has its own key; inside one, every folder is encrypted and its name sealed.
      if (item.encrypted !== undefined && typeof item.encrypted !== 'boolean') throw new HttpError(400, 'expected { encrypted: true | false }');
      const into = parentId !== null && (encryptedInside(folders.values()).get(parentId) ?? false);
      const encrypted = (item.encrypted as boolean | undefined) ?? (existing ? !!existing.encrypted : into);
      requireEncryptedInto(into, { encrypted: encrypted ? 1 : 0 });
      const wrapped = encrypted ? wrappedKey(item.wrappedKey ?? existing?.wrapped_key) : null;
      const given = item.name === undefined && existing ? existing.name : item.name;
      const name = into || (typeof given === 'string' && isSealedName(given)) ? sealedName(given) : typeof given === 'string' ? cleanName(given) : null;
      if (!name) throw new HttpError(400, 'expected { name, parentId }');
      if (!encrypted && isSealedName(name)) throw new HttpError(400, 'a folder that is not encrypted has a readable name', 'sealed');
      const byPath = item.reuse === true && !existing && !into && !encrypted;
      const same = byPath ? namedIn(folders.values(), parentId, name) : undefined;
      if (same) {
        reused.set(id, same.id);
        ok.push({ folder: describeFolder(same), created: false, encryptedNow: false });
        continue;
      }
      // The parent must exist, and must not be this folder or inside it.
      let at: string | null = parentId;
      for (let depth = 0; at !== null; depth++) {
        if (at === id || depth > MAX_FOLDER_DEPTH) throw new HttpError(400, 'a folder cannot go inside itself');
        const parent: FolderRow | undefined = folders.get(at);
        if (!parent) throw new HttpError(400, 'no such folder');
        at = parent.parent_id;
      }
      const row: FolderRow = { id, name, parent_id: parentId, created_at: existing?.created_at ?? now, updated_at: now, encrypted: encrypted ? 1 : 0, wrapped_key: wrapped };
      folders.set(id, row);
      if (byPath) {
        // Made only if no folder of that name is there by the time it is written: another request may have made one since the read above.
        statements.push({
          sql: 'INSERT INTO folders (id, name, parent_id, created_at, updated_at, encrypted, wrapped_key) SELECT ?, ?, ?, ?, ?, 0, NULL WHERE NOT EXISTS (SELECT 1 FROM folders WHERE parent_id IS ? AND lower(name) = lower(?))',
          params: [id, name, parentId, now, now, parentId, name],
        });
        settle.push({ at: ok.length, asked: id, name, parentId });
        ok.push({ folder: describeFolder(row), created: true, encryptedNow: false });
        continue;
      }
      // Only what this request changes: another in flight (a rename just as it is moved) read the table before this wrote, and the other way round.
      const changed = [
        ...(item.name !== undefined ? ['name = excluded.name'] : []),
        ...(item.parentId !== undefined ? ['parent_id = excluded.parent_id'] : []),
        ...(item.encrypted !== undefined || item.wrappedKey !== undefined ? ['encrypted = excluded.encrypted', 'wrapped_key = excluded.wrapped_key'] : []),
        'updated_at = excluded.updated_at',
      ];
      statements.push({
        sql: `INSERT INTO folders (id, name, parent_id, created_at, updated_at, encrypted, wrapped_key) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ${changed.join(', ')}`,
        params: [id, name, parentId, now, now, encrypted ? 1 : 0, wrapped],
      });
      ok.push({ folder: describeFolder(row), created: !existing, encryptedNow: encrypted && !existing?.encrypted });
    } catch (error) {
      failed.push({ id, cause: error });
    }
  }
  try {
    await db.runAll(statements);
  } catch (error) {
    // One transaction, so none of them was saved.
    failed.push(...ok.splice(0).map((r) => ({ id: r.folder.id, cause: error })));
    console.error(error);
    return { ok, failed };
  }
  if (settle.length) {
    const after = await db.all<FolderRow>('SELECT * FROM folders');
    const lost: string[] = [];
    for (const { at, asked, name, parentId } of settle) {
      // The folder of that name there now: this one, or the one another request made first. (So a client makes a path one folder
      // per request: a folder asked for inside one that lost such a race would go into a folder that was never made.)
      const standing = namedIn(after, parentId, name);
      if (standing && standing.id !== asked) {
        ok[at] = { folder: describeFolder(standing), created: false, encryptedNow: false };
        // Made all the same (the insert's guard compares names more narrowly than a path does: "AI_Notes" and "AI Notes"):
        // nobody is told of it, so it goes, unless something was put in it meanwhile.
        if (after.some((row) => row.id === asked)) lost.push(asked);
      }
    }
    if (lost.length)
      await db.runAll(
        lost.map((folderId) => ({
          sql: 'DELETE FROM folders WHERE id = ? AND NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = ?) AND NOT EXISTS (SELECT 1 FROM documents WHERE folder_id = ?)',
          params: [folderId, folderId, folderId],
        })),
      );
  }
  return { ok, failed };
}

/**
 * Deletes the folders only: what was in each moves up to where it was. Two requests to Cloudflare
 * however many: the table is read once, and the moves and deletes go together as one transaction.
 */
export async function removeFolders(db: UserDb, ids: string[]): Promise<{ ok: string[]; failed: Refused[] }> {
  const folders = new Map((await db.all<FolderRow>('SELECT * FROM folders')).map((row) => [row.id, { ...row }]));
  const ok: string[] = [];
  const failed: Refused[] = [];
  const statements: { sql: string; params: unknown[] }[] = [];
  for (const id of ids) {
    const row = folders.get(id);
    if (!row) {
      failed.push({ id, cause: new HttpError(404, 'not found') });
      continue;
    }
    // The copy follows the changes, so removing a folder and then its parent moves what was in it up twice.
    folders.delete(id);
    for (const child of folders.values()) if (child.parent_id === id) child.parent_id = row.parent_id;
    statements.push(
      { sql: 'UPDATE folders SET parent_id = ? WHERE parent_id = ?', params: [row.parent_id, id] },
      { sql: 'UPDATE documents SET folder_id = ? WHERE folder_id = ?', params: [row.parent_id, id] },
      { sql: 'DELETE FROM folders WHERE id = ?', params: [id] },
    );
    ok.push(id);
  }
  try {
    await db.runAll(statements);
  } catch (error) {
    failed.push(...ok.splice(0).map((id) => ({ id, cause: error })));
    console.error(error);
  }
  return { ok, failed };
}

/**
 * Checks a move of documents: the destination is a folder of the owner's (or null, the top level), and an encrypted folder takes only
 * encrypted documents (sealed.ts). One read of the folders table either way. Returns the destination.
 */
export async function checkMove(db: UserDb, from: readonly { encrypted?: number | null }[], folderId: unknown): Promise<string | null> {
  if (folderId !== null && typeof folderId !== 'string') throw new HttpError(400, 'expected { folderId }');
  const all = await db.all<FolderRow>('SELECT id, parent_id, encrypted, wrapped_key FROM folders');
  if (folderId !== null && !all.some((f) => f.id === folderId)) throw new HttpError(400, 'no such folder');
  const into = folderId !== null && (encryptedInside(all).get(folderId) ?? false);
  for (const doc of from) requireEncryptedInto(into, doc);
  return folderId;
}
