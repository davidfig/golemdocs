import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { PHONE, choose } from './helpers';

const title = (page: Page) => page.getByLabel('Document name');

test.describe('Document name', () => {
  test('shows in the menu bar and is renamed by clicking it', async ({ app, page }) => {
    await app.blank();
    await expect(title(page)).toBeVisible();
    await title(page).click();
    await title(page).fill('Quarterly report');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveValue('Quarterly report');
    await expect(app.editor).toBeFocused();
    await expect(page).toHaveTitle(/^Quarterly report/);
  });

  test('a text file or HTML page keeps its extension when renamed, unless a new one is typed', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    const rename = async (typed: string) => {
      await title(page).click();
      await title(page).fill(typed);
      await page.keyboard.press('Enter');
    };
    const open = (name: string, text: string) => page.evaluate(async ([n, t]) => window.golem.doc.open(`local:${await window.golem.vault.store(n, t)}`), [name, text] as const);
    /** The names of the documents saved in this browser: what the file is really called. */
    const saved = () =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const request = indexedDB.open('word');
            request.onsuccess = () => {
              const all = request.result.transaction('meta').objectStore('meta').getAll();
              all.onsuccess = () => {
                request.result.close();
                resolve((all.result as { name: string }[]).map((d) => d.name));
              };
            };
          }),
      );
    const chip = page.locator('.wm-doctitle .wm-format-chip .wm-dropdown-name');

    await open('main.py', 'print(1)');
    await expect(title(page)).toHaveValue('main');
    await rename('util');
    await expect.poll(saved).toContain('util.py');
    await expect(title(page)).toHaveValue('util');
    await expect(chip).toHaveText('.py');
    await rename('util.js');
    await expect.poll(saved).toContain('util.js');
    await expect(title(page)).toHaveValue('util');
    await expect(chip).toHaveText('.js');

    await open('Plan.html', '<!doctype html><title>Plan</title><style>body{color:red}</style><p>A page</p><script>1</script>');
    await expect(title(page)).toHaveValue('Plan');
    await rename('Trip');
    await expect.poll(saved).toContain('Trip.html');
    await expect(chip).toHaveText('.html');
  });

  test('Escape leaves the name as it was', async ({ app, page }) => {
    await app.blank();
    const before = await title(page).inputValue();
    await title(page).click();
    await title(page).fill('Never mind');
    await page.keyboard.press('Escape');
    await expect(title(page)).toHaveValue(before);
  });

  test('File ▸ Rename puts the cursor in the name', async ({ app, page }) => {
    await app.blank();
    await choose(app, 'File', 'Rename');
    await expect(title(page)).toBeFocused();
  });

  test('clicking the name only shows its box: the name stays where it was and the box hugs it', async ({ app, page }) => {
    await app.blank();
    await title(page).fill('Quarterly report');
    await page.keyboard.press('Enter');
    // Where the name's first letter is drawn, and how much wider the field is than the name.
    const look = () =>
      title(page).evaluate((el: HTMLInputElement) => {
        const style = getComputedStyle(el);
        const canvas = document.createElement('canvas').getContext('2d')!;
        canvas.font = style.font;
        const text = canvas.measureText(el.value).width;
        const box = el.getBoundingClientRect();
        return { start: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) - el.scrollLeft, spare: box.width - text, align: style.textAlign };
      });
    const rest = await look();
    await title(page).click();
    await expect(title(page)).toBeFocused();
    const editing = await look();
    expect(editing.align).toBe(rest.align);
    expect(Math.abs(editing.start - rest.start)).toBeLessThan(0.5);
    expect(editing.spare).toBeLessThanOrEqual(12);
    await page.screenshot({ path: test.info().outputPath('renaming.png'), clip: { x: 300, y: 0, width: 700, height: 40 } });
  });

  test('while renaming, the field stays centred and grows on both sides, so Enter moves nothing', async ({ app, page }) => {
    await app.blank();
    await title(page).click();
    await title(page).fill('A');
    const short = (await title(page).boundingBox())!;
    await title(page).fill('A much longer name for this document, typed while renaming it');
    const long = (await title(page).boundingBox())!;
    expect(long.width).toBeGreaterThan(short.width + 200);
    expect(long.x).toBeLessThan(short.x);
    expect(long.x + long.width).toBeGreaterThan(short.x + short.width);
    // Not cut off while there is room for all of it.
    expect(await title(page).evaluate((el: HTMLInputElement) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Enter');
    const renamed = (await title(page).boundingBox())!;
    expect(Math.abs(renamed.x - long.x)).toBeLessThan(1);
    expect(Math.abs(renamed.width - long.width)).toBeLessThan(1);
  });

  test('erasing the whole name while renaming leaves an empty field to type in', async ({ app, page }) => {
    await app.blank();
    const before = await title(page).inputValue();
    await title(page).click();
    await page.keyboard.press('Backspace');
    await expect(title(page)).toHaveValue('');
    await expect(title(page)).toBeVisible();
    await expect(title(page)).toBeFocused();
    expect((await title(page).boundingBox())!.width).toBeGreaterThanOrEqual(40);
    await page.keyboard.type('Typed afresh');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveValue('Typed afresh');
    // Left empty, the name goes back to what it was.
    await title(page).click();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveValue('Typed afresh');
    expect(before).not.toBe('');
  });

  test('is left out when the window has no room for it', async ({ app, page }) => {
    await app.blank();
    // At phone widths the menus fold into one button and a short name still fits: only a window narrower than that leaves it out.
    await page.setViewportSize({ width: 240, height: 800 });
    await expect(title(page)).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(title(page)).toBeVisible();
  });
});

