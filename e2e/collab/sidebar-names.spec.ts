// A double-click on a name in the Files sidebar, for documents of the account: one not downloaded yet, one someone shared, and one that is
// locked. (The rest is in files/sidebar-names.spec.ts.)

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { cloudDocs, encryptOpenDocument, makeDocx, newPerson, openCloud, roomOf, sharedAlone, shareWith, uploadDoc } from './helpers';

const panel = (page: Page) => page.locator('.wm-files');
const row = (page: Page, name: string) => panel(page).locator('.wm-files-file').filter({ hasText: name });
const field = (page: Page) => panel(page).locator('.wm-files-rename');

test('a document not downloaded yet: its name keeps the keyboard, and what is typed, while its copy arrives', async ({ browser }) => {
  const { page, context, app } = await newPerson(browser, 'names-download');
  await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  await app.goto('?doc=welcome');
  if (!(await panel(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(row(page, 'Plan')).toBeVisible({ timeout: 15_000 });
  await app.idle();
  const before = await row(page, 'Plan').getAttribute('data-row');
  await row(page, 'Plan').dblclick({ delay: 40 });
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Tr');
  await expect(page.locator('.wm-doctitle').getByLabel('Document name')).toHaveValue('Plan', { timeout: 15_000 });
  // Listed by its copy here from now on, which is another row to the list.
  await expect(panel(page).locator('.wm-files-file')).not.toHaveAttribute('data-row', before!, { timeout: 15_000 });
  await app.idle();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('ip');
  await expect(field(page)).toHaveValue('Trip');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name), { timeout: 20_000 }).toEqual(['Trip.docx']);
  await expect(page.locator('.wm-doctitle').getByLabel('Document name')).toHaveValue('Trip');
  await context.close();
});

test('a document someone shared is not renamed by a double-click, which opens it once', async ({ browser }) => {
  const owner = await newPerson(browser, 'names-owner');
  const reader = await newPerson(browser, 'names-reader');
  await owner.app.blank();
  const doc = await uploadDoc(owner.page, 'Theirs.docx', await makeDocx(browser, ['Shared text.']));
  await shareWith(owner.page, doc.id, reader.email, 'editor');
  const { page, app } = reader;
  await page.goto(`/?doc=shared:${doc.id}`);
  await app.ready();
  if (!(await panel(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await panel(page).getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(row(page, 'Theirs')).toBeVisible({ timeout: 15_000 });
  await app.goto('?doc=welcome');
  await panel(page).getByRole('button', { name: 'Recent', exact: true }).click();
  await row(page, 'Theirs').dblclick({ delay: 40 });
  await expect.poll(() => app.text()).toContain('Shared text.');
  await expect(field(page)).toHaveCount(0);
  await owner.context.close();
  await reader.context.close();
});

test('a locked document asks for the key on a double-click, and its name is not a field', { tag: '@heavy' }, async ({ browser }) => {
  const { page, context, app } = await newPerson(browser, 'names-locked');
  const doc = await uploadDoc(page, 'Secret.docx', await makeDocx(browser, ['The secret.']));
  await openCloud(page, doc.id);
  await encryptOpenDocument(page, app);
  if (!(await panel(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  await expect(row(page, 'Encrypted document')).toHaveCount(1);
  // With the mouse itself: the dialog the first click opens is over the row by the second.
  // (Locking draws the list again a few times, each row in its place: one just replaced has no box.)
  let box: { x: number; y: number; width: number; height: number } | null = null;
  await expect.poll(async () => (box = await row(page, 'Encrypted document').boundingBox())).not.toBeNull();
  await page.mouse.move(box!.x + 60, box!.y + box!.height / 2);
  for (const clickCount of [1, 2]) {
    await page.mouse.down({ clickCount });
    await page.waitForTimeout(40);
    await page.mouse.up({ clickCount });
  }
  await expect(page.getByRole('dialog', { name: 'Unlock Encrypted Documents' })).toHaveCount(1);
  await expect(field(page)).toHaveCount(0);
  await context.close();
});

test('a click opens a document someone shared again when its room was lost for good', async ({ browser }) => {
  const { owner, bob } = await sharedAlone(browser, 'Theirs.txt', Buffer.from('Shared text.'));
  const { page, app } = bob;
  const mode = async () => ((await roomOf(page)) as { mode?: string } | null)?.mode;
  // From here on its connections go through the test, which can end one as the server does.
  await page.routeWebSocket(/\/api\/rooms\//, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  const sockets: { close(options: { code: number }): Promise<void> }[] = [];
  await page.reload();
  await app.ready();
  await expect.poll(mode, { timeout: 30_000 }).toBe('solo');
  if (!(await panel(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await panel(page).getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(row(page, 'Theirs')).toBeVisible({ timeout: 15_000 });
  await sockets.at(-1)!.close({ code: 4004 });
  await expect.poll(mode).toBe('offline');
  await row(page, 'Theirs').click();
  await expect.poll(mode, { timeout: 15_000 }).toBe('solo');
  await expect.poll(() => app.text()).toContain('Shared text.');
  await owner.context.close();
  await bob.context.close();
});

for (const shared of [false, true])
  test(`${shared ? 'a shared document' : 'a document not downloaded'} that asked to sign in again is asked for again from the command palette`, { tag: '@heavy' }, async ({ browser }) => {
    const owner = await newPerson(browser, 'names-expired');
    const reader = shared ? await newPerson(browser, 'names-reader') : owner;
    for (const person of new Set([owner, reader])) await person.app.goto('?doc=welcome');
    const doc = await uploadDoc(owner.page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
    if (shared) await shareWith(owner.page, doc.id, reader.email, 'editor');
    const { page, app } = reader;
    let asked = 0;
    await page.route(`**/api/documents/${doc.id}`, (route) => (asked++, route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signed out"}' })));
    await app.goto('?doc=welcome');
    const signIn = page.getByRole('dialog', { name: 'Sign In' });
    for (let i = 1; i <= 2; i++) {
      await page.getByRole('button', { name: 'Command palette' }).click();
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await palette.getByRole('combobox').fill('Plan');
      await palette.getByRole('option').filter({ hasText: 'Plan.docx' }).click({ timeout: 15_000 });
      await expect.poll(() => asked).toBeGreaterThanOrEqual(i);
      await signIn.getByRole('button', { name: 'Not now' }).click();
      await expect(signIn).toBeHidden();
    }
    await owner.context.close();
    if (shared) await reader.context.close();
  });
