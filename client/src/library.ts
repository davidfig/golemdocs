// Keeps a document saved in this browser and its copy in the cloud in step. Signed in, every
// document is in the account: the browser copy is saved first (so nothing waits on the network)
// and uploaded soon after. Nothing is ever overwritten: an upload of a copy that started from an
// older version than the cloud's is merged with the cloud's when the two changed different
// paragraphs (formats/merge.ts), and otherwise becomes a separate "(conflicted copy)" document.

import { takeOwnChange, uploaded, wroteFromOutside } from './unread.ts';
import { BATCH_MAX_BYTES, BATCH_MAX_DOCUMENTS, CloudError, MAX_DOCUMENT_BYTES, createChunked, createDocument, createDocuments, downloadDocument, listDocuments, listTrash, moveDocuments, saveChunked, saveCloudVersion, saveDocument, uploadThumbnail, type ChunkSource, type CloudDocument } from './cloud.ts';
import { CHUNK_ALGO } from './storage/chunker.ts';
import type { Manifest } from './storage/chunker.ts';
import { inTurn } from './moveTurns.ts';
import { copyBytes } from './pages/ownBytes.ts';
import { decryptSaved, deleteSearchIndexes, getSavedInfo, isTorn, listTrashedSaved, mayBeTorn, noteTrashed, convertLocalVersions, dropThumbnail, getChunks, getSaved, getSavedManifest, getSyncedBase, getThumbnail, keepVersion, listSaved, markSynced, noteEncrypted, openInfo, rebaseSaved, saveFromCloudIfNewer, saveFromCloudIfSent, saveFromCloudOver, saveSavedOver, sealedWhole, sealSaved, sealTorn, sealTrashed, setSavedFolder, type SavedInfo } from './storage/local.ts';
import { isSealed, sealedKeyId, wrappedKeyId } from '@golemdocs/ops';
import { ASIDE_MS, DamagedFile } from './encryption/cleaning.ts';
import { encryptedDocumentKey, isEncryptedFolder, isUnlocked, knowOrdinary, LockedError, newKey, opens, openSealedFile, openSealedName, sealFileWith, sealNameWith, wrappedFor } from './encryption/session.ts';
import { madeInAccount, makingInAccount } from './sync.ts';
import { cutName } from './desktop/vaultPlan.ts';
import { t } from './i18n/index.ts';

export interface Uploaded {
  doc: CloudDocument;
  /** The cloud copy had changed elsewhere, so this was saved as a new "(conflicted copy)" document. */
  conflictCopy: boolean;
  /** The cloud copy had changed elsewhere, and the two were merged: the cloud and this copy now have both sides' changes. */
  merged?: boolean;
}

/** Whether a merge may replace the copy here, said by whoever has it open (see main.ts), and the replacing done. */
export interface MergeHost {
  /**
   * `merged` (of `mine`, the copy as uploaded, and the cloud's) is ready, and `write` makes it the copy here (false if the copy changed
   * meanwhile, or `begin`, asked just before, once nothing more is waited for from the account, says no). Answers whether it is in: false
   * keeps the two apart, as a conflicted copy.
   */
  replace(merge: { localId: string; mine: Uint8Array; merged: Uint8Array; write: (begin?: () => boolean) => Promise<boolean> }): Promise<boolean>;
  /** The copy is about to be sent as it is, once this is done: `bytes`, or null for one kept as chunks. (It may arrive though no answer does.) */
  sending?(info: SavedInfo, bytes: Uint8Array | null): Promise<void>;
  /**
   * Asked before a copy that can't be merged becomes a conflicted one: whether it is open with others editing it (or opening, which is
   * waited for). What was changed here goes into their room then, or is kept beside it from there, and must not be kept here as well.
   */
  sharedNow?(localId: string): Promise<boolean>;
}

/** Nobody has the copy open: it is replaced as it is. */
const CLOSED: MergeHost = { replace: ({ write }) => write() };

/** How many times an upload merges before it gives up and keeps a conflicted copy (the cloud copy keeps changing under it). */
const MERGES = 2;

/**
 * Merges this copy (`bytes`, as uploaded) with the cloud's, from the version they last agreed on (kept beside it: see "Synced base" in
 * storage/local.ts), and makes the merge this copy, based on the cloud's version, for the next upload to send. False, having changed
 * nothing, when there is no such version, the two changed the same paragraphs, or `host` says no. `before` runs before the merge is kept.
 */
async function mergeWithCloud(info: SavedInfo, bytes: Uint8Array, host: MergeHost, before: (cloud: CloudDocument) => Promise<void>): Promise<boolean> {
  // An encrypted document's copies are sealed: they are kept apart (a conflicted copy) rather than merged.
  if (info.encrypted) return false;
  const cloudId = info.cloudId;
  const base = cloudId ? await getSyncedBase(info.id) : null;
  if (!cloudId || !base || base.cloudUpdatedAt !== info.cloudUpdatedAt) return false;
  // Its version first, then its bytes: a save in between gives bytes newer than the version says, which the next upload is refused
  // over again, never bytes older than it, which it would be accepted over.
  const cloud = (await listDocuments()).find((d) => d.id === cloudId);
  if (!cloud) return false;
  const theirs = new Uint8Array(await downloadDocument(cloudId));
  // Sealed: the last version both had is from before the document was decrypted elsewhere.
  const wasSealed = isSealed(new Uint8Array(base.bytes));
  const from = wasSealed ? await openSealedFile(new Uint8Array(base.bytes)) : new Uint8Array(base.bytes);
  // Only decrypted there, not changed: this copy has everything, whatever kind of file it is.
  const onlyOpened = wasSealed && from.byteLength === theirs.byteLength && from.every((b, i) => b === theirs[i]);
  // Only ever needed after a conflict, so it is a chunk of its own (formats/merge.ts with the operations it uses).
  const merged = onlyOpened ? bytes : await (await import('./formats/merge.ts')).mergeStored(...(await readableCopies.alike(info, [from, bytes, theirs])));
  if (!merged) return false;
  return host.replace({
    localId: info.id,
    mine: bytes,
    merged,
    write: async (begin) => {
      await before(cloud);
      // What the account had stays in its history (as this copy's does here: rebaseSaved), so the merge can be undone on either side.
      await saveCloudVersion(cloudId).catch(() => {});
      if (begin && !begin()) return false;
      return rebaseSaved(info.id, { seenUpdatedAt: info.updatedAt, bytes: merged, base: theirs, cloudUpdatedAt: cloud.updatedAt });
    },
  });
}

/** "Report.docx" → "Report (conflicted copy).docx"; a conflicted copy that conflicts again keeps that name rather than growing another. */
export function conflictCopyName(name: string): string {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  const mark = t('app.conflictedCopy', { stem: '', ext: '' });
  let base = stem;
  while (mark && base.endsWith(mark)) base = base.slice(0, -mark.length);
  // (Within what a file's name can be in the vault, `safeName`, so the mark and the extension are not what is cut off there.)
  const whole = t('app.conflictedCopy', { stem: base, ext });
  return whole.length > 200 ? t('app.conflictedCopy', { stem: cutName(base, base.length - (whole.length - 200)), ext }) : whole;
}

