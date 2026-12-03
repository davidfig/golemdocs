import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '../fixtures';
import { movePaletteAside, settle } from './helpers';

/** A PDF encrypted with AES-128 whose user password is "user" (from @golemdocs/pdf's own tests). */
const LOCKED = readFileSync(fileURLToPath(new URL('../../pdf/test/fixtures/aes-128.pdf', import.meta.url)));

async function importLocked(app: Parameters<Parameters<typeof test>[2]>[0]['app']): Promise<void> {
  await app.goto('?doc=welcome');
  const chooser = app.page.waitForEvent('filechooser');
  await app.menu('File', 'Import…');
  await (await chooser).setFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: LOCKED });
}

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
    // The text can be read now (it was decrypted), and the copy kept is the decrypted one: it downloads without encryption.
    await expect.poll(() => app.page.evaluate(() => (window as unknown as { golem: { doc: { text(): Promise<string> } } }).golem.doc.text())).toMatch(/\S/);
    const file = await app.download(() => app.menu('File', 'Download'));
    expect(file.bytes.includes(Buffer.from('/Encrypt'))).toBe(false);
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
