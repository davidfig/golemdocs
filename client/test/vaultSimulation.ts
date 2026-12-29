// Two computers, each with its own vault folder, and one account, driven by a seeded random run of what people, programs and bad luck do: text
// typed in the app and in files, renames, moves, deletes, documents encrypted or edited together (423), saves refused (409), failed reads and
// writes, answers that are lost, the app ending at any step, and edits made while a sync runs. Every sentence typed is a word of its own and
// is only ever added to, so at the end each one can be looked for (vaultSimulation.test.ts).

import { createHash } from 'node:crypto';
import { conflictCopyName } from '../src/library.ts';
import { ConvertWorker } from '../src/desktop/convertClient.ts';
import { fromVaultFile, mergeVaultFiles, toVaultFile } from '../src/desktop/vaultCodec.ts';
import { vaultKeeps, vaultMaps, vaultMerges } from '../src/desktop/vaultFormats.ts';
import { SyncAbandoned } from '../src/desktop/vaultService.ts';
import { syncVault, type VaultHost } from '../src/desktop/vaultSync.ts';

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);
const words = (s: string): string[] => s.match(/\bw\d+z\b/g) ?? [];

interface Doc { id: string; name: string; dir: string; bytes: Uint8Array; createdAt: number; updatedAt: number; encrypted?: boolean }
interface Device { files: Map<string, { bytes: Uint8Array; mtimeMs: number }>; memory: string | null; bases: Map<string, Uint8Array> }

export interface Outcome {
  /** Words that are nowhere: not in a document, a file, or a kept version. */
  lost: string[];
  /** Of those, the ones the account's trash still has (nobody deleted them: they were typed in a document as its file was deleted, say). */
  trashOnly: string[];
  /** Of those, the ones typed in a file in the instant between the sync's last look at it and its write (or removal): known, and not to be closed from here. */
  instant: string[];
  /** Those of `trashOnly` that were in the document before the sync that put it there listed the account, and not the work of such an instant: none may be. */
  thrown: string[];
  /** Whether it came to rest, with both folders holding what the account does. */
  settled: boolean;
  /** Errors that stay. */
  errors: string[];
  /** Conflicted copies of one document that say the same: more than one was made of one conflict. */
  twins: string[];
  /** The same, of an encrypted document: one more can be made each time the app ends, or an answer is lost, just as a copy was made. */
  sealedTwins: string[];
  conflicts: number;
  log: string[];
}