/** A file kept as chunks, whole. */
async function joined(manifest: Manifest, source: ChunkSource): Promise<Uint8Array> {
  const whole = new Uint8Array(manifest.size);
  let at = 0;
  for (const chunk of await source(manifest.chunks.map((c) => c.h))) {
    whole.set(chunk.bytes, at);
    at += chunk.bytes.byteLength;
  }
  return whole;
}

/** Whether the account's copy of a document is byte for byte what this browser has: then there is nothing to keep apart. False if it cannot be told. */
async function sameAsCloud(cloudId: string, bytes: Uint8Array | null, manifest: Manifest | null, source: ChunkSource): Promise<boolean> {
  try {
    const mine = bytes ?? (manifest && (await joined(manifest, source)));
    if (!mine) return false;
    const theirs = new Uint8Array(await downloadDocument(cloudId));
    return theirs.byteLength === mine.byteLength && theirs.every((b, i) => b === mine[i]);
  } catch {
    return false;
  }
}

/** A blank page, for the account to show of a note whose picture there may show what is encrypted now: a thumbnail can be replaced, not taken away. */
const BLANK = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==';
export async function blankThumbnail(cloudId: string): Promise<CloudDocument | null> {
  const image = new Blob([Uint8Array.from(atob(BLANK), (c) => c.charCodeAt(0))], { type: 'image/png' });
  return uploadThumbnail(cloudId, image).catch((error: unknown) => {
    if (error instanceof CloudError && error.status === 404) return null; // deleted meanwhile
    throw error;
  });
}

/** A copy saved this long before it is sent was made knowing less than the account may say by now (what was encrypted elsewhere while this device was offline). */
const LATE_MS = 10_000;

/**
 * A document's copy in this browser, ready to send: whole or as chunks, what the cloud already has of it, and how to make a new cloud document
 * of it. `readable` makes sure that nothing an ordinary note showed of an encrypted document goes with it (`refused`: the account has changed
 * under it); what is to be sent is `sent()` from then on. It throws when that can't be told: the copy stays here, unsent.
 */
async function sendable(localId: string) {
  // A document this browser keeps as chunks goes as chunks, and only those the cloud does not have yet are sent; one kept whole goes whole.
  const chunked = await getSavedManifest(localId);
  // As stored: an encrypted document's file and name go sealed (docs/encrypted-folders.md).
  const saved = chunked ? null : await getSaved(localId, { sealed: true });
  const info = (chunked ?? saved)?.info;
  if (!info) throw new Error(t('app.noLongerSaved'));
  // The server would refuse it: say so here (a big text file that grew past the limit stays in this browser).
  if (info.size > MAX_DOCUMENT_BYTES) throw new CloudError(413, t('textEditor.tooBigToSync'));
  const bytes = saved ? new Uint8Array(saved.bytes) : null;
  const manifest: Manifest | null = chunked && { algo: CHUNK_ALGO, size: chunked.manifest.size, chunks: chunked.manifest.hashes.map((h, i) => ({ h, n: chunked.manifest.lengths[i]! })) };
  const source: ChunkSource = async (hashes) => {
    const found = await getChunks(hashes);
    return hashes.map((hash) => {
      const chunk = found.get(hash);
      if (!chunk) throw new Error(t('app.noLongerSaved'));
      return { hash, bytes: chunk };
    });
  };
  /** What the cloud copy has of this one's chunks: those of the version uploaded or downloaded last. */
  const known = new Set(info.cloudId ? chunked?.manifest.syncedHashes : undefined);
  let sent: { bytes: Uint8Array | null; manifest: Manifest | null } = { bytes, manifest };
  const readable = async (refused = false): Promise<void> => {
    if (info.encrypted) return;
    const whole = async () => bytes ?? joined(manifest!, source);
    const cleaned = await readableCopies.toSend(info, whole, refused || Date.now() - info.updatedAt > LATE_MS);
    if (cleaned) sent = { bytes: cleaned, manifest: null };
  };
  /** Something was taken out of what is sent: whatever else was made from the copy as it is (its thumbnail) may show it. */
  const cleaned = () => sent.bytes !== bytes;
  // An encrypted document goes with its key, sealed as it is kept here (docs/encrypted-folders.md).
  // (A new one of a copy that has a document already is a conflicted copy of that, or that again after it was deleted.)
  const of = info.cloudId ?? info.copyOf;
  const make = (name: string, folderId?: string) => (sent.manifest ? createChunked(name, sent.manifest, source, folderId, info.wrappedKey, of) : createDocument(name, sent.bytes!, folderId, info.wrappedKey, of));
  // A new cloud document goes in the folder it is in here (or `folderId`, for a conflicted copy: see besideOriginal). If the account
  // doesn't have that folder (it was made while signed out and hasn't been sent yet), it goes at the top level instead.
  const create = async (name: string, folderId: string | null | undefined = info.folderId) => {
    const folder = folderId ?? undefined;
    makingInAccount(localId, name, info.size);
    try {
      return await make(name, folder);
    } catch (error) {
      if (folder && error instanceof CloudError && error.status === 400) return make(name);
      throw error;
    }
  };
  return { info, bytes, manifest, source, known, create, readable, cleaned, sent: () => sent };
}

/**
 * Where a conflicted copy goes: beside the account's copy of the original (`cloud`; null is the top level), wherever it is now. The
 * copy here may not know: a move made elsewhere (on another computer, or in the vault folder) only changes the account's. Where the
 * copy here thinks it is when the account's can't be found.
 */
function besideOriginal(cloud: CloudDocument | undefined, info: SavedInfo): string | null | undefined {
  return cloud ? (cloud.folderId ?? null) : info.folderId;
}

/**
 * The account's document for a copy that was moved to another folder here while it was being sent: an upload carries the folder the
 * copy was in when it started, and the account's folder is the one shown, so the move would be undone. Not worth failing the upload
 * over: if the account refuses (it doesn't have that folder yet, say), the document stays where it was sent.
 */
function placedAsHere(localId: string, sentFolder: string | undefined, doc: CloudDocument): Promise<CloudDocument> {
  // In turn with the person's own moves of it (`moveEntries`), and the folder read when the turn comes: the last one is what is sent.
  return inTurn([localId, doc.id], async () => {
    const now = ((await getSavedManifest(localId)) ?? (await getSaved(localId, { sealed: true })))?.info;
    if (!now || (now.folderId ?? null) === (sentFolder ?? null)) return doc;
    const folderId = now.folderId ?? null;
    const moved = await moveDocuments([doc.id], folderId).catch(() => null);
    return moved?.ok.includes(doc.id) ? { ...doc, folderId } : doc;
  });
}

