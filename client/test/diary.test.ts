// File › Today's Diary Entry (diary.ts): the path a pattern gives, finding what is at it, and never making a second entry for a day.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DiaryOpener, diaryPath, findDiaryEntry, isDiaryFile, type DiaryHost, type DiaryPath, type DiaryPattern, type Unfiled } from '../src/diary.ts';
import type { Folder } from '../src/folders.ts';
import type { LibraryEntry } from '../src/sync.ts';
import { SYNCED_KEYS } from '../src/settingsSync.ts';

const DAY = new Date(2026, 11, 29, 23, 59);
const MINE: DiaryPattern = { folder: 'Diary/YYYY', file: 'YYYY-MM-DD.md' };
const at = (folder: string, file: string, day = DAY): string => {
  const path = diaryPath({ folder, file }, day);
  return 'problem' in path ? `${path.field}: ${path.problem}` : [...path.folders, path.name].join('/');
};

test('a pattern gives the path of a day, by the device’s own date', () => {
  assert.equal(at('Diary/YYYY', 'YYYY-MM-DD.md'), 'Diary/2026/2026-12-29.md');
  assert.equal(at('Diary/YYYY', 'YYYY-MM-DD.md', new Date(2027, 0, 1, 0, 0)), 'Diary/2027/2027-01-01.md');
  assert.equal(at('/Journal/YYYY/MM/', 'DD'), 'Journal/2026/12/29.md');
  assert.equal(at('Notes', 'YYYYMMDD.txt'), 'Notes/20261229.txt');
  assert.equal(at('Notes', 'YYYY.MM.DD'), 'Notes/2026.12.29.md');
  assert.equal(at('Notes', 'YYYY_MM_DD.docx'), 'Notes/2026_12_29.docx');
  // Beside letters of other scripts, as dates are written there.
  assert.equal(at('日記/YYYY年', 'YYYY年MM月DD日.md'), '日記/2026年/2026年12月29日.md');
  assert.equal(at('일기', 'YYYY년 MM월 DD일'), '일기/2026년 12월 29일.md');
  // A part inside a word is not one.
  assert.equal(at('COMMUTE ADD', 'YYYY-MM-DD.md'), 'COMMUTE ADD/2026-12-29.md');
});

