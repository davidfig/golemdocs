// The AI relay (docs/ai-relay.md): a browser signed in to the account chats with the models of the person's computer, which lends them
// from Options › AI. The computer is the desktop app with a stand-in shell; the browser is another device of the same account, with no
// shell at all, reaching it through the account's relay on the real server. (`window.__llm` is declared in chat.spec.ts.)

import type { BrowserContext, Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { newPerson, signedOutContext, signInAs } from '../collab/helpers';

/** The AI switch on (it is behind Admin › Debug until released), and the vault question already answered. */
const aiOn = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('word.vaultAsked', '1');
    localStorage.setItem('golem.debug', JSON.stringify({ ai: true }));
  });

/** What a computer has set up: its name, and its one provider's label and model. */
interface Setup {
  name: string;
  label: string;
  model: string;
}
const STUDIO_MAC: Setup = { name: 'Studio Mac', label: 'Jan', model: 'qwen3-4b' };

/** The desktop app on a computer with a model set up (Jan, unless said); `lend`: it lends its models to the account's other devices. */
async function computer(context: BrowserContext, lend: boolean, setup: Setup = STUDIO_MAC): Promise<Page> {
  const page = await context.newPage();
  await aiOn(page);
  await page.addInitScript(({ lend, setup }: { lend: boolean; setup: Setup }) => {
    if (lend) localStorage.setItem('golem.ai.lend', 'on');
    localStorage.setItem('golem.ai.computerName', setup.name);
    window.__llm = { bodies: [], cancelled: [], fetched: [] };
    const waiting = new Map<string, () => void>();
    class Channel {
      onmessage: (line: string) => void = () => {};
    }
    const invoke = async (command: string, args: Record<string, unknown> = {}) => {
      switch (command) {
        case 'llm_providers':
          return [{ id: 'p1', kind: 'openai', label: setup.label, baseUrl: 'http://localhost:1337/v1', hasKey: true }];
        case 'llm_models':
          return JSON.stringify({ object: 'list', data: [{ id: setup.model, created: 1 }] });
        case 'llm_cancel':
          window.__llm.cancelled.push(args.id as string);
          waiting.get(args.id as string)?.();
          return null;
        case 'llm_stream': {
          const body = args.body as string;
          window.__llm.bodies.push(body);
          const channel = args.onEvent as Channel;
          // A title asked for after the first reply.
          if (body.includes('short title')) {
            channel.onmessage(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Greeting' } }] })}`);
            return 200;
          }
          if (body.includes('take your time')) {
            channel.onmessage(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Thinking' } }] })}`);
            await new Promise<void>((r) => waiting.set(args.id as string, r));
            throw JSON.stringify({ status: 0, body: 'cancelled' });
          }
          for (const text of ['Hello ', `from **${setup.name}**.`]) {
            await new Promise((r) => setTimeout(r, 20));
            channel.onmessage(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`);
          }
          channel.onmessage('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}');
          return 200;
        }
        default:
          return null;
      }
    };
    (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke, Channel } };
  }, { lend, setup });
  await new App(page).goto('?doc=welcome');
  return page;
}

/** Another device of the same account: a browser, with no shell. */
async function browserOf(browser: import('@playwright/test').Browser, email: string): Promise<{ context: BrowserContext; page: Page; app: App }> {
  const context = await browser.newContext();
  await signInAs(context, email);
  const page = await context.newPage();
  await aiOn(page);
  const app = new App(page);
  await app.goto('?doc=welcome');
  return { context, page, app };
}

test('a browser chats with the models a computer of the same account lends it, through the relay', async ({ browser }) => {
  const person = await newPerson(browser, 'relay');
  const mac = await computer(person.context, true);
  const web = await browserOf(browser, person.email);
  try {
    await web.app.menu('File', 'New Chat');
    const panel = web.page.getByRole('complementary', { name: /^Chat: / });
    const model = panel.getByRole('button', { name: 'Model' });
    await expect(model).toContainText('qwen3-4b', { timeout: 15_000 });
    const box = panel.getByRole('textbox', { name: 'Message' });
    await box.fill('Say hi');
    await box.press('Enter');
    await expect(panel.getByRole('log', { name: 'Conversation' }).locator('.wm-chat-reply strong')).toHaveText('Studio Mac');
    // The browser's whole request reached the computer's shell, which called the model.
    const bodies = await mac.evaluate(() => window.__llm.bodies);
    const sent = JSON.parse(bodies.find((b) => b.includes('Say hi'))!);
    expect(sent).toMatchObject({ model: 'qwen3-4b', stream: true });
    // The browser has no AI tab: models are set up on the computer.
    await web.app.menu('Tools', 'Options…');
    const options = web.page.getByRole('dialog', { name: 'Options' });
    await expect(options.getByRole('tab', { name: 'View' })).toBeVisible();
    await expect(options.getByRole('tab', { name: 'AI' })).toHaveCount(0);
    await web.page.keyboard.press('Escape');
    // Closed, it gives the focus back to the document, which would take what is typed here meanwhile.
    await expect(options).toHaveCount(0);
    await expect(web.page.getByRole('textbox', { name: 'Document', exact: true })).toBeFocused();

    // Stop in the browser stops the reply on the computer.
    await box.fill('Please take your time');
    await box.press('Enter');
    await expect(panel.getByText('Thinking')).toBeVisible();
    await panel.getByRole('button', { name: 'Stop' }).click();
    await expect.poll(() => mac.evaluate(() => window.__llm.cancelled.length)).toBe(1);

    // The computer stops lending: the browser's chat says so, with nothing to set up there.
    await mac.close();
    await expect(panel.getByText('No computer is lending you its models.', { exact: false })).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole('button', { name: 'Set Up a Model…' })).toHaveCount(0);
  } finally {
    await web.context.close();
    await person.context.close();
  }
});

test('a computer lends its models only once it is turned on in Options › AI, under the name it is given', async ({ browser }) => {
  const person = await newPerson(browser, 'relay');
  const mac = await computer(person.context, false);
  const web = await browserOf(browser, person.email);
  try {
    await web.app.menu('File', 'New Chat');
    const panel = web.page.getByRole('complementary', { name: /^Chat: / });
    await expect(panel.getByText('No computer is lending you its models.', { exact: false })).toBeVisible({ timeout: 15_000 });

    const app = new App(mac);
    await app.menu('Tools', 'Options…');
    const options = mac.getByRole('dialog', { name: 'Options' });
    await options.getByRole('tab', { name: 'AI' }).click();
    // With the AI tab there are seven: they still sit on one row, none broken over two lines.
    const tabs = options.getByRole('tablist');
    const tabHeights = await options.getByRole('tab').evaluateAll((all) => all.map((tab) => tab.getBoundingClientRect().height));
    expect(new Set(tabHeights.map(Math.round)).size).toBe(1);
    expect((await tabs.boundingBox())!.height).toBeLessThan(tabHeights[0]! * 1.5 + 12);
    const name = options.getByRole('textbox', { name: 'This computer’s name' });
    await expect(name).toBeDisabled();
    await options.getByRole('checkbox', { name: 'Let my other devices use these models' }).check();
    await name.fill('Office iMac');
    await name.press('Tab');

    const model = panel.getByRole('button', { name: 'Model' });
    await expect(model).toContainText('qwen3-4b', { timeout: 15_000 });
    await model.click();
    await expect(web.page.getByText('Jan on Office iMac')).toBeVisible();
    await web.page.keyboard.press('Escape');

    // Turned off again, the browser loses them.
    await options.getByRole('checkbox', { name: 'Let my other devices use these models' }).uncheck();
    await expect(panel.getByText('No computer is lending you its models.', { exact: false })).toBeVisible({ timeout: 15_000 });
    expect(await mac.evaluate(() => localStorage.getItem('golem.ai.lend'))).toBeNull();
  } finally {
    await web.context.close();
    await person.context.close();
  }
});

test('the desktop app chats with another computer’s models as well as its own, and never lists its own twice', async ({ browser }) => {
  const person = await newPerson(browser, 'relay');
  const mac = await computer(person.context, true);
  // A second computer of the account: its own desktop app, lending its models too.
  const laptopContext = await browser.newContext();
  await signInAs(laptopContext, person.email);
  const laptop = await computer(laptopContext, true, { name: 'Laptop', label: 'Ollama', model: 'llama3' });
  try {
    const app = new App(laptop);
    await app.menu('File', 'New Chat');
    const panel = laptop.getByRole('complementary', { name: /^Chat: / });
    const model = panel.getByRole('button', { name: 'Model' });
    await expect(model).toContainText('llama3', { timeout: 15_000 });
    await model.click();
    const list = laptop.getByRole('listbox');
    await expect(list.getByText('Jan on Studio Mac')).toBeVisible({ timeout: 15_000 });
    // Its own models are listed once, as its own, not again as lent ones.
    await expect(list.getByText('Ollama on Laptop')).toHaveCount(0);
    await list.getByRole('option', { name: 'qwen3-4b' }).click();
    await expect(model).toContainText('qwen3-4b');

    const box = panel.getByRole('textbox', { name: 'Message' });
    await box.fill('Say hi');
    await box.press('Enter');
    await expect(panel.getByRole('log', { name: 'Conversation' }).locator('.wm-chat-reply strong')).toHaveText('Studio Mac');
    // The Mac's shell called its model; the laptop's own shell was asked nothing.
    expect((await mac.evaluate(() => window.__llm.bodies)).some((b) => b.includes('Say hi'))).toBe(true);
    expect((await laptop.evaluate(() => window.__llm.bodies)).some((b) => b.includes('Say hi'))).toBe(false);
  } finally {
    await laptopContext.close();
    await person.context.close();
  }
});

test('signed out, a browser has no AI at all', async ({ browser }) => {
  const context = await signedOutContext(browser);
  try {
    const page = await context.newPage();
    await aiOn(page);
    const app = new App(page);
    await app.goto('?doc=welcome');
    await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
    const item = (name: string) => page.getByRole('menu').getByRole('menuitem', { name: new RegExp(`^${name}`) });
    await expect(item('New Folder')).toBeVisible();
    await expect(item('New Chat')).toHaveCount(0);
  } finally {
    await context.close();
  }
});
