// A page open while its bytes change (docs/html-pages.md §1): whose it is, is asked again for the new bytes, and Mark as Mine names the
// bytes the person was shown.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PageController } from '../src/pages/controller.ts';
import { fingerprint, listedOrigin, PageMemory, SessionGrants } from '../src/pages/trust.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

/** A controller without its frame: what it would show goes to `shows`. */
function controller(account: { stored: Uint8Array; byOther: boolean; downloaded?: boolean }) {
  const shows: string[] = [];
  const said: [boolean, string][] = [];
  const kept = new Map<string, string>();
  const host = {
    turn: () => 0,
    html: async (stored: Uint8Array) => new TextDecoder().decode(stored),
    documents: () => [],
    read: async () => account.stored,
    origin: async () => ({ role: 'owner', byOther: account.byOther, downloaded: account.downloaded ?? false }),
    confirmMine: async () => true,
    setOutside: async (_key: string, outside: boolean, hash: string) => (said.push([outside, hash]), true),
    keepResults: async () => true,
  };
  const page = Object.create(PageController.prototype) as unknown as Omit<PageController, never> & { reopen(): Promise<void>; markMine(): Promise<void>; shown: { hash: string; read: Set<string> } | null };
  Object.assign(page, { host, ticket: 0, shown: null, coming: null, unsaid: null, told: null, refreshTimer: null, reopenTimer: null, keepTimer: null, once: new SessionGrants(), memory: new PageMemory({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) }), view: { scrollY: 0, show: (spec: { trust: string }) => shows.push(spec.trust), close: () => {} } });
  return { page, shows, said };
}

test('a page replaced by someone else while it is open is not the person’s own when it is shown again', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: false };
  const { page, shows, said } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner', byOther: false, downloaded: false } });
  account.stored = bytes('<script>2</script>');
  account.byOther = true;
  await page.reopen();
  assert.deepEqual(shows, ['own', 'foreign']);
  await page.markMine();
  assert.deepEqual(said, [[false, await fingerprint(account.stored)]]);
  assert.deepEqual(shows, ['own', 'foreign', 'own']);
  page.close();
});

test('a page whose file was downloaded is remembered as from outside once shown, for its copies and older versions', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: false };
  const { page, shows } = controller(account);
  const shown = (key: string, downloaded: boolean | null) => page.open({ key, name: `${key}.html`, path: `${key}.html`, stored: account.stored, origin: { role: 'owner', byOther: false, downloaded } });
  await shown('mine', false);
  await shown('got', true);
  await shown('untold', null);
  assert.deepEqual(shows, ['own', 'foreign', 'foreign']);
  for (const older of [false, true]) assert.deepEqual(['mine', 'got', 'untold'].map((key) => page.memory.copyOutside(key, older)), [false, true, true]);
  await page.markMine();
  // A copy of it as it is now is theirs; an older version may not be.
  assert.equal(page.memory.copyOutside('untold', false), false);
  assert.equal(page.memory.copyOutside('untold', true), true);
  page.close();
});

test('a downloaded file put over the page that is open is not the person’s own', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: false, downloaded: false };
  const { page, shows } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner', byOther: false, downloaded: false } });
  Object.assign(account, { stored: bytes('<script>2</script>'), downloaded: true });
  await page.reopen();
  assert.deepEqual(shows, ['own', 'foreign']);
  page.close();
});

test('a page marked as mine before it was first saved is not told to the account as from outside after', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: false };
  const { page, shows, said } = controller(account);
  await page.open({ key: null, name: 'a.html', path: 'a.html', stored: account.stored, origin: { imported: true } });
  await page.markMine();
  page.keyed('a');
  await page.reopen();
  await page.again('a');
  assert.deepEqual(shows, ['foreign', 'own', 'own']);
  assert.deepEqual(said, []);
  page.close();
});

test('the account is told that a page opened from the computer came from outside as soon as it has it', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: false };
  const { page, said } = controller(account);
  await page.open({ key: null, name: 'a.html', path: 'a.html', stored: account.stored, origin: { imported: true } });
  page.keyed('a');
  assert.deepEqual(said, []);
  await page.reopen(); // it was saved, and sent
  assert.deepEqual(said, [[true, await fingerprint(account.stored)]]);
  page.close();
});

test('a page shared with the person stays someone else’s when it is shown again', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: false };
  const { page, shows } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'editor' } });
  account.stored = bytes('<script>2</script>');
  await page.reopen();
  assert.deepEqual(shows, ['foreign', 'foreign']);
  page.close();
});

