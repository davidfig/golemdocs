// A document changed in place, or changed by someone else while another pane has the keyboard, stays the document it is: one shared with
// the person is saved to its owner's account, and what another computer saved is never written over.

import type { Browser, Page } from '@playwright/test';
import { drawing, inner, svgOf, typeOver, clickPane, panes } from '../panes/helpers';
import { expect, test, type App } from '../fixtures';
import { stored } from '../files/helpers';
import { currentPicture, makePng } from '../layout/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';
import { accountBytes, cloudDocs, makeDocx, newPerson, openCloud, others, roomOf, secondDevice, sharedAlone, uploadDoc } from './helpers';

const title = (page: Page) => page.getByLabel('Document name');
const mode = async (page: Page): Promise<string | null> => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null;
const conflicted = async (page: Page) => (await cloudDocs(page)).map((d) => d.name).filter((n) => n.includes('conflicted'));
const text = (page: Page, index: number) => page.evaluate(async (i) => window.golem.doc.in(window.golem.panes.list().filter((p) => p.kind === 'document')[i]!.id).text(), index);

/** The person's own documents, by name, but the blank ones that come from starting the app. */
const own = async (page: Page) => (await cloudDocs(page)).map((d) => d.name).filter((n) => /Plan|Other/.test(n));

test('a drawing shared with someone, changed by them alone, is saved to its owner and stays shared', async ({ browser }) => {
  const { owner, bob, id } = await sharedAlone(browser, 'Plan.svg', drawing('plan', '#e53935'));
  const { page, app } = bob;
  await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem')).toHaveCount(1, { timeout: 30_000 });
  for (const typed of ['First text', 'Second text']) {
    await typeOver(app, page, typed);
    await page.keyboard.press('Escape');
    await expect.poll(async () => svgOf(await accountBytes(owner.page, id)), { timeout: 20_000 }).toContain(typed);
  }
  expect(svgOf(await accountBytes(owner.page, id))).toContain('First text');
  expect(new URL(page.url()).searchParams.get('doc')).toBe(`shared:${id}`);
  expect(await own(page)).toEqual([]);
  await bob.context.close();
  await owner.context.close();
});

test('a picture shared with someone, turned by them alone, is saved to its owner and stays shared', async ({ browser }) => {
  const { owner, bob, id } = await sharedAlone(browser, 'Plan.png', makePng(400, 300));
  const { page, app } = bob;
  await app.menu('Picture', 'Rotate and Flip', 'Rotate Right');
  await expect.poll(async () => (await currentPicture(app)).width).toBe(300);
  await page.waitForTimeout(5000); // longer than it is sent after
  await page.reload();
  await app.ready();
  expect((await currentPicture(app)).width).toBe(300);
  // And as its owner sees it.
  const theirs = await openCloud(owner.page, id);
  expect((await currentPicture(theirs)).width).toBe(300);
  expect(await own(page)).toEqual([]);
  await bob.context.close();
  await owner.context.close();
});

for (const refused of [false, true])
  test(`text typed on a shared drawing left at once ${refused ? 'and refused by the account: the person is told' : 'goes into it'}`, async ({ browser }) => {
    const { owner, bob, id } = await sharedAlone(browser, 'Plan.svg', drawing('plan', '#e53935'));
    const { page, app } = bob;
    await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem')).toHaveCount(1, { timeout: 30_000 });
    if (refused) await page.route(`**/api/documents/${id}*`, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 423, json: { error: 'held' } }) : route.fallback()));
    await typeOver(app, page, 'Typed late');
    // The text is put in as the pane goes on to another document, before the drawing can be opened again with it.
    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      void window.golem.doc.open('welcome');
    });
    await expect(title(page)).toHaveValue(/Welcome/);
    if (refused) await expect(page.locator('.wm-toast')).toBeVisible({ timeout: 15_000 });
    else await expect.poll(async () => svgOf(await accountBytes(owner.page, id)), { timeout: 15_000 }).toContain('Typed late');
    await page.waitForTimeout(3000);
    expect(await own(page)).toEqual([]);
    await bob.context.close();
    await owner.context.close();
  });

