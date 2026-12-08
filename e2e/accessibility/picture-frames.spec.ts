// The Frames panel for a keyboard and a screen reader: a horizontal list box of named frames, named buttons, and its menu from
// the keyboard.

import { expect, test } from '../fixtures';
import { openGif, spinner } from '../layout/gifHelpers';

test('the Frames panel is a named list box of frames, with named controls and a menu from the keyboard', async ({ app }) => {
  await openGif(app, spinner(8));
  // An animated GIF opens with its Frames pane; picking the first frame holds it there.
  const strip = app.page.getByRole('listbox', { name: 'Frames' });
  await strip.getByRole('option', { name: 'Frame 1 of 3, 80 ms' }).click();
  await expect(strip).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(strip.getByRole('option', { name: 'Frame 1 of 3, 80 ms' })).toHaveAttribute('aria-selected', 'true');
  for (const name of ['Play', 'Duplicate Frame', 'Delete Frame']) await expect(app.page.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(app.page.getByRole('checkbox', { name: 'All frames' })).not.toBeChecked();
  // Arrows pick; the list says which option is picked.
  await strip.focus();
  await app.press('ArrowRight');
  const second = strip.getByRole('option', { name: 'Frame 2 of 3, 80 ms' });
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(strip).toHaveAttribute('aria-activedescendant', (await second.getAttribute('id'))!);
  // Shift+F10 opens its menu; Escape gives the keys back to the list.
  await app.press('Shift+F10');
  const menu = app.page.getByRole('menu', { name: 'Frames' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Duplicate Frame', 'Frame Timing…', 'Move Frame Earlier', 'Move Frame Later', 'Delete Frame']);
  await app.press('Escape');
  await expect(strip).toBeFocused();
});
