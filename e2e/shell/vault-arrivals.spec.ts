// Files that come into the vault folder while a sync is running (client/src/desktop/vaultSeen.ts), with a stand-in shell.

import type { Page } from '@playwright/test';
import { cloudDocs } from '../collab/helpers';
import { expect, test } from '../fixtures';
import { vaultShell } from './vaultShell';

const names = async (page: Page) => (await cloudDocs(page)).map((d) => d.name).sort();

test('a file added while a sync runs reaches the account at the next look at the folder, not a minute later', async ({ page, app }) => {
  // The first file's upload waits until the second file is there.
  let release = () => {};
  const added = new Promise<void>((resolve) => (release = resolve));
  let holding = () => {};
  const held = new Promise<void>((resolve) => (holding = resolve));
  await page.route('**/api/documents*', async (route) => {
    if (route.request().method() === 'POST') {
      holding();
      await added;
    }
    await route.continue();
  });
  await vaultShell(page, { 'First.md': '# First\n' });
  await app.goto('?doc=welcome');
  await held;
  await page.evaluate(() => void (window.__vault['Second.md'] = btoa('# Second\n')));
  release();
  await expect.poll(() => names(page), { timeout: 20_000 }).toEqual(['First.md', 'Second.md']);
});
