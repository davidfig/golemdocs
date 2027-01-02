// File ▸ Version History: earlier versions of a document (kept in this browser, and in the account), opened as new documents,
// named, renamed and deleted. The trash has its own spec (trash.spec.ts).

import type { Page } from '@playwright/test';
import { App, expect, test } from './fixtures';
import { buildDocx, buildPng, buildZip, importFile, text, waitForSaved } from './helpers';
import { dialog } from '../editing/helpers';
import { cloudDocs, encryptOpenDocument, newPerson, openCloud, shareWith, uploadDoc, waitForCloudDoc } from '../collab/helpers';
import { makePdf } from '../pdf/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

const history = (page: Page) => dialog(page, 'Version History');
const rows = (page: Page) => history(page).locator('.wm-history-row');
const dashboard = (page: Page) => page.locator('.wm-dashboard');

/** A document with `first`, saved, and then `second` added and saved too: the first save is what a checkpoint keeps. */
async function twoSaves(app: App, first: string, second: string): Promise<void> {
  await app.blank();
  await app.type(first);
  await waitForSaved(app.page);
  await app.type(second);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toBe(first + second);
  await waitForSaved(app.page);
}

/** Opens the dialog until a version shows (the second save may still be on its way). */
async function openHistoryWithVersions(app: App): Promise<void> {
  await expect(async () => {
    await app.menu('File', 'Version History');
    await expect(history(app.page)).toBeVisible();
    await expect(rows(app.page).first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}

test('Version History lists what was kept, and opening a version makes a new document and leaves this one alone', async ({ app, page }) => {
  await twoSaves(app, 'first draft', ' and more');
  await openHistoryWithVersions(app);
  await expect(history(page).getByText('Earlier versions of this document are kept as you edit.')).toBeVisible();
  await expect(rows(page).first().locator('.wm-history-source')).toHaveText(/On this device|In your account/);
  await rows(page).first().getByRole('button', { name: 'Open as New Document' }).click();
  await expect(history(page)).toBeHidden();
  // The new document holds what the version had.
  await expect.poll(() => app.text(), { timeout: 20_000 }).toBe('first draft');
  // Both are in the library now: the one that was edited and the one made from its version.
  await app.menu('File', 'Open…');
  await expect(dashboard(page).locator('article.wm-card')).toHaveCount(2);
});

test("each row's buttons are named after its version, so a screen reader can tell the rows apart", async ({ app, page }) => {
  await twoSaves(app, 'first draft', ' and more');
  await openHistoryWithVersions(app);
  const row = rows(page).first();
  const version = (await row.getAttribute('aria-label'))!;
  expect(version).toMatch(/^Version from .+ \((On this device|In your account)\)$/);
  await expect(row.getByRole('button', { name: `Open as New Document: ${version}`, exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: `Rename: ${version}`, exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: `Delete: ${version}`, exact: true })).toBeVisible();
});

test('a version can be saved under a name, renamed and deleted', async ({ app, page }) => {
  await twoSaves(app, 'alpha', ' beta');
  await app.menu('File', 'Version History');
  const field = history(page).getByRole('textbox', { name: 'Name this version' });
  const save = history(page).getByRole('button', { name: 'Save Version' });
  await expect(save).toBeDisabled();
  await field.fill('Sent to Sam');
  await save.click();
  await expect(history(page).locator('.wm-history-name-text', { hasText: 'Sent to Sam' }).first()).toBeVisible();
  await expect(field).toHaveValue('');

  const named = rows(page).filter({ hasText: 'Sent to Sam' }).first();
  await named.getByRole('button', { name: 'Rename' }).click();
  await history(page).getByRole('textbox', { name: 'Version name' }).fill('Final');
  await history(page).getByRole('button', { name: 'OK' }).click();
  await expect(history(page).locator('.wm-history-name-text', { hasText: 'Final' }).first()).toBeVisible();
  await expect(history(page).locator('.wm-history-name-text', { hasText: 'Sent to Sam' })).toHaveCount(0);

  const before = await rows(page).count();
  await rows(page).filter({ hasText: 'Final' }).first().getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: 'Delete this version?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(rows(page)).toHaveCount(before - 1);
});

test('a new document has no history yet, and the dialog closes', async ({ app, page }) => {
  await app.blank();
  await app.menu('File', 'Version History');
  await expect(history(page)).toBeVisible();
  await expect(history(page).getByText(/No earlier versions yet|has not been saved yet/)).toBeVisible();
  await history(page).getByRole('button', { name: 'Close' }).first().click();
  await expect(history(page)).toBeHidden();
});

test('a document in the account keeps versions there too, and one opens as a new document in the account', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'versions');
  const { page, app } = person;
  await app.blank();
  await app.type('first draft');
  const doc = await waitForCloudDoc(page);
  await app.type(' and more');
  await expect.poll(async () => ((await (await page.request.get(`/api/documents/${doc.id}/versions`)).json()) as unknown[]).length, { timeout: 30_000 }).toBeGreaterThan(0);

  await app.menu('File', 'Version History');
  await expect(history(page)).toBeVisible();
  const account = rows(page).filter({ hasText: 'In your account' }).first();
  await expect(account).toBeVisible();
  await account.getByRole('button', { name: 'Open as New Document' }).click();
  await expect(history(page)).toBeHidden();
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toBe('first draft');
  await person.context.close();
});

const PAGE = (words: string) => `<!doctype html><html><head><title>Soup</title></head><body><p id="text">${words}</p><p id="out">waiting</p>
<script>golem.read('Goals.md').then((n) => { document.getElementById('out').textContent = 'read: ' + n.title; }, () => { document.getElementById('out').textContent = 'refused'; });</script></body></html>`;
const frameOf = (page: Page) => page.frameLocator('iframe.wm-page-frame');

async function markAsMine(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Mark as Mine…' }).click();
  await page.getByRole('alertdialog', { name: 'Mark This Page as Yours?' }).getByRole('button', { name: 'Mark as Mine' }).click();
  await expect(frameOf(page).locator('#out')).toHaveText('read: Goals');
}

for (const where of ['In your account', 'On this device'] as const)
  test(`an older version of a web page opens from Version History, and is not the person’s own until they say so (${where})`, async ({ browser }) => {
    const owner = await newPerson(browser, 'owner');
    const editor = await newPerson(browser, 'editor');
    const { page } = owner;
    await page.goto('/?doc=welcome');
    await uploadDoc(page, 'Goals.md', Buffer.from('# Goals\n'));
    const doc = await uploadDoc(page, 'Soup.html', Buffer.from(PAGE('mine')));
    await shareWith(page, doc.id, editor.email, 'editor');
    const replace = async (words: string) => {
      const put = await editor.page.request.put(`/api/documents/${doc.id}`, { data: Buffer.from(PAGE(words)), headers: { 'content-type': 'text/html', origin: CLIENT_ORIGIN } });
      expect(put.ok()).toBe(true);
    };
    // The first from elsewhere is never said to be the person's own; the one that replaces it is.
    await replace('first');
    await openCloud(page, doc.id);
    await expect(frameOf(page).locator('#text')).toHaveText('first');
    await expect(frameOf(page).locator('#out')).toHaveText('refused');
    // (Kept as a version of its own, in the account and here.)
    await owner.app.menu('File', 'Version History');
    await history(page).getByRole('textbox', { name: 'Name this version' }).fill('First');
    await history(page).getByRole('button', { name: 'Save Version' }).click();
    await expect(rows(page).filter({ hasText: 'First' })).toHaveCount(2);
    await history(page).getByRole('button', { name: 'Close' }).first().click();
    await replace('second');
    await openCloud(page, doc.id);
    await expect(frameOf(page).locator('#text')).toHaveText('second', { timeout: 15_000 });
    await markAsMine(page);

    await owner.app.menu('File', 'Version History');
    await rows(page).filter({ hasText: 'First' }).filter({ hasText: where }).getByRole('button', { name: 'Open as New Document' }).click();
    await expect(history(page)).toBeHidden();
    await expect(frameOf(page).locator('#text')).toHaveText('first', { timeout: 15_000 });
    await expect(frameOf(page).locator('#out')).toHaveText('refused');
    // The page it is a version of is as it was; the new one is in the account, and stays not the person's own there.
    await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('Soup')).length, { timeout: 30_000 }).toBe(2);
    expect(await (await page.request.get(`/api/documents/${doc.id}`)).text()).toBe(PAGE('second'));
    const made = (await cloudDocs(page)).find((d) => d.name.startsWith('Soup (')) as { id: string; byOther?: boolean } | undefined;
    expect(made?.byOther).toBe(true);
    await page.reload();
    await expect(frameOf(page).locator('#out')).toHaveText('refused', { timeout: 15_000 });
    await markAsMine(page);
  });