/** Uploads the saved browser copy to the cloud (creating the cloud document the first time). `host` decides about a merge (see MergeHost). */
export async function uploadToCloud(localId: string, retry = true, host: MergeHost = CLOSED, merges = MERGES): Promise<Uploaded> {
  // Taken now, not when it is sent: a change the AI chat makes while this is on its way goes with the next upload, and keeps its flag.
  const mine = takeOwnChange(localId);
  let made: string | undefined;
  try {
    const result = await sendToCloud(localId, retry, host, merges, mine);
    made = result.doc.id;
    return result;
  } catch (error) {
    if (!mine) wroteFromOutside(localId);
    throw error;
  } finally {
    madeInAccount(localId, made);
  }
}

async function sendToCloud(localId: string, retry: boolean, host: MergeHost, merges: number, mine: boolean): Promise<Uploaded> {
  const { info, bytes, manifest, source, known, create, readable, cleaned, sent } = await sendable(localId);
  if (await sealedFirst(info, bytes)) return sendToCloud(localId, retry, host, merges, mine);
  // Listed as an ordinary document now: a sealed file would go in over it, for a copy that has its latest version, and no other device
  // could open it.
  if (info.encrypted && info.cloudId && merges > 0 && !encryptedDocumentKey(info.cloudId) && (await followDecrypted(localId, info.cloudId))) return sendToCloud(localId, retry, host, merges, mine);
  // An ordinary document left in an encrypted folder (its folder's encryption cut short) is never sent readable, which the account refuses
  // anyway: it waits here until it is encrypted (convert.ts `finishEncrypting`, while unlocked). docs/encrypted-folders.md
  if (!info.encrypted && isEncryptedFolder(info.folderId)) throw new Error(t('encryption.finishPending'));
  // What this replaces in the account is a new document's blank: no version to keep.
  const overBlank = info.cloudBlank !== undefined && info.cloudBlank === info.cloudUpdatedAt;
  let doc: CloudDocument;
  let conflictCopy = false;
  /** `doc` is the answer to a save of what is here, rather than from a list. */
  let answered = true;
  /** Before a merge is kept, which leaves nothing to clean: the account's picture of the note goes, if it may show what is encrypted by now. */
  const unpictured = async (cloud: CloudDocument): Promise<void> => {
    await readable(true);
    if (cleaned() && cloud.thumbAt != null) await blankThumbnail(cloud.id).catch((e: unknown) => Promise.reject((pictureStays = e)));
  };
  let pictureStays: unknown;
  /** (That is no reason for a conflicted copy: this upload fails, and is tried again.) */
  const notMerged = (): false => {
    if (pictureStays) throw pictureStays;
    return false;
  };
  // (Merged a moment ago: the account had changed under it.)
  await readable(merges < MERGES);
  if (!info.encrypted) await host.sending?.(info, sent().bytes);
  try {
    doc = info.cloudId
      ? await (sent().manifest ? saveChunked(info.cloudId, sent().manifest!, source, known, info.name, info.cloudUpdatedAt, mine, overBlank) : saveDocument(info.cloudId, sent().bytes!, info.name, info.cloudUpdatedAt, mine, overBlank))
      : await create(info.name);
  } catch (error) {
    if (!info.cloudId || !(error instanceof CloudError)) throw error;
    if (error.status === 404) {
      // The cloud copy was deleted elsewhere: start a new one. If it was encrypted before that, and this copy is from before, the account's
      // trash still says so: the new one is encrypted too. (When that can't be asked, this fails, to be tried again: it never goes readable on a guess.)
      const key = info.encrypted ? undefined : (await listTrash()).find((d) => d.id === info.cloudId)?.wrappedKey;
      if (key) {
        await noteEncrypted(info, key);
        return sendToCloud(localId, retry, host, merges, mine);
      }
      await readable(true);
      doc = await create(info.name);
    } else if (error.status === 409 && retry && (await getSaved(localId, { sealed: true }))?.info.cloudUpdatedAt !== info.cloudUpdatedAt) {
      // Another tab uploaded this copy meanwhile, so the cloud moved on from here: go again from there.
      return sendToCloud(localId, false, host, merges, mine);
    } else if (error.status === 409 && !info.encrypted && (await encryptedInAccount(info.cloudId))) {
      // Encrypted on another device meanwhile (docs/encrypted-folders.md): this copy's changes are kept, never sent readable.
      return keepEncrypted(localId, host);
    } else if (error.status === 409 && merges > 0 && info.encrypted && (await followDecrypted(localId, info.cloudId))) {
      // Decrypted on another device meanwhile: this copy's changes go into the ordinary document, as any other's would.
      return sendToCloud(localId, true, host, merges, mine);
    } else if (error.status === 409 && merges > 0 && bytes && (await mergeWithCloud(info, bytes, host, unpictured).catch(notMerged))) {
      // Changed elsewhere too, in other paragraphs: this copy has both now, on top of the cloud's version. Sent as any other save.
      return { ...(await sendToCloud(localId, true, host, merges - 1, mine)), merged: true };
    } else if (error.status === 409) {
      // Changed elsewhere too: keep both, unless they turn out to be the same. This copy carries on as the conflicted one.
      const cloud = (await listDocuments().catch(() => [])).find((d) => d.id === info.cloudId);
      if (cloud && (await sameAsCloud(info.cloudId, sent().bytes, sent().manifest, source))) {
        doc = cloud;
        answered = false;
      } else if (cloud && cleaned() && (await sameAsCloud(info.cloudId, bytes, manifest, source))) {
        // It has this very copy, from before something in it was encrypted.
        doc = await saveDocument(info.cloudId, sent().bytes!, info.name, cloud.updatedAt, mine);
      } else {
        if (!info.encrypted && (await host.sharedNow?.(localId))) throw new CloudError(423, 'its room has these changes'); // as the account answers once the room saves it
        await readable(true);
        doc = await create(await copyName(info), besideOriginal(cloud, info));
        conflictCopy = true;
      }
    } else {
      throw error;
    }
  }
  // The account took it as only the person's own: the copy here isn't in doubt any more (`SavedInfo.unsure`).
  const own = answered && doc.role === 'owner' && !doc.byOther;
  if (cleaned()) {
    await dropThumbnail(localId, info.updatedAt);
    // (Failing, the copy isn't marked as sent: it is tried again.)
    if (doc.thumbAt != null) doc = (await blankThumbnail(doc.id)) ?? doc;
  }
  await markSynced(localId, { cloudId: doc.id, syncedAt: info.updatedAt, cloudUpdatedAt: doc.updatedAt, name: conflictCopy ? doc.name : undefined, sentName: info.name, blank: !!info.blank, ...(own && { own: { from: info.cloudUpdatedAt } }), ...(manifest && { syncedHashes: sent().manifest?.chunks.map((c) => c.h) ?? [] }), ...(sent().bytes && { base: sent().bytes! }) });
  // Sent from this app: seen by the person, unless it was the AI's or a script's change, or what it was based on hadn't been seen (docs/unread.md).
  uploaded(doc, conflictCopy ? undefined : info.cloudUpdatedAt, mine);
  if (!conflictCopy) doc = await placedAsHere(localId, info.folderId, doc);
  // This copy is the conflicted one now, so it is filed where that went (beside the original), not where it last thought it was.
  else if (doc.folderId !== undefined && (doc.folderId ?? undefined) !== info.folderId) await setSavedFolder(localId, doc.folderId ?? null);
  // The thumbnail goes with the document, so other computers can show it without downloading the
  // document. Not worth failing the save over; the next save sends another.
  const thumbnail = await getThumbnail(localId).catch(() => null);
  // (A Markdown file as it was imported says what it embeds, not what that showed: one that waited may have shown what is encrypted since.)
  const embeds = bytes && !(bytes[0] === 0x50 && bytes[1] === 0x4b) && /\.(md|markdown)$/i.test(info.name) && Date.now() - info.updatedAt > LATE_MS && mayEmbed(bytes);
  if (thumbnail && thumbnail.forUpdatedAt === info.updatedAt && !embeds) {
    doc = await uploadThumbnail(doc.id, thumbnail.blob).catch(() => doc);
  }
  return { doc, conflictCopy };
}

