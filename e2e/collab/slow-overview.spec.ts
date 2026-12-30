// While another document takes its time to come, what shows the one that was open goes when the loading screen covers that: the Overview
// in each of its forms, the Outline, the comments, the layers and what the status bar says. It comes back if the other one doesn't come.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { buildPng, fixture } from '../files/helpers';
import { wav } from '../media/helpers';
import { addComment, cloudDocs, makeDocx, selectForward, uploadDoc, type Person } from './helpers';
import { fileRow, openTimed, slowPerson, SlowNetwork } from './slowNetwork';

let slow: SlowNetwork;
let me: Person;
test.beforeEach(async ({ browser }) => {
  slow = await SlowNetwork.start();
  me = await slowPerson(browser, slow);
  await me.page.setViewportSize({ width: 1500, height: 900 });
});
test.afterEach(async () => {
  slow.fast();
  await me.context.close();
  slow.close();
});

const overview = (page: Page) => page.locator('.wm-pages');
const thumbnail = (page: Page) => overview(page).getByRole('option').first();
const map = (page: Page) => overview(page).getByRole('scrollbar');
/** The active pane's loading screen, once it covers the document (Playwright takes what is `visibility: hidden` as hidden). */
const covered = (page: Page) => page.locator('.wm-loading:visible');

/** Opens `name` of the account, with the Files sidebar and the Overview beside it, and `Target.md` in the account, never opened here. */
async function openWith(name: string, bytes: Buffer): Promise<void> {
  const { page, app } = me;
  const { id } = await uploadDoc(page, name, bytes);
  await uploadDoc(page, 'Target.md', Buffer.from('# The target\n\nIts text.\n'));
  await page.goto(`/?doc=cloud:${id}`);
  await app.ready();
  await page.evaluate(() => (window.golem.panes.show('files'), window.golem.panes.show('pages')));
  await fileRow(page, 'Target.md').waitFor();
  await settled();
}

/** Laid out for the panes just shown: a layout of the open document puts away the loading screen of the one on its way. */
async function settled(): Promise<void> {
  await me.app.idle();
  await me.page.waitForTimeout(1500);
}

/** A frame: the loading screen covers a document; the Overview's contents are out of sight; thumbnails of pages are in sight. */
type Frame = { covered: boolean; cleared: boolean; pages: boolean };

