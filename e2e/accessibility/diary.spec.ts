// The diary's dialog (ui/diaryDialog.ts) from the keyboard alone: its fields are named and described, a mistake is said and has the
// keyboard, and Escape gives the keyboard back to the document.

import { expect, test } from '../fixtures';

test('the diary’s dialog is named, described and worked from the keyboard', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.focus();
  await app.press(process.platform === 'darwin' ? 'Control+Meta+J' : 'Alt+Shift+J');
  const dialog = page.getByRole('dialog', { name: 'Diary' });
  const folder = dialog.getByRole('textbox', { name: 'Folder' });
  const file = dialog.getByRole('textbox', { name: 'File name' });
  await expect(folder).toBeFocused();
  for (const field of [folder, file]) await expect(field).toHaveAccessibleDescription(/YYYY, MM and DD stand for/);
  await app.press('Tab');
  await expect(file).toBeFocused();
  await folder.fill('');
  await file.focus();
  await app.press('Enter');
  await expect(dialog.getByRole('alert')).not.toBeEmpty();
  await expect(folder).toBeFocused();
  await app.press('Escape');
  await expect(dialog).toHaveCount(0);
  await app.type('Back here');
  await expect.poll(() => app.text()).toContain('Back here');
});
