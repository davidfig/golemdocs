// A document shared with someone as an editor opens for them in the editor of its kind, as the owner's own copy does: a text file
// in the text editor, a CSV file and a workbook in the grid, a deck in the slides editor (never as a Word document made of its bytes).
// Then the two people work in it as ROOM_POLICY says: a text file is edited together; a workbook is held by one while the other watches.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { fixture } from '../files/helpers';
import { clickAt, expectLine, viewer } from '../files/large-helpers';
import { expectPeople, newPerson, openCloud, roomOf, shareWith, uploadDoc } from './helpers';

type SheetState = { loaded: boolean };
/** The spreadsheet editor's state (not loaded until a workbook first opens). */
const sheetState = async (page: Page): Promise<SheetState> =>
  (await page.evaluate(() => (window as unknown as { sheetEditor?: { state(): SheetState | null } }).sheetEditor?.state())) ?? { loaded: false };
const slideCount = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { slidesEditor: { state(): { slides: unknown[] } } }).slidesEditor.state().slides.length).catch(() => 0);
const docName = (page: Page) => page.getByRole('textbox', { name: 'Document name' });

/** Someone else's document, opened as they would from Shared with me. */
async function openShared(page: Page, id: string): Promise<void> {
  await page.goto(`/?doc=shared:${id}`);
}

test('a shared text file, CSV file, workbook and deck each open in their own editor for the person they are shared with', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const bob = await newPerson(browser, 'bob');
  await bob.page.goto('/?doc=welcome'); // signed in once, so the owner can share with them
  await bob.app.ready();
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const docs = {
    txt: await uploadDoc(owner.page, 'plain.txt', Buffer.from('First line\nSecond line\n')),
    csv: await uploadDoc(owner.page, 'Meals.csv', Buffer.from('Meal,Cost\nSoup,4\nBread,2\n')),
    xlsx: await uploadDoc(owner.page, 'Budget.xlsx', fixture('sheets/notes.xlsx').buffer),
    pptx: await uploadDoc(owner.page, 'review.pptx', fixture('slides/review.pptx').buffer),
  };
  for (const doc of Object.values(docs)) await shareWith(owner.page, doc.id, bob.email, 'editor');
  const errors: string[] = [];
  bob.page.on('console', (m) => m.type() === 'error' && /Zip|Package|main part/i.test(m.text()) && errors.push(m.text()));

  await openShared(bob.page, docs.txt.id);
  await expect(viewer(bob.page)).toBeVisible({ timeout: 30_000 });
  await expectLine(bob.page, 0, 'First line');
  await expect(docName(bob.page)).toHaveValue('plain');

  await openShared(bob.page, docs.csv.id);
  await expect.poll(async () => (await sheetState(bob.page)).loaded, { timeout: 30_000 }).toBe(true);
  await expect(docName(bob.page)).toHaveValue('Meals');

  await openShared(bob.page, docs.xlsx.id);
  await expect.poll(async () => (await sheetState(bob.page)).loaded, { timeout: 30_000 }).toBe(true);
  await expect(docName(bob.page)).toHaveValue('Budget');

  await openShared(bob.page, docs.pptx.id);
  await expect.poll(() => slideCount(bob.page), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(docName(bob.page)).toHaveValue('review');

  expect(errors).toEqual([]);
  await bob.context.close();
  await owner.context.close();
});

test('two people edit a shared text file together', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const bob = await newPerson(browser, 'bob');
  await bob.page.goto('/?doc=welcome');
  await bob.app.ready();
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const doc = await uploadDoc(owner.page, 'notes.txt', Buffer.from('One\nTwo\nThree\n'));
  await shareWith(owner.page, doc.id, bob.email, 'editor');
  await openCloud(owner.page, doc.id);
  await expect(viewer(owner.page)).toBeVisible({ timeout: 30_000 });
  await openShared(bob.page, doc.id);
  await expect(viewer(bob.page)).toBeVisible({ timeout: 30_000 });
  await expectPeople(owner.page, 2);
  await expectPeople(bob.page, 2);

  await clickAt(owner.page, 0, 0);
  await owner.page.keyboard.type('A ');
  await clickAt(bob.page, 2, 0);
  await bob.page.keyboard.type('B ');
  for (const page of [owner.page, bob.page]) {
    await expectLine(page, 0, 'A One');
    await expectLine(page, 2, 'B Three');
  }
  await bob.context.close();
  await owner.context.close();
});

test('a shared workbook is held by the first to open it, and the other person watches it', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const bob = await newPerson(browser, 'bob');
  await bob.page.goto('/?doc=welcome');
  await bob.app.ready();
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const doc = await uploadDoc(owner.page, 'Budget.xlsx', fixture('sheets/notes.xlsx').buffer);
  await shareWith(owner.page, doc.id, bob.email, 'editor');
  await openCloud(owner.page, doc.id);
  await expect.poll(async () => (await sheetState(owner.page)).loaded, { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await roomOf(owner.page)) !== null, { timeout: 30_000 }).toBe(true);
  await openShared(bob.page, doc.id);
  await expect.poll(async () => (await sheetState(bob.page)).loaded, { timeout: 30_000 }).toBe(true);
  await expect(bob.page.locator('.wm-watch')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await roomOf(bob.page))?.watching, { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await roomOf(owner.page))?.watching).toBe(false);
  await bob.context.close();
  await owner.context.close();
});