/** Saves `bytes` over the account's copy, as another computer would: on top of its current version. */
async function saveElsewhere(page: Page, id: string, bytes: Buffer): Promise<void> {
  const base = (await cloudDocs(page)).find((d) => d.id === id)!.updatedAt;
  const response = await page.request.put(`/api/documents/${id}?base=${base}`, { data: bytes, headers: { origin: CLIENT_ORIGIN } });
  expect(response.status(), await response.text()).toBe(200);
}

/** The first pane's document, changed here while offline, with the keyboard in a second pane. */
async function editedThenLeft(app: App, page: Page): Promise<void> {
  await app.press('ControlOrMeta+End');
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await app.idle();
  await clickPane(page, 1);
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await app.idle();
  await clickPane(page, 0);
  await app.press('ControlOrMeta+End');
  await page.context().setOffline(true);
  await app.type(' Mine.');
  await clickPane(page, 1);
  await page.waitForTimeout(4000); // saved here, and not sent
}

test('a change merged with another computer\'s while the keyboard is in another pane is shown, and the next edit keeps both', async ({ browser }) => {
  const person = await newPerson(browser, 'merge-pane');
  const { page, context } = person;
  const doc = await uploadDoc(page, 'Plans.docx', await makeDocx(browser, ['First line.', 'Second line.', 'Last line.']));
  const app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('Last line.');
  await editedThenLeft(app, page);
  await saveElsewhere(page, doc.id, await makeDocx(browser, ['First line, theirs.', 'Second line.', 'Last line.']));
  await context.setOffline(false);
  await expect.poll(async () => inner(await accountBytes(page, doc.id)), { timeout: 30_000 }).toMatch(/First line, theirs\.[\s\S]*Mine\./);
  expect((await panes(page))[1]!.active, 'the keyboard stays where the person went').toBe(true);
  await expect.poll(() => text(page, 0), { timeout: 15_000 }).toContain('First line, theirs.');
  // The next edit there.
  await clickPane(page, 0);
  await app.press('ControlOrMeta+End');
  await app.type(' Later.');
  await expect.poll(async () => inner(await accountBytes(page, doc.id)), { timeout: 30_000 }).toContain('Later.');
  expect(inner(await accountBytes(page, doc.id))).toMatch(/First line, theirs\.[\s\S]*Mine\./);
  expect(await conflicted(page)).toEqual([]);
  await context.close();
});

test('the same paragraph changed here and elsewhere, while the keyboard is in another pane: a conflicted copy, which that pane goes on with', async ({ browser }) => {
  const person = await newPerson(browser, 'conflict-pane');
  const { page, context } = person;
  const doc = await uploadDoc(page, 'Plans.docx', await makeDocx(browser, ['Only line.']));
  const app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('Only line.');
  await editedThenLeft(app, page);
  await saveElsewhere(page, doc.id, await makeDocx(browser, ['Only line, theirs.']));
  await context.setOffline(false);
  await expect.poll(() => conflicted(page), { timeout: 30_000 }).toEqual(['Plans (conflicted copy).docx']);
  await clickPane(page, 0);
  await app.press('ControlOrMeta+End');
  await app.type(' Later.');
  const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!;
  await expect.poll(async () => inner(await accountBytes(page, copy.id)), { timeout: 30_000 }).toContain('Later.');
  expect(await conflicted(page)).toEqual(['Plans (conflicted copy).docx']);
  expect((await cloudDocs(page)).filter((d) => d.name === 'Plans.docx').map((d) => d.id)).toEqual([doc.id]);
  expect(inner(await accountBytes(page, doc.id))).toContain('Only line, theirs.');
  await context.close();
});

