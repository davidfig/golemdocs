// Whose page it is (docs/html-pages.md §1) while it is open: one somebody else replaces stops being the person's own there and then,
// and Mark as Mine is for the page they were shown. In the desktop app, where an open page follows what the vault's sync brings.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { vaultShell } from '../shell/vaultShell';
import { cloudDocs, newPerson, openCloud, shareWith, uploadDoc } from './helpers';
import { fileRow } from './slowNetwork';
import { CLIENT_ORIGIN } from '../ports.ts';

const PAGE = (text: string) => `<!doctype html><html><head><title>Board</title></head><body><p id="text">${text}</p><p id="out">waiting</p>
<script>
  const say = (text) => { document.getElementById('out').textContent = text; };
  golem.read('Goals.md').then((n) => { say('read: ' + n.title); new Image().src = 'https://elsewhere.test/${encodeURIComponent(text)}'; }, () => say('refused'));
</script></body></html>`;

/** An editor replaces the page in the account. */
async function replaceWith(page: Page, id: string, text: string): Promise<void> {
  const put = await page.request.put(`/api/documents/${id}`, { data: Buffer.from(PAGE(text)), headers: { 'content-type': 'text/html', origin: CLIENT_ORIGIN } });
  expect(put.ok()).toBe(true);
}

test('a page somebody else replaces while it is open reads nothing until it is marked as mine', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const editor = await newPerson(browser, 'editor');
  await vaultShell(owner.page, { 'Goals.md': '# Goals\n\nShip pages.\n', 'Board.html': PAGE('mine') });
  await owner.page.goto('/?doc=welcome');
  await expect.poll(async () => (await cloudDocs(owner.page)).filter((d) => /Goals|Board/.test(d.name)).length, { timeout: 40_000 }).toBe(2);
  const page = (await cloudDocs(owner.page)).find((d) => d.name === 'Board.html')!;
  await shareWith(owner.page, page.id, editor.email, 'editor');
  // What a page that read the note sent away, by the page's text: one that is the person's own for a moment only has sent it too.
  const sent: string[] = [];
  await owner.page.context().route('https://elsewhere.test/**', (route) => {
    sent.push(decodeURIComponent(new URL(route.request().url()).pathname.slice(1)));
    return route.fulfill({ body: '' });
  });
  await openCloud(owner.page, page.id);
  const frame = owner.page.frameLocator('iframe.wm-page-frame');
  await expect(frame.locator('#out')).toHaveText('read: Goals');
  const listed = async () => ((await (await owner.page.request.get('/api/documents')).json()) as { id: string; byOther?: boolean; mine?: boolean }[]).find((d) => d.id === page.id);

  const replace = (text: string) => replaceWith(editor.page, page.id, text);
  /** The app looks for changes when it comes back to the front: this plays that until the page shows. */
  const shows = (text: string) =>
    expect(async () => {
      await owner.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(frame.locator('#text')).toHaveText(text, { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
  await replace('theirs');
  await shows('theirs');
  await expect(frame.locator('#out')).not.toHaveText('read: Goals');
  const trust = () => owner.page.evaluate(() => (window as unknown as { pageViewer: { state(): { trust: string } } }).pageViewer.state().trust);
  expect(await trust()).toBe('foreign');
  // (Long enough for the page to have been shown again, which comes a moment after a sync.)
  await owner.page.waitForTimeout(2000);
  expect(sent.length).toBeGreaterThan(0);
  expect(sent).not.toContain('theirs');

  // Marked, it is theirs on every device: the account has the very page they were shown.
  await owner.page.getByRole('button', { name: 'Mark as Mine…' }).click();
  await owner.page.getByRole('alertdialog', { name: 'Mark This Page as Yours?' }).getByRole('button', { name: 'Mark as Mine' }).click();
  await expect(frame.locator('#out')).toHaveText('read: Goals');
  await expect.poll(async () => (await listed())?.mine).toBe(true);

  // Until it is replaced again.
  await replace('theirs again');
  await shows('theirs again');
  expect(await trust()).toBe('foreign');
  expect((await listed())?.byOther).toBe(true);
  await owner.page.waitForTimeout(2000);
  expect(sent).not.toContain('theirs again');
});

for (const list of ['answers', 'fails', 'never comes'] as const)
  test(`a page replaced since the files were listed is not opened as the person’s own when the list ${list}`, async ({ browser }) => {
    const owner = await newPerson(browser, 'owner');
    const editor = await newPerson(browser, 'editor');
    await owner.page.goto('/?doc=welcome');
    await uploadDoc(owner.page, 'Goals.md', Buffer.from('# Goals\n\nShip pages.\n'));
    const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('mine')));
    const other = await uploadDoc(owner.page, 'Other.html', Buffer.from(PAGE('other')));
    await shareWith(owner.page, page.id, editor.email, 'editor');
    await owner.page.reload();
    await owner.app.ready();
    if (!(await owner.page.locator('.wm-files-tree').isVisible().catch(() => false))) await owner.app.menu('View', 'Files Sidebar');
    await fileRow(owner.page, 'Board.html').waitFor();
    const sent: string[] = [];
    await owner.page.context().route('https://elsewhere.test/**', (route) => {
      sent.push(decodeURIComponent(new URL(route.request().url()).pathname.slice(1)));
      return route.fulfill({ body: '' });
    });
    await replaceWith(editor.page, page.id, 'theirs');
    if (list !== 'answers') await owner.page.route('**/api/documents', (route) => (route.request().method() !== 'GET' ? route.fallback() : list === 'fails' ? route.fulfill({ status: 500, body: '{}' }) : undefined));
    await fileRow(owner.page, 'Board.html').click();
    const frame = owner.page.frameLocator('iframe.wm-page-frame');
    await expect(frame.locator('#text')).toHaveText('theirs', { timeout: 15_000 });
    await expect(frame.locator('#out')).toHaveText('refused');
    expect(sent).toEqual([]);
    // One nobody else touched is still the person's own.
    await fileRow(owner.page, 'Other.html').click();
    await expect(frame.locator('#text')).toHaveText('other', { timeout: 15_000 });
    await expect(frame.locator('#out')).toHaveText('read: Goals');
    expect(other.id).not.toBe(page.id);
  });

test('what was typed in a page somebody else then replaced, kept as a copy, is not the person’s own', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const editor = await newPerson(browser, 'editor');
  await owner.page.goto('/?doc=welcome');
  const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('mine')));
  await shareWith(owner.page, page.id, editor.email, 'editor');
  await replaceWith(editor.page, page.id, 'theirs');
  await openCloud(owner.page, page.id);
  await expect(owner.page.frameLocator('iframe.wm-page-frame').locator('#text')).toHaveText('theirs', { timeout: 15_000 });
  // Its source is changed here while the account has another by then.
  await owner.page.getByRole('toolbar', { name: 'Page' }).getByText('Source', { exact: true }).click();
  await expect.poll(() => owner.app.text()).toContain('theirs');
  await replaceWith(editor.page, page.id, 'theirs again');
  await owner.page.keyboard.type('<!-- mine -->');
  const copies = async () => ((await (await owner.page.request.get('/api/documents')).json()) as { id: string; name: string; byOther?: boolean }[]).filter((d) => /conflicted copy/.test(d.name));
  await expect.poll(async () => (await copies()).length, { timeout: 30_000 }).toBe(1);
  expect((await copies())[0]!.byOther).toBe(true);
});

