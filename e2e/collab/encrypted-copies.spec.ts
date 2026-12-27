// What is made from an encrypted document is encrypted too (docs/encrypted-folders.md): a PDF copy, a conversion that makes a new document, an
// audio file saved as another, and what is put in a note as a file of its own. None may reach the account readable.

import type { Page } from '@playwright/test';
import { buildEpub, buildPng, dropFile, importFile, text, type Upload } from '../files/helpers';
import { App, expect, test } from '../fixtures';
import { waitForMedia, wav } from '../media/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';
import { cloudDocs, encryptOpenDocument, newPerson, saveNewKey, signInAs, unlockWith } from './helpers';

const saved = (page: Page) => expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });

/** Everything in the account, once there are `count`: how each name and file starts, sealed or not, and that nothing shows a sealed name. */
async function expectSealed(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 45_000 }).toBeGreaterThanOrEqual(count);
  await saved(page);
  await page.waitForTimeout(2000); // anything else on its way
  const docs = (await (await page.request.get('/api/documents')).json()) as { id: string; name: string; folderId: string | null }[];
  const starts = await Promise.all(
    docs.map(async (d) => {
      const file = await (await page.request.get(`/api/documents/${d.id}`)).body();
      return { name: d.name.startsWith('gde1.') ? 'sealed' : d.name, file: file.subarray(0, 4).toString('latin1') };
    }),
  );
  expect(starts).toEqual(Array.from({ length: count }, () => ({ name: 'sealed', file: 'GDE1' })));
  expect(new Set(docs.map((d) => d.folderId ?? null)).size).toBe(1); // beside what it was made from
  await expect(page.locator('body')).not.toContainText('gde1.');
}

/** The open document, in the account, then encrypted by itself. */
async function encrypted(page: Page, app: App): Promise<string> {
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await saved(page);
  const key = await encryptOpenDocument(page, app);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await app.ready();
  await saved(page);
  return key;
}

async function typed(page: Page, app: App): Promise<void> {
  await app.blank();
  await app.type('kept private');
  await encrypted(page, app);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('kept private');
}

async function imported(page: Page, app: App, file: Upload): Promise<string> {
  await app.goto('?doc=welcome');
  await importFile(app, file);
  return encrypted(page, app);
}

/** A picture dropped on the page of the open note, and put in it. */
async function dropPicture(page: Page): Promise<void> {
  await dropFile(page, { name: 'shot.png', mimeType: 'image/png', buffer: buildPng(40, 30) });
  await page.getByText('Insert in the document').click();
}

test('the live PDF copy of an encrypted document is encrypted, and stays so when it is written again', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-pdf');
  await typed(page, app);
  await app.menu('File', 'Live PDF Copy');
  await expectSealed(page, 2);
  await app.menu('File', 'Live PDF Copy');
  await expectSealed(page, 2);
  await context.close();
});

test('the document made from an encrypted book is encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-epub');
  await imported(page, app, buildEpub());
  await app.menu('File', 'Convert To', 'Word Document (.docx)');
  await expectSealed(page, 2);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('Chapter 1');
  await context.close();
});

for (const [kind, label] of [
  ['picture', 'PNG Image (.png)'],
  ['drawing', 'SVG Drawing (.svg)'],
] as const)
  test(`the ${kind} made from an encrypted document is encrypted`, async ({ browser }) => {
    const { page, app, context } = await newPerson(browser, `copy-${kind}`);
    await typed(page, app);
    await app.menu('File', 'Convert To', label);
    await expectSealed(page, 2);
    await context.close();
  });

test('the FLAC an encrypted recording is saved as is encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-flac');
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    const audio = new AudioContext();
    const out = audio.createMediaStreamDestination();
    const tone = audio.createOscillator();
    tone.connect(out);
    tone.start();
    const recorder = new MediaRecorder(out.stream, { mimeType: 'audio/webm;codecs=opus' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.stop();
    await stopped;
    const dt = new DataTransfer();
    dt.items.add(new File(chunks, 'voice.opus', { type: 'audio/ogg' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: 400, clientY: 400, bubbles: true, cancelable: true }));
  });
  await encrypted(page, app);
  await waitForMedia(app, 'voice.opus');
  await app.menu('Audio', 'Edit Audio');
  const wave = page.getByRole('slider', { name: 'Waveform' });
  await expect(wave).toBeFocused();
  const box = (await wave.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await waitForMedia(app, 'voice.flac');
  await expectSealed(page, 2);
  await context.close();
});

test('the captions kept beside an encrypted sound are encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-labels');
  await imported(page, app, wav('talk.wav', 6));
  await waitForMedia(app, 'talk.wav');
  await app.menu('Audio', 'Edit Audio');
  await expect(page.getByRole('slider', { name: 'Waveform' })).toBeFocused();
  await page.keyboard.press('l');
  const label = page.getByRole('dialog', { name: 'Label' });
  await label.getByLabel('Text').fill('kept private');
  await label.getByRole('button', { name: 'OK' }).click();
  await expectSealed(page, 2);
  await context.close();
});