/** Whether a Markdown file's text may embed anything (`![[Note]]`). One in another encoding than UTF-8 (it has zero bytes) isn't looked into. */
function mayEmbed(bytes: Uint8Array): boolean {
  return bytes.includes(0) || new TextDecoder().decode(bytes).includes('![[');
}

/**
 * A copy still readable, of a document that is encrypted (on another device since the copy was made, say), is sealed before anything of it goes
 * to the account, and waits here, unsent, while it can't be. Whether it was: it is another file now.
 */
async function sealedFirst(info: SavedInfo, bytes: Uint8Array | null): Promise<boolean> {
  if (info.encrypted ? !isTorn(info) && (!bytes || isSealed(bytes)) : !info.encryptedThere) return false;
  if (!(await (info.encrypted ? sealAgain(info.id) : sealLeft(info.id)))) throw new Error(t('encryption.conflictLocked'));
  return true;
}

/**
 * Keeps what this browser's copy has that the account doesn't as a new "(conflicted copy)" document in the account, and counts the copy
 * here as sent, so the account's version replaces it when it is next opened. For a document someone else is editing (this one only
 * watches it): what was changed here before is kept, but never sent over theirs. Null if there was nothing to keep.
 */
export async function keepAsConflictCopy(localId: string): Promise<CloudDocument | null> {
  const { info, bytes, manifest, source, create, readable, cleaned, sent } = await sendable(localId);
  if (!info.cloudId || info.updatedAt <= (info.cloudSyncedAt ?? 0)) return null;
  if (await sealedFirst(info, bytes)) return keepAsConflictCopy(localId);
  await readable(true);
  if (cleaned()) await dropThumbnail(localId, info.updatedAt);
  // The same as the account's: nothing to keep, only to count as sent.
  if ((await sameAsCloud(info.cloudId, sent().bytes, sent().manifest, source)) || (cleaned() && (await sameAsCloud(info.cloudId, bytes, manifest, source)))) {
    await markSynced(localId, { cloudId: info.cloudId, syncedAt: info.updatedAt, cloudUpdatedAt: info.cloudUpdatedAt });
    return null;
  }
  const cloud = (await listDocuments().catch(() => [])).find((d) => d.id === info.cloudId);
  try {
    const doc = await create(await copyName(info), besideOriginal(cloud, info));
    await markSynced(localId, { cloudId: info.cloudId, syncedAt: info.updatedAt, cloudUpdatedAt: info.cloudUpdatedAt });
    return doc;
  } finally {
    // `create` counts the copy here as on its way to the account, but the copy stays the original's: the new document is not its, so a
    // listing must show that one for itself (no id: nothing held).
    madeInAccount(localId);
  }
}

/**
 * Uploads browser copies that have no cloud document yet in as few requests as possible (a ZIP's
 * worth of documents would otherwise make a request each, which the server can't keep up with).
 * Returns the cloud documents made, by browser copy id. Copies that were left out (they are
 * already in the cloud, the server refused them, or are gone) are for `uploadToCloud` to deal with.
 */
export async function uploadNewToCloud(localIds: readonly string[]): Promise<Map<string, CloudDocument>> {
  const made = new Map<string, CloudDocument>();
  let batch: { id: string; info: SavedInfo; bytes: Uint8Array }[] = [];
  let size = 0;
  const send = async () => {
    const sending = batch;
    batch = [];
    size = 0;
    if (!sending.length) return;
    for (const { id, info, bytes } of sending) makingInAccount(id, info.name, bytes.byteLength);
    try {
      let results: Awaited<ReturnType<typeof createDocuments>>;
      try {
        results = await createDocuments(sending.map(({ info, bytes }) => ({ name: info.name, bytes, folderId: info.folderId ?? null, ...(info.copyOf && { of: info.copyOf }) })));
      } catch (error) {
        // Refused as a whole: these are left for the ordinary upload, which finds out why, and the
        // next batch is still sent. Unreachable, or signed out, nothing more would go either.
        if (error instanceof TypeError || (error instanceof CloudError && error.status === 401)) throw error;
        return;
      }
      for (const [i, result] of results.entries()) {
        if ('error' in result) continue;
        const { id, info } = sending[i]!;
        await markSynced(id, { cloudId: result.id, syncedAt: info.updatedAt, cloudUpdatedAt: result.updatedAt, sentName: info.name, base: sending[i]!.bytes, blank: !!info.blank });
        uploaded(result, undefined, takeOwnChange(id));
        made.set(id, await placedAsHere(id, info.folderId, result));
      }
    } finally {
      for (const { id } of sending) madeInAccount(id, made.get(id)?.id);
    }
  };
  for (const id of localIds) {
    // One kept as chunks is not sent whole in a batch (the next save would send it all again as chunks): it goes the single way.
    if (await getSavedManifest(id)) continue;
    const saved = await getSaved(id, { sealed: true });
    // An encrypted document goes the single way too: a batch is for ordinary ones (the server refuses it in one).
    if (!saved || saved.info.cloudId || saved.info.encrypted || saved.info.encryptedThere) continue;
    let bytes = new Uint8Array(saved.bytes);
    let slow: ReturnType<typeof setTimeout> | undefined;
    try {
      // (One that takes long is left too, and keeps none of the others waiting.)
      const cleaned = await Promise.race([
        readableCopies.toSend(saved.info, async () => bytes, Date.now() - saved.info.updatedAt > LATE_MS),
        new Promise<never>((_, reject) => (slow = setTimeout(() => reject(new Error('slow')), ASIDE_MS))),
      ]);
      if (cleaned) {
        bytes = new Uint8Array(cleaned);
        await dropThumbnail(id, saved.info.updatedAt);
      }
    } catch {
      continue; // (left for the ordinary upload, which says why)
    } finally {
      clearTimeout(slow);
    }
    // Bigger than a batch: sent on its own, the ordinary way (which says if it is too big).
    if (bytes.byteLength > BATCH_MAX_BYTES) continue;
    if (batch.length >= BATCH_MAX_DOCUMENTS || (batch.length && size + bytes.byteLength > BATCH_MAX_BYTES)) await send();
    batch.push({ id, info: saved.info, bytes });
    size += bytes.byteLength;
  }
  await send();
  return made;
}

