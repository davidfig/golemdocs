// While encrypted documents are locked, typing in another document leaves them where they are in the Files sidebar, however slow the account is
// to list its documents: they used to show at the top level for a moment, as "Encrypted document" rows, when a save came in while it was asked.

import { expect, test } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { cloudDocs, newPerson, saveNewKey } from './helpers';

test('typing in a note while the account is slow never shows locked documents outside their folder', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await newPerson(browser, 'locked-rows');
  const headers = { origin: CLIENT_ORIGIN };
  const folderId = crypto.randomUUID();
  expect((await page.request.put(`/api/folders/${folderId}`, { data: { name: 'Taxes', parentId: null }, headers })).status()).toBe(201);
  for (const name of ['One.md', 'Two.md', 'Three.md'])
    expect((await page.request.post(`/api/documents?name=${name}&folder=${folderId}`, { data: Buffer.from(`# ${name}\n`), headers })).status()).toBe(201);
  expect((await page.request.post('/api/documents?name=Note.md', { data: Buffer.from('A note\n'), headers })).status()).toBe(201);

  // Encrypted here, so this browser has a copy of each; then locked, by a reload.
  await app.goto('?doc=welcome');
  const taxes = page.locator('.wm-files-folder', { hasText: 'Taxes' });
  await taxes.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(3);
  await page.reload();
  await app.ready();
  await expect(taxes.locator('.wm-files-lock:not(.wm-files-unlocked)')).toBeVisible();
  await expect(taxes).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.wm-files-file', { hasText: 'Note' }).click();
  await expect.poll(() => app.text()).toContain('A note');

  // Every row the sidebar shows from here on.
  await page.evaluate(() => {
    const seen = ((window as unknown as { rowsSeen: string[] }).rowsSeen = [] as string[]);
    const note = () => {
      const rows = [...document.querySelectorAll('.wm-files-file')].map((row) => row.textContent!.trim()).join(' | ');
      if (seen.at(-1) !== rows) seen.push(rows);
    };
    note();
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  // The account's list is slow: it was read when asked for, and answers just after the next save of the note has reached the account.
  let saves = 0;
  let across = 0;
  page.on('response', (r) => void (r.request().method() === 'PUT' && /^\/api\/documents\/[0-9a-f-]{36}$/.test(new URL(r.url()).pathname) && saves++));
  await page.route('**/api/documents', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const before = saves;
    for (let i = 0; i < 200 && saves === before; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (saves > before) across++;
    await route.fulfill({ response });
  });
  await app.focus();
  for (const until = Date.now() + 60_000; across < 2 && Date.now() < until; ) {
    await page.keyboard.type(' more');
    await page.waitForTimeout(700);
  }
  expect(across, 'lists that answered after a save').toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(1000);
  const seen = await page.evaluate(() => (window as unknown as { rowsSeen: string[] }).rowsSeen);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((rows) => rows.includes('Encrypted document'))).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});
