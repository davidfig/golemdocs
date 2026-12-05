import { test, expect, type App } from '../fixtures';
import { clipboardText, typeAndSelect } from './helpers';
import { confirmPlainText } from '../files/helpers';

// Every kind of file has a right-click menu, and it starts with the Edit menu's clipboard commands, run as the menu bar runs them.

const popup = (app: App, name = 'Edit') => app.page.getByRole('menu', { name }).first();
const rows = (app: App, name = 'Edit') => popup(app, name).getByRole('menuitem');

/** Turns the open document into another kind of file (File › Convert To) and waits for it to open. */
async function convert(app: App, to: string, kind: string): Promise<void> {
  await app.page.evaluate((id) => void window.golem.commands.run(id), `file.convertTo.${to}`);
  // Plain text keeps only the words, so the app asks first.
  if (to === 'txt') await confirmPlainText(app.page);
  await expect.poll(() => app.page.evaluate(() => window.golem.state().kind), { timeout: 20_000 }).toBe(kind);
  await app.idle();
}

/** A right click in the middle of the document's area. */
async function rightClickMiddle(app: App): Promise<void> {
  const box = (await app.canvas.boundingBox())!;
  await app.page.mouse.click(box.x + box.width / 3, box.y + box.height / 3, { button: 'right' });
}

test.describe('right-click menu in every kind of file', () => {
  test('a document: Cut, Copy, Paste and Select All, and Copy puts the selection on the clipboard', async ({ app, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await app.blank();
    await typeAndSelect(app, 'copy me');
    await rightClickMiddle(app);
    await expect(rows(app)).toContainText(['Cut', 'Copy', 'Paste', 'Select All']);
    await popup(app).getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await expect.poll(() => clipboardText(app.page)).toBe('copy me');
    await expect.poll(() => app.text()).toBe('copy me');
  });

  test('a document: Font, Paragraph and the lists, then a link and a comment, as in Word; no synonyms for more than a word', async ({ app }) => {
    await app.blank();
    await typeAndSelect(app, 'one two three');
    await rightClickMiddle(app);
    await expect(rows(app)).toContainText(['Cut', 'Copy', 'Paste', 'Select All', 'Font…', 'Paragraph…', 'Bullets', 'Numbering', 'Hyperlink…', 'Comment']);
    await expect(popup(app).getByRole('menuitem', { name: 'Synonyms', exact: true })).toHaveCount(0);
    await popup(app).getByRole('menuitem', { name: 'Font…', exact: true }).click();
    await expect(app.page.getByRole('dialog', { name: 'Font', exact: true })).toBeVisible();
  });

  test('a plain text file: the clipboard menu, and Select All from it lets Copy run', async ({ app }) => {
    await app.goto('?doc=welcome');
    await convert(app, 'txt', 'largetext');
    await rightClickMiddle(app);
    await expect(rows(app).locator('.label')).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await expect(popup(app).getByRole('menuitem', { name: 'Copy', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await popup(app).getByRole('menuitem', { name: 'Select All', exact: true }).click();
    await expect(app.page.getByRole('menu')).toHaveCount(0);
    await rightClickMiddle(app);
    await expect(popup(app).getByRole('menuitem', { name: 'Copy', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('a plain text file: Shift+F10 opens it with the keyboard in it, and Escape gives the keyboard back', async ({ app }) => {
    await app.goto('?doc=welcome');
    await convert(app, 'txt', 'largetext');
    await app.focus();
    await app.press('Shift+F10');
    await expect(popup(app).getByRole('menuitem', { name: 'Paste', exact: true })).toBeFocused();
    await app.press('Escape');
    await expect(app.page.getByRole('menu')).toHaveCount(0);
    await expect(app.page.locator('.wm-large-input')).toBeFocused();
  });

  test('a drawing: the Drawing menu’s commands for the picked shapes', async ({ app }) => {
    await app.goto('?doc=welcome');
    await convert(app, 'svg', 'svg');
    // The drawing's editor may still be starting: Select All again until the shapes are picked.
    await expect(async () => {
      await app.page.evaluate(() => window.golem.commands.run('edit.selectAll'));
      await expect.poll(() => app.page.evaluate(() => window.golem.commands.list().find((c) => c.id === 'vector.duplicate')?.enabled), { timeout: 2000 }).toBe(true);
    }).toPass({ timeout: 20_000 });
    await rightClickMiddle(app);
    const menu = popup(app, 'Drawing');
    for (const name of ['Select All', 'Group', 'Duplicate', 'Delete', 'Bring to Front', 'Send to Back']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Duplicate', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
    await app.press('Escape');
    await expect(app.page.getByRole('menu')).toHaveCount(0);
  });

  test('a drawing: a right click on a shape picks it, so its commands apply', async ({ app }) => {
    await app.goto('?doc=welcome');
    await convert(app, 'svg', 'svg');
    const duplicate = popup(app, 'Drawing').getByRole('menuitem', { name: 'Duplicate', exact: true });
    const picked = () => app.page.evaluate(() => window.golem.commands.list().find((c) => c.id === 'vector.duplicate')?.enabled);
    expect(await picked()).toBe(false);
    // The converted page is mostly text boxes: down its middle, the first point on one.
    const box = (await app.canvas.boundingBox())!;
    let found = false;
    for (let i = 1; i < 10 && !found; i++) {
      await app.page.mouse.click(box.x + box.width / 2, box.y + (box.height * i) / 10, { button: 'right' });
      await expect(duplicate).toBeVisible();
      found = (await duplicate.getAttribute('aria-disabled')) !== 'true';
      await app.press('Escape');
    }
    expect(found).toBe(true);
    expect(await picked()).toBe(true);
  });

  test('a PDF: Copy and Select All', async ({ app }) => {
    await app.goto('?doc=welcome');
    await convert(app, 'pdf', 'pdf');
    await rightClickMiddle(app);
    await expect(rows(app).locator('.label')).toHaveText(['Copy', 'Select All']);
  });
});
