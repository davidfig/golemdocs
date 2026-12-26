// Shared helpers for the end-to-end tests.
//
// The editor draws to a WebGL canvas, so there is no document text in the DOM to assert on. Tests
// read the document through the window hooks main.ts already exposes (`selectionState`, `loaded`,
// `pages`, `status`), through the DOM of the menus, toolbars and dialogs, and through files the
// app downloads.

import { expect, test as base, type Browser, type Download, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { GolemAutomation } from '../client/src/automation.ts';
import type { OutlineNode } from '../client/src/layout/a11y.ts';

declare global {
  interface Window {
    /** The automation API (client/src/automation.ts). */
    golem: GolemAutomation;
  }
}

export const MOD = 'ControlOrMeta';

/** Where `locator` is, asking again if the list was just being redrawn under it. */
export async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let box: Awaited<ReturnType<Locator['boundingBox']>> = null;
  await expect.poll(async () => (box = await locator.boundingBox())).not.toBeNull();
  return box!;
}

/**
 * Drags `from` onto `to` (at `at` inside it, or its middle) with the mouse itself. Use this where a list may be redrawn, as a signed-in list is after any
 * change: if a redraw replaces the source just as `dragTo` presses it, Playwright blocks the press and loses the drag with no error, and later drags do nothing.
 */
export async function dragOnto(from: Locator, to: Locator, at?: { x: number; y: number }): Promise<void> {
  const page = from.page();
  const a = await boxOf(from);
  const b = await boxOf(to);
  const end = { x: b.x + (at?.x ?? b.width / 2), y: b.y + (at?.y ?? b.height / 2) };
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(end.x, end.y, { steps: 5 });
  // A second move over the target: WebKit takes no drop on a small target it has only just entered.
  await page.mouse.move(end.x + 1, end.y + 1);
  await page.mouse.up();
}

/** Picks from a drop-down list (`choiceButton`, in ui/dropdown.ts): opens it with its button and presses the row. */
export async function pickChoice(button: Locator, option: string): Promise<void> {
  await button.click();
  await button.page().locator('.wm-dropdown-list').getByRole('option', { name: option, exact: true }).click();
}

/** What a drop-down list (`choiceButton`) offers: opens it, reads the rows and closes it again. */
export async function choices(button: Locator): Promise<string[]> {
  await button.click();
  const rows = await button.page().locator('.wm-dropdown-list').getByRole('option').allTextContents();
  await button.page().keyboard.press('Escape');
  return rows;
}

export class App {
  constructor(readonly page: Page) {}

  /** Opens the app (default: a blank document in a throwaway room-less session) and waits for the first layout. */
  async goto(query = '?doc=fonts'): Promise<void> {
    await this.page.goto(`/${query}`);
    await this.ready();
  }

  /** A new, empty document (File ▸ New), with the caret in it. Each test starts in a fresh browser profile, so nothing else is saved. */
  async blank(): Promise<void> {
    await this.goto('?doc=welcome');
    await this.menu('File', 'New');
    await this.page.waitForFunction(() => (window as unknown as { selectionState: { caret: unknown } }).selectionState.caret !== null);
    await this.focus();
  }