interface UnderWay {
  updatedAt?: number;
  bytes: Promise<ArrayBuffer>;
  listeners: Set<(share: number) => void>;
  /** When something last came of it (`performance.now()`). */
  heard: number;
  /** Until when it waits because the server asked it to (`performance.now()`); it is sent again then. */
  waitsUntil?: number;
}

/** Downloads under way, by document: one version is fetched once, whoever wants it (the vault sync and an open of it, say). */
const underWay = new Map<string, UnderWay>();
/** Nothing has come of a download for this long: it has stalled, and isn't waited for by anyone new. */
export const STALLED_MS = 20_000;

/** The download of this version that is under way, if something still comes of it. (One of a version that isn't known may be of an older one.) */
function comingNow(cloud: { id: string; updatedAt?: number }): UnderWay | null {
  const have = underWay.get(cloud.id);
  return have && cloud.updatedAt !== undefined && have.updatedAt === cloud.updatedAt && performance.now() - have.heard < STALLED_MS ? have : null;
}

/** When something last came of the download of a document that is under way: null when there is none. */
export const downloadHeard = (id: string): number | null => underWay.get(id)?.heard ?? null;

/** Until when a download that is under way waits, as the server asked (`performance.now()`): null when it doesn't. */
export const downloadWaitsUntil = (id: string): number | null => {
  const until = underWay.get(id)?.waitsUntil ?? 0;
  return until > performance.now() ? until : null;
};

/** Downloads this version of a document, or joins the download of it that is already under way. Each caller has bytes of its own. */
export function downloadOnce(cloud: { id: string; updatedAt?: number }, onProgress?: (share: number) => void): Promise<ArrayBuffer> {
  const have = comingNow(cloud);
  if (have) {
    if (onProgress) have.listeners.add(onProgress);
    return have.bytes.then(copyBytes);
  }
  const listeners = new Set(onProgress ? [onProgress] : []);
  const heard = () => void (entry.heard = performance.now());
  const bytes = downloadDocument(cloud.id, (share) => listeners.forEach((listener) => listener(share)), heard, (ms) => void (entry.waitsUntil = performance.now() + ms));
  const entry: UnderWay = { updatedAt: cloud.updatedAt, bytes, listeners, heard: performance.now() };
  underWay.set(cloud.id, entry);
  const over = () => {
    if (underWay.get(cloud.id) === entry) underWay.delete(cloud.id);
  };
  bytes.then(over, over);
  return bytes.then(copyBytes);
}

/** The download of this version for an open: one under way (started ahead of it, say), one that has come already, or a new one. */
export function downloadToOpen(cloud: { id: string; updatedAt?: number }, onProgress?: (share: number) => void): Promise<ArrayBuffer> {
  const ahead = takePrefetched(cloud);
  // (One that is under way and has stalled is neither: it is asked for again.)
  return ahead && !underWay.has(cloud.id) ? ahead : downloadOnce(cloud, onProgress);
}

/** Downloads started ahead of an open (the pointer is on the document), by id; each is good for a short while. */
const prefetched = new Map<string, { updatedAt?: number; bytes: Promise<ArrayBuffer>; at: number }>();
const PREFETCH_TTL_MS = 30_000;
const PREFETCH_MAX = 3;

/** Starts downloading a cloud document so that opening it a moment later has the bytes already. */
export function prefetchFromCloud(cloud: { id: string; updatedAt?: number }): void {
  const now = Date.now();
  const have = prefetched.get(cloud.id);
  if (have && have.updatedAt === cloud.updatedAt && now - have.at < PREFETCH_TTL_MS) return;
  const bytes = downloadOnce(cloud);
  bytes.catch(() => prefetched.delete(cloud.id)); // a failed one is not reused; opening asks again
  prefetched.delete(cloud.id);
  prefetched.set(cloud.id, { updatedAt: cloud.updatedAt, bytes, at: now });
  while (prefetched.size > PREFETCH_MAX) prefetched.delete(prefetched.keys().next().value!);
}

/** The prefetched download of this version of the document, if there is a fresh one (used once). */
function takePrefetched(cloud: { id: string; updatedAt?: number }): Promise<ArrayBuffer> | null {
  const have = prefetched.get(cloud.id);
  prefetched.delete(cloud.id);
  return have && have.updatedAt === cloud.updatedAt && Date.now() - have.at < PREFETCH_TTL_MS ? have.bytes : null;
}

export interface OpenedFromCloud {
  info: SavedInfo;
  bytes: ArrayBuffer;
  /** The browser copy has changes the cloud doesn't (not uploaded yet), so it was opened instead. */
  usedBrowserCopy: boolean;
  /** With `early`: the browser copy still being written (`info` is what it will be; this settles with the real record). */
  stored?: Promise<SavedInfo>;
}

/**
 * Makes `bytes`, which the account has just stored as `cloud` (the vault sync put them there or fetched them from there), this
 * browser's copy of it, so opening it needs no download. A copy with changes the account hasn't got is left as it is (its upload
 * sorts that out), and one that already has this version, or a newer one, isn't written again: it may have been encrypted since these bytes
 * were on their way, and they would put a readable copy back. Nor are those in `open`, the copies open in an
 * editor: what is on screen would be saved over it as if it had this version's changes (main.ts puts them in itself, as edits).
 */
export async function keepSyncedCopy(cloud: { id: string; name: string; updatedAt: number }, bytes: Uint8Array, owner: string, open: readonly string[] = []): Promise<void> {
  const linked = (await listSaved()).find((d) => d.cloudId === cloud.id && (d.owner === undefined || d.owner === owner));
  if (linked && (open.includes(linked.id) || (linked.cloudUpdatedAt ?? 0) >= cloud.updatedAt || linked.updatedAt > (linked.cloudSyncedAt ?? 0))) return;
  // (The vault keeps no copy here of what is encrypted in the account, so these are an ordinary document's.)
  const turned = await turnedThere(linked, bytes);
  if (turned === 'locked') return;
  const name = turned.decrypt ? await openSealedName(cloud.name).catch(() => cloud.name) : cloud.name; // listed before it was decrypted, maybe
  const kept = await saveFromCloudIfSent({ id: linked?.id, name, bytes, owner, cloudId: cloud.id, cloudUpdatedAt: cloud.updatedAt, ...turned });
  if (kept) await versionsFollow(linked, kept);
  else await versionsStay(linked);
}