test('MMM is the month’s short English name, whatever the language, and counts as the month', () => {
  assert.equal(at('Diary/YYYY/MMM', 'YYYY-MM-DD.md'), 'Diary/2026/Dec/2026-12-29.md');
  assert.equal(at('Diary/YYYY/MM-MMM', 'YYYY-MM-DD.md', new Date(2027, 0, 1)), 'Diary/2027/01-Jan/2027-01-01.md');
  assert.equal(at('Diary/YYYY/MMM', 'DD.md'), 'Diary/2026/Dec/29.md');
  assert.equal(at('Diary', 'DD MMM YYYY.md'), 'Diary/29 Dec 2026.md');
  assert.equal(at('Diary', 'YYYYMMMDD'), 'Diary/2026Dec29.md');
  assert.equal(at('Diary', 'YYYY.DD.MMM'), 'Diary/2026.29.Dec.md', 'a part at the end is no extension');
  assert.equal(at('Diary/YYYYMMM', 'DD'), 'Diary/2026Dec/29.md');
  assert.equal(at('SUMMMER', 'YYYY-MM-DD.md'), 'SUMMMER/2026-12-29.md', 'inside a word it is none');
  const months = Array.from({ length: 12 }, (_, month) => at('Diary', 'YYYY-MMM-DD.md', new Date(2026, month, 5)).slice(11, 14));
  assert.deepEqual(months, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  assert.equal(at('Diary', 'YYYY-MMM.md'), 'file: parts');
});

test('a pattern that could not give each day its own file is refused, and says why', () => {
  assert.equal(at('', 'YYYY-MM-DD.md'), 'folder: folderEmpty');
  assert.equal(at(' / ', 'YYYY-MM-DD.md'), 'folder: folderEmpty');
  assert.equal(at('Diary', ' '), 'file: fileEmpty');
  assert.equal(at('Diary/YYYY', 'Diary.md'), 'file: parts');
  assert.equal(at('Diary', 'YYYY-MM.md'), 'file: parts');
  assert.equal(at('Diary', 'DD.md'), 'file: parts'); // January's fifth would open as February's
  assert.equal(at('Diary/../YYYY', 'YYYY-MM-DD.md'), 'folder: badName');
  assert.equal(at('..', 'YYYY-MM-DD.md'), 'folder: badName');
  assert.equal(at('.golemdocs', 'YYYY-MM-DD.md'), 'folder: badName');
  assert.equal(at('Diary: mine', 'YYYY-MM-DD.md'), 'folder: badName');
  assert.equal(at('con', 'YYYY-MM-DD.md'), 'folder: badName');
  for (const c of '\\/:*?"<>|') assert.equal(at('Diary', `YYYY-MM-DD${c}x.md`), 'file: badName', c);
  assert.equal(at('Diary', 'YYYY-MM-DD.exe'), 'file: extension');
  assert.equal(at('Diary', 'YYYY-MM-DD.mp3'), 'file: extension');
});

test('a part there twice, or one that isn’t a part, is refused by name', () => {
  const wrong = (folder: string, file: string) => diaryPath({ folder, file }, DAY);
  assert.deepEqual(wrong('Diary', 'YYYY-MM-MMMM-DD.md'), { problem: 'repeated', field: 'file', text: 'MMMM' });
  assert.deepEqual(wrong('Diary', 'YYYYMMMMDD.md'), { problem: 'repeated', field: 'file', text: 'MMMM' });
  assert.deepEqual(wrong('Diary', 'MMYYYYMMMMDD.md'), { problem: 'repeated', field: 'file', text: 'MMMM' });
  assert.deepEqual(wrong('Diary/MMMMM', 'YYYY-MM-DD.md'), { problem: 'repeated', field: 'folder', text: 'MMMMM' });
  assert.deepEqual(wrong('Diary/YYYYYYYY', 'YYYY-MM-DD.md'), { problem: 'repeated', field: 'folder', text: 'YYYY' });
  assert.deepEqual(wrong('Diary/MMM MMM', 'YYYY-MM-DD.md'), { problem: 'repeated', field: 'folder', text: 'MMM' });
  assert.deepEqual(wrong('Diary/YY', 'YYYY-MM-DD.md'), { problem: 'repeated', field: 'folder', text: 'YY' });
  // The same part in a folder and in the name is as intended.
  assert.equal(at('YYYY/YYYY-MM', 'YYYY-MM-DD.md'), '2026/2026-12/2026-12-29.md');
});

test('the setting follows the account', () => assert.ok(SYNCED_KEYS.includes('golem.diary')));

const folder = (id: string, name: string, parentId: string | null = null, more: Partial<Folder> = {}): Folder => ({ id, name, parentId, createdAt: 1, updatedAt: 1, ...more });
const entry = (key: string, name: string, folderId: string | null, more: Partial<LibraryEntry> = {}): LibraryEntry =>
  ({ key, name, size: 0, updatedAt: 1, state: 'local-only', folderId, cloud: null, local: { id: key, name, size: 0, updatedAt: 1, ...(folderId && { folderId }) }, ...more }) as LibraryEntry;
const PATH = diaryPath(MINE, DAY) as DiaryPath;
const TREE = [folder('d', 'Diary'), folder('y', '2026', 'd')];

test('the entry is found by its path, as the vault compares names', () => {
  const find = (entries: LibraryEntry[], folders: Folder[]) => {
    const place = findDiaryEntry(PATH, entries, folders);
    return place.at === 'entry' ? place.entry.key : place;
  };
  assert.equal(find([entry('e', '2026-12-29.md', 'y')], TREE), 'e');
  assert.equal(find([entry('e', '2026-12-29.MD', 'y')], [folder('d', 'DIARY'), folder('y', '2026', 'd')]), 'e');
  assert.deepEqual(find([entry('e', '2026-12-29.md', null), entry('f', '2026-12-28.md', 'y')], TREE), { at: 'none', parentId: 'y', missing: [] });
  assert.deepEqual(find([], [TREE[0]!]), { at: 'none', parentId: 'd', missing: ['2026'] });
  assert.deepEqual(find([], []), { at: 'none', parentId: null, missing: ['Diary', '2026'] });
  // Two folders of one name: the entry may be in either, and a new one goes in the older.
  const twice = [folder('d2', 'diary', null, { createdAt: 5 }), folder('y2', '2026', 'd2', { createdAt: 5 }), ...TREE];
  assert.equal(find([entry('e', '2026-12-29.md', 'y2')], twice), 'e');
  assert.deepEqual(find([], twice), { at: 'none', parentId: 'y', missing: [] });
});

test('an accent written in two ways is one name', () => {
  const path = diaryPath({ folder: 'Journal inte\u0301rieur', file: 'YYYY-MM-DD.md' }, DAY) as DiaryPath;
  for (const name of ['Journal int\u00e9rieur', 'journal inte\u0301rieur'])
    assert.deepEqual(findDiaryEntry(path, [], [folder('j', name)]), { at: 'none', parentId: 'j', missing: [] });
});

test('anything locked that could be the entry stops a second one being made', () => {
  const locked = { encrypted: true, locked: true };
  const find = (entries: LibraryEntry[], folders: Folder[]) => findDiaryEntry(PATH, entries, folders).at;
  assert.equal(find([], [folder('d', 'Diary', null, locked)]), 'locked');
  assert.equal(find([], [folder('d', 'Diary'), folder('y', '2026', 'd', locked)]), 'locked');
  assert.equal(find([], [folder('d', 'Diary', null, { encrypted: true }), folder('y', 'Encrypted folder', 'd', locked)]), 'locked');
  assert.equal(find([entry('e', 'Encrypted document', 'y', locked)], TREE), 'locked');
  // One that can't be it: another folder, or another place.
  assert.equal(find([entry('e', 'Encrypted document', null, locked)], [...TREE, folder('t', 'Taxes', null, locked)]), 'none');
  assert.equal(find([entry('e', 'Encrypted document', 'y', locked), entry('f', '2026-12-29.md', 'y')], TREE), 'entry');
});

test('an entry waiting for its folder is today’s, until it is moved or renamed', () => {
  const unfiled: Unfiled = { id: 'e', owner: 'me', at: 'd', folders: ['Diary', '2026'], name: '2026-12-29.md' };
  const find = (made: LibraryEntry) => findDiaryEntry(PATH, [made], [TREE[0]!], [unfiled]).at;
  assert.equal(find(entry('e', '2026-12-29.md', 'd')), 'entry');
  assert.equal(find(entry('e', '2026-12-29.md', null)), 'none');
  assert.equal(find(entry('e', 'New year.md', 'd')), 'none');
  assert.equal(find(entry('f', '2026-12-29.md', 'd')), 'none');
});

test('two entries of a day are counted', () => {
  const place = findDiaryEntry(PATH, [entry('e', '2026-12-29.md', 'y'), entry('f', '2026-12-29.MD', 'y'), entry('g', '2026-12-28.md', 'y')], TREE);
  assert.ok(place.at === 'entry' && place.count === 2 && place.entry.key === 'e');
});

test('a file of the vault folder is the entry by its path', () => {
  assert.ok(isDiaryFile(PATH, 'diary/2026/2026-12-29.MD'));
  assert.ok(!isDiaryFile(PATH, 'Diary/2026-12-29.md'));
});

interface World {
  pattern?: DiaryPattern | null;
  known?: LibraryEntry[];
  account?: LibraryEntry[];
  folders?: Folder[];
  answer?: DiaryPattern | null;
  key?: boolean;
  opensWithKey?: boolean;
  /** The account's settings hold this one. */
  synced?: DiaryPattern;
  offline?: boolean;
  /** The person is typing as a question comes up. */
  typing?: boolean;
  /** The vault folder has the entry, and no sync takes it in. */
  onDisk?: boolean;
  /** Entries found only once the folder has been made. */
  afterFolder?: LibraryEntry[];
}

/** A host whose library is `known`, and the truth (`account`) once refreshed. */
function world(options: World = {}) {
  let entries = options.known ?? [];
  let truth = options.account ?? entries;
  let folders = options.folders ?? TREE;
  let pattern = options.pattern === undefined ? MINE : options.pattern;
  let open = false;
  let turn = 0;
  let day = DAY;
  let here = true;
  const log: string[] = [];
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));
  const host: DiaryHost = {
    now: () => day,
    pattern: () => pattern,
    settings: async () => {
      await tick();
      pattern ??= options.synced ?? null;
    },
    ask: async () => (log.push('ask'), (pattern = options.answer ?? null)),
    library: () => ({ entries, folders, unfiled: [] }),
    unlocked: () => open,
    unlock: async () => {
      log.push('unlock');
      if (!options.key) return false;
      open = true;
      if (options.opensWithKey !== false) {
        folders = folders.map((f) => ({ ...f, locked: false }));
        entries = truth = truth.map((e) => (e.locked ? { ...e, locked: false, name: '2026-12-29.md' } : e));
      }
      return true;
    },
    stillLocked: () => void log.push('still locked'),
    several: (count) => void log.push(`${count} entries`),
    made: () => undefined,
    paused: async () => {
      if (options.typing) log.push('typing stopped');
    },
    notSynced: () => void log.push('not synced'),
    begin: () => {
      const mine = ++turn;
      return {
        current: () => mine === turn,
        here: () => here,
        cover: () => undefined,
        end: () => void log.push('end'),
        open: async (e) => void log.push(`open ${e.key}`),
        make: async (path, parentId) => {
          log.push(`make ${path.name} in ${parentId ?? 'top'}`);
          await tick();
          entries = truth = [...truth, entry('new', path.name, parentId)];
        },
      };
    },
    refresh: async () => {
      await tick();
      entries = truth;
      return { answered: !options.offline, onDisk: !!options.onDisk };
    },
    folders: async (missing, parentId) => {
      log.push(`folders ${missing.join('/')}`);
      for (const name of missing) {
        folders = [...folders, folder(`new ${name}`, name, parentId)];
        parentId = `new ${name}`;
      }
      truth = [...truth, ...(options.afterFolder ?? [])];
      return parentId;
    },
    alone: (work) => work(),
  };
  return { log, diary: new DiaryOpener(host), leave: () => void turn++, away: () => void (here = false), midnight: () => void (day = new Date(2026, 11, 30, 0, 1)) };
}
const today = (more?: Partial<LibraryEntry>) => entry('e', '2026-12-29.md', 'y', more);