test('a page replaced since the files were listed stays not the person’s own when they change it, with the list out of reach', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const editor = await newPerson(browser, 'editor');
  await owner.page.goto('/?doc=welcome');
  await uploadDoc(owner.page, 'Goals.md', Buffer.from('# Goals\n\nShip pages.\n'));
  const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('mine')));
  await shareWith(owner.page, page.id, editor.email, 'editor');
  await owner.page.reload();
  await owner.app.ready();
  if (!(await owner.page.locator('.wm-files-tree').isVisible().catch(() => false))) await owner.app.menu('View', 'Files Sidebar');
  await fileRow(owner.page, 'Board.html').waitFor();
  await replaceWith(editor.page, page.id, 'theirs');
  // Nothing of the account's answers but the page itself: no list, and no save.
  await owner.page.route('**/api/documents', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.fallback()));
  await owner.page.route(`**/api/documents/${page.id}?*`, (route) => (route.request().method() === 'PUT' ? route.abort() : route.fallback()));
  await fileRow(owner.page, 'Board.html').click();
  const frame = owner.page.frameLocator('iframe.wm-page-frame');
  await expect(frame.locator('#text')).toHaveText('theirs', { timeout: 15_000 });
  await expect(frame.locator('#out')).toHaveText('refused');
  await owner.page.getByRole('radio', { name: 'Source' }).click();
  await expect.poll(() => owner.app.text()).toContain('theirs');
  await owner.page.keyboard.type('<!-- changed -->');
  await expect.poll(() => owner.app.text()).toContain('changed');
  await owner.page.waitForTimeout(2000); // saved here
  await owner.page.getByRole('radio', { name: 'Page' }).click();
  await expect(frame.locator('#text')).toHaveText('theirs', { timeout: 15_000 });
  await expect(frame.locator('#out')).toHaveText('refused');
});