/**
 * What taking the account's version (`bytes`, as it stores them; `wrappedKey` its key, where it was listed) makes of the copy here, as
 * the account's document may have been encrypted, decrypted or both on another device: the copy follows, or what is changed in it next would
 * go to the account in the wrong form, name and all. 'locked' while the keys that takes aren't open: the copy has to stay as it is then,
 * as its versions and a name given here can't be turned, and nothing would keep an old key they need. (Unlocked, and the copy's own key
 * still not open: it was made with a personal key that is no longer used. The account's version is taken, rather than nothing opening, and the
 * versions kept here stay sealed, each with its key: `LocalVersion.wrappedKey`.)
 */
async function turnedThere(linked: SavedInfo | undefined, bytes: Uint8Array, wrappedKey?: string): Promise<{ decrypt?: true; wrappedKey?: string } | 'locked'> {
  if (!isSealed(bytes)) {
    if (!linked?.encrypted) return {};
    if (linked.cloudId) knowOrdinary(linked.cloudId);
    if (!(await opens(linked.wrappedKey)) && !isUnlocked()) return 'locked';
    // Before the key they need goes with the copy's own (and again after: the version the save itself keeps).
    await turnVersions(linked.id);
    return { decrypt: true };
  }
  // The key the file names, first: the list may be from before it was encrypted again.
  const key = wrappedFor(sealedKeyId(bytes)) ?? wrappedKey;
  if (!key) return {};
  if (linked && linked.wrappedKey !== key && (!(await opens(key)) || (linked.encrypted && !(await opens(linked.wrappedKey)) && !isUnlocked()))) return 'locked';
  return { wrappedKey: key };
}

/** Seals every version the copy here keeps with `key`, or opens them (convert.ts). One that can't be turned stays as it is, with the key it needs, and keeps none of the others back. */
async function turnVersions(id: string, key?: string): Promise<void> {
  const opening = !key && (await getSavedInfo(id));
  const name = opening ? (await openInfo(opening).catch(() => opening)).name : '';
  const turn = async (old: Uint8Array, versionName: string | null) => {
    const now = await turned(old, versionName, key);
    return key ? now : { ...now, bytes: await withoutHidden(id, name, now.bytes) };
  };
  await convertLocalVersions(id, (old, versionName) => turn(old, versionName).catch(() => null)).catch(() => undefined);
}

/** A version's file and name sealed with `key`, or opened. */
async function turned(old: Uint8Array, name: string | null, key?: string): Promise<{ bytes: Uint8Array; name: string | null }> {
  const bytes = isSealed(old) ? await openSealedFile(old) : old;
  const opened = name === null ? null : await openSealedName(name);
  return key ? { bytes: await sealFileWith(key, bytes), name: opened === null ? null : await sealNameWith(key, opened) } : { bytes, name: opened };
}

/** Once the copy here (it was `linked`) has become an encrypted or an ordinary one, or has another key: the versions it keeps go the same way. */
async function versionsFollow(linked: SavedInfo | undefined, now: SavedInfo): Promise<void> {
  if (!linked || (!!linked.encrypted === !!now.encrypted && linked.wrappedKey === now.wrappedKey)) return;
  await turnVersions(now.id, now.encrypted ? now.wrappedKey : undefined);
  // An ordinary document is in no encrypted folder: it was moved out first, and the account says to where.
  if (!now.encrypted && isEncryptedFolder(now.folderId)) await setSavedFolder(now.id, null);
}

/** The copy `linked` was not replaced after all: versions `turnedThere` opened for that are sealed again, if it is an encrypted one. */
async function versionsStay(linked: SavedInfo | undefined): Promise<void> {
  const now = linked && (await getSavedInfo(linked.id));
  if (now?.encrypted) await turnVersions(now.id, now.wrappedKey);
}

/** Downloads shown while their copy here is still being written (`early`), by document: until then the copy is of the version before. */
const storing = new Map<string, Promise<SavedInfo>>();
/** Once the copy here is of the version last opened; false if it could not be written. */
export const copyStored = (cloudId: string): Promise<boolean> => storing.get(cloudId)?.then(() => true, () => false) ?? Promise.resolve(true);

/** A document in the account, as `openFromCloud` takes it. */
type CloudRef = { id: string; name: string; updatedAt?: number; wrappedKey?: string };

/**
 * The account's copy to open once a save at version `fallback.updatedAt` is known of (its room said so): the library's entry for it, unless that is
 * older. A listing can be overtaken by another before it lands (`LibraryStore.refresh` drops it), so the entry read after one may still be
 * the version this browser has, and `openFromCloud` would then download nothing and the save would never reach the open document.
 */
export function cloudAtLeast(listed: CloudRef | null | undefined, fallback: CloudRef & { updatedAt: number }): CloudRef {
  if (!listed) return fallback;
  return (listed.updatedAt ?? 0) >= fallback.updatedAt ? listed : { ...listed, updatedAt: fallback.updatedAt };
}

/**
 * Makes the cloud document available as a browser copy, unless that would discard unsynced edits.
 * When the caller knows the cloud copy's `updatedAt` and it's the one the browser copy already
 * has, nothing is downloaded. With `progress`, the share of a download received is reported as it comes. With `early` a download is returned as soon as it arrives, while its browser copy is written (chunked,
 * hashed, stored: seconds for a big file) in the background as `stored`: the caller opens the bytes without waiting for it. `coming`: its
 * download, when the caller has begun it.
 */