test('a watched picture saved again while the person goes to another pane is still shown as it is saved after', async ({ browser }) => {
  const person = await newPerson(browser, 'watch-pane');
  const { id } = await uploadDoc(person.page, 'Plan.png', makePng(400, 300));
  await openCloud(person.page, id);
  const { context, a, b } = await secondDevice(browser, person);
  const { page } = b;
  await expect(page.locator('.wm-watch')).toBeVisible({ timeout: 30_000 });
  await page.evaluate((first) => window.golem.panes.split(first), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await b.idle();
  await clickPane(page, 1);
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await b.idle();
  await clickPane(page, 0);
  // The first save's download is held back until the person has gone to the other pane.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = false;
  await page.route(`**/api/documents/${id}*`, async (route) => {
    if (route.request().method() === 'GET' && !asked) {
      asked = true;
      await held;
    }
    await route.fallback();
  });
  await a.menu('Picture', 'Rotate and Flip', 'Rotate Right');
  await expect.poll(() => asked, { timeout: 30_000 }).toBe(true);
  await clickPane(page, 1);
  release();
  await page.waitForTimeout(1500);
  await clickPane(page, 0);
  const width = () => page.evaluate(() => (window as unknown as { pages: { width: number; height: number }[] }).pages[0]).then((p) => (p ? p.width / p.height : 0));
  await expect.poll(width, { timeout: 15_000 }).toBeCloseTo(3 / 4, 1);
  await a.menu('Picture', 'Rotate and Flip', 'Rotate Right');
  await expect.poll(width, { timeout: 30_000 }).toBeCloseTo(4 / 3, 1);
  await context.close();
});

test('a document renamed while someone else is in it is soon told of as saved', async ({ browser }) => {
  const person = await newPerson(browser, 'rename-room');
  const { id } = await uploadDoc(person.page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  await openCloud(person.page, id);
  const { context, a } = await secondDevice(browser, person);
  await expect.poll(async () => (await others(a.page)).length, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => mode(a.page)).toBe('shared');
  await title(a.page).click();
  await title(a.page).fill('Plan B');
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await cloudDocs(a.page)).map((d) => d.name), { timeout: 20_000 }).toContain('Plan B.docx');
  const unsent = () => a.page.evaluate((cloud) => (window as unknown as { library: { local: { cloudId?: string; nameUnsent?: true }[] } }).library.local.find((d) => d.cloudId === cloud)?.nameUnsent ?? false, id);
  await expect.poll(unsent, { timeout: 5000 }).toBe(false);
  await expect(a.page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved');
  await context.close();
});

/**
 * A document changed here in its last paragraph and elsewhere in both, so that what is typed while the two are merged (held back until
 * `go`) conflicts: the pane as it is then, with " Typed" typed in the first paragraph, which the other computer changed too.
 */
async function typedDuringMerge(browser: Browser) {
  const person = await newPerson(browser, 'typing-merge');
  const { page, context } = person;
  const doc = await uploadDoc(page, 'Plans.docx', await makeDocx(browser, ['First line.', 'Second line.', 'Last line.']));
  const app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('Last line.');
  const local = () => page.evaluate((cloud) => (window as unknown as { library: { local: { id: string; cloudId?: string }[] } }).library.local.find((d) => d.cloudId === cloud)?.id, doc.id);
  await expect.poll(local).toBeTruthy();
  const id = (await local())!;
  // In a second pane, which can be closed.
  await page.evaluate((first) => window.golem.panes.split(first), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await clickPane(page, 0);
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await app.idle();
  await clickPane(page, 1);
  await page.evaluate(([pane, source]) => window.golem.doc.in(pane!).open(source!), [(await panes(page))[1]!.id, `local:${id}`]);
  await expect.poll(async () => (await panes(page)).map((p) => p.title)).toEqual([expect.stringContaining('Welcome'), 'Plans.docx']);
  await app.idle();
  await app.press('ControlOrMeta+End');
  await context.setOffline(true);
  await app.type(' Mine.');
  await expect.poll(async () => inner((await stored(page, id)).bytes), { timeout: 15_000 }).toContain('Mine.');
  await saveElsewhere(page, doc.id, await makeDocx(browser, ['First line, theirs.', 'Second line.', 'Last line.']));
  // The merge is about to be written: the account is asked to keep the version it has.
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let merging = false;
  await page.route(`**/api/documents/${doc.id}/versions*`, async (route) => {
    if (route.request().method() === 'POST') {
      merging = true;
      await held;
    }
    await route.fallback();
  });
  await context.setOffline(false);
  await expect.poll(() => merging, { timeout: 30_000 }).toBe(true);
  await app.press('ControlOrMeta+Home');
  await app.press('End');
  await app.type(' Typed.');
  return { page, context, app, doc, id, go };
}

/** The other computer's change and this one's are both kept, here and in the account, and what was typed is in one conflicted copy. */
async function bothKept(page: Page, cloudId: string, id: string): Promise<void> {
  await expect.poll(() => conflicted(page), { timeout: 30_000 }).toEqual(['Plans (conflicted copy).docx']);
  const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!;
  await expect.poll(async () => inner(await accountBytes(page, copy.id)), { timeout: 20_000 }).toMatch(/Typed\.[\s\S]*Mine\./);
  await page.waitForTimeout(6000); // longer than anything left to save or send waits
  const both = /First line, theirs\.[\s\S]*Mine\./;
  for (const bytes of [(await stored(page, id)).bytes, await accountBytes(page, cloudId)]) {
    expect.soft(inner(bytes)).toMatch(both);
    expect.soft(inner(bytes)).not.toContain('Typed.');
  }
  expect(await conflicted(page)).toEqual(['Plans (conflicted copy).docx']);
}

test('typed during a merge it conflicts with, and the pane left before the merge ends: the merge stays, and the typing is in a conflicted copy', async ({ browser }) => {
  const { page, context, app, doc, id, go } = await typedDuringMerge(browser);
  await clickPane(page, 0);
  go();
  await bothKept(page, doc.id, id);
  expect((await panes(page))[0]!.active, 'the keyboard stays where the person went').toBe(true);
  // Back in it, the merged document is there, and is saved as before.
  await clickPane(page, 1);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('First line, theirs.');
  await app.press('ControlOrMeta+End');
  await app.type(' Later.');
  await expect.poll(async () => inner(await accountBytes(page, doc.id)), { timeout: 30_000 }).toMatch(/First line, theirs\.[\s\S]*Mine\. Later\./);
  expect(await conflicted(page)).toEqual(['Plans (conflicted copy).docx']);
  await context.close();
});

test('typed during a merge it conflicts with, and the pane closed before the merge ends: the merge stays, and the typing is in a conflicted copy', async ({ browser }) => {
  const { page, context, doc, id, go } = await typedDuringMerge(browser);
  await page.evaluate((pane) => window.golem.panes.close(pane), (await panes(page))[1]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(1);
  go();
  await bothKept(page, doc.id, id);
  await context.close();
});

test('typed during a merge it conflicts with, and the merged document can\'t be read when its pane is gone back to: nothing is lost, and it opens again later', async ({ browser }) => {
  const { page, context, app, doc, id, go } = await typedDuringMerge(browser);
  await clickPane(page, 0);
  go();
  await bothKept(page, doc.id, id);
  await page.evaluate((key) => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, asked: IDBValidKey | IDBKeyRange) {
      if (asked === key) throw new DOMException('unreadable', 'UnknownError');
      return get.call(this, asked);
    };
    (window as unknown as { readable: () => void }).readable = () => void (IDBObjectStore.prototype.get = get);
  }, id);
  await clickPane(page, 1);
  await page.waitForTimeout(2000);
  await page.evaluate(() => (window as unknown as { readable: () => void }).readable());
  // Nothing is held back: opened again, it is the merged document, and is saved as before.
  await page.evaluate(([pane, source]) => window.golem.doc.in(pane!).open(source!), [(await panes(page))[1]!.id, `local:${id}`]);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('First line, theirs.');
  await app.press('ControlOrMeta+End');
  await app.type(' Later.');
  await expect.poll(async () => inner(await accountBytes(page, doc.id)), { timeout: 30_000 }).toMatch(/First line, theirs\.[\s\S]*Mine\. Later\./);
  expect(await conflicted(page)).toEqual(['Plans (conflicted copy).docx']);
  await context.close();
});

/** The stored copy is newer than the one being merged, as when another tab has saved it: the merge is refused. */
const savedInAnotherTab = (page: Page, id: string): Promise<void> =>
  page.evaluate(
    (id) =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('word');
        request.onsuccess = () => {
          const tx = request.result.transaction('meta', 'readwrite');
          const meta = tx.objectStore('meta');
          const kept = meta.get(id);
          kept.onsuccess = () => void meta.put({ ...kept.result, updatedAt: kept.result.updatedAt + 1 });
          tx.oncomplete = () => (request.result.close(), resolve());
        };
      }),
    id,
  );

