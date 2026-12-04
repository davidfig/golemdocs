import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PasswordError, PdfDocument, readAnnotations } from '../../pdf/src/index.ts';
import { expect, test } from '../fixtures';
import { movePaletteAside, settle } from './helpers';

/** A PDF encrypted with AES-128 whose user password is "user" (from @golemdocs/pdf's own tests). */
const LOCKED = readFileSync(fileURLToPath(new URL('../../pdf/test/fixtures/aes-128.pdf', import.meta.url)));

type App = Parameters<Parameters<typeof test>[2]>[0]['app'];

async function importLocked(app: App, buffer: Buffer = LOCKED, name = 'locked.pdf'): Promise<void> {
  await app.goto('?doc=welcome');
  const chooser = app.page.waitForEvent('filechooser');
  await app.menu('File', 'Import…');
  await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer });
}

/** Gives the password dialog the right password, and waits for the pages. */
async function unlock(app: App, name = 'locked.pdf'): Promise<void> {
  const dialog = app.page.getByRole('dialog', { name: 'Password Required' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(name);
  await dialog.getByLabel('Password').fill('user');
  await dialog.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(dialog).toBeHidden();
  await app.page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true && (window as unknown as { pages: unknown[] }).pages.length > 0, null, { timeout: 30_000 });
  await expect(app.page.locator('.wm-forms-palette')).toBeVisible();
  await movePaletteAside(app.page);
  await settle(app.page);
}

const highlights = (bytes: Buffer) => readAnnotations(PdfDocument.load(new Uint8Array(bytes), { password: 'user' })).filter((a) => a.kind === 'highlight');

test.describe('a PDF locked with a password', () => {
  test('asks for the password, asks again after a wrong one, then opens the pages', async ({ app }) => {
    await importLocked(app);
    const dialog = app.page.getByRole('dialog', { name: 'Password Required' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('locked.pdf');
    const field = dialog.getByLabel('Password');
    await expect(field).toBeFocused();
    await field.fill('wrong');
    await field.press('Enter');
    await expect(dialog.getByRole('alert')).toHaveText('That password is not right. Try again.');
    await expect(dialog).toBeVisible();
    await field.fill('user');
    await dialog.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(dialog).toBeHidden();
    await app.page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true && (window as unknown as { pages: unknown[] }).pages.length > 0, null, { timeout: 30_000 });
    await expect(app.page.locator('.wm-forms-palette')).toBeVisible();
    await movePaletteAside(app.page);
    await settle(app.page);
    // The text can be read now (it was decrypted), but the file stays locked: unchanged, it downloads as it came.
    await expect.poll(() => app.page.evaluate(() => (window as unknown as { golem: { doc: { text(): Promise<string> } } }).golem.doc.text())).toMatch(/\S/);
    const file = await app.download(() => app.menu('File', 'Download'));
    expect(file.bytes.equals(LOCKED)).toBe(true);
  });

  test('marked up and downloaded, it is still locked with its password, and opens again with it', async ({ app }) => {
    await importLocked(app);
    await unlock(app);
    await app.page.keyboard.press('ControlOrMeta+a');
    await expect.poll(() => app.selectedText()).toMatch(/quick brown fox/);
    await app.page.getByRole('button', { name: 'Highlight', exact: true }).click();
    // The highlight reaches the worker a moment after the click.
    const download = async () => (await app.download(() => app.menu('File', 'Download'))).bytes;
    await expect.poll(async () => highlights(await download()).length, { timeout: 15_000 }).toBe(1);
    const bytes = await download();
    expect(() => PdfDocument.load(new Uint8Array(bytes)), 'no password').toThrow(PasswordError);
    expect(() => PdfDocument.load(new Uint8Array(bytes), { password: 'wrong' }), 'a wrong password').toThrow(PasswordError);
    expect(PdfDocument.load(new Uint8Array(bytes), { password: 'owner' }).security?.isOwner, 'the owner password').toBe(true);
    // Opened again here, it asks for the same password and shows the highlight.
    await importLocked(app, bytes, 'marked.pdf');
    await unlock(app, 'marked.pdf');
    expect(highlights(await download())).toHaveLength(1);
  });

  test('the copy kept with its markup asks for the password again when the page is reloaded', async ({ app }) => {
    await importLocked(app);
    await unlock(app);
    await app.page.keyboard.press('ControlOrMeta+a');
    await expect.poll(() => app.selectedText()).toMatch(/quick brown fox/);
    await app.page.getByRole('button', { name: 'Highlight', exact: true }).click();
    const download = async () => (await app.download(() => app.menu('File', 'Download'))).bytes;
    await expect.poll(async () => highlights(await download()).length, { timeout: 15_000 }).toBe(1);
    await app.page.waitForTimeout(2500); // the autosave, a second after the edit
    await app.page.reload();
    // The kept copy (a .wdoc whose original is the locked PDF) needs the password too, and has the highlight.
    await unlock(app);
    expect(highlights(await download())).toHaveLength(1);
  });

  test('converted to Word, it no longer holds the locked PDF: reloaded, it opens with no password prompt', async ({ app }) => {
    await importLocked(app);
    await unlock(app);
    await app.menu('File', 'Convert To', 'Word Document');
    await expect(app.page.getByRole('button', { name: 'Document format', exact: true })).toHaveAccessibleDescription('Word Document');
    await expect.poll(() => app.text()).toContain('quick brown fox');
    await app.page.reload();
    await app.page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true && (window as unknown as { pages: unknown[] }).pages.length > 0, null, { timeout: 30_000 });
    await expect(app.page.getByRole('button', { name: 'Document format', exact: true })).toHaveAccessibleDescription('Word Document');
    await expect.poll(() => app.text()).toContain('quick brown fox');
    await expect(app.page.getByRole('dialog', { name: 'Password Required' })).toHaveCount(0);
  });

  test('Cancel opens nothing and says why', async ({ app }) => {
    await importLocked(app);
    const dialog = app.page.getByRole('dialog', { name: 'Password Required' });
    await expect(dialog).toBeVisible();
    await app.page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    const state = () => app.page.evaluate(() => (window as unknown as { golem: { state(): { status: string; document: string } } }).golem.state());
    await expect.poll(async () => (await state()).status).toContain('needs its password');
    expect((await state()).document).not.toContain('locked');
  });
});
