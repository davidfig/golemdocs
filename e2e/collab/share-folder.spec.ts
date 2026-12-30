// A shared folder (docs/folder-sharing.md): its public link and a person's view-only share open the folder's files in the viewer
// page (/view?pf=… and /view?f=…, src/viewer/folderPage.ts), with the files as a tree beside the document. A link from one file to
// another of the folder opens it in the same tab (Back goes back); a link to a document outside the folder goes nowhere. When the
// share ends, an open page clears.

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { clickTopLink, folderProject as project, newPerson, signedOutContext, unzip } from './helpers';

/** Changes through the API come from the site, as the app's do. */
const headers = { origin: CLIENT_ORIGIN };

/** The paths in a downloaded ZIP, sorted. */
const zipNames = (bytes: Buffer): string[] => Object.keys(unzip(bytes)).sort();

const tree = (page: Page) => page.getByRole('navigation', { name: 'Files' });

test('a folder’s public link shows its tree; links inside it open in the tab, and links out of it go nowhere', { tag: '@heavy' }, async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const folderId = await project(owner.page);
  const made = await owner.page.request.put(`/api/folders/${folderId}/link`, { headers });
  expect(made.ok(), await made.text()).toBe(true);
  const { token } = (await made.json()) as { token: string };

  const stranger = await signedOutContext(browser);
  const page = await stranger.newPage();
  const response = await page.goto(`/view?pf=${token}`);
  expect(response?.status()).toBe(200);
  // No file named: the README at the top, and the address says so.
  await expect(page).toHaveTitle('README.md (view only) · Project');
  await expect(page).toHaveURL(/[?&]path=README\.md/);
  // Golem Docs' header names the file and its folder; the Files panel is headed by the folder's name, as the app's is by Files.
  await expect(page.getByRole('banner').getByRole('heading', { level: 1 })).toHaveText(/README\.md\s*in Project\s*View only/);
  await expect(page.getByRole('heading', { name: 'Project', exact: true, level: 2 })).toBeVisible();
  await expect(page.getByRole('banner').getByText(/Shared by/)).toHaveCount(0);
  await expect(tree(page).getByRole('link')).toHaveText(['Ideas.md', 'README.md']);
  await expect(tree(page).getByRole('link', { name: 'README.md' })).toHaveAttribute('aria-current', 'page');
  await expect(tree(page).getByText('Secret.md')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();

  // Download All: every file of the folder, in its folders, in one ZIP named for the folder; nothing from outside it.
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download All' }).click()]);
  expect(zip.suggestedFilename()).toBe('Project.zip');
  expect(zipNames(readFileSync((await zip.path())!))).toEqual(['Notes/Ideas.md', 'README.md']);
  await expect(page.getByRole('status').filter({ hasText: 'Files downloaded: 2' })).toBeVisible();

  // A link to a file of the folder: opened here, with its own address, and Back goes back.
  await clickTopLink(page, () => expect(page).toHaveTitle('Ideas.md (view only) · Project', { timeout: 3000 }));
  await expect(page).toHaveURL(/[?&]path=Notes%2FIdeas\.md/);
  await expect(tree(page).getByRole('link', { name: 'Ideas.md' })).toHaveAttribute('aria-current', 'page');

  // A link to a document outside the folder: said, and nothing opens.
  await clickTopLink(page, () => expect(page.getByRole('status').filter({ hasText: 'outside this shared folder' })).toBeVisible({ timeout: 3000 }));
  await expect(page).toHaveTitle('Ideas.md (view only) · Project');

  await page.goBack();
  await expect(page).toHaveTitle('README.md (view only) · Project');

  // A file from the tree, and nothing outside the folder can be asked for by path.
  await tree(page).getByRole('link', { name: 'Ideas.md' }).click();
  await expect(page).toHaveTitle('Ideas.md (view only) · Project');
  expect((await page.request.get(`/api/folder-public/${token}/file?path=../Secret.md`)).status()).toBe(404);
  const listed = await (await page.request.get(`/api/folder-public/${token}`)).json();
  expect(JSON.stringify(listed)).not.toContain(folderId);
  expect((await page.request.get(`/api/folder-public/${token}`)).headers()['x-robots-tag']).toContain('noindex');

  // Turned off: an open tab clears the next time it checks.
  expect((await owner.page.request.delete(`/api/folders/${folderId}/link`, { headers })).ok()).toBe(true);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('This link no longer works')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.wm-folder-tree')).toHaveCount(0);
  await owner.context.close();
  await stranger.close();
});

test('Download All of a shared folder gives every file that arrives, and names one that doesn’t', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const folderId = await project(owner.page);
  const { token } = (await (await owner.page.request.put(`/api/folders/${folderId}/link`, { headers })).json()) as { token: string };
  const stranger = await signedOutContext(browser);
  const page = await stranger.newPage();
  await page.goto(`/view?pf=${token}`);
  await expect(page).toHaveTitle('README.md (view only) · Project');
  await page.route(/\/file\?path=Notes%2FIdeas\.md/, (route) => route.fulfill({ status: 500, body: '' }));
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download All' }).click()]);
  expect(zipNames(readFileSync((await zip.path())!))).toEqual(['README.md']);
  await expect(page.getByRole('dialog', { name: 'Not Everything Was Downloaded' })).toContainText('Files downloaded: 1. These couldn’t be downloaded and are not in the ZIP: “Notes/Ideas.md”');
  await owner.context.close();
  await stranger.close();
});