/** Opens `source` in the pane (0: the first), and waits until it shows `name`. */
async function openIn(page: Page, index: number, source: string, name: string): Promise<void> {
  await page.evaluate(([pane, source]) => void window.golem.doc.in(pane!).open(source!), [(await panes(page))[index]!.id, source]);
  await expect.poll(async () => (await panes(page))[index]!.title, { timeout: 20_000 }).toBe(name);
}

for (const [what, stays] of [['goes in', true], ["can't go in", false]] as const)
  test(`typed during a merge which ${what}, and another document opened in its place: the typing survives, and neither document gets the other's contents`, async ({ browser }) => {
    const { page, context, app, doc, id, go } = await typedDuringMerge(browser);
    if (!stays) await savedInAnotherTab(page, id);
    const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['Another document.']));
    await page.evaluate(([pane, source]) => window.golem.doc.in(pane!).open(source!), [(await panes(page))[1]!.id, `cloud:${other.id}`]);
    await expect.poll(async () => (await panes(page))[1]!.title).toBe('Other.docx');
    await app.idle();
    go();
    if (stays) await bothKept(page, doc.id, id);
    else {
      // This copy is the conflicted one, and the account's is the other computer's.
      await expect.poll(async () => inner((await stored(page, id)).bytes), { timeout: 20_000 }).toMatch(/First line\. Typed\.[\s\S]*Mine\./);
      await expect.poll(() => conflicted(page), { timeout: 30_000 }).toEqual(['Plans (conflicted copy).docx']);
      await page.waitForTimeout(6000);
      const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!;
      expect(inner(await accountBytes(page, copy.id))).toMatch(/First line\. Typed\.[\s\S]*Mine\./);
      expect((await stored(page, id)).name).toBe('Plans (conflicted copy).docx');
      expect(inner(await accountBytes(page, doc.id))).toContain('First line, theirs.');
    }
    // The other document is itself, on screen, here and in the account.
    expect((await text(page, 1)).trim()).toBe('Another document.');
    expect((await panes(page))[1]!.title).toBe('Other.docx');
    const local = await page.evaluate((cloud) => (window as unknown as { library: { local: { id: string; cloudId?: string }[] } }).library.local.find((d) => d.cloudId === cloud)!.id, other.id);
    for (const bytes of [(await stored(page, local)).bytes, await accountBytes(page, other.id)]) {
      expect(inner(bytes)).toContain('Another document.');
      expect(inner(bytes)).not.toMatch(/Typed|Mine|theirs/);
    }
    for (const d of await cloudDocs(page)) if (d.name.startsWith('Plans')) expect(inner(await accountBytes(page, d.id))).not.toContain('Another document.');
    await context.close();
  });