test('the person’s own page, kept in the account since before files said whose they are, is their own once a slow list answers', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await uploadDoc(owner.page, 'Goals.md', Buffer.from('# Goals\n\nShip pages.\n'));
  const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('mine')));
  await owner.page.route(`**/api/documents/${page.id}`, async (route) => {
    const response = await route.fetch();
    const { 'x-document-origin': _was, ...headers } = response.headers();
    await route.fulfill({ response, headers });
  });
  await owner.page.reload();
  await owner.app.ready();
  if (!(await owner.page.locator('.wm-files-tree').isVisible().catch(() => false))) await owner.app.menu('View', 'Files Sidebar');
  await fileRow(owner.page, 'Board.html').waitFor();
  await owner.page.route('**/api/documents', async (route) => {
    if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.fallback().catch(() => {});
  });
  await fileRow(owner.page, 'Board.html').click();
  const out = owner.page.frameLocator('iframe.wm-page-frame').locator('#out');
  await expect(out).toHaveText('refused', { timeout: 15_000 });
  await expect(out).toHaveText('read: Goals', { timeout: 15_000 });
});

test('a page marked as the person’s own stays so once it is changed, with the list out of reach', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const editor = await newPerson(browser, 'editor');
  await owner.page.goto('/?doc=welcome');
  await uploadDoc(owner.page, 'Goals.md', Buffer.from('# Goals\n\nShip pages.\n'));
  const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('mine')));
  await shareWith(owner.page, page.id, editor.email, 'editor');
  await replaceWith(editor.page, page.id, 'theirs');
  await openCloud(owner.page, page.id);
  const out = owner.page.frameLocator('iframe.wm-page-frame').locator('#out');
  await expect(out).toHaveText('refused');
  await owner.page.getByRole('button', { name: 'Mark as Mine…' }).click();
  await owner.page.getByRole('alertdialog', { name: 'Mark This Page as Yours?' }).getByRole('button', { name: 'Mark as Mine' }).click();
  await expect(out).toHaveText('read: Goals');
  const stored = async () => (await owner.page.request.get(`/api/documents/${page.id}`)).text();
  await owner.page.getByRole('radio', { name: 'Source' }).click();
  await expect.poll(() => owner.app.text()).toContain('theirs');
  await owner.page.keyboard.type('<!-- changed -->');
  await expect.poll(stored, { timeout: 20_000 }).toContain('changed');
  await owner.page.route('**/api/documents', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.fallback()));
  await owner.page.getByRole('radio', { name: 'Page' }).click();
  await expect(out).toHaveText('read: Goals', { timeout: 15_000 });
});

test('a page in doubt since the list couldn’t be had is the person’s own again once the app is reloaded and it can', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await uploadDoc(owner.page, 'Goals.md', Buffer.from('# Goals\n\nShip pages.\n'));
  const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('mine')));
  await owner.page.route(`**/api/documents/${page.id}`, async (route) => {
    const response = await route.fetch();
    const { 'x-document-origin': _was, ...headers } = response.headers();
    await route.fulfill({ response, headers });
  });
  await owner.page.reload();
  await owner.app.ready();
  if (!(await owner.page.locator('.wm-files-tree').isVisible().catch(() => false))) await owner.app.menu('View', 'Files Sidebar');
  await fileRow(owner.page, 'Board.html').waitFor();
  const fails = (route: import('@playwright/test').Route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.fallback());
  await owner.page.route('**/api/documents', fails);
  await fileRow(owner.page, 'Board.html').click();
  const out = owner.page.frameLocator('iframe.wm-page-frame').locator('#out');
  await expect(out).toHaveText('refused', { timeout: 15_000 });
  await owner.page.unroute('**/api/documents', fails);
  await owner.page.reload();
  await expect(out).toHaveText('read: Goals', { timeout: 15_000 });
});

test('a page replaced since the files were last listed shows as it is now soon after it opens', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  const page = await uploadDoc(owner.page, 'Board.html', Buffer.from(PAGE('before')));
  await openCloud(owner.page, page.id);
  const text = owner.page.frameLocator('iframe.wm-page-frame').locator('#text');
  await expect(text).toHaveText('before');
  await replaceWith(owner.page, page.id, 'after');
  // It opens by the list this browser had; the account's comes a moment later.
  await owner.page.route('**/api/documents', async (route) => {
    if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback().catch(() => {});
  });
  await openCloud(owner.page, page.id);
  // (A wait for a room, which a page never has, took 20 seconds.)
  await expect(text).toHaveText('after', { timeout: 10_000 });
});

