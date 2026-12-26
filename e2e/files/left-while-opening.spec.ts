// A document left while its editor is still reading it stays left: it never comes up in the next document's place, nor is it saved over it.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { buildDocx, buildPng, buildZip, fixture, importFile, readZip, stored, waitForSaved, wordText } from './helpers';

/** Lets a test hold back what the page fetches (a deck waits for the slides' fonts). */
async function canHold(page: Page): Promise<{ hold(): Promise<void>; holdNoMore(): Promise<void>; release(): Promise<void> }> {
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    const hold = { on: false, held };
    (window as unknown as { hold: typeof hold }).hold = hold;
    const fetched = window.fetch;
    window.fetch = async (...args) => {
      if (hold.on) await new Promise<void>((resolve) => held.push(resolve));
      return fetched(...args);
    };
  });
  const set = (on: boolean) => page.evaluate((v) => void ((window as unknown as { hold: { on: boolean } }).hold.on = v), on);
  return {
    hold: () => set(true),
    holdNoMore: () => set(false),
    release: () => page.evaluate(() => (window as unknown as { hold: { held: (() => void)[] } }).hold.held.splice(0).forEach((go) => go())),
  };
}

const title = (page: Page) => page.getByLabel('Document name');

async function store(app: App, page: Page, files: [string, Buffer][]): Promise<string[]> {
  const ids: string[] = [];
  for (const [name, buffer] of files) {
    await importFile(app, { name, buffer });
    await waitForSaved(page, name);
    ids.push(new URL(page.url()).searchParams.get('doc')!.replace(/^local:/, ''));
  }
  // Nothing of any editor is loaded yet when the first is opened.
  await page.goto('/?doc=welcome');
  await app.ready();
  return ids;
}

const startOpening = (page: Page, id: string) => page.evaluate((i) => void window.golem.doc.open(`local:${i}`), id);

/** Renamed, a document is saved whole. */
async function saveAs(page: Page, name: string): Promise<void> {
  await title(page).click();
  await title(page).fill(name);
  await page.keyboard.press('Enter');
}

const deck = fixture('slides/review.pptx').buffer;
/** The same deck, told apart by its first slide's text. */
const secondDeck = buildZip(readZip(deck).map((part) => ({ name: part.name, data: /slides\/slide\d+\.xml$/.test(part.name) ? Buffer.from(part.bytes.toString('utf8').replace(/<a:t>[^<]*<\/a:t>/g, '<a:t>Second deck</a:t>')) : part.bytes })));
const slidesText = (bytes: Buffer): string =>
  readZip(bytes)
    .filter((part) => /slides\/slide\d+\.xml$/.test(part.name))
    .map((part) => part.bytes.toString('utf8'))
    .join('');
for (const [name, bytes, own] of [
  ['Other.docx', buildDocx(['the other']), (b: Buffer) => wordText(b).includes('the other')],
  ['Other.png', buildPng(40, 30), (b: Buffer) => !b.includes('ppt/')],
  ['Other.pdf', readFileSync(resolve(process.cwd(), 'pdf/test/fixtures/libreoffice.pdf')), (b: Buffer) => !b.includes('ppt/')],
  ['Other.pptx', secondDeck, (b: Buffer) => slidesText(b).includes('Second deck')],
] as const)
  test(`a deck left while it is being read is not saved over ${name}, opened next`, async ({ app, page }) => {
    const { hold, holdNoMore, release } = await canHold(page);
    await app.goto('?doc=welcome');
    const [plan, other] = await store(app, page, [
      ['Plan.pptx', deck],
      [name, bytes],
    ]);
    const before = await stored(page, plan!);
    await hold();
    await startOpening(page, plan!);
    await expect(title(page)).toHaveValue('Plan');
    await expect.poll(() => page.evaluate(() => (window as unknown as { hold: { held: unknown[] } }).hold.held.length)).toBeGreaterThan(0);
    await holdNoMore();
    await startOpening(page, other!);
    await expect(title(page)).toHaveValue('Other');
    await app.idle();
    // The deck has been read now, for nothing.
    await release();
    await page.waitForTimeout(1000);
    await saveAs(page, 'Other B');
    const extension = name.slice(name.lastIndexOf('.'));
    await expect.poll(async () => (await stored(page, other!)).name).toBe(`Other B${extension}`);
    const after = (await stored(page, other!)).bytes;
    expect(own(after), 'what is stored is still the document').toBe(true);
    const kept = await stored(page, plan!);
    expect(kept.name).toBe('Plan.pptx');
    expect(kept.bytes.equals(before.bytes)).toBe(true);
  });

