// The documents that ship with the app (welcome, privacy policy, terms, the samples), What's New (a dialog),
// their addresses, and how the address bar picks what opens.

import { expect, test } from './fixtures';
import { formatLabel, menuContents, waitForOpen } from './helpers';

test('?doc=privacy opens the privacy policy', async ({ app, page }) => {
  await app.goto('?doc=privacy');
  await expect(page).toHaveTitle('Privacy Policy - Golem Docs');
  expect(await app.text()).toContain('Golem Docs - Privacy Policy');
  expect(await formatLabel(page)).toBe('Word Document');
});

test('?doc=terms opens the terms of service', async ({ app, page }) => {
  await app.goto('?doc=terms');
  await expect(page).toHaveTitle('Terms of Service - Golem Docs');
  expect(await app.text()).toContain('Golem Docs - Terms of Service');
});

test('?doc=changelog shows What’s New as a dialog over the app, not at an address of its own', { tag: '@heavy' }, async ({ app, page }) => {
  await app.goto('?doc=changelog');
  await expect(page.getByRole('dialog', { name: 'What’s New in Golem Docs' })).toBeVisible();
  // The app carries on with what it would open anyway (here the welcome document, at its own path).
  await expect.poll(() => new URL(page.url()).pathname).not.toBe('/changelog');
  expect(new URL(page.url()).searchParams.get('doc')).toBeNull();
});

test('the /changelog path shows What’s New as a dialog, and /welcome opens the welcome document', async ({ app, page }) => {
  await page.goto('/changelog');
  await app.ready();
  await expect(page.getByRole('dialog', { name: 'What’s New in Golem Docs' })).toBeVisible();
  await page.goto('/welcome');
  await app.ready();
  await expect(page).toHaveTitle('Welcome to Golem Docs - Golem Docs');
  expect(await app.text()).toContain('one editor that opens every kind of document');
});

test('the privacy and terms paths lead to the plain pages of the site', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page).toHaveTitle(/Privacy Policy/);
  await page.goto('/terms');
  await expect(page).toHaveTitle(/Terms of Service/);
});

test('?doc=fonts opens the fonts sample and ?doc=welcome the welcome text', async ({ app, page }) => {
  await app.goto('?doc=fonts');
  await expect(page).toHaveTitle('Fonts - Golem Docs');
  expect(await app.text()).toContain('Calibri');
  await app.goto('?doc=welcome');
  await expect(page).toHaveTitle('Welcome to Golem Docs - Golem Docs');
});

test('?doc=war-and-peace opens the long sample book as plain text', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?doc=war-and-peace');
  await page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true, null, { timeout: 100_000 });
  await expect(page).toHaveTitle('War and Peace - Golem Docs');
  expect(await formatLabel(page)).toBe('Word Document');
  await expect.poll(() => page.evaluate(() => (window as unknown as { pages: unknown[] }).pages.length)).toBeGreaterThan(50);
});

test('Help ▸ About, Privacy Policy and Terms of Service open their documents; What’s New is a dialog', async ({ app, page }) => {
  await app.goto('?doc=fonts');
  await app.menu('Help', 'What’s New');
  await expect(page.getByRole('dialog', { name: 'What’s New in Golem Docs' })).toBeVisible();
  await expect(page).toHaveTitle('Fonts - Golem Docs');
  await page.keyboard.press('Escape');
  await app.menu('Help', 'About Golem Docs');
  await waitForOpen(app, 'Welcome to Golem Docs');
  await app.menu('Help', 'Privacy Policy');
  await waitForOpen(app, 'Privacy Policy');
  expect(await app.text()).toContain('Privacy Policy');
  await app.menu('Help', 'Terms of Service');
  await waitForOpen(app, 'Terms of Service');
  expect(await app.text()).toContain('Terms of Service');
});

test('the built-in documents are not saved until they are edited', async ({ app, page }) => {
  await app.goto('?doc=privacy');
  await app.menu('Help', 'About Golem Docs');
  await waitForOpen(app, 'Welcome to Golem Docs');
  await app.menu('File', 'Open…');
  await expect(page.locator('.wm-dashboard article.wm-card')).toHaveCount(0);
  await expect(page.getByText('Documents you save will show up here.')).toBeVisible();
});

test('an edited built-in document is saved as a document of its own', async ({ app, page }) => {
  await app.goto('?doc=terms');
  await app.focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await app.type('Annotated ');
  await expect.poll(() => page.url(), { timeout: 15_000 }).toContain('doc=local%3A');
  await page.reload();
  await app.ready();
  expect(await app.text()).toContain('Annotated');
});

test('a guest finds Open Sample in the Help menu', async ({ app }) => {
  await app.goto('?doc=welcome');
  expect((await menuContents(app, 'Help'))?.items).toContain('Open Sample');
});

test('Open Sample opens each sample: Welcome, Fonts and War and Peace', async ({ app, page }) => {
  test.setTimeout(120_000);
  await app.goto('?doc=privacy');
  await app.menu('Help', 'Open Sample', 'Fonts');
  await waitForOpen(app, 'Fonts');
  expect(await app.text()).toContain('Calibri');
  await app.menu('Help', 'Open Sample', 'Welcome to Golem Docs');
  await waitForOpen(app, 'Welcome to Golem Docs');
  expect(await app.text()).toContain('one editor that opens every kind of document');
  await app.menu('Help', 'Open Sample', 'War and Peace');
  await waitForOpen(app, 'War and Peace');
  await expect(page).toHaveTitle('War and Peace - Golem Docs');
  // A long document is laid out in batches, and Select All can land before the first one.
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('The Project Gutenberg eBook of War and Peace');
});

test('an unknown ?doc= opens the fonts sample and leaves a usable editor', async ({ app, page }) => {
  await page.goto('/?doc=nonsense');
  await app.ready();
  await expect(page).toHaveTitle('Fonts - Golem Docs');
  await expect(app.menubar).toBeVisible();
});