/** One run. `trouble`: how often (in a thousand steps of a sync) each kind of bad luck comes. */
export async function simulate(seed: number, trouble = { fails: 12, lostAnswers: 12, crashes: 8, meanwhile: 40 }): Promise<Outcome> {
  let x = (seed * 2654435761) >>> 0 || 1;
  const random = (n: number): number => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % n;
  };
  const pick = <T>(list: readonly T[]): T | undefined => list[random(Math.max(list.length, 1))];

  let clock = 1000;
  let ids = 0;
  let typed = 0;
  let time = 1e12;
  let calm = false;
  /** Disks on which a name in other capitals is the same file. */
  const caseless = random(3) === 0;
  /** A file that can't be read, on one of the two, until all is calm. */
  const unreadable = random(4) === 0 ? { who: random(2), path: random(6) } : null;
  let together = false; // documents are edited together: the server takes no save from a vault
  const docs = new Map<string, Doc>();
  const versions: Uint8Array[] = [];
  const trash: Uint8Array[] = [];
  const devices: Device[] = [0, 1].map(() => ({ files: new Map(), memory: null, bases: new Map() }));
  const everTyped = new Set<string>();
  const thrownAway = new Set<string>();
  /** Words typed in a document after the sync that put it in the trash had listed the account. */
  const lateWords = new Set<string>();
  let listedWords = new Set<string>();
  const inTheInstant = new Set<string>();
  const log: string[] = [];
  let conflicts = 0;
  const pathOf = (d: Doc) => (d.dir ? `${d.dir}/${d.name}` : d.name);
  const says = async (bytes: Uint8Array, name: string) => read((await toVaultFile(bytes, name)) ?? new Uint8Array());

  /** `content` with one more word: at the end of one of its lines, or as a paragraph of its own. */
  const typedInto = (content: string): string => {
    const word = `w${++typed}z`;
    everTyped.add(word);
    const lines = content.split('\n');
    const full = lines.flatMap((l, i) => (l.trim() ? [i] : []));
    const at = pick(full);
    if (at === undefined || random(3) === 0) return `${content.trimEnd()}\n\n${word}\n`.trimStart();
    lines[at] += ` ${word}`;
    return lines.join('\n');
  };
  const NAMES = ['a.md', 'b.md', 'c.txt', 'd.csv', 'F/a.md', 'F/b.md', ...(caseless ? ['A.md', 'F/B.md'] : [])];
  /** The name a path has on a computer's disk already, in whatever capitals. */
  const at = (device: Device, path: string): string => (caseless ? ([...device.files.keys()].find((p) => p.toLowerCase() === path.toLowerCase()) ?? path) : path);
  const place = (to: string) => ({ name: to.split('/').at(-1)!, dir: to.includes('/') ? 'F' : '' });

  /** Something a person, or another program, does. */
  async function somethingDone(): Promise<void> {
    const op = random(20);
    const device = devices[random(2)]!;
    const who = devices.indexOf(device);
    if (op < 6) {
      const doc = pick([...docs.values()]);
      if (!doc) return;
      const file = typedInto(await says(doc.bytes, doc.name));
      doc.bytes = await fromVaultFile(text(file), doc.name, doc.bytes);
      doc.updatedAt = ++clock;
      log.push(`app: types w${typed}z in ${pathOf(doc)} (${doc.id})`);
    } else if (op < 12) {
      const [path, file] = pick([...device.files].filter(([p]) => !p.startsWith('.'))) ?? [];
      if (!path || !file) return;
      device.files.set(path, { bytes: text(typedInto(read(file.bytes))), mtimeMs: ++clock });
      log.push(`disk ${who}: types w${typed}z in ${path}`);
    } else if (op === 12) {
      const path = pick(NAMES)!;
      if (device.files.has(at(device, path))) return;
      device.files.set(path, { bytes: text(typedInto('')), mtimeMs: ++clock });
      log.push(`disk ${who}: makes ${path} with w${typed}z`);
    } else if (op === 13) {
      const to = place(pick(NAMES)!);
      const id = `a${++ids}`;
      docs.set(id, { id, ...to, bytes: await fromVaultFile(text(typedInto('')), to.name), createdAt: ++clock, updatedAt: clock });
      log.push(`app: makes ${pathOf(docs.get(id)!)} (${id}) with w${typed}z`);
    } else if (op === 14) {
      const doc = pick([...docs.values()]);
      const to = pick(NAMES)!;
      if (!doc || doc.encrypted || to.split('.')[1] !== doc.name.split('.').at(-1)) return;
      log.push(`app: ${pathOf(doc)} (${doc.id}) -> ${to}`);
      Object.assign(doc, place(to));
    } else if (op === 15 || op === 16) {
      const from = pick([...device.files.keys()].filter((p) => !p.startsWith('.')));
      const to = pick(NAMES)!;
      if (!from || (device.files.has(at(device, to)) && at(device, to) !== from) || from === to || to.split('.')[1] !== from.split('.').at(-1)) return;
      const moved = device.files.get(from)!;
      device.files.delete(from);
      device.files.set(to, moved);
      log.push(`disk ${who}: ${from} -> ${to}`);
    } else if (op === 17) {
      const path = pick([...device.files.keys()].filter((p) => !p.startsWith('.')));
      if (!path) return;
      for (const word of words(read(device.files.get(path)!.bytes))) thrownAway.add(word);
      device.files.delete(path);
      log.push(`disk ${who}: deletes ${path}`);
    } else if (op === 18) {
      const doc = pick([...docs.values()]);
      if (!doc) return;
      if (random(3) === 0) {
        doc.encrypted = true;
        doc.updatedAt = ++clock;
        log.push(`app: encrypts ${pathOf(doc)} (${doc.id})`);
        return;
      }
      for (const word of words(await says(doc.bytes, doc.name))) thrownAway.add(word);
      trash.push(doc.bytes);
      docs.delete(doc.id);
      log.push(`app: deletes ${pathOf(doc)} (${doc.id})`);
    } else {
      together = !together;
      log.push(together ? 'edited together' : 'edited alone');
    }
  }

  const refuse = (status: number, message: string) => Object.assign(new Error(message), { status });
  const cloud: VaultHost['cloud'] = {
    async list() {
      const all = [...docs.values()];
      listedWords = new Set((await Promise.all(all.map((d) => says(d.bytes, d.name)))).flatMap(words));
      return { docs: all.filter((d) => !d.encrypted).map((d) => ({ id: d.id, name: d.name, folderId: d.dir || null, createdAt: d.createdAt, updatedAt: d.updatedAt })), folders: [{ id: 'F', name: 'F', parentId: null }], encrypted: all.filter((d) => d.encrypted).map((d) => d.id) };
    },
    async download(id) {
      if (!docs.has(id)) throw refuse(404, 'gone');
      return docs.get(id)!.bytes;
    },
    async replace(id, bytes, expected) {
      const doc = docs.get(id);
      if (!doc) throw refuse(404, 'gone');
      if (together) throw refuse(423, 'being edited by several people');
      if (expected !== undefined && expected !== doc.updatedAt) throw refuse(409, 'changed elsewhere');
      Object.assign(doc, { bytes, updatedAt: ++clock });
      return { updatedAt: clock };
    },
    async create(dir, name, bytes) {
      const id = `c${++ids}`;
      docs.set(id, { id, name, dir: dir.join('/'), bytes, createdAt: ++clock, updatedAt: clock });
      return { id, updatedAt: clock };
    },
    async createCopy(id, bytes) {
      const doc = docs.get(id);
      if (!doc) throw refuse(404, 'gone');
      const made = `c${++ids}`;
      docs.set(made, { id: made, name: conflictCopyName(doc.name), dir: doc.dir, bytes, createdAt: ++clock, updatedAt: clock, encrypted: doc.encrypted });
      return { id: made, name: conflictCopyName(doc.name), updatedAt: clock };
    },
    copyName: conflictCopyName,
    sealed: (id) => !!docs.get(id)?.encrypted,
    async place(id, dir, name) {
      const doc = docs.get(id);
      if (!doc) throw refuse(404, 'gone');
      Object.assign(doc, { dir: dir.join('/'), name });
    },
    async keepVersion(id) {
      if (!docs.has(id)) throw refuse(404, 'gone');
      versions.push(docs.get(id)!.bytes);
    },
    async trash(id) {
      const doc = docs.get(id);
      if (doc) {
        trash.push(doc.bytes);
        for (const word of words(await says(doc.bytes, doc.name))) if (!listedWords.has(word)) lateWords.add(word);
      }
      docs.delete(id);
    },
    removeFolder: async () => {},
    makeFolder: async () => {},
  };

  const codec: VaultHost['codec'] = { toFile: toVaultFile, fromFile: fromVaultFile, keepsLayout: ConvertWorker.prototype.keepsLayout, merges: vaultMerges, merge: mergeVaultFiles, kept: vaultKeeps, mapped: vaultMaps };
  /** One sync of a computer, which may be cut short. */
  async function sync(device: Device): Promise<{ errors: string[]; ended: boolean }> {
    let ended = false;
    const who = devices.indexOf(device);
    /** `target`, where any step may go wrong. */
    const unlucky = <T extends object>(target: T, what: string): T =>
      new Proxy(target, {
        get(object, key) {
          const value: unknown = Reflect.get(object, key);
          if (typeof value !== 'function' || key === 'sealed' || key === 'version' || key === 'copyName') return value;
          return async (...args: unknown[]) => {
            if (ended) throw new SyncAbandoned();
            if (calm) return (value as (...a: unknown[]) => unknown).apply(object, args);
            const luck = random(1000);
            const { fails, lostAnswers, crashes, meanwhile } = trouble;
            const step = `${what}.${String(key)}(${args.filter((a) => typeof a === 'string').map((a) => a.slice(0, 24)).join(', ')})`;
            if (luck < fails) return log.push(`  ${who} fails: ${step}`), Promise.reject(new Error('it failed'));
            if (luck < fails + crashes / 2) return log.push(`  ${who} ends before ${step}`), (ended = true), Promise.reject(new SyncAbandoned());
            if (luck >= 1000 - meanwhile) {
              log.push(`  ${who} is at ${step}:`);
              const own = () => (what === 'disk' && (key === 'write' || key === 'remove') ? words(read(device.files.get(at(device, args[0] as string))?.bytes ?? new Uint8Array())) : []);
              const before = own();
              await somethingDone();
              for (const word of own()) if (!before.includes(word)) inTheInstant.add(word);
            }
            const answer = await (value as (...a: unknown[]) => unknown).apply(object, args);
            if (luck < fails + crashes) return log.push(`  ${who} ends after ${step}`), (ended = true), Promise.reject(new SyncAbandoned());
            if (luck < fails + crashes + lostAnswers) return log.push(`  ${who} loses the answer: ${step}`), Promise.reject(new Error('no answer'));
            return answer;
          };
        },
      });
    const disk: VaultHost['disk'] = {
      scan: async () => [...device.files].filter(([p]) => !p.startsWith('.')).map(([path, f]) => ({ path, size: f.bytes.length, mtimeMs: f.mtimeMs })),
      async read(p) {
        const file = device.files.get(at(device, p));
        if (!file) throw new Error('No such file or directory (os error 2)');
        if (!calm && unreadable?.who === who && at(device, p) === at(device, NAMES[unreadable.path]!)) throw new Error('Resource deadlock avoided (os error 11)');
        return file.bytes;
      },
      async write(p, bytes) {
        device.files.set(at(device, p), { bytes, mtimeMs: ++clock });
        return clock;
      },
      remove: async (p) => void device.files.delete(at(device, p)),
      async setTimes(p, { modified }) {
        const file = device.files.get(at(device, p));
        if (!file) throw new Error('No such file or directory (os error 2)');
        if (modified !== undefined) device.files.set(at(device, p), { ...file, mtimeMs: modified });
        return device.files.get(at(device, p))!.mtimeMs;
      },
    };
    const memory: VaultHost['memory'] = {
      load: async () => device.memory,
      save: async (t) => void (device.memory = t),
      baseKeys: async () => [...device.bases.keys()],
      base: async (h) => device.bases.get(h) ?? null,
      keepBase: async (h, b) => void device.bases.set(h, b),
      dropBases: async (hs) => hs.forEach((h) => device.bases.delete(h)),
    };
    /** What each document was when this sync listed the account. */
    const seen = new Map([...docs.values()].map((d) => [d.id, d.updatedAt]));
    // How long since the last sync, and now and then it is one that waits for nothing (as before Lock).
    time += calm ? 60_000 : [1000, 4000, 30_000][random(3)]!;
    const settle = !calm && random(8) === 0;
    log.push(`sync ${who}${settle ? ', leaving nothing for later' : ''}`);
    try {
      const report = await syncVault({ account: 'u1', codec, now: () => time, hash: async (b) => createHash('sha256').update(b).digest('hex'), disk: unlucky(disk, 'disk'), memory: unlucky(memory, 'memory'), cloud: unlucky({ ...cloud, version: (id: string) => seen.get(id) }, 'cloud') }, { allowMassDelete: true, settle });
      conflicts += report.conflicts.length;
      return { errors: report.errors.map((e) => e.message), ended };
    } catch (error) {
      if (calm) throw error;
      return { errors: [], ended: true };
    }
  }

  for (let i = 0; i < 3; i++) {
    const to = place(NAMES[random(NAMES.length)]!);
    const id = `a${++ids}`;
    docs.set(id, { id, ...to, bytes: await fromVaultFile(text(typedInto(typedInto(typedInto('')))), to.name), createdAt: ++clock, updatedAt: clock });
    log.push(`starts with ${pathOf(docs.get(id)!)} (${id}): ${words(await says(docs.get(id)!.bytes, to.name)).join(' ')}`);
  }
  for (let i = 0; i < 14; i++) {
    if (random(5) < 2) await sync(devices[random(2)]!);
    else await somethingDone();
  }

  calm = true;
  together = false;
  log.push('calm');
  let errors: string[] = [];
  let settled = false;
  const picture = () => JSON.stringify([[...docs.values()].map((d) => [d.id, pathOf(d), d.updatedAt]), devices.map((d) => [...d.files].filter(([p]) => !p.startsWith('.')).map(([p, f]) => [p, read(f.bytes)]).sort()), devices.map((d) => d.memory)]);
  for (let round = 0; round < 12 && !settled; round++) {
    const before = picture();
    errors = [];
    for (const device of devices) errors.push(...(await sync(device)).errors);
    settled = picture() === before && !errors.length;
  }
  const inFolder = (d: Device) => [...d.files].filter(([p]) => !p.startsWith('.')).map(([p, f]) => `${p}: ${read(f.bytes)}`).sort().join('\n');
  settled &&= inFolder(devices[0]!) === inFolder(devices[1]!);
  if (!settled) log.push(picture());

  const there = new Set<string>();
  const add = (s: string) => words(s).forEach((w) => there.add(w));
  for (const d of docs.values()) add(await says(d.bytes, d.name));
  for (const d of devices) for (const f of d.files.values()) add(read(f.bytes));
  // (A version is as its document was stored, whatever that is called: read as each kind of text.)
  const anyway = async (b: Uint8Array) => [read(b), ...(await Promise.all(['v.md', 'v.txt', 'v.csv'].map((n) => says(b, n).catch(() => ''))))].join(' ');
  for (const v of versions) add(await anyway(v));
  const trashed = new Set(words((await Promise.all(trash.map(anyway))).join(' ')));
  const gone = [...everTyped].filter((w) => !there.has(w) && !thrownAway.has(w));

  const copies = new Map<string, number>();
  for (const d of docs.values()) if (d.name.includes('conflicted')) {
    const key = `${d.encrypted ? 'sealed ' : ''}${pathOf(d)}: ${await says(d.bytes, d.name)}`;
    copies.set(key, (copies.get(key) ?? 0) + 1);
  }
  const twins = [...copies].filter(([, n]) => n > 1).map(([key]) => key);
  const nowhere = gone.filter((w) => !trashed.has(w));
  return { lost: nowhere.filter((w) => !inTheInstant.has(w)), instant: nowhere.filter((w) => inTheInstant.has(w)), trashOnly: gone.filter((w) => trashed.has(w)), thrown: gone.filter((w) => trashed.has(w) && !lateWords.has(w) && !inTheInstant.has(w)), settled, errors, twins: twins.filter((t) => !t.startsWith('sealed ')), sealedTwins: twins.filter((t) => t.startsWith('sealed ')), conflicts, log };
}