test('a folder\'s Share is in its right-click menu, both in File › Open and in the Files pane', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const { page } = owner;
  await page.goto('/?doc=welcome');
  await owner.app.ready();
  await project(page);

  await owner.app.menu('File', 'Open…');
  const card = page.locator('.wm-dashboard article.wm-folder', { hasText: 'Project' });
  await card.click({ button: 'right' });
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items.first()).toHaveText('Open folder');
  await expect(items.nth(1)).toHaveText('Share…');
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  const dialog = page.locator('dialog.wm-share');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Project');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Escape');

  // This person's context starts with the app's own default, where a wide window already shows the pane.
  if (!(await page.locator('.wm-files').isVisible())) await owner.app.menu('Window', 'Files Sidebar');
  const row = page.locator('.wm-files .wm-files-folder', { hasText: 'Project' });
  await row.click({ button: 'right' });
  await expect(page.getByRole('menu').getByRole('menuitem').nth(1)).toHaveText('Share…');
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Project');
  await owner.context.close();
});

test('a person with a folder shared view-only opens it from Shared with me, and loses it when it is unshared', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const folderId = await project(owner.page);
  const reader = await newPerson(browser, 'reader');
  const shared = await owner.page.request.put(`/api/folders/${folderId}/shares`, { data: { email: reader.email, role: 'viewer' }, headers });
  expect(shared.ok(), await shared.text()).toBe(true);

  await reader.page.goto('/?doc=welcome');
  await reader.app.ready();
  await reader.app.menu('File', 'Open…');
  const dashboard = reader.page.locator('.wm-dashboard');
  await dashboard.getByRole('button', { name: 'Open folder Project' }).click();
  await dashboard.getByRole('button', { name: 'Open README.md' }).click();
  await expect(reader.page).toHaveURL(/\/view\?f=[\w-]+&path=README\.md/);
  await expect(reader.page).toHaveTitle('README.md (view only) · Project');
  await expect(tree(reader.page).getByRole('link')).toHaveText(['Ideas.md', 'README.md']);
  // A person's share says who shared it.
  await expect(reader.page.getByRole('banner').getByText(/^Shared by owner/)).toBeVisible();
  // The Files panel closes from its own button, and the header's Files button brings it back.
  await reader.page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(tree(reader.page)).toBeHidden();
  await expect(reader.page.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-expanded', 'false');
  await reader.page.getByRole('button', { name: 'Files' }).click();
  await expect(tree(reader.page)).toBeVisible();
  await clickTopLink(reader.page, () => expect(reader.page).toHaveTitle('Ideas.md (view only) · Project', { timeout: 3000 }));
  // A person's view-only share downloads too: the file shown, and the whole folder.
  const [one] = await Promise.all([reader.page.waitForEvent('download'), reader.page.getByRole('button', { name: 'Download', exact: true }).click()]);
  expect(one.suggestedFilename()).toBe('Ideas.md');
  const [zip] = await Promise.all([reader.page.waitForEvent('download'), reader.page.getByRole('button', { name: 'Download All' }).click()]);
  expect(zipNames(readFileSync((await zip.path())!))).toEqual(['Notes/Ideas.md', 'README.md']);

  const people = (await (await owner.page.request.get(`/api/folders/${folderId}/shares`)).json()) as { userId: string }[];
  expect((await owner.page.request.delete(`/api/folders/${folderId}/shares/${people[0]!.userId}`, { headers })).ok()).toBe(true);
  await reader.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(reader.page.getByText('This folder isn’t shared with you any more.')).toBeVisible({ timeout: 15_000 });
  await owner.context.close();
  await reader.context.close();
});

test('inside a folder shared with them, a person sees only what is in it, not their Shared with me tiles', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const folderId = crypto.randomUUID();
  expect((await owner.page.request.put(`/api/folders/${folderId}`, { data: { name: 'Team', parentId: null }, headers })).status()).toBe(201);
  const doc = await owner.page.request.post(`/api/documents?name=${encodeURIComponent('Plan.md')}`, { data: Buffer.from('# Plan\n'), headers });
  expect(doc.status(), await doc.text()).toBe(201);
  const editor = await newPerson(browser, 'editor');
  await editor.page.goto('/?doc=welcome');
  await editor.app.ready();
  expect((await owner.page.request.put(`/api/folders/${folderId}/shares`, { data: { email: editor.email, role: 'editor' }, headers })).ok()).toBe(true);
  const { id } = (await doc.json()) as { id: string };
  expect((await owner.page.request.put(`/api/documents/${id}/shares`, { data: { email: editor.email, role: 'editor' }, headers })).ok()).toBe(true);

  await editor.app.menu('File', 'Open…');
  const dashboard = editor.page.locator('.wm-dashboard');
  const sharedTitle = dashboard.getByRole('heading', { name: 'Shared with me' });
  await expect(sharedTitle).toBeVisible();
  await expect(dashboard.getByRole('button', { name: 'Open Plan.md' })).toBeVisible();
  await dashboard.getByRole('button', { name: 'Open folder Team' }).click();
  await expect(dashboard.getByText('This folder is empty.')).toBeVisible();
  await expect(sharedTitle).toBeHidden();
  await expect(dashboard.getByRole('button', { name: 'Open Plan.md' })).toBeHidden();
  await expect(dashboard.getByRole('button', { name: 'Open folder Team' })).toBeHidden();
  await owner.context.close();
  await editor.context.close();
});
