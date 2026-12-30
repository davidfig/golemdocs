// A folder and an account in memory that several computers share, each with its own memory of the vault, synced with the real converters.

import { createHash } from 'node:crypto';
import { fromVaultFile, mergeVaultFiles, toVaultFile } from '../src/desktop/vaultCodec.ts';
import { ConvertWorker } from '../src/desktop/convertClient.ts';
import { conflictCopyName } from '../src/library.ts';
import { vaultKeeps, vaultMaps, vaultMerges } from '../src/desktop/vaultFormats.ts';
import { SyncAbandoned } from '../src/desktop/vaultService.ts';
import { syncVault, type SyncReport, type VaultHost } from '../src/desktop/vaultSync.ts';
import assert from 'node:assert/strict';

export const text = (s: string) => new TextEncoder().encode(s);
export const read = (b: Uint8Array) => new TextDecoder().decode(b);

export interface Doc { id: string; name: string; dir: string; bytes: Uint8Array; createdAt: number; updatedAt: number; encrypted?: boolean }

export function world(options: { caseless?: boolean } = {}) {
  let clock = 1000;
  let ids = 0;
  const docs = new Map<string, Doc>();
  const files = new Map<string, { bytes: Uint8Array; mtimeMs: number }>();
  const calls: string[] = [];
  const reads: string[] = [];
  const versions: string[] = [];
  /** Versions asked for (`keepVersion`), and the last memory saved, on any computer. */
  const kept: string[] = [];
  const keptBytes: Uint8Array[] = [];
  /** What each save put in the place of what. */
  const replaced: { was: Uint8Array; now: Uint8Array }[] = [];
  const paths: (string | undefined)[] = [];
  /** The time it is. Unless a test says it (`at`), it passes until no file is waited for. */
  let now = 1e12;
  let timed = false;
  let decrypted: string[] = [];
  let locked = false;
  let offline = false;
  let shared = false;
  let bases = true;
  let failWrites = false;
  let missing = '';
  let stopAfter = Infinity;
  let stopped = false;
  /** The name a file is listed under: on a disk that ignores case, the one it already has, in the folder as that is already spelled. */
  const at = (p: string): string => {
    if (!options.caseless) return p;
    const same = [...files.keys()].find((f) => f.toLowerCase() === p.toLowerCase());
    if (same !== undefined) return same;
    for (let cut = p.lastIndexOf('/'); cut > 0; cut = p.lastIndexOf('/', cut - 1)) {
      const beside = [...files.keys()].find((f) => f.toLowerCase().startsWith(p.slice(0, cut + 1).toLowerCase()));
      if (beside !== undefined) return beside.slice(0, cut) + p.slice(cut);
    }
    return p;
  };
  const doc = (id: string) => docs.get(id)!;
  const disk: VaultHost['disk'] = {
    scan: async () => [...files].filter(([p]) => !p.startsWith('.')).map(([p, f]) => ({ path: p, size: f.bytes.length, mtimeMs: f.mtimeMs })),
    async read(p) {
      if (!files.has(at(p))) throw new Error(`no ${p} (os error 2)`);
      reads.push(p);
      return files.get(at(p))!.bytes;
    },
    async write(p, bytes) {
      if (stopped) throw new SyncAbandoned();
      if (failWrites && !p.startsWith('.')) throw new Error('disk full');
      files.set(at(p), { bytes, mtimeMs: ++clock });
      return clock;
    },
    remove: async (p) => void files.delete(at(p)),
  };
  const cloud: VaultHost['cloud'] = {
    async list() {
      const all = [...docs.values()];
      const shown = all.filter((d) => !d.encrypted || decrypted.includes(d.dir));
      const hidden = all.filter((d) => !shown.includes(d));
      return {
        docs: shown.map((d) => ({ id: d.id, name: d.name, folderId: d.dir || null, createdAt: d.createdAt, updatedAt: d.updatedAt })),
        folders: [...new Set(shown.map((d) => d.dir).filter(Boolean))].map((name) => ({ id: name, name, parentId: null })),
        encrypted: hidden.map((d) => d.id),
        encryptedPaths: [...new Set(hidden.map((d) => d.dir))],
        decryptedPaths: decrypted,
      };
    },
    async download(id) {
      if (stopAfter-- <= 0) stopped = true;
      if (stopped) throw new SyncAbandoned();
      if (offline) throw new Error('offline');
      if (id === missing) throw Object.assign(new Error('no file'), { status: 404 });
      calls.push(`download ${doc(id).name}`);
      return doc(id).bytes;
    },
    async replace(id, bytes, expected) {
      if (locked) throw new Error('locked');
      // As on the server: refused while a room saves the document, and when the account has moved on from what the save was made from.
      if (shared) throw Object.assign(new Error('being edited by several people'), { status: 423 });
      if (expected !== undefined && expected !== doc(id).updatedAt) throw Object.assign(new Error('changed elsewhere'), { status: 409 });
      calls.push(`replace ${doc(id).name}`);
      versions.push(read(doc(id).bytes));
      replaced.push({ was: doc(id).bytes, now: bytes });
      Object.assign(doc(id), { bytes, updatedAt: ++clock });
      return { updatedAt: clock };
    },
    async create(dir, name, bytes) {
      calls.push(`create ${name}`);
      const id = `c${++ids}`;
      docs.set(id, { id, name, dir: dir.join('/'), bytes, createdAt: ++clock, updatedAt: clock });
      return { id, updatedAt: clock };
    },
    async createCopy(id, bytes) {
      if (locked) throw new Error('locked');
      const { name, dir, encrypted } = doc(id);
      const copy = conflictCopyName(name);
      calls.push(`copy ${copy}`);
      const made = `c${++ids}`;
      docs.set(made, { id: made, name: copy, dir, bytes, createdAt: ++clock, updatedAt: clock, encrypted });
      return { id: made, name: copy, updatedAt: clock };
    },
    copyName: conflictCopyName,
    sealed: (id) => !!docs.get(id)?.encrypted,
    version: (id) => docs.get(id)?.updatedAt,
    async place(id, dir, name) {
      calls.push(`place ${[...dir, name].join('/')}`);
      Object.assign(doc(id), { dir: dir.join('/'), name }); // as on the server, `updatedAt` is the content's: a rename or a move leaves it
    },
    async keepVersion(id) {
      calls.push(`keep ${doc(id).name}`);
      kept.push(read(doc(id).bytes));
      keptBytes.push(doc(id).bytes);
    },
    async trash(id) {
      calls.push(`trash ${doc(id).name}`);
      docs.delete(id);
    },
    removeFolder: async () => {},
    makeFolder: async () => {},
  };
  const w = {
    docs,
    files,
    calls,
    reads,
    versions,
    kept,
    keptBytes,
    replaced,
    /** The folder itself, for a computer whose disk does something else. */
    ownDisk: disk,
    /** The account, for a test to have something happen in the middle of a sync. */
    cloud,
    paths,
    /** A computer with this folder and account and a memory of its own. `old`: its page is from before mapped documents (it has no `VaultCodec.mapped`). */
    computer(old = false, own: VaultHost['disk'] = disk) {
      let memory: string | null = null;
      const baseFiles = new Map<string, Uint8Array>();
      const pc = {
        old,
        report: null as SyncReport | null,
        /** The texts this computer keeps to merge from. */
        baseTexts: () => [...baseFiles.values()].map(read).sort(),
        async sync(options: { settle?: boolean; told?: readonly string[] } = {}): Promise<string[]> {
          for (let looks = 1; ; looks++, now += 30_000) {
            const errors = await pc.look(options);
            if (timed || !pc.report!.waiting || looks > 5) return errors;
          }
        },
        /** One look at the folder. */
        async look(options: { settle?: boolean; told?: readonly string[] } = {}): Promise<string[]> {
          const codec: VaultHost['codec'] = { toFile: (b, name) => toVaultFile(b, name), fromFile: fromVaultFile, keepsLayout: ConvertWorker.prototype.keepsLayout, merges: vaultMerges, merge: mergeVaultFiles, kept: vaultKeeps, ...(pc.old ? {} : { mapped: vaultMaps }) };
          const hash = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
          const report = await syncVault({ account: 'u1', hash, codec, now: () => now, disk: own, cloud, memory: { load: async () => memory, save: async (t) => (stopped ? Promise.reject(new SyncAbandoned()) : void (memory = t)), ...(bases && { baseKeys: async () => [...baseFiles.keys()], base: async (h: string) => baseFiles.get(h) ?? null, keepBase: async (h: string, b: Uint8Array) => void baseFiles.set(h, b), dropBases: async (hs: readonly string[]) => hs.forEach((h) => baseFiles.delete(h)) }) } }, { ...options, progress: (p) => void paths.push(p.phase === 'compare' ? p.path : undefined) });
          pc.report = report;
          return report.errors.map((e) => e.message);
        },
        /** Syncs without an error, for as long as that takes, and a second time with nothing to do. */
        async settle() {
          timed = false;
          assert.deepEqual(await pc.sync(), []);
          // (A move with an edit is followed by one more download, as for any document.)
          assert.deepEqual(await pc.sync(), []);
          const before = calls.length;
          assert.deepEqual(await pc.sync(), []);
          assert.deepEqual(calls.slice(before), [], 'settled');
        },
      };
      return pc;
    },
    add(path: string, content: string | Uint8Array, encrypted = false) {
      const id = `a${++ids}`;
      const cut = path.lastIndexOf('/');
      docs.set(id, { id, name: path.slice(cut + 1), dir: path.slice(0, Math.max(cut, 0)), bytes: typeof content === 'string' ? text(content) : content, createdAt: ++clock, updatedAt: clock, encrypted });
      return id;
    },
    change: (id: string, to: { name?: string; dir?: string; content?: string | Uint8Array }) =>
      void Object.assign(doc(id), { ...(to.name && { name: to.name }), ...(to.dir !== undefined && { dir: to.dir }), ...(to.content !== undefined && { bytes: typeof to.content === 'string' ? text(to.content) : to.content, updatedAt: ++clock }) }),
    put: (p: string, content: string) => void files.set(p, { bytes: text(content), mtimeMs: ++clock }),
    move(from: string, to: string) {
      const file = files.get(from);
      if (!file) return; // an old tab on the same computer takes it out, and the new page puts it back
      files.delete(from);
      files.set(to, file);
    },
    remove: (p: string) => void files.delete(p),
    /** The time files are changed at from now on, and that it is: a sync is one look, then. */
    at(time: number) {
      clock = now = time;
      timed = true;
    },
    set(state: { decrypted?: string[]; locked?: boolean; offline?: boolean; failWrites?: boolean; missing?: string; stopAfter?: number; quit?: boolean; shared?: boolean; bases?: boolean }) {
      ({ decrypted = decrypted, locked = locked, offline = offline, failWrites = failWrites, missing = missing, stopAfter = stopAfter, shared = shared, bases = bases } = state);
      stopped = !!state.quit;
    },
    dropCopies(id: string) {
      for (const d of [...docs.values()]) if (d.id !== id) docs.delete(d.id);
    },
    renameCopies(id: string) {
      for (const d of docs.values()) if (d.id !== id) d.name = 'copy.txt';
    },
    disk: () => Object.fromEntries([...files].filter(([p]) => !p.startsWith('.')).map(([p, f]): [string, string] => [p, read(f.bytes)]).sort()),
    /** The documents' paths and their text (what the vault would write). */
    async account() {
      const out: [string, string | null][] = [];
      for (const d of docs.values()) {
        const file = await toVaultFile(d.bytes, d.name);
        out.push([d.dir ? `${d.dir}/${d.name}` : d.name, file && read(file)]);
      }
      return out.sort();
    },
    trashed: () => calls.filter((c) => c.startsWith('trash')),
  };
  return w;
}