test('an HTML page left before the code that shows pages is here is not saved over the next document', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const [plan, other] = await store(app, page, [
    ['Plan.html', Buffer.from('<!doctype html><title>Plan</title><p>the plan</p><script>document.title = "Plan";</script>')],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  let asked = false;
  await page.route('**/src/pages/entry*', async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  await startOpening(page, plan!);
  await expect.poll(() => asked).toBe(true);
  await startOpening(page, other!);
  await expect(title(page)).toHaveValue('Other');
  await app.idle();
  arrive();
  await page.waitForTimeout(1500);
  await saveAs(page, 'Other B');
  await expect.poll(async () => (await stored(page, other!)).name).toBe('Other B.docx');
  const after = (await stored(page, other!)).bytes;
  expect(after.toString('latin1').slice(0, 2)).toBe('PK');
  expect(wordText(after)).toContain('the other');
  expect(await page.evaluate(() => (window as unknown as { pageViewer: { state(): { active: boolean } } }).pageViewer.state().active)).toBe(false);
});

test('an HTML page opened to the side, with the first pane gone back to before it shows, comes up in its own pane', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const [plan, other] = await store(app, page, [
    ['Plan.html', Buffer.from('<!doctype html><title>Plan</title><p>the plan</p><script>document.title = "Plan";</script>')],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), other!);
  await app.menu('Window', 'Files Sidebar');
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  let asked = false;
  await page.route('**/src/pages/entry*', async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  await page.locator('.wm-files .wm-files-file').filter({ hasText: 'Plan' }).click({ modifiers: ['Alt'] });
  await expect.poll(() => asked).toBe(true);
  const panes = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
  const { x, y, width, height } = (await panes())[0]!.rect!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect.poll(async () => (await panes())[0]!.active).toBe(true);
  arrive();
  await expect(page.frameLocator('iframe').first().getByText('the plan')).toBeVisible();
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
  expect((await panes())[0]!.active, 'the keyboard stays where the person went').toBe(true);
  await saveAs(page, 'Other B');
  await expect.poll(async () => (await stored(page, other!)).name).toBe('Other B.docx');
  expect(wordText((await stored(page, other!)).bytes)).toContain('the other');
  expect((await stored(page, plan!)).name).toBe('Plan.html');
});

/** Opens `id` in a second pane (over `before`), held back by `held`, and goes back to the first pane before it fails: neither is left covered. */
async function failsInOtherPane(app: App, page: Page, [before, id]: string[], held: { hold(): Promise<void>; waiting(): Promise<boolean>; fail(): Promise<void> }): Promise<void> {
  const panes = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
  const click = async (index: number) => {
    const { x, y, width, height } = (await panes())[index]!.rect!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect.poll(async () => (await panes())[index]!.active).toBe(true);
  };
  await page.evaluate((first) => window.golem.panes.split(first), (await panes())[0]!.id);
  await expect.poll(async () => (await panes()).length).toBe(2);
  await app.idle();
  await click(1);
  // Something is open there first, so that it is covered while the next one comes.
  await startOpening(page, before!);
  await expect(title(page)).toHaveValue('Other'); // until then it is the document before it that is idle
  await app.idle();
  await held.hold();
  await startOpening(page, id!);
  await expect.poll(held.waiting).toBe(true);
  await expect(page.locator('.wm-loading:visible')).toHaveCount(1);
  await click(0);
  await held.fail();
  await expect(page.locator('.wm-toast').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
  expect((await panes())[0]!.active, 'the keyboard stays where the person went').toBe(true);
}

test('a deck that can\'t be read, in a pane the person has left, leaves no loading screen on it', async ({ app, page }) => {
  const { hold, holdNoMore, release } = await canHold(page);
  await app.goto('?doc=welcome');
  const broken = buildZip(readZip(deck).map((part) => ({ name: part.name, data: part.name === 'ppt/presentation.xml' ? Buffer.from('<broken') : part.bytes })));
  const [other, plan] = await store(app, page, [
    ['Other.docx', buildDocx(['the other'])],
    ['Broken.pptx', deck],
  ]);
  // Damaged since it was saved.
  await page.evaluate(
    ({ id, base64 }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('word');
        request.onsuccess = () => {
          const tx = request.result.transaction('bytes', 'readwrite');
          tx.objectStore('bytes').put(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer, id);
          tx.onerror = () => reject(tx.error);
          tx.oncomplete = () => (request.result.close(), resolve());
        };
      }),
    { id: plan!, base64: broken.toString('base64') },
  );
  await failsInOtherPane(app, page, [other!, plan!], {
    hold,
    waiting: () => page.evaluate(() => (window as unknown as { hold: { held: unknown[] } }).hold.held.length > 0),
    fail: async () => (await holdNoMore(), await release()),
  });
});

test('a page whose code can\'t be fetched, in a pane the person has left, leaves no loading screen on it', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const [other, plan] = await store(app, page, [
    ['Other.docx', buildDocx(['the other'])],
    ['Plan.html', Buffer.from('<!doctype html><title>Plan</title><p>the plan</p><script>document.title = "Plan";</script>')],
  ]);
  let fail = () => {};
  const failed = new Promise<void>((resolve) => (fail = resolve));
  let asked = false;
  await page.route('**/src/pages/entry*', async (route) => {
    asked = true;
    await failed;
    await route.abort();
  });
  await failsInOtherPane(app, page, [other!, plan!], { hold: async () => {}, waiting: async () => asked, fail: async () => fail() });
});