test('whose a page is, when the account’s list can’t be had, is what was heard of this very version', () => {
  const heard = { updatedAt: 5 };
  assert.equal(listedOrigin({ updatedAt: 9, byOther: true }, [heard], 5).byOther, true, 'what is said now counts');
  assert.equal(listedOrigin(undefined, [heard], 5).byOther, false);
  assert.equal(listedOrigin(undefined, [heard], 9).byOther, true, 'replaced since it was heard');
  assert.equal(listedOrigin(undefined, [heard], 3).byOther, false, 'never anyone else’s, then or later');
  assert.equal(listedOrigin(undefined, [{ updatedAt: 5, mine: true }], 3).byOther, true, 'said of a later one');
  assert.equal(listedOrigin(undefined, [{ updatedAt: 5, mine: true }], 5).byOther, false);
  assert.equal(listedOrigin(undefined, [null, undefined], 5).byOther, true);
  assert.equal(listedOrigin(undefined, [heard], undefined).byOther, true);
  assert.equal(listedOrigin({ updatedAt: 5, mine: true }, [], 0, true).byOther, true, 'a copy may be of an earlier one');
  assert.equal(listedOrigin(heard, [], 0, true).byOther, false);
});

test('a page whose owner is told late is shown again if that changes whose it is, also when told while it is on its way', async () => {
  const account = { stored: bytes('<script>1</script>'), byOther: true };
  const { page, shows } = controller(account);
  const hash = await fingerprint(account.stored);
  const spec = { key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner' as const, byOther: true, downloaded: false } };
  const turn = () => new Promise((resolve) => setTimeout(resolve, 20));
  await page.open(spec);
  page.settle('a', 'other bytes', { role: 'owner', byOther: false });
  page.settle('b', hash, { role: 'owner', byOther: false });
  await turn();
  assert.deepEqual(shows, ['foreign'], 'not of these bytes, nor of this page');
  page.settle('a', hash, { role: 'owner', byOther: false });
  await turn();
  assert.deepEqual(shows, ['foreign', 'own']);
  page.settle('a', hash, { role: 'owner', byOther: false });
  await turn();
  assert.equal(shows.length, 2, 'nothing changed');
  const opening = page.open(spec);
  page.settle('a', hash, { role: 'owner', byOther: false });
  await opening;
  await turn();
  assert.equal(shows.at(-1), 'own');
  page.close();
});

test('a save while a newer version is about to show keeps the newer one', async () => {
  const account = { stored: bytes('1'), byOther: false };
  const { page } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner' } });
  account.stored = bytes('2');
  page.replaced('a', account.stored);
  assert.deepEqual(page.stored, bytes('2'), 'a rename meanwhile would else put the old page back');
  await page.reopen();
  assert.deepEqual(page.stored, bytes('2'));
  page.close();
});

test('a page marked as mine before the account has it is told to the account once it does', async () => {
  const account = { stored: bytes('1'), byOther: true };
  const { page, said } = controller(account);
  let there = false;
  const host = (page as unknown as { host: { setOutside: unknown } }).host;
  host.setOutside = async (_key: string, outside: boolean, hash: string) => (said.push([outside, hash]), there);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { imported: true, role: 'owner' } });
  said.length = 0;
  await page.markMine();
  await new Promise((r) => setTimeout(r));
  there = true;
  await page.reopen();
  await new Promise((r) => setTimeout(r));
  await page.reopen();
  const mark = [false, await fingerprint(account.stored)];
  assert.deepEqual(said, [mark, mark]);
  page.close();
});

test('a page its owner marked as theirs on another device is not told to the account as from outside by the one with the downloaded file', async () => {
  const account = { stored: bytes('1'), byOther: false };
  const { page, shows, said } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner', byOther: false, mine: true, downloaded: true } });
  assert.deepEqual([shows, said], [['foreign'], []], 'here it asks still: the mark was for another file');
  page.close();
});

test('two versions close together: the later one is shown, and kept by a save', async () => {
  const account = { stored: bytes('1'), byOther: false };
  const { page } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner' } });
  const host = (page as unknown as { host: { origin(): Promise<unknown> } }).host;
  const origin = host.origin;
  host.origin = async () => (page.replaced('a', bytes('3')), (host.origin = origin), origin());
  page.replaced('a', bytes('2'));
  await page.reopen();
  assert.deepEqual(page.stored, bytes('3'));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(page.shown!.hash, await fingerprint(bytes('3')));
  page.close();
});

test('a version that comes while Mark as Mine asks is not marked, nor put back', async () => {
  const account = { stored: bytes('1'), byOther: true };
  const { page, shows, said } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner', byOther: true } });
  (page as unknown as { host: { confirmMine: unknown } }).host.confirmMine = async () => (page.replaced('a', bytes('2')), await page.reopen(), true);
  await page.markMine();
  assert.deepEqual(page.stored, bytes('2'));
  assert.deepEqual([shows, said], [['foreign', 'foreign'], []]);
  page.close();
});

test('something a page reads, saved just after the page was replaced, does not keep the old page on screen', async () => {
  const account = { stored: bytes('1'), byOther: false };
  const { page } = controller(account);
  await page.open({ key: 'a', name: 'a.html', path: 'a.html', stored: account.stored, origin: { role: 'owner' } });
  Object.assign((page as unknown as { host: object }).host, { documents: () => [{ key: 'b', path: 'b.md' }] });
  page.shown!.read.add('b.md');
  page.replaced('a', bytes('2'));
  page.saved('b');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(page.shown!.hash, await fingerprint(bytes('2')));
  page.close();
});