test('an entry already listed opens at once', async () => {
  const w = world({ known: [today()] });
  await w.diary.open();
  assert.deepEqual(w.log, ['open e']);
});

test('one the list here doesn’t have yet is found, not made again', async () => {
  const w = world({ known: [], account: [today()] });
  await w.diary.open();
  assert.deepEqual(w.log, ['open e']);
});

test('pressed over and over, one entry is made', async () => {
  const w = world();
  await Promise.all([w.diary.open(), w.diary.open(), w.diary.open()]);
  assert.deepEqual(w.log, ['make 2026-12-29.md in y']);
});

test('with something else opened meanwhile, nothing is made; pressed after that, it is', async () => {
  const w = world();
  const opening = w.diary.open();
  void w.diary.open();
  w.leave();
  await opening;
  assert.deepEqual(w.log, ['end']);
  const again = world();
  const first = again.diary.open();
  again.leave();
  await Promise.all([first, again.diary.open()]);
  assert.deepEqual(again.log, ['end', 'make 2026-12-29.md in y']);
});

test('the folder is asked for once, then the entry is made; given up, nothing is', async () => {
  const w = world({ pattern: null, answer: MINE, folders: [] });
  await w.diary.open();
  assert.deepEqual(w.log, ['ask', 'folders Diary/2026', 'make 2026-12-29.md in new 2026']);
  const gaveUp = world({ pattern: null });
  await gaveUp.diary.open();
  assert.deepEqual(gaveUp.log, ['ask', 'end']);
});

