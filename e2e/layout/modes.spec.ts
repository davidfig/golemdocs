import type { Page } from '@playwright/test';
import { expect, MOD, test } from '../fixtures';
import { isChecked, menuRow, openMenu, stored } from '../shell/helpers';

/** Where the caret is on the canvas, from its top-left (CSS pixels), and the canvas's size. */
const caretOnCanvas = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { camera: { x: number; y: number; zoom: number }; pages: { id: number; x: number; y: number }[] };
    const c = window.golem.selection().caret!;
    const p = w.pages.find((x) => x.id === c.page)!;
    const scale = w.camera.zoom * (96 / 72);
    const canvas = document.getElementById('canvas')!;
    return { x: (p.x + c.x - w.camera.x) * scale, y: (p.y + c.y + c.height / 2 - w.camera.y) * scale, width: canvas.clientWidth, height: canvas.clientHeight };
  });

const viewMode = (page: Page) => page.evaluate(() => window.golem.state().viewMode);
const flowChoice = (page: Page, key: 'lineLength' | 'focus' | 'typewriter' | 'typewriterCaret') =>
  page.evaluate((k) => window.golem.commands.list().find((c) => c.id === `view.${k === 'focus' ? 'focusMode' : k}`)?.checked, key);

test.describe('Modes', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
  });

  test('the Writing key turns on Flow, medium lines, focus and typewriter scrolling, and pressing it again puts the view back', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.print');
    await app.run('view.footer');
    await app.idle();
    const savedFlow = await stored(page, 'word.flow');
    const savedViews = await stored(page, 'word.viewModes');
    await app.press(`${MOD}+Alt+W`);
    await app.idle();
    expect(await viewMode(page)).toBe('flow');
    expect(await flowChoice(page, 'focus')).toBe(true);
    expect(await flowChoice(page, 'typewriter')).toBe(true);
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Medium Lines')).toBe(true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // The status bar names the mode, and nothing saved has changed.
    const chip = page.locator('.wm-footer-mode');
    await expect(chip).toHaveText('Writing');
    await expect(chip).toHaveAccessibleName('Mode: Writing');
    expect(await stored(page, 'word.flow')).toBe(savedFlow);
    expect(await stored(page, 'word.viewModes')).toBe(savedViews);
    // A narrower line while writing stays with Writing.
    await app.run('view.lineLength.narrow');
    await app.press(`${MOD}+Alt+W`);
    await app.idle();
    expect(await viewMode(page)).toBe('print');
    expect(await flowChoice(page, 'focus')).toBe(false);
    await expect(chip).toHaveText('No Mode');
    expect(await stored(page, 'word.flow')).toBe(savedFlow);
    // The status bar's mode lists the modes: None leaves Writing too, and Writing remembered its line.
    await app.press(`${MOD}+Alt+W`);
    await app.idle();
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Narrow Lines')).toBe(true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await chip.click();
    const list = page.getByRole('listbox', { name: 'Modes' });
    await expect(list.getByRole('option')).toHaveText(['Writing', 'None', 'New Mode from Current View…', 'Edit Modes…']);
    await expect(list.getByRole('option', { name: 'Writing' })).toHaveAttribute('aria-selected', 'true');
    await list.getByRole('option', { name: 'None' }).click();
    await app.idle();
    expect(await viewMode(page)).toBe('print');
    await expect(chip).toHaveText('No Mode');
    // And picking a mode there turns it on; picking it again keeps it on.
    await chip.click();
    await list.getByRole('option', { name: 'Writing' }).click();
    await app.idle();
    expect(await viewMode(page)).toBe('flow');
    await chip.click();
    await list.getByRole('option', { name: 'Writing' }).click();
    await app.idle();
    expect(await viewMode(page)).toBe('flow');
    // The keyboard opens the list and picks from it as well.
    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(list).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
  });

  test('View › Modes › New Mode from Current View makes a mode that comes on, and Edit Modes deletes it', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.idle();
    await openMenu(app, 'View');
    await menuRow(page, 'Modes').hover();
    await menuRow(page, 'New Mode from Current View…').click();
    const form = page.getByRole('dialog', { name: 'New Mode' });
    await form.getByLabel('Name').fill('Reading');
    await form.getByRole('button', { name: 'Create' }).click();
    await expect(form).toBeHidden();
    await openMenu(app, 'View');
    await menuRow(page, 'Modes').hover();
    expect(await isChecked(page, 'Reading')).toBe(true);
    await menuRow(page, 'Edit Modes…').click();
    const dialog = page.getByRole('dialog', { name: 'Modes' });
    await expect(dialog.getByRole('listbox', { name: 'Modes' })).toBeFocused();
    await expect(dialog.getByRole('checkbox', { name: 'View: Flow' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete' }).last().click();
    await expect(dialog.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(JSON.parse((await stored(page, 'golem.modes'))!).map((m: { id: string }) => m.id)).toEqual(['writing']);
  });

  test('a mode made in Page Grid leaves the view out, so it never forces a layout on other documents', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.grid');
    await app.idle();
    expect(await viewMode(page)).toBe('grid');
    await app.run('view.modes.new');
    const form = page.getByRole('dialog', { name: 'New Mode' });
    await form.getByLabel('Name').fill('Overview');
    await form.getByRole('button', { name: 'Create' }).click();
    await expect(form).toBeHidden();
    const made = (JSON.parse((await stored(page, 'golem.modes'))!) as { name?: string; values: Record<string, unknown> }[]).find((m) => m.name === 'Overview')!;
    expect(made.values.view).toBeUndefined();
    expect(made.values.lineLength).toBeDefined();
  });

  test('Keep the Caret Still: typewriter scrolling holds the caret at the middle across as well as down', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.run('view.lineLength.medium');
    await app.run('view.typewriterAt.middle');
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    await menuRow(page, 'Keep the Caret Still').click();
    expect(await flowChoice(page, 'typewriter')).toBe(true);
    const paragraph = (await app.outline())!.findIndex((n) => n.kind === 'paragraph' && n.text.length > 120);
    for (const offset of [5, 60]) {
      await page.evaluate(([p, o]) => window.golem.doc.select(p!, o), [paragraph, offset]);
      await app.idle();
      const at = await caretOnCanvas(page);
      expect(Math.abs(at.x - at.width / 2)).toBeLessThan(2);
      expect(Math.abs(at.y - at.height / 2)).toBeLessThan(20);
    }
  });
});