  async ready(): Promise<void> {
    await this.page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true, null, { timeout: 30_000 });
  }

  get editor(): Locator {
    return this.page.locator('#input');
  }

  get canvas(): Locator {
    return this.page.locator('#canvas');
  }

  get menubar(): Locator {
    return this.page.getByRole('menubar');
  }

  /** Whether a plain text file is open: it is edited in the text editor (drawn on the canvas, with its own textarea), not as a document. */
  async inTextEditor(): Promise<boolean> {
    return this.page.evaluate(() => !!(window as unknown as { textEditor?: { state(): unknown } }).textEditor?.state());
  }

  async focus(): Promise<void> {
    if (await this.inTextEditor()) {
      await this.page.locator('.wm-large-input').evaluate((el) => {
        el.blur();
        el.focus({ preventScroll: true });
      });
      return;
    }
    // After a modal dialog closes, #input is the active element but Chromium has dropped its text-input
    // connection, so typed characters vanish (keys still work). Focusing from scratch restores it.
    await this.editor.evaluate((el) => {
      el.blur();
      el.focus({ preventScroll: true });
    });
  }

  async type(text: string, delay = 0): Promise<void> {
    await this.focus();
    await this.page.keyboard.type(text, { delay });
  }

  async press(key: string, times = 1): Promise<void> {
    for (let i = 0; i < times; i++) await this.page.keyboard.press(key);
  }

  /** Waits for the layout worker to settle after an edit (a selection update arrives with every layout). */
  async settle(): Promise<void> {
    await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  /** Waits until the document is loaded, the layout worker has caught up and a frame is drawn (`golem.waitIdle`). */
  async idle(): Promise<void> {
    await this.page.evaluate(() => window.golem.waitIdle());
  }

  /** The document's paragraphs in order, with kind, level and table cell (`golem.doc.outline`). Null for a PDF, text file or workbook. */
  async outline(): Promise<OutlineNode[] | null> {
    return this.page.evaluate(() => window.golem.doc.outline());
  }

  /** Runs a command by id as its menu item would (`golem.commands.run`); false when it is disabled. Use it to set up, not to test a control. */
  async run(id: string): Promise<boolean> {
    return this.page.evaluate((command) => window.golem.commands.run(command), id);
  }

  /** The whole document's text (selects all, reads what the selection holds, then leaves the caret at the end of the document). */
  async text(): Promise<string> {
    if (await this.inTextEditor()) return this.page.evaluate(() => (window as unknown as { textEditor: { text(): string } }).textEditor.text());
    await this.focus();
    await this.page.keyboard.press(`${MOD}+a`);
    // The selection's text comes from the layout worker: two frames are not always enough for its answer on a busy machine.
    if (await this.page.evaluate(() => 'golem' in window)) await this.idle();
    else await this.settle();
    const text = await this.selectedText();
    await this.page.keyboard.press(`${MOD}+End`);
    return text;
  }

  async selectedText(): Promise<string> {
    return this.page.evaluate(() => (window as unknown as { selectionState: { text: string } }).selectionState.text);
  }

  /** Opens a menu and clicks a path of items, e.g. `menu('File', 'Convert To', 'PDF')`. Names match exactly, ignoring mnemonic underlines. */
  async menu(title: string, ...path: string[]): Promise<void> {
    await this.menubar.getByRole('menuitem', { name: new RegExp(`^${escape(title)}$`) }).click();
    for (const [i, name] of path.entries()) {
      // After the first step, only in the submenu the step before opened (a menu is named after the item that opens it), so a
      // name that is in the parent menu too (Window › Swap With › Overview) is chosen in the submenu.
      const menus = i === 0 ? this.page.getByRole('menu') : this.page.getByRole('menu', { name: new RegExp(`^${escape(path[i - 1])}(…|\\.\\.\\.)?$`) }).last();
      const match = { name: new RegExp(`^${escape(name)}(…|\\.\\.\\.)?(\\s|$)`) };
      // Checked items (Bold, Align Left…) are checkbox/radio menu items.
      await menus
        .getByRole('menuitem', match)
        .or(menus.getByRole('menuitemcheckbox', match))
        .or(menus.getByRole('menuitemradio', match))
        .first()
        .click();
    }
  }

  toolbarButton(name: string | RegExp): Locator {
    return this.page.getByRole('toolbar').getByRole('button', { name });
  }

  /** Runs `action` and returns the file it downloads. */
  async download(action: () => Promise<void>): Promise<{ name: string; bytes: Buffer; text: string }> {
    const [download]: [Download, void] = await Promise.all([this.page.waitForEvent('download'), action()]);
    const path = await download.path();
    const bytes = await readFile(path);
    return { name: download.suggestedFilename(), bytes, text: bytes.toString('utf8') };
  }
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Autocorrect on for the running test (its `autoCorrectDefault`): the contexts a test opens for other devices and people follow it. */
let autoCorrectWanted = false;

/** Turns autocorrect off in a context, unless the browser already holds a choice (what the page fixture does for its own page). */
const AUTOCORRECT_OFF = () => {
  try {
    if (localStorage.getItem('word.autoCorrect') === null) localStorage.setItem('word.autoCorrect', JSON.stringify(['quotes', 'dashes', 'ellipsis', 'symbols', 'ordinals', 'capitalize', 'twoCapitals', 'links', 'typos', 'replacements']));
  } catch {
    // No storage: the app falls back to its default.
  }
};

export const test = base.extend<{ app: App; sidebarDefault: boolean; statusBarDefault: boolean; filesSidebarDefault: boolean; oneRowDefault: boolean; autoCorrectDefault: boolean; autoCorrectFollowsOption: void }, { browser: Browser }>({
  // Tests open further contexts of their own (a second device, another person) with `browser.newContext()`: each starts
  // with autocorrect off too, as the page does, so the text typed in one reads the same in the other.
  browser: [
    async ({ browser }, use) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        if (!autoCorrectWanted) await context.addInitScript(AUTOCORRECT_OFF);
        return context;
      };
      await use(browser);
      browser.newContext = newContext;
    },
    { scope: 'worker' },
  ],
  // Set before the test's own contexts open (automatic fixtures are set up first).
  autoCorrectFollowsOption: [
    async ({ autoCorrectDefault }, use) => {
      autoCorrectWanted = autoCorrectDefault;
      await use();
    },
    { auto: true },
  ],
  // The page sidebar is open by default in a wide window, where it would cover the PDF tool palette and shift the
  // page. Tests start with it closed (unless the browser already holds a choice); the ones about the default opt in.
  sidebarDefault: [false, { option: true }],
  // The status bar too is on by default; tests start with it off, so the document has the window's whole height.
  statusBarDefault: [false, { option: true }],
  // The Files sidebar is open by default in a wide window too, and would shift the page; tests start with it closed.
  filesSidebarDefault: [false, { option: true }],
  // The toolbars share one row by default, and what doesn't fit at 1280 pixels goes behind "…"; tests start with them on
  // two rows, so every button is on a toolbar.
  oneRowDefault: [false, { option: true }],
  // Autocorrect (smart quotes, capitals, dashes...) is on by default too, and would change the text other tests type; they start with it off.
  autoCorrectDefault: [false, { option: true }],
  page: async ({ page, sidebarDefault, statusBarDefault, filesSidebarDefault, oneRowDefault, autoCorrectDefault }, use) => {
    // Every test shares one signed-in account, so settings kept in it (shortcuts, view choices) would carry from
    // one test to the next. Each test gets an account with no settings that forgets what it is sent; the specs
    // about settings following the account use their own people and contexts, which this does not touch.
    await page.route('**/api/preferences**', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: { prefs: {} } }) : route.fulfill({ json: { ok: true, updatedAt: Date.now() } }),
    );
    if (!sidebarDefault) {
      await page.addInitScript(() => {
        try {
          if (localStorage.getItem('word.pagesPanel') === null) localStorage.setItem('word.pagesPanel', 'off');
        } catch {
          // No storage: the app falls back to its default.
        }
      });
    }
    if (!filesSidebarDefault) {
      await page.addInitScript(() => {
        try {
          if (localStorage.getItem('word.filesPanel') === null) localStorage.setItem('word.filesPanel', 'off');
        } catch {
          // No storage: the app falls back to its default.
        }
      });
    }
    if (!oneRowDefault) {
      await page.addInitScript(() => {
        try {
          if (localStorage.getItem('word.toolbarsOneRow') === null) localStorage.setItem('word.toolbarsOneRow', 'off');
        } catch {
          // No storage: the app falls back to its default.
        }
      });
    }
    if (!autoCorrectDefault) {
      await page.addInitScript(() => {
        try {
          if (localStorage.getItem('word.autoCorrect') === null) localStorage.setItem('word.autoCorrect', JSON.stringify(['quotes', 'dashes', 'ellipsis', 'symbols', 'ordinals', 'capitalize', 'twoCapitals', 'links', 'typos', 'replacements']));
        } catch {
          // No storage: the app falls back to its default.
        }
      });
    }
    if (!statusBarDefault) {
      await page.addInitScript(() => {
        try {
          if (localStorage.getItem('word.footer') === null) localStorage.setItem('word.footer', 'off');
        } catch {
          // No storage: the app falls back to its default.
        }
      });
    }
    await use(page);
  },
  app: async ({ page }, use) => {
    await use(new App(page));
  },
});

export { expect };