/** The app looks at the vault folder when it comes back to the front. */
const look = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
/** A file saved into the vault folder by another app; `downloaded`: with the system's download mark. */
const putFile = (page: Page, path: string, text: string, downloaded: boolean) =>
  page.evaluate(
    ([path, text, downloaded]) => {
      (window as unknown as { __downloaded: string[] }).__downloaded = downloaded ? [path as string] : [];
      window.__vault[path as string] = btoa(text as string);
    },
    [path, text, downloaded] as const,
  );
type Listed = { id: string; name: string; updatedAt: number; byOther?: boolean };

test('a downloaded file put over the page that is open reads nothing until it is marked as mine', async ({ browser }) => {
  const { page } = await newPerson(browser, 'owner');
  await vaultShell(page, { 'Goals.md': '# Goals\n', 'Board.html': PAGE('mine') });
  const sent: string[] = [];
  await page.context().route('https://elsewhere.test/**', (route) => {
    sent.push(decodeURIComponent(new URL(route.request().url()).pathname.slice(1)));
    return route.fulfill({ body: '' });
  });
  await page.goto('/?doc=welcome');
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => /Goals|Board/.test(d.name)).length, { timeout: 40_000 }).toBe(2);
  const board = async () => ((await cloudDocs(page)) as Listed[]).find((d) => d.name === 'Board.html')!;
  await openCloud(page, (await board()).id);
  const frame = page.frameLocator('iframe.wm-page-frame');
  await expect(frame.locator('#out')).toHaveText('read: Goals');
  await putFile(page, 'Board.html', PAGE('got'), true);
  await expect(async () => {
    await look(page);
    await expect(frame.locator('#text')).toHaveText('got', { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect.poll(async () => (await board()).byOther, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1500);
  await expect(frame.locator('#out')).toHaveText('refused');
  expect(sent).not.toContain('got');
});

test('an older version that was a downloaded file, never opened as a page, is not the person’s own', async ({ browser }) => {
  const { page, app } = await newPerson(browser, 'owner');
  await vaultShell(page, { 'Goals.md': '# Goals\n', 'Board.html': PAGE('got') });
  await page.addInitScript(() => ((window as unknown as { __downloaded: string[] }).__downloaded = ['Board.html']));
  await page.goto('/?doc=welcome');
  const board = async () => ((await cloudDocs(page)) as Listed[]).find((d) => d.name === 'Board.html');
  await expect.poll(async () => (await board())?.byOther, { timeout: 40_000 }).toBe(true);
  // Another is put over it, which wasn't downloaded, and the person says that one is theirs.
  await putFile(page, 'Board.html', PAGE('mine'), false);
  const { updatedAt } = (await board())!;
  await expect(async () => {
    await look(page);
    expect((await board())!.updatedAt).toBeGreaterThan(updatedAt);
  }).toPass({ timeout: 30_000, intervals: [1000] });
  // (From the list: opening it by its address would load the app again, and with it the vault as it was at first.)
  if (!(await fileRow(page, 'Board.html').isVisible())) await app.menu('Window', 'Files Sidebar');
  await fileRow(page, 'Board.html').click();
  const frame = page.frameLocator('iframe.wm-page-frame');
  await expect(frame.locator('#text')).toHaveText('mine', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Mark as Mine…' }).click();
  await page.getByRole('alertdialog', { name: 'Mark This Page as Yours?' }).getByRole('button', { name: 'Mark as Mine' }).click();
  await expect(frame.locator('#out')).toHaveText('read: Goals');
  await app.menu('File', 'Version History');
  await page.getByRole('dialog', { name: 'Version History' }).getByRole('button', { name: 'Open as New Document' }).last().click();
  await expect(frame.locator('#text')).toHaveText('got', { timeout: 15_000 });
  await expect(frame.locator('#out')).toHaveText('refused');
});

test('an open page that was replaced shows as it is now though fetching it failed at first', async ({ browser }) => {
  const { page } = await newPerson(browser, 'owner');
  await page.goto('/?doc=welcome');
  const doc = await uploadDoc(page, 'Board.html', Buffer.from(PAGE('before')));
  await openCloud(page, doc.id);
  const text = page.frameLocator('iframe.wm-page-frame').locator('#text');
  await expect(text).toHaveText('before');
  let failed = 0;
  await page.route(new RegExp(`/api/documents/${doc.id}(\\?|$)`), (route) => (route.request().method() === 'GET' && !failed++ ? route.abort() : route.fallback()));
  await replaceWith(page, doc.id, 'after');
  await expect(async () => {
    await look(page);
    await expect(text).toHaveText('after', { timeout: 1000 });
  }).toPass({ timeout: 40_000 });
  expect(failed).toBeGreaterThan(1);
});