export async function openFromCloud(cloud: { id: string; name: string; updatedAt?: number; wrappedKey?: string }, owner?: string, options: { early?: boolean; progress?: (share: number) => void; coming?: Promise<ArrayBuffer> } = {}): Promise<OpenedFromCloud> {
  let linked: SavedInfo | undefined;
  /** The copy here, if it is the one to open: it has changes the account hasn't got, or this version, or a newer one (for a listing from before it was saved or encrypted here). */
  const copyHere = async (again = false): Promise<OpenedFromCloud | null> => {
    const before = linked;
    // Copies made before documents were marked with their account count as this one's.
    linked = (await listSaved()).find((d) => d.cloudId === cloud.id && (d.owner === undefined || d.owner === owner));
    if (!linked) return null;
    const unsent = linked.updatedAt > (linked.cloudSyncedAt ?? 0);
    // Which version is on its way isn't always known: a copy made, saved or encrypted since the download began is the newer one, then.
    const current = cloud.updatedAt !== undefined ? (linked.cloudUpdatedAt ?? 0) >= cloud.updatedAt : again && linked.updatedAt !== before?.updatedAt;
    if (!unsent && !current) return null;
    const saved = await getSaved(linked.id);
    return saved && { ...saved, usedBrowserCopy: unsent };
  };
  const have = await copyHere();
  if (have) return have;
  let bytes: ArrayBuffer;
  try {
    bytes = await (options.coming ?? downloadToOpen(cloud, options.progress));
  } catch (error) {
    // Offline: the copy this browser has is better than nothing.
    const saved = linked && !(error instanceof CloudError) ? await getSaved(linked.id) : null;
    if (saved) return { ...saved, usedBrowserCopy: false };
    throw error;
  }
  // Saved, encrypted or made here while this was on its way: the copy here is the one to open.
  const since = await copyHere(true);
  if (since) return since;
  const turned = await turnedThere(linked, new Uint8Array(bytes), cloud.wrappedKey);
  if (turned === 'locked') throw new LockedError();
  const cloudName = turned.decrypt ? await openSealedName(cloud.name).catch(() => cloud.name) : cloud.name; // listed before it was decrypted, maybe
  // A sealed file (an encrypted folder's) is stored before it is opened: the early way hands over bytes before they are stored.
  if (options.early && !isSealed(new Uint8Array(bytes))) {
    const id = linked?.id ?? crypto.randomUUID();
    // Renamed here with the account not told yet: that name stays (see `SavedInfo.nameUnsent`), as it does in the copy written below.
    // (Of a copy that was encrypted, opened: see `turnedThere`.)
    const name = linked?.nameUnsent ? await openSealedName(linked.name).catch(() => cloudName) : cloudName;
    // The save gets its own bytes: opening hands the others to the worker, which empties them.
    const stored = saveFromCloudIfNewer({ id, name: cloudName, bytes: copyBytes(bytes), owner, cloudId: cloud.id, cloudUpdatedAt: cloud.updatedAt, ...turned }).then(async (saved) => {
      if (saved) {
        await versionsFollow(linked, saved);
        return saved;
      }
      // The copy here is newer by now. This version is on screen, though, and what is changed there next is based on it, so the copy has to be
      // too (its next save then meets the newer one in the account, and is merged): stored after all, sealed if the document is encrypted now.
      let kept: SavedInfo | null = null;
      while (!kept) {
        const now = (await listSaved()).find((d) => d.cloudId === cloud.id && (d.owner === undefined || d.owner === owner));
        // By its id: it may have become a conflicted copy, say, and be another document in the account by now.
        const over = (await getSavedInfo(id)) ?? undefined;
        const key = (over?.encrypted ? over : now?.encrypted ? now : undefined)?.wrappedKey;
        // What is only in that copy stays as a version: changes not sent, or another document. (Again if it is saved between the two.)
        if (over && (over.updatedAt > (over.cloudSyncedAt ?? 0) || over.cloudId !== cloud.id)) await keepVersion(id);
        kept = await saveFromCloudOver({ id, name: cloudName, bytes: copyBytes(bytes), owner, cloudId: cloud.id, cloudUpdatedAt: cloud.updatedAt, ...(key && { wrappedKey: key }) }, over);
      }
      await versionsStay(linked);
      return kept;
    });
    stored.catch(() => {});
    storing.set(cloud.id, stored);
    const over = () => void (storing.get(cloud.id) === stored && storing.delete(cloud.id));
    stored.then(over, over);
    const updatedAt = Date.now();
    const info: SavedInfo = { id, name, size: bytes.byteLength, updatedAt, ...(owner !== undefined && { owner }), cloudId: cloud.id, cloudSyncedAt: updatedAt, ...(cloud.updatedAt !== undefined && { cloudUpdatedAt: cloud.updatedAt }) };
    return { info, bytes, usedBrowserCopy: false, stored };
  }
  const info = await saveFromCloudIfNewer({ id: linked?.id, name: cloudName, bytes, owner, cloudId: cloud.id, cloudUpdatedAt: cloud.updatedAt, ...turned });
  if (!info) {
    // A newer version of it was saved here this moment.
    await versionsStay(linked);
    const now = await copyHere(true);
    if (now) return now;
    throw new Error(t('app.noLongerSaved'));
  }
  await versionsFollow(linked, info);
  // Stored as it came; opened for whoever is opening it (an encrypted document's, while its folder is unlocked).
  if (info.encrypted) return { info: await openInfo(info), bytes: (await openSealedFile(new Uint8Array(bytes))).slice().buffer as ArrayBuffer, usedBrowserCopy: false };
  return { info, bytes, usedBrowserCopy: false };
}

/** Whether the account's copy of a document is encrypted now: as last listed, else as the account says. */
async function encryptedInAccount(cloudId: string): Promise<boolean> {
  if (encryptedDocumentKey(cloudId)) return true;
  return !!(await listDocuments().catch(() => [])).find((d) => d.id === cloudId)?.encrypted;
}

/**
 * A readable copy whose document was encrypted elsewhere since it was last synced, with changes of its own: it is encrypted here with a key
 * of its own and sent as an encrypted conflicted copy beside the original, never as a readable one. While locked it can't be, so it stays
 * in this browser, unsent, until the key is entered.
 */
async function keepEncrypted(localId: string, host: MergeHost): Promise<Uploaded> {
  if (!isUnlocked()) throw new Error(t('encryption.conflictLocked'));
  const wrappedKey = await newKey();
  let saved: Awaited<ReturnType<typeof getSaved>>;
  let now: SavedInfo | null;
  // Again if it is saved or renamed meanwhile.
  do {
    saved = await getSaved(localId);
    if (!saved) throw new Error(t('app.noLongerSaved'));
    now = saved.info.encrypted ? saved.info : await saveSavedOver({ id: localId, name: saved.info.name, bytes: new Uint8Array(saved.bytes), wrappedKey }, saved.info);
  } while (!now);
  await versionsFollow(saved.info, now);
  // Sent again, now sealed: the account's copy has moved on, so it goes as a conflicted copy (no merge: one of them is sealed).
  return uploadToCloud(localId, false, host, 0);
}

/**
 * Seals this browser's copy of a document that was encrypted on another device (`SavedInfo.encryptedThere`): its file, its name and the versions
 * kept of it. Nothing is deleted or lost: changes the account hasn't got stay unsent changes, for its upload to send (sealed). Cut short, it goes on
 * from there the next time. False, having changed nothing, while the document's key isn't open.
 */
export async function sealLeft(id: string): Promise<boolean> {
  for (;;) {
    const info = await getSavedInfo(id);
    if (info && isTorn(info) && !(await sealAgain(id))) return false;
    if (!info?.encryptedThere) return !!info?.encrypted;
    if (!(await opens(info.encrypted ? info.wrappedKey : info.encryptedThere))) return false;
    if (!info.encrypted) {
      const saved = await getSaved(id, { sealed: true });
      if (!saved) return false;
      // Null when it is saved or renamed meanwhile: that is sealed then.
      if (saved.info.encrypted || !saved.info.encryptedThere || !(await sealSaved(saved.info, saved.bytes))) continue;
    }
    const now = await getSavedInfo(id);
    if (!now?.encrypted) continue;
    await sealVersions(id, now.wrappedKey!);
    // An index of its text may be kept under the account's id too.
    await deleteSearchIndexes([id, ...(now.cloudId ? [now.cloudId] : [])]);
    await sealedWhole(id);
    return true;
  }
}

