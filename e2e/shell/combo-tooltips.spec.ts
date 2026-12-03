// The toolbar's combo boxes (Font, Font Size, Zoom) show a tip like every other toolbar control (QA 6.14).

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';

const tip = (page: Page) => page.getByRole('tooltip');

for (const name of ['Font', 'Font Size', 'Zoom']) {
  test(`the ${name} box shows its name in a tip, over the text and over its arrow`, async ({ app, page }) => {
    await app.blank();
    const box = page.getByRole('combobox', { name, exact: true });
    await box.hover();
    await expect(tip(page)).toBeVisible();
    await expect(tip(page)).toContainText(name);
    await page.mouse.move(0, 0);
    await expect(tip(page)).toBeHidden();
    await page.getByRole('button', { name: `${name} list`, exact: true }).hover();
    await expect(tip(page)).toBeVisible();
    await expect(tip(page)).toContainText(name);
  });
}