// A touch screen with no hover, as a phone is: renaming always asks in a dialog, since its field takes the focus during the tap.
test.describe('Document name on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test('the menu names the document and a tap on the name renames it', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await page.getByRole('button', { name: 'Menu' }).click();
    await drawer.getByRole('menuitem', { name: /^New/ }).click();
    await page.getByRole('button', { name: 'Menu' }).click();
    const name = drawer.locator('button.wm-drawer-doc');
    await expect(name).toBeVisible();
    await name.click();
    const dialog = page.locator('dialog.wm-dialog', { hasText: 'Rename Document' });
    const field = dialog.getByLabel('Document name');
    await expect(field).toBeFocused();
    await field.fill('Written on a phone');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page).toHaveTitle(/^Written on a phone/);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(drawer.locator('.wm-drawer-doc-name')).toHaveText('Written on a phone');
  });

  test('Rename left as it is changes nothing, whatever dots the name has', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    for (const [name, shown] of [
      ['docker-compose.prod.env', 'docker-compose.prod'],
      ['jquery.min.js', 'jquery.min'],
    ] as const) {
      await page.evaluate(async (n) => window.golem.doc.open(`local:${await window.golem.vault.store(n, 'a=1')}`), name);
      await expect.poll(() => page.title()).toContain(name);
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('dialog', { name: 'Menu' }).locator('button.wm-drawer-doc').click();
      const dialog = page.locator('dialog.wm-dialog', { hasText: 'Rename Document' });
      await expect(dialog.getByLabel('Document name')).toHaveValue(shown);
      await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await app.settle();
      expect(await page.title()).toContain(name);
    }
  });

  test('File › Rename is in the menu and asks in a dialog', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('menuitem', { name: /^New/ }).click();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('menuitem', { name: /^Rename/ }).click();
    const field = page.locator('dialog.wm-dialog').getByLabel('Document name');
    await expect(field).toBeFocused();
    await field.fill('From the menu');
    await page.keyboard.press('Enter');
    await expect(page).toHaveTitle(/^From the menu/);
  });

  test('a built-in page has no name to rename in the menu', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await page.getByRole('button', { name: 'Menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await expect(drawer.locator('button.wm-drawer-doc')).toHaveCount(0);
    await expect(drawer.getByRole('menuitem', { name: /^Rename/ })).toHaveAttribute('aria-disabled', 'true');
  });
});
