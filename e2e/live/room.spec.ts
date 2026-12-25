// Live blocks in a document edited together (docs/live-blocks.md §6): only the owner has what its blocks read, so of the
// owner's sessions in the room, the one there longest updates them, as an edit through the room that everyone sees. A
// person it is shared with is told the owner keeps the block up to date, and has no Update Now.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { cloudDocs, newPerson, roomOf, shareWith, uploadDoc } from '../collab/helpers';
import { clickPane, panes } from '../panes/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

const liveUpdater = (page: Page) => page.evaluate(() => (window as unknown as { room: { mode: string; liveUpdater: boolean } | null }).room);

test('the owner updates a block of a document edited together, and the person it is shared with sees it', async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = await newPerson(browser, 'live-room-owner');
  const guest = await newPerson(browser, 'live-room-guest');
  await owner.page.goto(CLIENT_ORIGIN);
  const budget = await uploadDoc(owner.page, 'Budget.csv', Buffer.from('Item,Cost\nRent,100\n'));
  const costs = await uploadDoc(owner.page, 'Costs.md', Buffer.from('Costs:\n\n![[Budget.csv]]\n\nEnd.\n'));
  await shareWith(owner.page, costs.id, guest.email, 'editor');

  await owner.page.goto(`/?doc=cloud:${costs.id}`);
  await owner.app.ready();
  await expect.poll(() => owner.app.text(), { timeout: 20_000 }).toContain('100');
  // Opening it put its block in and saved it, as the app keeps a note: in the account before the guest opens it.
  await expect.poll(async () => (await cloudDocs(owner.page)).find((d) => d.id === costs.id)?.updatedAt ?? 0, { timeout: 30_000 }).toBeGreaterThan(costs.updatedAt);
  await guest.page.goto(`/?doc=shared:${costs.id}`);
  await guest.app.ready();
  await expect.poll(async () => (await roomOf(owner.page))?.people.length ?? 0, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await liveUpdater(owner.page))?.liveUpdater, { timeout: 30_000 }).toBe(true);
  expect((await liveUpdater(guest.page))?.liveUpdater).toBe(false);

  // The guest's card: the owner keeps it up to date, and there is no Update Now.
  await guest.app.focus();
  await guest.app.press('ControlOrMeta+Home');
  await guest.app.press('ArrowDown');
  const guestCard = guest.page.getByRole('dialog', { name: 'Live Block' });
  await expect(guestCard.getByText(/Kept up to date by .*’s devices/)).toBeVisible({ timeout: 10_000 });
  await expect(guestCard.getByRole('button', { name: 'Update Now' })).toBeHidden();
  await guestCard.getByRole('button', { name: 'Close' }).click();

  // The budget changes elsewhere; the guest types meanwhile; the owner updates. The guest's edit stays, and both see 250.
  const response = await owner.page.request.put(`/api/documents/${budget.id}?base=${budget.updatedAt}`, { data: Buffer.from('Item,Cost\nRent,250\n'), headers: { origin: CLIENT_ORIGIN } });
  expect(response.status(), await response.text()).toBe(200);
  await guest.app.focus(); // closing the card leaves the keyboard on nothing
  await guest.app.press('ControlOrMeta+End');
  await guest.app.type(' Signed.');
  await expect.poll(() => owner.app.text(), { timeout: 20_000 }).toContain('Signed.');

  await owner.app.focus();
  await owner.app.press('ControlOrMeta+Home');
  await owner.app.press('ArrowDown');
  const card = owner.page.getByRole('dialog', { name: 'Live Block' });
  await card.getByRole('button', { name: 'Update Now' }).click();
  await expect.poll(() => guest.app.text(), { timeout: 30_000 }).toContain('250');
  expect(await guest.app.text()).toContain('Signed.');
  expect(await owner.app.text()).toContain('250');
  await owner.context.close();
  await guest.context.close();
});

test('an update of a block of a document edited together goes into that document, also when another pane has the keyboard by then', async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = await newPerson(browser, 'live-pane-owner');
  const guest = await newPerson(browser, 'live-pane-guest');
  const { page, app } = owner;
  await page.goto(CLIENT_ORIGIN);
  const budget = await uploadDoc(page, 'Budget.csv', Buffer.from('Item,Cost\nRent,100\n'));
  const costs = await uploadDoc(page, 'Costs.md', Buffer.from('Costs:\n\n![[Budget.csv]]\n\nEnd.\n'));
  const other = await uploadDoc(page, 'Other.md', Buffer.from('Another document.\n'));
  await shareWith(page, costs.id, guest.email, 'editor');
  await page.goto(`/?doc=cloud:${costs.id}`);
  await app.ready();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('100');
  await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === costs.id)?.updatedAt ?? 0, { timeout: 30_000 }).toBeGreaterThan(costs.updatedAt);
  // The other is saved by the app too.
  await page.goto(`/?doc=cloud:${other.id}`);
  await app.ready();
  await app.press('ControlOrMeta+End');
  await app.type(' Kept.');
  await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === other.id)?.updatedAt ?? 0, { timeout: 30_000 }).toBeGreaterThan(other.updatedAt);
  // Both just opened, side by side: neither has been changed since.
  await page.goto(`/?doc=cloud:${costs.id}`);
  await app.ready();
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await clickPane(page, 1);
  await page.evaluate(([pane, source]) => window.golem.doc.in(pane!).open(source!), [(await panes(page))[1]!.id, `cloud:${other.id}`]);
  await expect.poll(async () => (await panes(page))[1]!.title).toBe('Other.md');
  await app.idle();
  await clickPane(page, 0);
  await guest.page.goto(`/?doc=shared:${costs.id}`);
  await guest.app.ready();
  await expect.poll(async () => (await roomOf(page))?.people.length ?? 0, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await liveUpdater(page))?.liveUpdater, { timeout: 30_000 }).toBe(true);

  const response = await page.request.put(`/api/documents/${budget.id}?base=${budget.updatedAt}`, { data: Buffer.from('Item,Cost\nRent,250\n'), headers: { origin: CLIENT_ORIGIN } });
  expect(response.status(), await response.text()).toBe(200);
  // The budget is slow to come: the document has been read by then, and the update not written.
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let asked = false;
  await page.route(`**/api/documents/${budget.id}*`, async (route) => {
    asked = true;
    await held;
    await route.fallback();
  });
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await app.press('ArrowDown');
  await page.getByRole('dialog', { name: 'Live Block' }).getByRole('button', { name: 'Update Now' }).click();
  await expect.poll(() => asked, { timeout: 20_000 }).toBe(true);
  await clickPane(page, 1);
  go();
  const text = (index: number) => page.evaluate(async (i) => window.golem.doc.in(window.golem.panes.list().filter((p) => p.kind === 'document')[i]!.id).text(), index);
  await expect.soft.poll(() => guest.app.text(), { timeout: 30_000 }).toContain('250');
  expect.soft(await text(0)).toContain('250');
  expect(await text(1)).toBe('Another document. Kept.');
  await owner.context.close();
  await guest.context.close();
});