/** Notes what each frame shows from now on. */
async function watchFrames(page: Page): Promise<() => Promise<Frame[]>> {
  await page.evaluate(() => {
    const seen: { covered: boolean; cleared: boolean; pages: boolean }[] = [];
    (window as unknown as { seen: typeof seen }).seen = seen;
    const look = () => {
      const covered = [...document.querySelectorAll('.wm-loading')].some((e) => (e as HTMLElement).checkVisibility({ visibilityProperty: true }));
      const parts = [...document.querySelectorAll('.wm-pages > :not([hidden])')];
      seen.push({ covered, cleared: parts.length > 0 && parts.every((e) => getComputedStyle(e).visibility === 'hidden'), pages: [...document.querySelectorAll('.wm-pages [role="option"]')].some((e) => e.checkVisibility({ visibilityProperty: true })) });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return () => page.evaluate(() => (window as unknown as { seen: Frame[] }).seen);
}

/** The longest run of frames of which `is` holds. */
const longest = <T>(frames: T[], is: (frame: T) => boolean): number => {
  let most = 0;
  let run = 0;
  for (const f of frames) most = Math.max(most, (run = is(f) ? run + 1 : 0));
  return most;
};

/** Documents' files aren't answered until the function it answers with is called, and then refused. */
async function failingLater(page: Page): Promise<() => void> {
  let fail = () => {};
  const failing = new Promise<void>((done) => (fail = done));
  await page.route(/\/api\/documents\/[0-9a-f-]{36}$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await failing;
    await route.fulfill({ status: 500, body: '{}' });
  });
  return () => fail();
}

/** Clicks the middle of the `index`th document pane. */
async function clickPane(page: Page, index: number): Promise<void> {
  const { rect } = (await page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document')))[index]!;
  await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
}

/** The account has another document, and the list here hears of it. */
async function addAnother(page: Page, name: string, text: string): Promise<void> {
  await uploadDoc(page, name, Buffer.from(text));
  await page.waitForTimeout(3200); // a listing just made isn't made again at once
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await fileRow(page, name).waitFor();
}

const pdf = readFileSync(resolve(process.cwd(), 'pdf/test/fixtures/libreoffice.pdf'));
const lines = Buffer.from(Array.from({ length: 400 }, (_, i) => `Line ${i + 1} of the old one`).join('\n'));
const forms: [string, () => Buffer | Promise<Buffer>, (page: Page) => Locator][] = [
  ['Old.docx', () => makeDocx(me.context.browser()!, ['The old one.', 'Its text.']), thumbnail],
  ['Old.pdf', () => pdf, thumbnail],
  ['Old.pptx', () => fixture('slides/review.pptx').buffer, thumbnail],
  ['Old.png', () => buildPng(300, 200), thumbnail],
  ['Old.svg', () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="200" height="100" fill="red"/></svg>'), thumbnail],
  ['Old.md', () => Buffer.from(`# The old one\n\n${lines.toString().replaceAll('\n', '\n\n')}\n`), map],
  ['Old.js', () => lines, map],
  ['Old.csv', () => Buffer.from(['Name,Amount', ...Array.from({ length: 300 }, (_, i) => `Row ${i},${i}`)].join('\n')), map],
  ['Old.wav', () => wav('Old.wav', 5).buffer, map],
];

for (const [name, bytes, part] of forms)
  test(`the Overview of ${name} goes when the loading screen covers it, and the next document's comes`, async () => {
    const { page, app } = me;
    await openWith(name, await bytes());
    await expect(part(page)).toBeVisible({ timeout: 15_000 });
    slow.file = 'stall';
    await fileRow(page, 'Target.md').click();
    await expect(covered(page)).toBeVisible();
    await expect(part(page)).toBeHidden({ timeout: 500 });
    await expect(overview(page), 'its pane stays').toBeVisible();
    // Nothing of it for a screen reader or the keyboard, and a press there does nothing.
    await expect(overview(page).getByRole('option')).toHaveCount(0);
    await expect(overview(page).getByRole('scrollbar')).toHaveCount(0);
    const camera = () => page.evaluate(() => JSON.stringify((window as unknown as { camera: { x: number; y: number } }).camera));
    const before = await camera();
    const box = (await overview(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 40);
    await page.mouse.click(box.x + box.width / 2, box.y + 60);
    await page.waitForTimeout(200);
    expect(await camera()).toBe(before);
    slow.fast();
    await expect.poll(() => app.text().catch(() => ''), { timeout: 20_000 }).toContain('Its text.');
    await expect(thumbnail(page).or(map(page)).first()).toBeVisible();
  });

test('the Overview comes back when the document asked for can’t be fetched', async () => {
  const { page, app } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await expect(thumbnail(page)).toBeVisible();
  const fail = await failingLater(page);
  // With the keyboard on a thumbnail: it doesn't stay on what is out of sight.
  await fileRow(page, 'Target.md').click();
  await thumbnail(page).focus();
  await expect(covered(page)).toBeVisible();
  await expect(thumbnail(page)).toBeHidden({ timeout: 500 });
  await expect(app.editor, 'the document has it').toBeFocused();
  fail();
  await expect(covered(page)).toBeHidden({ timeout: 20_000 });
  await expect(thumbnail(page)).toBeVisible({ timeout: 500 });
});

test('the Overview is never cleared without the loading screen: a document opened before goes straight from one to the other', async () => {
  const { page } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await openTimed(page, 'Target.md', 15_000);
  await openTimed(page, 'Old.docx', 15_000);
  await expect(thumbnail(page)).toBeVisible();
  const frames = await watchFrames(page);
  for (const name of ['Target.md', 'Old.docx', 'Target.md']) {
    await openTimed(page, name, 15_000);
    await page.waitForTimeout(300);
  }
  // And one that is slow: they go together (a frame or two apart).
  slow.file = 1500;
  await addAnother(page, 'Slow.md', 'Slow.\n');
  await openTimed(page, 'Slow.md', 15_000);
  const seen = await frames();
  expect(longest(seen, (f) => f.cleared && !f.covered)).toBeLessThanOrEqual(3);
  expect(longest(seen, (f) => f.covered && !f.cleared)).toBeLessThanOrEqual(3);
  expect(longest(seen, (f) => f.covered && f.cleared), 'the slow one was covered').toBeGreaterThan(10);
});

test('with two documents side by side, only the one that is loading loses its Overview', async () => {
  const { page } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await addAnother(page, 'Beside.csv', 'Name,Amount\nPears,2\n');
  await fileRow(page, 'Beside.csv').click({ modifiers: ['Alt'] });
  await expect(map(page)).toBeVisible({ timeout: 15_000 });
  await clickPane(page, 0);
  await expect(thumbnail(page)).toBeVisible();
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click();
  await expect(covered(page)).toBeVisible();
  await expect(thumbnail(page)).toBeHidden({ timeout: 500 });
  await clickPane(page, 1);
  await expect(map(page)).toBeVisible();
  // Back to the one still covered: not the old document's again, not even for a moment.
  const frames = await watchFrames(page);
  await clickPane(page, 0);
  await expect(map(page)).toBeHidden();
  await page.waitForTimeout(600);
  const seen = await frames(); // from before the click on
  expect(longest(seen, (f) => f.pages)).toBeLessThanOrEqual(2);
  expect(longest(seen, (f) => f.cleared)).toBeGreaterThan(10);
  await expect(overview(page).getByRole('option')).toHaveCount(0);
});

test('the Outline and the status bar say nothing of the old document either', async () => {
  const { page, app } = me;
  await openWith('Old.md', Buffer.from('# The old heading\n\nSome words of it.\n'));
  await app.run('view.outline');
  const heading = page.locator('.wm-outline').getByRole('button', { name: 'The old heading' });
  const words = page.locator('.wm-footer-items').getByText(/words/);
  await expect(heading).toBeVisible();
  await expect(words).toBeVisible();
  await settled();
  const room = () => page.locator('#workspace').boundingBox();
  const before = await room();
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click();
  await expect(covered(page)).toBeVisible();
  await expect(heading).toBeHidden({ timeout: 500 });
  await expect(words).toBeHidden({ timeout: 500 });
  expect(await room(), 'nothing moves').toEqual(before);
  slow.fast();
  await expect(page.locator('.wm-outline').getByRole('button', { name: 'The target' })).toBeVisible({ timeout: 20_000 });
  await expect(words).toBeVisible();
});

test('nor do the comments', async () => {
  const { page, app } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await selectForward(app, 3);
  await addComment(app, 'A note on it');
  const note = page.locator('.wm-comments').getByText('A note on it');
  await expect(note).toBeVisible();
  await expect(page.locator('.wm-comment-connector')).toBeVisible();
  await settled();
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click();
  await expect(covered(page)).toBeVisible();
  await expect(note).toBeHidden({ timeout: 500 });
  await expect(page.locator('.wm-comment-connector')).toBeHidden();
  await expect(page.locator('.wm-pane-tab[data-pane="comments"] .wm-pane-tab-label')).toHaveText('Comments');
});

test('nor do a drawing’s layers', async () => {
  const { page } = me;
  await openWith('Old.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="200" height="100" fill="red"/></svg>'));
  await page.evaluate(() => window.golem.panes.show('layers'));
  const layers = page.locator('.wm-pane-layers').getByRole('treeitem');
  await expect(layers.first()).toBeVisible();
  await settled();
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click();
  await expect(covered(page)).toBeVisible();
  await expect(layers).toHaveCount(0, { timeout: 500 });
});

test('a second document asked for while the first is on its way: the Overview stays cleared until that one is there', async () => {
  const { page, app } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await addAnother(page, 'Third.md', 'The third one.\n');
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click();
  await expect(covered(page)).toBeVisible();
  await expect(thumbnail(page)).toBeHidden({ timeout: 500 });
  const frames = await watchFrames(page);
  await fileRow(page, 'Third.md').click();
  await page.waitForTimeout(1000);
  expect(longest(await frames(), (f) => f.pages)).toBe(0);
  slow.fast();
  await expect.poll(() => app.text().catch(() => ''), { timeout: 20_000 }).toContain('The third one.');
  await expect(thumbnail(page).or(map(page)).first()).toBeVisible();
  await page.waitForTimeout(1000); // the first one comes too, for nothing
  expect(await app.text()).toContain('The third one.');
  await expect(thumbnail(page).or(map(page)).first()).toBeVisible();
});

test('opened from the Documents screen, a slow document’s Overview is cleared at once, as the page is', async () => {
  const { page } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await page.evaluate(() => void window.golem.commands.run('file.open'));
  const documents = page.getByRole('region', { name: 'Documents' });
  await expect(documents).toBeVisible();
  slow.file = 'stall';
  const card = documents.locator('.wm-card', { hasText: 'Target' }).first();
  await expect(card).toBeVisible();
  const frames = await watchFrames(page);
  await card.dblclick();
  await expect(documents).toBeHidden();
  await expect(covered(page)).toBeVisible();
  await expect(thumbnail(page)).toBeHidden({ timeout: 500 });
  await page.waitForTimeout(600);
  const seen = await frames();
  const from = seen.findIndex((f) => f.covered);
  expect(longest(seen.slice(from), (f) => f.pages)).toBeLessThanOrEqual(2);
  slow.fast();
  await expect(map(page)).toBeVisible({ timeout: 20_000 });
});

test('the pane whose document is on its way closed, the other’s Overview shows', async () => {
  const { page, app } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await addAnother(page, 'Beside.csv', 'Name,Amount\nPears,2\n');
  await fileRow(page, 'Beside.csv').click({ modifiers: ['Alt'] });
  await expect(map(page)).toBeVisible({ timeout: 15_000 });
  await settled();
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click(); // in the second pane, which has the keyboard
  await expect(covered(page)).toBeVisible();
  await expect(map(page)).toBeHidden({ timeout: 500 });
  await clickPane(page, 1);
  await app.run('window.closePane');
  await expect.poll(() => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').length)).toBe(1);
  await expect(thumbnail(page)).toBeVisible();
  await expect(page.locator('.wm-footer-items')).toBeVisible();
});

test('the mode in the status bar stays, keeps the keyboard, and is where F6 goes', async () => {
  const { page } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  const mode = page.locator('.wm-footer-mode');
  slow.file = 'stall';
  await fileRow(page, 'Target.md').click();
  await mode.focus();
  await expect(covered(page)).toBeVisible();
  await expect(thumbnail(page)).toBeHidden({ timeout: 500 });
  await expect(mode).toBeVisible();
  await expect(mode).toBeFocused();
  // Round all the parts of the window once, and back to it.
  let round = 0;
  do await page.keyboard.press('F6');
  while (++round < 15 && !(await mode.evaluate((el) => el === document.activeElement)));
  expect(round).toBeGreaterThan(1);
  await expect(mode).toBeFocused();
});

test('a new comment out of sight doesn’t count as seen', async () => {
  const { page, app } = me;
  await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await selectForward(app, 3);
  await addComment(app, 'A note on it');
  // Into its text and away again, so that it isn't open.
  const open = page.locator('.wm-comments .wm-comment-active');
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await app.press('ArrowRight');
  await expect(open).toHaveCount(1);
  await app.press('ControlOrMeta+End');
  await expect(open).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { useMemoryCommentRecord: () => void }).useMemoryCommentRecord());
  const title = page.locator('.wm-pane-tab[data-pane="comments"] .wm-pane-tab-label');
  await expect(title).toHaveText('Comments (1 · 1 new)');
  await settled();
  await expect(title).toHaveText('Comments (1 · 1 new)');
  const fail = await failingLater(page);
  // Opened just before (it would be seen in a second), at once so that a busy computer doesn't take that long between the two.
  const next = await page.getByRole('button', { name: 'Next comment' }).elementHandle();
  await fileRow(page, 'Target.md').evaluate((row, button) => {
    (button as HTMLElement).click();
    (row as HTMLElement).click();
  }, next);
  await expect(covered(page)).toBeVisible();
  await expect(title).toHaveText('Comments');
  await page.waitForTimeout(2000);
  // Read as it comes back: from then on it is in sight, and seen in a second.
  await page.evaluate(() => {
    const label = document.querySelector('.wm-pane-tab[data-pane="comments"]')!.parentElement!;
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    new MutationObserver(() => said.push(label.textContent ?? '')).observe(label, { childList: true, subtree: true, characterData: true });
  });
  fail();
  await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said[0] ?? ''), { timeout: 20_000 }).toContain('Comments (1 · 1 new)');
  await expect(title).toHaveText('Comments (1)', { timeout: 5000 });
});

for (const how of ['on a phone’s width', 'maximized'])
  test(`the Overview filling the window, ${how}, isn’t cleared by Back to a slow document: the window would be blank`, async () => {
    const { page, app } = me;
    await openWith('Old.docx', await makeDocx(me.context.browser()!, ['The old one.', 'Its text.']));
    const target = (await cloudDocs(page)).find((d) => d.name === 'Target.md')!;
    if (how !== 'maximized') await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.golem.panes.focus('pages'));
    if (how === 'maximized') await app.run('window.maximize');
    const shown = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.visible).map((p) => p.kind));
    await expect.poll(shown).toEqual(['pages']);
    await settled();
    slow.file = 'stall';
    await page.evaluate((id) => {
      history.pushState(null, '', `/?doc=cloud:${id}`);
      history.pushState(null, '', '/?doc=welcome');
      history.back();
    }, target.id);
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.wm-loading')].some((e) => !e.hidden))).toBe(true);
    await page.waitForTimeout(1000);
    await expect(thumbnail(page)).toBeVisible();
    // With the document's pane in sight again, the loading screen says what is happening, and the Overview goes as ever.
    if (how === 'maximized') {
      await app.run('window.maximize');
      await expect(covered(page)).toBeVisible();
      await expect(thumbnail(page)).toBeHidden();
    }
    slow.fast();
    await expect(map(page)).toBeVisible({ timeout: 20_000 });
  });
