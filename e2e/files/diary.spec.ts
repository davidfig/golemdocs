// File › Today's Diary Entry, signed out: asked where entries go the first time, made once, and opened from then on.

import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { waitForSaved } from './helpers';

const SHORTCUT = process.platform === 'darwin' ? 'Control+Meta+J' : 'Alt+Shift+J';

/** Today where the browser is, as the entry's path has it. */
const today = (page: Page): Promise<{ year: string; name: string }> =>
  page.evaluate(() => {
    const d = new Date();
    const two = (n: number) => String(n).padStart(2, '0');
    return { year: String(d.getFullYear()), name: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` };
  });
const setDiary = (page: Page, folder: string, file: string): Promise<void> => page.evaluate((v) => localStorage.setItem('golem.diary', v), JSON.stringify({ folder, file }));
/** Every document kept in this browser, by its path. */
const paths = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const { entries, folders } = (window as unknown as { library: { entries: { name: string; folderId: string | null }[]; folders: { id: string; name: string; parentId: string | null }[] } }).library;
    const path = (id: string | null): string => {
      const f = folders.find((x) => x.id === id);
      return f ? `${path(f.parentId)}${f.name}/` : '';
    };
    return entries.map((e) => path(e.folderId) + e.name).sort();
  });
const entries = async (page: Page): Promise<string[]> => (await paths(page)).filter((p) => p.includes('/'));
const titled = (name: string): RegExp => new RegExp(`^${name}(\\.\\w+)? - Golem Docs$`);
const start = async (app: App): Promise<{ year: string; name: string }> => {
  await app.goto('?doc=welcome');
  return today(app.page);
};

test('the first time it asks where entries go, then makes today’s, ready to type in', async ({ app, page }) => {
  const { year, name } = await start(app);
  await app.menu('File', 'Today’s Diary Entry');
  const dialog = page.getByRole('dialog', { name: 'Diary' });
  await expect(dialog.getByLabel('Folder')).toBeFocused();
  await expect(dialog.getByLabel('Folder')).toHaveValue('Diary/YYYY');
  await expect(dialog.getByLabel('File name')).toHaveValue('YYYY-MM-DD.md');
  await expect(dialog.getByRole('status')).toHaveText(`Today’s entry: Diary/${year}/${name}.md`);

  // A pattern that gives every day one file is refused, in words, and the dialog stays.
  await dialog.getByLabel('File name').fill('Diary.md');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('Include the year (YYYY), month (MM or MMM) and day (DD)');
  await expect(dialog.getByLabel('File name')).toBeFocused();
  await dialog.getByLabel('File name').fill('YYYY-MM-DD.md');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);

  await expect(page).toHaveTitle(titled(name));
  await app.idle();
  await page.keyboard.type('Dear diary');
  await expect.poll(() => app.text()).toBe('Dear diary');
  await expect.poll(() => entries(page)).toEqual([`Diary/${year}/${name}.md`]);
});

test('Escape in the dialog leaves everything as it was', async ({ app, page }) => {
  await start(app);
  await app.menu('File', 'Today’s Diary Entry');
  await expect(page.getByRole('dialog', { name: 'Diary' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Diary' })).toHaveCount(0);
  await expect(page).toHaveTitle(/Welcome/);
  expect(await page.evaluate(() => localStorage.getItem('golem.diary'))).toBeNull();
});

test('the shortcut pressed over and over makes one entry, and goes back to it from another document', async ({ app, page }) => {
  const { year, name } = await start(app);
  await setDiary(page, 'Diary/YYYY', 'YYYY-MM-DD.md');
  await app.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Morning');
  await expect(page).toHaveTitle(titled(name));
  await expect.poll(() => app.text()).toBe('Morning');
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(titled(name));
  await app.idle();
  await page.keyboard.press(SHORTCUT);
  await expect(page).toHaveTitle(titled(name));
  await expect.poll(() => app.text()).toBe('Morning');
  await app.idle();
  // After a reload too, when the list has yet to be read.
  await app.goto('?doc=welcome');
  await page.keyboard.press(SHORTCUT);
  await expect(page).toHaveTitle(titled(name));
  await expect.poll(() => app.text()).toBe('Morning');
  expect((await entries(page)).filter((p) => p.includes(name))).toEqual([`Diary/${year}/${name}.md`]);
});

test('on Windows and Linux the shortcut is Alt+Shift+J', async ({ app, page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }));
  const { name } = await start(app);
  await setDiary(page, 'Diary', 'YYYY-MM-DD.md');
  await app.focus();
  await page.keyboard.press('Alt+Shift+J');
  await page.keyboard.type('Typed at once');
  await expect(page).toHaveTitle(titled(name));
  await expect.poll(() => app.text()).toBe('Typed at once');
});

test('an entry open in another pane is gone to there, ready to type in', async ({ app, page }) => {
  await start(app);
  await setDiary(page, 'Diary', 'YYYY-MM-DD.md');
  await app.run('file.today');
  await app.idle();
  await page.keyboard.type('One');
  await expect.poll(() => app.text()).toBe('One');
  const first = (await page.evaluate(() => window.golem.panes.active()))!;
  const other = (await page.evaluate((id) => window.golem.panes.split(id), first))!;
  await app.idle();
  const { x, y, width, height } = await page.evaluate((id) => window.golem.panes.list().find((p) => p.id === id)!.rect!, other);
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect.poll(() => page.evaluate(() => window.golem.panes.active())).toBe(other);
  await app.menu('File', 'New');
  await app.idle();
  await page.keyboard.press(SHORTCUT);
  await expect.poll(() => page.evaluate(() => window.golem.panes.active())).toBe(first);
  await page.keyboard.type(' two');
  await expect.poll(() => app.text()).toBe('One two');
  const titles = await page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').map((p) => p.title));
  expect(titles[1]).toMatch(/^Document/);
});

/** Today's entry with `text` in it (made by the app, then the page started again, so the next press has to read it first). */
async function written(app: App, page: Page, file: string, text: string): Promise<string> {
  const { name } = await start(app);
  await setDiary(page, 'Diary', file);
  await app.run('file.today');
  await expect(page).toHaveTitle(titled(name));
  await app.idle();
  await page.keyboard.type(text);
  await expect.poll(() => app.text()).toContain(text.split('\n').at(-1)!);
  await waitForSaved(page);
  await app.goto('?doc=welcome');
  await app.focus();
  return name;
}

for (const ext of ['md', 'docx', 'txt'])
  test(`typed right after the shortcut, words go at the end of an entry already there (.${ext})`, async ({ app, page }) => {
    const name = await written(app, page, `YYYY-MM-DD.${ext}`, 'Morning');
    await page.keyboard.press(SHORTCUT);
    await page.keyboard.type('Noom');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('n');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Night');
    await expect(page).toHaveTitle(titled(name));
    await expect.poll(() => app.text()).toBe('Morning\nNoon\nNight');
    // And from there on.
    await page.keyboard.type(' fell');
    await expect.poll(() => app.text()).toBe('Morning\nNoon\nNight fell');
  });

/** From here on a document takes a moment to open, so what is typed after the shortcut comes before it does. */
const slowToOpen = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      setTimeout(() => (post as (...a: unknown[]) => void).apply(this, args), 300);
    } as typeof post;
  });

test('Select All typed too soon replaces nothing in the entry', async ({ app, page }) => {
  await written(app, page, 'YYYY-MM-DD.md', 'Morning');
  await slowToOpen(page);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Noon');
  await expect.poll(() => app.text()).toBe('Morning\nNoon');
});

test('words typed for an entry that can’t be typed into are offered, not dropped', async ({ app, page }) => {
  const { name } = await start(app);
  await setDiary(page, 'Diary', 'YYYY-MM-DD.pdf');
  await app.run('file.today');
  await expect.poll(() => entries(page)).toEqual([`Diary/${name}.pdf`]);
  await app.goto('?doc=welcome');
  await slowToOpen(page);
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Noon');
  const dialog = page.getByRole('dialog', { name: 'What You Typed' });
  await expect(dialog.getByRole('textbox')).toHaveValue('Noon', { timeout: 20_000 });
  await expect(dialog.getByRole('button', { name: 'Copy' })).toBeVisible();
});

test('the shortcut works on the Documents screen and in its search box', async ({ app, page }) => {
  const name = await written(app, page, 'YYYY-MM-DD.md', 'Morning');
  for (const search of [false, true]) {
    await app.goto('?doc=welcome');
    await app.menu('File', 'Open…');
    await expect(page.locator('.wm-dashboard')).toBeVisible();
    if (search) await page.locator('.wm-dashboard input[type=search]').first().focus();
    await page.keyboard.press(SHORTCUT);
    await page.keyboard.type(search ? 'Noon' : '');
    await expect(page.locator('.wm-dashboard')).toBeHidden();
    await expect(page).toHaveTitle(titled(name));
    await expect.poll(() => app.text()).toBe(search ? 'Morning\nNoon' : 'Morning');
  }
});

/** Types on and on, as someone who doesn't look up does. */
const ON = 'one two three four five six seven eight nine ten eleven twelve ';

for (const there of [true, false])
  test(`words for ${there ? 'an entry already there' : 'a new entry'} that takes no typing are offered whole, and typing on doesn’t close that`, async ({ app, page }) => {
    const { name } = await start(app);
    await setDiary(page, 'Diary', 'YYYY-MM-DD.pdf');
    if (there) {
      await app.run('file.today');
      await expect.poll(() => entries(page)).toEqual([`Diary/${name}.pdf`]);
      await app.goto('?doc=welcome');
    }
    await app.focus();
    await page.keyboard.press(SHORTCUT);
    await page.keyboard.type(ON, { delay: 100 });
    await page.keyboard.press('Enter');
    const box = page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox');
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(`${ON}\n`);
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await expect(box).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
  });

test('the first time, words typed as it asks go in the entry, not in the folder’s name', async ({ app, page }) => {
  await start(app);
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type(ON, { delay: 60 });
  await page.keyboard.press('Enter');
  await page.keyboard.type('end');
  const dialog = page.getByRole('dialog', { name: 'Diary' });
  await expect(dialog.getByLabel('Folder')).toBeFocused();
  await expect(dialog.getByLabel('Folder')).toHaveValue(/^Diary/);
  await dialog.getByRole('button', { name: 'Open' }).click();
  await expect.poll(() => app.text()).toBe(`${ON}\nend`);
});

test('pressed right after New, what was typed for the new document is offered', async ({ app, page }) => {
  await written(app, page, 'YYYY-MM-DD.md', 'Morning');
  await page.evaluate(() => {
    const type = (data: string) => document.querySelector('#input')!.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data }));
    void window.golem.commands.run('file.new');
    type('For the new one');
    void window.golem.commands.run('file.today');
    type('Noon');
  });
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toHaveValue('For the new one');
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(() => app.text()).toBe('Morning\nNoon');
});

test('text from an input method is kept when the shortcut was pressed in a search box', async ({ app, page }) => {
  await written(app, page, 'YYYY-MM-DD.md', 'Morning');
  await app.menu('File', 'Open…');
  await page.locator('.wm-dashboard input[type=search]').first().focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.insertText('né');
  await expect.poll(() => app.text()).toBe('Morning\nné');
});

test('given up from the Documents screen, the keyboard goes back to where it was there', async ({ app, page }) => {
  await start(app);
  await app.menu('File', 'Open…');
  const search = page.locator('.wm-dashboard input[type=search]').first();
  await search.focus();
  await page.keyboard.press(SHORTCUT);
  await expect(page.getByRole('dialog', { name: 'Diary' }).getByLabel('Folder')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Diary' })).toHaveCount(0);
  await expect(page.locator('.wm-dashboard')).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.type('abc');
  await expect(search).toHaveValue('abc');
  await page.keyboard.press('Escape');
  expect(await app.text()).not.toContain('abc');
});

for (const dies of [false, true])
  test(dies ? 'if the layout worker stops as the words go in, they are offered' : 'while the entry is slow to take the words, it says they are waiting', async ({ app, page }) => {
    await page.addInitScript((dies) => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
        const message = args[0] as { type?: string } | null;
        if (message?.type !== 'appendText') return (post as (...a: unknown[]) => void).apply(this, args);
        if (dies) this.dispatchEvent(new ErrorEvent('error', { message: 'stopped' }));
        else setTimeout(() => (post as (...a: unknown[]) => void).apply(this, args), 2500);
      } as typeof post;
    }, dies);
    await written(app, page, 'YYYY-MM-DD.md', 'Morning');
    await page.keyboard.press(SHORTCUT);
    await page.keyboard.type('Noon');
    if (dies) {
      const offer = page.getByRole('dialog', { name: 'What You Typed' });
      await offer.waitFor();
      // Still in its first moments: Tab is no part of the words, and a second Escape closes it for good.
      await page.keyboard.press('Tab');
      await expect(offer.getByRole('textbox')).toHaveValue('Noon');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(offer).toHaveCount(0);
      await page.waitForTimeout(700);
      await expect(offer).toHaveCount(0);
      return;
    }
    await expect(page.locator('.wm-loading:visible')).toContainText('What you typed is waiting');
    await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
    await page.waitForTimeout(3000);
    await expect.poll(() => app.text()).toBe('Morning\nNoon');
  });

test('two tabs asked at once make one entry', async ({ app, page, context }) => {
  const { year, name } = await start(app);
  await setDiary(page, 'Diary/YYYY', 'YYYY-MM-DD.md');
  const other = await context.newPage();
  await other.route('**/api/auth/me', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ user: null }) }));
  await other.goto('/?doc=welcome');
  await other.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded);
  await Promise.all([page, other].map((p) => p.evaluate(() => window.golem.commands.run('file.today'))));
  for (const p of [page, other]) await expect(p).toHaveTitle(titled(name));
  await other.reload();
  await other.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded);
  await expect.poll(() => entries(other)).toEqual([`Diary/${year}/${name}.md`]);
});

test('a folder spelled in other case is used, and an entry in the trash is not today’s', async ({ app, page }) => {
  const { year, name } = await start(app);
  await page.evaluate(() => window.golem.vault.store('diary/Old.md', 'old'));
  await setDiary(page, 'Diary/YYYY', 'YYYY-MM-DD.md');
  await app.run('file.today');
  await expect(page).toHaveTitle(titled(name));
  await app.idle();
  await page.keyboard.type('Thrown away');
  await expect.poll(() => app.text()).toBe('Thrown away');
  await expect.poll(() => entries(page)).toEqual([`diary/${year}/${name}.md`, 'diary/Old.md']);
  await app.run('view.filesPanel');
  for (const folder of ['diary', year]) {
    const row = page.locator('.wm-files-folder', { hasText: folder });
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  }
  await page.locator('.wm-files-file', { hasText: name }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => entries(page)).toEqual(['diary/Old.md']);
  await app.run('file.today');
  await expect(page).toHaveTitle(titled(name));
  await app.idle();
  expect(await app.text()).toBe('');
  await expect.poll(() => entries(page)).toEqual([`diary/${year}/${name}.md`, 'diary/Old.md']);
});

test('an entry can be any type New makes, in its folder, and one with dots in its name keeps them', async ({ app, page }) => {
  const { name } = await start(app);
  const dotted = name.replaceAll('-', '.');
  for (const [i, ext] of ['docx', 'xlsx', 'pptx', 'odt', 'txt', 'svg', 'pdf'].entries()) {
    await setDiary(page, `Log${i}`, `YYYY.MM.DD.${ext}`);
    // (Asked again while the last entry is still being saved, it is taken for that one: only a test changes the setting that fast.)
    await expect(async () => {
      await app.run('file.today');
      await expect.poll(async () => (await entries(page)).filter((p) => p.startsWith(`Log${i}/`)), { timeout: 3000 }).toEqual([`Log${i}/${dotted}.${ext}`]);
    }).toPass({ timeout: 15_000 });
    await app.idle();
  }
  expect((await paths(page)).length).toBe(7);
});

test('the setting is changed in Tools › Options', async ({ app, page }) => {
  await start(app);
  await app.menu('Tools', 'Options');
  await page.getByRole('dialog', { name: 'Options' }).getByRole('tab', { name: 'Editing' }).click();
  const group = page.getByRole('dialog', { name: 'Options' }).getByRole('group', { name: 'Diary' });
  await expect(group).toContainText('No folder chosen yet');
  await group.getByRole('button', { name: 'Change…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Diary' });
  await dialog.getByLabel('Folder').fill('Journal');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(group).toContainText('Journal/YYYY-MM-DD.md');
  await expect(group.getByRole('button', { name: 'Change…' })).toBeFocused();
});

test('a folder for each month by its short name, in English in any language', async ({ app, page }) => {
  const { year, name } = await start(app);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(name.split('-')[1]) - 1]!;
  await page.evaluate(() => localStorage.setItem('wm.locale', 'de'));
  await app.goto('?doc=welcome');
  await page.keyboard.press(SHORTCUT);
  const dialog = page.getByRole('dialog', { name: 'Tagebuch' });
  await expect(dialog).toContainText('MMM');
  const folder = dialog.getByLabel('Ordner');
  await expect(folder).toBeFocused();
  await folder.fill('Diary/YYYY/MM-MMM');
  await expect(dialog.getByRole('status')).toContainText(`Diary/${year}/${name.split('-')[1]}-${month}/${name}.md`);
  await folder.fill('Diary/YYYY/MMM');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => entries(page)).toEqual([`Diary/${year}/${month}/${name}.md`]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the menu has it', async ({ app, page }) => {
    const { name } = await start(app);
    await setDiary(page, 'Diary', 'YYYY-MM-DD.md');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Today’s Diary Entry/ }).first().click();
    await expect(page).toHaveTitle(titled(name));
  });
});