test('a drawing put in an encrypted note is encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-note-drawing');
  await imported(page, app, text('Plans.md', '# Plans\n\nkept private\n'));
  await app.menu('Insert', 'Drawing');
  await expectSealed(page, 2);
  await context.close();
});

test('a picture put in an encrypted note is encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-note-picture');
  await imported(page, app, text('Plans.md', '# Plans\n\nkept private\n'));
  await dropPicture(page);
  await expectSealed(page, 2);
  await context.close();
});

test('a picture and a drawing put in a note in an encrypted folder go in that folder, encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-note-folder');
  await app.goto('?doc=welcome');
  await importFile(app, text('Plans.md', '# Plans\n\nkept private\n'));
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await saved(page);
  const headers = { origin: CLIENT_ORIGIN };
  const folder = { id: crypto.randomUUID() as string, name: 'Taxes', parentId: null, createdAt: Date.now(), updatedAt: Date.now() };
  expect((await page.request.put('/api/folders', { headers, data: { folders: [folder] } })).ok()).toBe(true);
  expect((await page.request.patch(`/api/documents/${(await cloudDocs(page))[0]!.id}`, { headers, data: { folderId: folder.id } })).ok()).toBe(true);
  await page.reload();
  await app.ready();
  await page.locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('kept private');
  await saved(page);
  await dropPicture(page);
  await expectSealed(page, 2);
  await app.menu('Insert', 'Drawing');
  await expectSealed(page, 3);
  await context.close();
});

test('a picture made from an encrypted document and turned before it is first saved is encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-turned');
  await typed(page, app);
  await app.menu('File', 'Convert To', 'PNG Image (.png)');
  // The moment it shows: its first save is a second later.
  await page.waitForFunction(() => document.title.startsWith('Document1.png'), undefined, { polling: 20, timeout: 20_000 });
  await app.toolbarButton('Rotate Right').click();
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 45_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(5000); // both saves, and their uploads
  await saved(page);
  expect((await cloudDocs(page)).map((d) => d.name).filter((name) => !name.startsWith('gde1.'))).toEqual([]);
  await context.close();
});

test('a live PDF copy made before its document was encrypted never gets what is written after; a new, encrypted one does', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'copy-pdf-before');
  await app.blank();
  await app.type('for everyone');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await saved(page);
  await app.menu('File', 'Live PDF Copy');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await saved(page);
  const readable = async () => {
    const doc = (await cloudDocs(page)).find((d) => d.name === 'Document1.pdf')!;
    return (await (await page.request.get(`/api/documents/${doc.id}`)).body()).toString('base64');
  };
  const before = await readable();
  await encryptOpenDocument(page, app);
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(1);
  await app.ready();
  await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('for everyone');
  await app.type('kept private ');
  await saved(page);
  await app.menu('File', 'Live PDF Copy');
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(2);
  // Leaving the document brings its copies up to date: only the encrypted one.
  await app.type('and this ');
  await app.goto('?doc=welcome');
  await page.waitForTimeout(6000);
  expect((await readable()) === before).toBe(true);
  expect((await cloudDocs(page)).length).toBe(3);
  await context.close();
});

test('labels added on another device to an encrypted sound’s captions reach the account encrypted, with the ones that were there', async ({ browser }) => {
  const { page, app, context, email } = await newPerson(browser, 'copy-labels-elsewhere');
  const key = await imported(page, app, wav('talk.wav', 6));
  const [sound] = await cloudDocs(page);
  const label = async (on: Page, words: string): Promise<void> => {
    await on.keyboard.press('l');
    const dialog = on.getByRole('dialog', { name: 'Label' });
    await dialog.getByLabel('Text').fill(words);
    await dialog.getByRole('button', { name: 'OK' }).click();
  };
  await waitForMedia(app, 'talk.wav');
  await app.menu('Audio', 'Edit Audio');
  await expect(page.getByRole('slider', { name: 'Waveform' })).toBeFocused();
  await label(page, 'kept private');
  await expectSealed(page, 2);
  const captions = async () => (await cloudDocs(page)).find((d) => d.id !== sound!.id)!;
  const first = await captions();
  await page.goto('about:blank');

  const other = await browser.newContext();
  await signInAs(other, email);
  const second = await other.newPage();
  const b = new App(second);
  await second.goto(`?doc=cloud:${sound!.id}`);
  await unlockWith(second, key);
  await waitForMedia(b, 'talk.wav');
  await b.menu('Audio', 'Edit Audio');
  await expect(second.getByRole('slider', { name: 'Waveform' })).toBeFocused();
  await second.keyboard.press('End');
  await label(second, 'also private');
  await expect.poll(async () => (await captions()).updatedAt, { timeout: 30_000 }).toBeGreaterThan(first.updatedAt);
  await expectSealed(second, 2);
  // Both are in the captions, as the second device reads them back.
  await second.goto(`?doc=cloud:${first.id}`);
  await unlockWith(second, key);
  await expect.poll(() => b.text().catch(() => ''), { timeout: 30_000 }).toContain('also private');
  expect(await b.text()).toContain('kept private');
  await other.close();
  await context.close();
});