for (const way of ['its copy here', 'its address in the account', 'Back', 'a second pane'] as const)
  test(`typed during a merge, and opened again before the merge ends (${way}): it opens with the merge, and what is typed next is kept with it`, async ({ browser }) => {
    const { page, context, app, doc, id, go } = await typedDuringMerge(browser);
    const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['Another document.']));
    const pane = way === 'its copy here' || way === 'its address in the account' ? 1 : 0;
    if (way === 'Back') {
      // The first pane's, which Back is for.
      await page.evaluate((id) => window.golem.panes.close(id), (await panes(page))[1]!.id);
      await expect.poll(async () => (await panes(page)).length).toBe(1);
    } else if (pane === 1) await openIn(page, 1, `cloud:${other.id}`, 'Other.docx'); // which doesn't wait
    await page.evaluate(([pane, source]) => void window.golem.doc.in(pane!).open(source!), [(await panes(page))[pane]!.id, way === 'its address in the account' ? `cloud:${doc.id}` : `local:${id}`]);
    await page.waitForTimeout(2000);
    go();
    await expect.poll(async () => (await panes(page))[pane]!.title, { timeout: 20_000 }).toBe('Plans.docx');
    await expect.poll(() => text(page, pane), { timeout: 20_000 }).toContain('Last line. Mine.');
    await clickPane(page, pane);
    await app.press('ControlOrMeta+End');
    await app.type(' More.');
    const both = /First line, theirs\.[\s\S]*Mine\. More\./;
    await expect.poll(async () => inner((await stored(page, id)).bytes), { timeout: 20_000 }).toMatch(both);
    await expect.poll(async () => inner(await accountBytes(page, doc.id)), { timeout: 30_000 }).toMatch(both);
    await page.waitForTimeout(6000);
    expect(inner((await stored(page, id)).bytes)).toMatch(both);
    expect(inner(await accountBytes(page, doc.id))).toMatch(both);
    expect(await conflicted(page)).toEqual(['Plans (conflicted copy).docx']);
    const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!;
    expect(inner(await accountBytes(page, copy.id))).toMatch(/First line\. Typed\.[\s\S]*Mine\./);
    await context.close();
  });

