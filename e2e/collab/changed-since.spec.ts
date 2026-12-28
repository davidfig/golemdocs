// What changed (docs/unread.md, "What changed"): a note saved from outside the app over a version the person had seen keeps that version
// in the account, and opening the note shows its changes by section, new text highlighted and a mark where text is gone; removed text can be
// drawn where it was, in the document itself, and each change accepted or rejected from the right-click menu (docs/track-changes.md).
// Changes saved from outside while the note is open are shown the same way, and add up.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { importFile, text as textFile } from '../files/helpers';
import { openNote } from '../../server/src/mcp/note.ts';
import { cloudDocs, newPerson, openCloud } from './helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

/** A Markdown note saved straight to the account, as the vault sync saves an agent's edit. */
async function saveFromOutside(page: Page, name: string, markdown: string, id?: string, base?: number): Promise<{ id: string; updatedAt: number }> {
  const headers = { origin: CLIENT_ORIGIN };
  const response = id
    ? await page.request.put(`/api/documents/${id}?base=${base}`, { data: Buffer.from(markdown), headers })
    : await page.request.post(`/api/documents?name=${encodeURIComponent(name)}`, { data: Buffer.from(markdown), headers });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { id: string; updatedAt: number };
}

/** The app looks for changes in the account when it comes back to the front: this plays that until `check` passes. */
async function untilLooked(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await check();
  }).toPass({ timeout: 20_000, intervals: [500, 1000] });
}

const files = (page: Page) => page.locator('.wm-files');
const fileRow = (page: Page, name: string) => files(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });

const seenMark = async (page: Page, id: string) => ((await (await page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[id];

const removedMarks = (page: Page) => page.evaluate(() => (window as unknown as { selectionState: { removedMarks: number } }).selectionState.removedMarks);
const spoken = (page: Page) => page.locator('.wm-sr-only[role="status"]');

test('an outside edit to a note already read: its changes are shown by section, removed text in place, and each can be accepted or rejected', async ({ browser }) => {
  const person = await newPerson(browser, 'changed-since');
  const { page } = person;
  expect((await page.request.post('/api/seen', { data: {}, headers: { origin: CLIENT_ORIGIN } })).ok()).toBe(true);
  const first = await saveFromOutside(page, 'Plan.md', '# Plan\n\nPack the bags.\n\nBook the ferry.\n\nWalk the dog.\n\nWater the plants.\n\nCall the hotel.\n');
  let app = await openCloud(page, first.id);
  await expect.poll(() => app.text()).toContain('Call the hotel.');
  // Opened, so read: no note about changes.
  await expect.poll(() => seenMark(page, first.id), { timeout: 15_000 }).toBe(first.updatedAt);
  const notice = page.getByRole('complementary', { name: 'What changed' });
  await expect(notice).toBeHidden();

  // An agent edits it while it isn't open.
  await app.blank();
  const second = await saveFromOutside(
    page,
    'Plan.md',
    '# Plan\n\nPack the bags tonight.\n\nBook the ferry.\n\nWalk the dog.\n\nWater the plants.\n\nRent a car at the port.\n',
    first.id,
    first.updatedAt,
  );
  // The account kept the version last seen.
  const versions = (await (await page.request.get(`/api/documents/${first.id}/versions`)).json()) as { version: number }[];
  expect(versions.map((v) => v.version)).toContain(first.updatedAt);

  // Opened from the Files sidebar once it shows the note as unread, as the person would.
  if (!(await files(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await untilLooked(page, async () => expect(fileRow(page, 'Plan')).toHaveAttribute('aria-description', 'Unread'));
  await fileRow(page, 'Plan').click();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('Rent a car at the port.');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toContainText('Since you last looked, 2 sections changed.');
  // Where the hotel was, a mark says text is gone.
  await expect.poll(() => removedMarks(page)).toBe(1);
  // The keyboard's way through the changes: section by section, each read out, going round at the end.
  const next = notice.getByRole('button', { name: 'Next Change' });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(spoken(page)).toHaveText('1 of 2. New: tonight.');
  await expect(notice).toContainText('1 of 2');
  await page.keyboard.press('Enter');
  await expect(spoken(page)).toHaveText('2 of 2. New: Rent a car at the port. Removed: Call the hotel.');
  await notice.getByRole('button', { name: 'Previous Change' }).click();
  await expect(spoken(page)).toHaveText('1 of 2. New: tonight.');

  // Removed text drawn where it was, struck through, in the document itself: it is not part of its text, and needs no mark.
  const showRemoved = notice.getByRole('button', { name: 'Show Removed Text' });
  await expect(showRemoved).toHaveAttribute('aria-pressed', 'false');
  await showRemoved.click();
  await expect(showRemoved).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => removedMarks(page)).toBe(0);
  expect(await app.text()).not.toContain('Call the hotel.');

  // Rejecting a change from the menu at the caret (the menu key's way): the new word goes.
  const menu = page.getByRole('menu', { name: 'Edit' });
  await notice.getByRole('button', { name: 'Next Change' }).click();
  await expect(spoken(page)).toHaveText('1 of 2. New: tonight.');
  await app.focus();
  await app.press('Shift+F10');
  for (const name of ['Accept Change', 'Reject Change', 'Accept All Changes', 'Reject All Changes']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Reject Change', exact: true }).click();
  await expect.poll(() => app.text()).toContain('Pack the bags.');
  expect(await app.text()).not.toContain('tonight');
  await expect(notice).toContainText('Since you last looked, 1 section changed.');
  await expect(notice).not.toContainText('of 2');
  // One edit: Undo brings the word back, Redo takes it out again.
  await app.run('edit.undo');
  await expect.poll(() => app.text()).toContain('Pack the bags tonight.');
  await app.run('edit.redo');
  await expect.poll(() => app.text()).toContain('Pack the bags.');
  // The removed paragraph comes back where it was, as a paragraph of the document.
  await notice.getByRole('button', { name: 'Next Change' }).click();
  await app.focus();
  await app.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Reject Change', exact: true }).click();
  await expect.poll(() => app.text()).toMatch(/Call the hotel\.\s+Rent a car at the port\./);
  // Accepting what is left: the note has nothing more to say.
  await notice.getByRole('button', { name: 'Next Change' }).click();
  await app.focus();
  await app.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Accept All Changes', exact: true }).click();
  await expect(notice).toBeHidden();
  await expect.poll(() => app.text()).toContain('Rent a car at the port.');

  // Seen now: opening it again shows nothing new.
  await expect.poll(() => seenMark(page, first.id), { timeout: 15_000 }).toBe(second.updatedAt);
  await app.blank();
  app = await openCloud(page, first.id);
  await expect.poll(() => app.text()).toContain('Rent a car at the port.');
  await page.waitForTimeout(1500);
  await expect(notice).toBeHidden();
  await person.context.close();
});

test('changes made outside the app while the note is open are kept, add up, and stay through the person’s own typing', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'changed-outside');
  const { page } = person;
  const text = (lines: string[]) => `# Notes\n\n${lines.join('\n\n')}\n`;
  const lines = ['First line.', 'Second line.', 'Third line.', 'Fourth line.', 'Fifth line.', 'Sixth line.'];
  const first = await saveFromOutside(page, 'Notes.md', text(lines));
  const app = await openCloud(page, first.id);
  await expect.poll(() => app.text()).toContain('Sixth line.');
  const notice = page.getByRole('complementary', { name: 'What changed' });
  await expect(notice).toBeHidden();

  // An agent saves while the note is open: what it changed stays shown.
  const second = await saveFromOutside(page, 'Notes.md', text(['First line, edited by an agent.', ...lines.slice(1)]), first.id, first.updatedAt);
  await untilLooked(page, async () => expect(await app.text()).toContain('edited by an agent'));
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toContainText(/outside the app: 1 section/);
  await page.waitForTimeout(2500);
  await expect(notice).toBeVisible();

  // It saves again: the changes add up.
  await saveFromOutside(page, 'Notes.md', text(['First line, edited by an agent.', ...lines.slice(1, 5)]), first.id, second.updatedAt);
  await untilLooked(page, async () => expect(await app.text()).not.toContain('Sixth line.'));
  await expect(notice).toContainText(/outside the app: 2 sections/);
  await expect.poll(() => removedMarks(page)).toBe(1);
  // Once nothing has come for a while, it no longer says it is still changing.
  await expect(notice).toContainText('Changed outside the app: 2 sections.', { timeout: 10_000 });

  // The person types: the changes stay, and the typing is not one of them.
  await app.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+End`);
  await app.type(' My own words.');
  await expect.poll(() => app.text()).toContain('My own words.');
  await expect(notice).toContainText('Changed outside the app: 2 sections.');
  await expect.poll(() => removedMarks(page)).toBe(1);

  await notice.getByRole('button', { name: 'Hide Changes' }).click();
  await expect(notice).toBeHidden();
  await person.context.close();
});

/** Next Change reads out each of `texts` as new (the changes being one section). Asked again until it does: what was read out before stays a while. */
async function readsAsNew(page: Page, ...texts: string[]): Promise<void> {
  await expect(async () => {
    await page.getByRole('complementary', { name: 'What changed' }).getByRole('button', { name: 'Next Change' }).click();
    for (const text of ['New: ', ...texts]) await expect(spoken(page)).toContainText(text, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}
/** The highlights drawn over new text: a rectangle each. */
const addedMarks = (page: Page) => page.evaluate(() => (window as unknown as { selectionState: { addedMarks: number[][] } }).selectionState.addedMarks);

const ACT = 'The first act has a long opening that goes on for a while and says what the people in it are doing and why.';
const FIRST = ' Claude added this sentence.';
const SECOND = ' Then another one came later.';
const act = (paragraph: string) => `# Acts\n\n${paragraph}\n`;

test('a second outside change to a paragraph is highlighted with the first, also when it touches the paragraph in two places', async ({ browser }) => {
  const person = await newPerson(browser, 'changed-twice');
  const { page } = person;
  const made = await saveFromOutside(page, 'Acts.md', act(ACT));
  const app = await openCloud(page, made.id);
  await expect.poll(() => app.text()).toContain('doing and why.');
  const first = await saveFromOutside(page, 'Acts.md', act(ACT + FIRST), made.id, made.updatedAt);
  await untilLooked(page, async () => expect(await app.text()).toContain(FIRST));
  await expect.poll(async () => (await addedMarks(page)).length).toBeGreaterThan(0);

  // In front of the first change, and after it.
  await saveFromOutside(page, 'Acts.md', act(ACT.replace('long', 'short') + FIRST + SECOND), made.id, first.updatedAt);
  await untilLooked(page, async () => expect(await app.text()).toContain(SECOND));
  await readsAsNew(page, 'short', FIRST.trim(), SECOND.trim());
  // Each has its highlight: the word near the start, and the two sentences.
  await expect.poll(async () => (await addedMarks(page)).length).toBeGreaterThanOrEqual(3);
  await person.context.close();
});

test('an outside change to a note put in the app and still open is highlighted, and so is the next', async ({ browser }) => {
  const person = await newPerson(browser, 'changed-imported');
  const { page, app } = person;
  await app.goto('?doc=welcome');
  await importFile(app, textFile('Acts.md', act(ACT)));
  const listed = async () => (await cloudDocs(page)).find((d) => d.name === 'Acts.md');
  await expect.poll(async () => !!(await listed()), { timeout: 20_000 }).toBe(true);
  for (const added of [FIRST, FIRST + SECOND]) {
    // As the connector for Claude saves its edit: the stored file, with other text.
    const { id, updatedAt } = (await listed())!;
    const note = await openNote(new Uint8Array(await (await page.request.get(`/api/documents/${id}`)).body()), 'Acts.md');
    const saved = await page.request.put(`/api/documents/${id}?base=${updatedAt}`, { data: Buffer.from(await note!.with(act(ACT + added))), headers: { origin: CLIENT_ORIGIN } });
    expect(saved.ok(), await saved.text()).toBe(true);
    await untilLooked(page, async () => expect(await app.text()).toContain(added));
    await expect(page.getByRole('complementary', { name: 'What changed' })).toBeVisible();
    await readsAsNew(page, ...[FIRST, SECOND].filter((sentence) => added.includes(sentence)).map((sentence) => sentence.trim()));
    await expect.poll(async () => (await addedMarks(page)).length).toBeGreaterThan(0);
  }
  await person.context.close();
});

test('an outside change that opens the note again (a new picture) is highlighted, and what was highlighted stays', async ({ browser }) => {
  const person = await newPerson(browser, 'changed-reopened');
  const { page } = person;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  expect((await page.request.post('/api/documents?name=Dot.png', { data: png, headers: { origin: CLIENT_ORIGIN } })).ok()).toBe(true);
  const made = await saveFromOutside(page, 'Acts.md', act(ACT));
  const app = await openCloud(page, made.id);
  await expect.poll(() => app.text()).toContain('doing and why.');
  const first = await saveFromOutside(page, 'Acts.md', act(ACT + FIRST), made.id, made.updatedAt);
  await untilLooked(page, async () => expect(await app.text()).toContain(FIRST));
  // The room it is in is its own, and one opened again has another.
  const sameRoom = () => page.evaluate(() => (window as unknown as { room: { before?: boolean } | null }).room?.before === true);
  await page.evaluate(() => void Object.assign((window as unknown as { room: object }).room, { before: true }));
  expect(await sameRoom()).toBe(true);
  await saveFromOutside(page, 'Acts.md', act(`${ACT}${FIRST}${SECOND}\n\n![[Dot.png]]`), made.id, first.updatedAt);
  await untilLooked(page, async () => expect(await app.text()).toContain(SECOND));
  // It was opened again, not edited in place.
  expect(await sameRoom()).toBe(false);
  await readsAsNew(page, FIRST.trim(), SECOND.trim());
  await expect.poll(async () => (await addedMarks(page)).length).toBeGreaterThanOrEqual(2);
  await person.context.close();
});