/** Seals the versions kept here that are readable. (One that can't be opened was sealed with an earlier key: it stays as it is. Any other that fails leaves this to be finished later.) */
const sealVersions = (id: string, key: string): Promise<void> => convertLocalVersions(id, (old, name) => (isSealed(old) ? turned(old, name, key).catch(() => null) : turned(old, name, key)));

/** Seals a copy that is marked encrypted and readable all the same (`isTorn`), as it is, with the key it has. False, having changed nothing, while that isn't open. */
async function sealAgain(id: string): Promise<boolean> {
  for (;;) {
    const saved = await getSaved(id, { sealed: true });
    const key = saved?.info.encrypted ? saved.info.wrappedKey : undefined;
    if (!saved || !key || !(await opens(key))) return false;
    // Sealed after all, with another key than it says: left as it is.
    const file = new Uint8Array(saved.bytes);
    if (isSealed(file) && sealedKeyId(file) !== wrappedKeyId(key)) return false;
    if (isSealed(file) && !isTorn(saved.info)) return true; // nothing is wrong with it (any more)
    if (!(await sealTorn(saved.info, saved.bytes))) continue; // saved or renamed meanwhile
    await sealVersions(id, key);
    return true;
  }
}

/** Seals the copy `id` in this browser's trash, whose document has just been encrypted with `key`; while that isn't open, at the next unlock. False when it isn't there. */
export async function sealDeleted(id: string, key: string): Promise<boolean> {
  if (!(await noteTrashed(id, key))) return false;
  if (await opens(key)) await sealTrashed(id, sealVersions);
  return true;
}

/** `sealLeft` for every copy here that is left so, `owner`'s or (undefined) this browser's own, those in this browser's trash too. Answers those it sealed (not the trash's). One that fails keeps none of the others back. */
export async function sealAllLeft(owner: string | undefined): Promise<SavedInfo[]> {
  const sealed: SavedInfo[] = [];
  for (const info of await listSaved()) {
    if (!isUnlocked()) break;
    const damaged = mayBeTorn(info);
    if (!(info.encryptedThere || damaged) || info.owner !== owner) continue;
    const seal = async () => ((damaged && (await sealAgain(info.id))) || !!info.encryptedThere) && sealLeft(info.id);
    if (await seal().catch((error) => (console.error('sealing a copy', error), false))) sealed.push(info);
  }
  for (const { info } of await listTrashedSaved()) {
    if (!isUnlocked()) break;
    if (!(info.encryptedThere || mayBeTorn(info)) || info.owner !== owner || !(await opens(info.encrypted ? info.wrappedKey : info.encryptedThere))) continue;
    await sealTrashed(info.id, sealVersions).catch((error) => console.error('sealing a deleted copy', error));
  }
  return sealed;
}

/** The note a file is of, as far as it is known: its copy here, its document in the account. */
/** `folderId`: for one that isn't in the library yet, where it is going. */
export type NoteOf = { id?: string; cloudId?: string; name: string; folderId?: string | null };

/**
 * What an ordinary note may be made of: its stored file still holds what it showed of documents that are encrypted by now, which it may not
 * (encryption/embeds.ts). Set by the page, which knows what is encrypted.
 */
export const readableCopies: {
  /** As it is about to stop being encrypted; `key`: the note's in the library. */
  clean(key: string, name: string, bytes: Uint8Array): Promise<Uint8Array>;
  /**
   * As it is about to go to the account, or null when it can go as it is (nothing is even read then, while nothing is encrypted). `stale`:
   * more may be encrypted than is known here, so the account is asked, if the note shows any. Throws when it can't be told.
   */
  toSend(note: NoteOf, bytes: () => Promise<Uint8Array>, stale: boolean): Promise<Uint8Array | null>;
  /** Files of one note, as they can be compared: with the same hidden in each, or hiding it would count as an edit. */
  alike<T extends Uint8Array[]>(note: NoteOf, files: [...T]): Promise<[...T]>;
} = { clean: async (_key, _name, bytes) => bytes, toSend: async () => null, alike: async (_note, files) => files };

export { DamagedFile };

/** A document that can't be read to be decrypted, or a version of it (`version`: what that is called). Its message is all there is to say. */
export class Unreadable extends Error {
  constructor(name: string, version: string | undefined, cause: unknown) {
    super(version === undefined ? t('media.cantRead', { name }) : t('encryption.versionUnreadable', { name, version }), { cause });
  }
}

/** One document couldn't be converted for a reason of its own (it is from a newer app, say): others can be. Its message is the reason. */
export class NotConverted extends Error {}

/** `readableCopies.clean`, of a version too (`version`: what it is called). One it fails for can't be told to show nothing of them: it stays encrypted. */
export async function withoutHidden(key: string, name: string, bytes: Uint8Array, version?: string): Promise<Uint8Array> {
  if (!bytes.length) return bytes; // only a version's name is turned
  try {
    return await readableCopies.clean(key, name, bytes);
  } catch (error) {
    throw error instanceof DamagedFile ? new Unreadable(name, version, error) : new NotConverted((error as Error).message, { cause: error });
  }
}

/**
 * An encrypted copy with changes of its own, whose document was decrypted elsewhere since it was last synced: it becomes an ordinary one too,
 * changes, name and versions, to be merged and sent like any other. Sent sealed, it would be a second document nobody asked for. False,
 * having changed nothing, when the account's is still encrypted (or can't be asked).
 */
async function followDecrypted(localId: string, cloudId: string): Promise<boolean> {
  const cloud = (await listDocuments().catch(() => [])).find((d) => d.id === cloudId);
  if (!cloud || cloud.encrypted) return false;
  // Again if it is saved or renamed meanwhile (it may be open, and typed in).
  for (let attempt = 0; attempt < 5; attempt++) {
    const linked = await getSavedInfo(localId);
    if (!linked?.encrypted) return !!linked;
    if (!(await opens(linked.wrappedKey))) throw new LockedError(); // it waits here, unsent, until it is unlocked
    const saved = await getSaved(localId);
    if (!saved) return false;
    await turnVersions(localId); // while the copy still has their key
    const bytes = await withoutHidden(localId, saved.info.name, new Uint8Array(saved.bytes));
    const now = await decryptSaved(localId, { updatedAt: saved.info.updatedAt, name: linked.name }, { name: saved.info.name, bytes, ...(saved.info.journal && { journal: saved.info.journal }) });
    if (!now) continue;
    knowOrdinary(cloudId);
    await versionsFollow(linked, now);
    return true;
  }
  return false;
}

/** The name of a conflicted copy: an encrypted document's is opened, marked and sealed again. */
async function copyName(info: SavedInfo): Promise<string> {
  if (!info.encrypted || !info.wrappedKey) return conflictCopyName(info.name);
  return sealNameWith(info.wrappedKey, conflictCopyName(await openSealedName(info.name)));
}
