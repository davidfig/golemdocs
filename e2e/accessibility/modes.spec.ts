import { expect, MOD, test } from '../fixtures';

test('a mode says when it comes on and goes off, and Edit Modes is reached and left by keyboard', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const said = page.locator('.wm-sr-only[aria-live]');
  await app.press(`${MOD}+Alt+W`);
  await expect(said.filter({ hasText: 'Writing mode on' })).toHaveCount(1);
  await app.press(`${MOD}+Alt+W`);
  await expect(said.filter({ hasText: 'Writing mode off' })).toHaveCount(1);
  await app.run('view.modes.edit');
  const dialog = page.getByRole('dialog', { name: 'Modes' });
  const list = dialog.getByRole('listbox', { name: 'Modes' });
  await expect(list).toBeFocused();
  await expect(list.getByRole('option', { name: 'Writing' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'New…' })).toBeFocused();
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Writing');
  await expect(dialog.getByRole('group', { name: 'What it changes' }).getByRole('checkbox')).toHaveCount(11);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