test('a setting still on its way from the account is waited for, not asked for', async () => {
  const w = world({ pattern: null, synced: MINE });
  await w.diary.open();
  assert.deepEqual(w.log, ['make 2026-12-29.md in y']);
});

test('offline, the entry goes in the nearest folder there is', async () => {
  const w = world({ folders: [TREE[0]!], offline: true });
  await w.diary.open();
  assert.deepEqual(w.log, ['make 2026-12-29.md in d']);
});

test('it is looked for once more in a folder the account turned out to have', async () => {
  const w = world({ folders: [TREE[0]!], afterFolder: [entry('other', '2026-12-29.md', 'new 2026')] });
  await w.diary.open();
  assert.deepEqual(w.log, ['folders 2026', 'open other']);
});

test('two entries for the day are said', async () => {
  const w = world({ known: [today(), entry('f', '2026-12-29.md', 'y')] });
  await w.diary.open();
  assert.deepEqual(w.log, ['open e', '2 entries']);
});

test('a locked folder is unlocked first; without the key nothing is made or opened', async () => {
  const folders = [folder('d', 'Diary', null, { encrypted: true, locked: true }), folder('y', '2026', 'd', { encrypted: true, locked: true })];
  const sealed = today({ name: 'Encrypted document', encrypted: true, locked: true });
  const there = world({ folders, known: [sealed], key: true });
  await there.diary.open();
  assert.deepEqual(there.log, ['unlock', 'open e']);
  const empty = world({ folders, key: true });
  await empty.diary.open();
  assert.deepEqual(empty.log, ['unlock', 'make 2026-12-29.md in y']);
  const refused = world({ folders, known: [sealed] });
  await refused.diary.open();
  assert.deepEqual(refused.log, ['unlock', 'end']);
  const otherKey = world({ known: [sealed], key: true, opensWithKey: false });
  await otherKey.diary.open();
  assert.deepEqual(otherKey.log, ['unlock', 'still locked', 'end']);
});

test('unlocked after midnight, it is the new day’s entry', async () => {
  const folders = [folder('d', 'Diary', null, { encrypted: true, locked: true }), folder('y', '2026', 'd', { encrypted: true, locked: true })];
  const w = world({ folders, key: true });
  const opening = w.diary.open();
  w.midnight(); // the key is being typed
  await opening;
  assert.deepEqual(w.log, ['unlock', 'make 2026-12-30.md in y']);
});

test('an entry that is only in the vault folder gets no second one', async () => {
  const w = world({ onDisk: true });
  await w.diary.open();
  assert.deepEqual(w.log, ['not synced', 'end']);
});

test('a question waits until the person has stopped typing', async () => {
  const w = world({ pattern: null, answer: MINE, typing: true });
  await w.diary.open();
  assert.deepEqual(w.log, ['typing stopped', 'ask', 'make 2026-12-29.md in y']);
});

test('pressed again and again after going on to something else, it is one press', async () => {
  const w = world();
  const opening = w.diary.open();
  w.leave();
  await Promise.all([opening, w.diary.open(), w.diary.open(), w.diary.open()]);
  assert.deepEqual(w.log, ['end', 'make 2026-12-29.md in y']);
});