test('signed out, an older version of a page from elsewhere is not the person’s own either, though the page was marked as mine since', async ({ app, page }) => {
  await app.blank();
  await importFile(app, text('Goals.md', '# Goals\n'));
  await waitForSaved(page);
  await importFile(app, text('Soup.html', PAGE('first')));
  await expect(frameOf(page).locator('#out')).toHaveText('refused');
  await waitForSaved(page);
  // Kept as a version, changed in its source, and only then marked.
  await app.menu('File', 'Version History');
  await history(page).getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history(page).getByRole('button', { name: 'Save Version' }).click();
  await expect(rows(page).filter({ hasText: 'First' })).toHaveCount(1);
  await history(page).getByRole('button', { name: 'Close' }).first().click();
  await page.getByRole('radio', { name: 'Source' }).click();
  await expect.poll(() => app.text()).toContain('first');
  await page.keyboard.type('<!-- changed -->');
  await expect.poll(() => app.text()).toContain('changed');
  await waitForSaved(page);
  await page.getByRole('radio', { name: 'Page' }).click();
  await markAsMine(page);

  await app.menu('File', 'Version History');
  await rows(page).filter({ hasText: 'First' }).getByRole('button', { name: 'Open as New Document' }).click();
  await expect(history(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Mark as Mine…' })).toBeVisible({ timeout: 15_000 });
  await expect(frameOf(page).locator('#out')).toHaveText('refused');
});

test('an older version marked as mine before it has reached the account is the person’s own there too', async ({ browser }) => {
  const { page, app } = await newPerson(browser, 'owner');
  await page.goto('/?doc=welcome');
  await uploadDoc(page, 'Goals.md', Buffer.from('# Goals\n'));
  await importFile(app, text('Soup.html', PAGE('first')));
  await waitForCloudDoc(page, (docs) => docs.find((d) => d.name.startsWith('Soup') && (d as { byOther?: boolean }).byOther));
  await app.menu('File', 'Version History');
  await history(page).getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history(page).getByRole('button', { name: 'Save Version' }).click();
  const here = rows(page).filter({ hasText: 'First' }).filter({ hasText: 'On this device' });
  await expect(here).toBeVisible();
  // Its upload waits until it is marked.
  let marked = () => {};
  const wait = new Promise<void>((resolve) => (marked = resolve));
  await page.route(/\/api\/documents(\/batch)?(\?|$)/, async (route) => {
    if (route.request().method() === 'POST') await wait;
    await route.fallback();
  });
  await here.getByRole('button', { name: 'Open as New Document' }).click();
  await expect(page).toHaveTitle(/^Soup \(/, { timeout: 15_000 });
  await expect(frameOf(page).locator('#out')).toHaveText('refused');
  await markAsMine(page);
  await page.waitForTimeout(3000);
  marked();
  await expect.poll(async () => ((await cloudDocs(page)) as { name: string; mine?: boolean }[]).find((d) => d.name.startsWith('Soup ('))?.mine, { timeout: 20_000 }).toBe(true);
});

for (const kind of ['a plain', 'an encrypted'] as const)
  test(`the account’s version of a page opened from the computer (${kind} one) is not the person’s own, even if the account was never told`, async ({ browser }) => {
    const { page, app } = await newPerson(browser, 'owner');
    await page.goto('/?doc=welcome');
    await uploadDoc(page, 'Goals.md', Buffer.from('# Goals\n'));
    await page.route('**/api/documents/*/outside', (route) => route.abort());
    await importFile(app, text('Soup.html', PAGE('first')));
    await expect(frameOf(page).locator('#out')).toHaveText('refused');
    await waitForCloudDoc(page, (docs) => docs.find((d) => d.name.startsWith('Soup')));
    if (kind === 'an encrypted') {
      await encryptOpenDocument(page, app);
      await expect.poll(async () => (await cloudDocs(page)).filter((d) => (d as { encrypted?: boolean }).encrypted).length, { timeout: 20_000 }).toBe(1);
    }
    await app.menu('File', 'Version History');
    await history(page).getByRole('textbox', { name: 'Name this version' }).fill('First');
    await history(page).getByRole('button', { name: 'Save Version' }).click();
    await rows(page).filter({ hasText: 'First' }).filter({ hasText: 'In your account' }).getByRole('button', { name: 'Open as New Document' }).click();
    await expect(history(page)).toBeHidden();
    await expect(page).toHaveTitle(/^Soup \(/, { timeout: 15_000 });
    await expect(frameOf(page).locator('#text')).toHaveText('first', { timeout: 15_000 });
    await expect(frameOf(page).locator('#out')).toHaveText('refused');
    // Marked at once, the account learns it when it can, so the page stays theirs once it is changed.
    await page.unroute('**/api/documents/*/outside');
    await markAsMine(page);
    await expect.poll(async () => ((await cloudDocs(page)) as { mine?: boolean }[]).filter((d) => d.mine).length, { timeout: 20_000 }).toBe(1);
  });

/** A silent sound of `seconds`. */
function wav(seconds: number): Buffer {
  const data = Buffer.alloc(8000 * seconds, 128);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24);
  head.writeUInt32LE(8000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** A workbook with `words` in its first cell. */
const xlsx = (words: string): Buffer =>
  buildZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${words}</t></is></c></row></sheetData></worksheet>` },
  ]);

const KINDS: [name: string, before: Buffer, after: Buffer][] = [
  ['Seeds.xlsx', xlsx('before'), xlsx('after')],
  ['Letter.docx', buildDocx(['before']), buildDocx(['after'])],
  ['Seeds.csv', Buffer.from('Seed,Month\nbefore,May\n'), Buffer.from('Seed,Month\nafter,May\n')],
  ['Picture.png', buildPng(40, 30), buildPng(60, 20, [20, 90, 200])],
  ['Drawing.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="20"><rect width="60" height="20" fill="blue"/></svg>')],
  ['Form.pdf', makePdf({ pages: [[{ text: 'before', x: 40, y: 240 }]] }), makePdf({ pages: [[{ text: 'after', x: 40, y: 240 }]] })],
  ['Sound.wav', wav(1), wav(2)],
];
for (const [name, before, after] of KINDS)
  test(`a file replaced in the account opens as it was from Version History: ${name}`, async ({ browser }) => {
    const { page, app } = await newPerson(browser, 'versions');
    await page.goto('/?doc=welcome');
    const doc = await uploadDoc(page, name, before);
    const put = await page.request.put(`/api/documents/${doc.id}`, { data: after, headers: { 'content-type': 'application/octet-stream', origin: CLIENT_ORIGIN } });
    expect(put.ok()).toBe(true);
    await openCloud(page, doc.id);
    await app.menu('File', 'Version History');
    await rows(page).filter({ hasText: 'In your account' }).first().getByRole('button', { name: 'Open as New Document' }).click();
    await expect(history(page)).toBeHidden();
    const stem = name.slice(0, name.lastIndexOf('.'));
    const made = async () => (await cloudDocs(page)).find((d) => d.name.startsWith(`${stem} (`));
    await expect.poll(made, { timeout: 30_000 }).toBeTruthy();
    await expect(page).toHaveTitle(new RegExp(`^${stem} \\(`), { timeout: 15_000 });
    const bytes = async (id: string) => Buffer.from(await (await page.request.get(`/api/documents/${id}`)).body());
    expect((await bytes((await made())!.id)).equals(before)).toBe(true);
    expect((await bytes(doc.id)).equals(after)).toBe(true);
  });