test('typed during a merge the account never answers, and opened again: it opens all the same, with what was typed, and nothing typed next is lost', async ({ browser }) => {
  const { page, context, app, doc, id, go } = await typedDuringMerge(browser);
  const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['Another document.']));
  await openIn(page, 1, `cloud:${other.id}`, 'Other.docx');
  await openIn(page, 1, `local:${id}`, 'Plans.docx');
  await app.idle();
  await app.press('ControlOrMeta+End');
  await app.type(' More.');
  const mine = /First line\. Typed\.[\s\S]*Mine\. More\./;
  await page.waitForTimeout(3000); // saved
  expect.soft(inner((await stored(page, id)).bytes)).toMatch(mine);
  go();
  await page.waitForTimeout(8000);
  expect.soft(inner((await stored(page, id)).bytes)).toMatch(mine);
  await expect.poll(() => conflicted(page), { timeout: 30_000 }).toEqual(['Plans (conflicted copy).docx']);
  const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!;
  await expect.poll(async () => inner(await accountBytes(page, copy.id)), { timeout: 20_000 }).toMatch(mine);
  expect(inner(await accountBytes(page, doc.id))).toContain('First line, theirs.');
  await context.close();
});

test('typed during a merge which is refused, left, and renamed in Files before it ends: it keeps the new name', async ({ browser }) => {
  const { page, context, app, id, go } = await typedDuringMerge(browser);
  const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['Another document.']));
  await openIn(page, 1, `cloud:${other.id}`, 'Other.docx');
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  await page.locator('.wm-files .wm-files-file', { hasText: 'Plans' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill('Trips');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored(page, id)).name).toBe('Trips.docx');
  await savedInAnotherTab(page, id);
  // Every name its copy has from now on: a conflicted copy takes one of its own in the end.
  await page.evaluate((id) => {
    const names = ((window as unknown as { names: string[] }).names = []) as string[];
    const request = indexedDB.open('word');
    request.onsuccess = () =>
      setInterval(() => {
        const meta = request.result.transaction('meta').objectStore('meta').get(id);
        meta.onsuccess = () => names.at(-1) !== meta.result.name && names.push(meta.result.name);
      }, 5);
  }, id);
  await page.route(/\/api\/documents\?name=/, async (route) => (await page.waitForTimeout(2000), route.fallback())); // the copy is made in the account a while later
  go();
  await expect.poll(async () => inner((await stored(page, id)).bytes), { timeout: 20_000 }).toMatch(/First line\. Typed\.[\s\S]*Mine\./);
  await page.waitForTimeout(6000);
  const names = await page.evaluate(() => (window as unknown as { names: string[] }).names);
  expect(names[0]).toBe('Trips.docx');
  expect(names).not.toContain('Plans.docx');
  expect((await cloudDocs(page)).map((d) => d.name)).toContain('Trips.docx');
  await context.close();
});
