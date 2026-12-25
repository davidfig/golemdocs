// Enter in a plain text file, above all at the end of its last line: the caret goes to the new line, and what is typed next goes there.

import type { Page } from '@playwright/test';
import { expect, MOD, test, type App } from './fixtures';
import { importFile } from './helpers';
import { largeStatus, state, statusBarOn } from './large-helpers';

/** A new, empty .txt file with the keyboard in it. */
async function newText(app: App, page: Page): Promise<void> {
  await app.goto('?doc=welcome');
  await page.getByRole('button', { name: 'New options' }).click();
  await page.getByRole('option', { name: 'Plain Text (.txt)' }).click();
  await inText(app);
}

async function inText(app: App): Promise<void> {
  await expect.poll(() => app.inTextEditor()).toBe(true);
  await app.idle();
  await app.focus();
}

const caret = async (page: Page) => (await state(page)).caret;

for (const [speed, delay] of [
  ['fast', 0],
  ['at a person’s speed', 100],
] as const)
  test(`Enter at the end of a new text file starts a line, typed ${speed}`, async ({ app, page }) => {
    await newText(app, page);
    await page.keyboard.type('Hello', { delay });
    await page.keyboard.press('Enter');
    expect(await caret(page)).toEqual({ line: 1, col: 0 });
    await page.keyboard.type('there', { delay });
    expect(await app.text()).toBe('Hello\nthere');
    expect(await caret(page)).toEqual({ line: 1, col: 5 });
  });

test('several Enters, Enter inside a line, Backspace, undo and redo', async ({ app, page }) => {
  await newText(app, page);
  await page.keyboard.type('one');
  await app.press('Enter', 3);
  expect(await caret(page)).toEqual({ line: 3, col: 0 });
  await page.keyboard.type('two');
  expect(await app.text()).toBe('one\n\n\ntwo');
  await app.press('ArrowLeft');
  await page.keyboard.press('Enter');
  expect(await app.text()).toBe('one\n\n\ntw\no');
  expect(await caret(page)).toEqual({ line: 4, col: 0 });
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  expect(await caret(page)).toEqual({ line: 5, col: 0 });
  await page.keyboard.press('Backspace');
  expect(await app.text()).toBe('one\n\n\ntw\no');
  expect(await caret(page)).toEqual({ line: 4, col: 1 });
  await page.keyboard.press(`${MOD}+z`); // the Backspace
  await expect.poll(() => app.text()).toBe('one\n\n\ntw\no\n');
  await page.keyboard.press(`${MOD}+z`); // the last Enter
  await page.keyboard.press(`${MOD}+z`); // the one inside the line
  await expect.poll(() => app.text()).toBe('one\n\n\ntwo');
  await page.keyboard.press(`${MOD}+Shift+z`);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(() => app.text()).toBe('one\n\n\ntw\no\n');
  await page.keyboard.type('!');
  expect(await app.text()).toBe('one\n\n\ntw\no\n!');
});

test('a final line break starts an empty last line, which the line count includes', async ({ app, page }) => {
  await statusBarOn(page);
  await app.goto('?doc=welcome');
  await importFile(app, { name: 'notes.txt', buffer: Buffer.from('one\ntwo\n') });
  await inText(app);
  await expect(largeStatus(page)).toContainText('3 lines');
});

for (const [name, text, end, after] of [
  ['without a final line break', 'one\ntwo', { line: 1, col: 3 }, 'one\ntwo\nmore'],
  ['with a final line break', 'one\ntwo\n', { line: 2, col: 0 }, 'one\ntwo\n\nmore'],
  ['with Windows line breaks', 'one\r\ntwo', { line: 1, col: 3 }, 'one\r\ntwo\r\nmore'],
] as const)
  test(`Enter at the end of a file ${name}`, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await importFile(app, { name: 'notes.txt', buffer: Buffer.from(text) });
    await inText(app);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
    expect(await caret(page)).toEqual(end);
    await page.keyboard.press('Enter');
    await page.keyboard.type('more');
    expect(await app.text()).toBe(after);
  });
