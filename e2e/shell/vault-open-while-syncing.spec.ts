// A document opened while the vault sync is still fetching its newer version: the copy here shows at once, and the sync's download is
// the one that is waited for, rather than a second one (client/src/library.ts, `downloadOnce`).

import { test, expect } from '../fixtures';
import { cloudDocs } from '../collab/helpers';
import { fileRow, openTimed, slowPerson, SlowNetwork } from '../collab/slowNetwork';
import { CLIENT_ORIGIN } from '../ports.ts';
import { vaultShell } from './vaultShell';

test('a document the vault sync is fetching opens at once, and is downloaded once', async ({ browser }) => {
  test.setTimeout(120_000);
  const slow = await SlowNetwork.start();
  const { context, page, app } = await slowPerson(browser, slow);
  await vaultShell(page, { 'Target.md': 'First line.\n', 'Elsewhere.md': 'Another note.\n' });
  await page.goto('/?doc=welcome');
  await app.ready();
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => /Target|Elsewhere/.test(d.name)).length, { timeout: 40_000 }).toBe(2);
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await fileRow(page, 'Target.md').waitFor();
  await openTimed(page, 'Target.md', 15_000);
  await page.waitForTimeout(4000);
  await openTimed(page, 'Elsewhere.md', 15_000);
  await page.waitForTimeout(3000);

  const target = (await cloudDocs(page)).find((d) => d.name === 'Target.md')!;
  slow.file = 6000;
  slow.asked = [];
  const response = await page.request.put(`/api/documents/${target.id}?base=${target.updatedAt}`, { data: Buffer.from('First line.\n\nChanged elsewhere.\n'), headers: { origin: CLIENT_ORIGIN } });
  expect(response.status(), await response.text()).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const downloads = () => slow.asked.filter((r) => r === `GET /api/documents/${target.id}`).length;
  await expect.poll(downloads, { timeout: 40_000, intervals: [50] }).toBe(1);

  expect(await openTimed(page, 'Target.md', 30_000)).toBeLessThan(2000);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Changed elsewhere.');
  expect(downloads()).toBe(1);
  slow.fast();
  await context.close();
  slow.close();
});
