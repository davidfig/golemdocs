// Setting up a model on this computer (docs/ai-chat.md, "A model on this computer"), in the desktop app with a stand-in shell that
// plays Ollama: found missing, then installed but not running, then running; the recommended model downloaded with its progress
// and Cancel; Golem's copy made with its context window, set as the provider's context size and picked for the next chat; another
// model chosen; a shell too old for it; and the way in from Add a Model.
//
// `OLLAMA_E2E=1` also runs the last test against a real Ollama on this computer (localhost:11434), which downloads qwen3:4b if it
// isn't there: the page's calls go to it as the shell would send them.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';

const GIB = 1024 ** 3;

interface FakeOllama {
  /** What `ollama_status` says; changed by the test while the setup is open. `null`: the shell has no Ollama commands. */
  status: { installed: boolean; version: string | null; memory: number } | null;
  /** Models Ollama has. */
  installed: string[];
  /** Holds the download open after its first lines, until cancelled. */
  hold?: boolean;
  /** Providers already set up. */
  providers?: { id: string; kind: 'anthropic' | 'openai'; label: string; baseUrl: string; hasKey: boolean }[];
  /** Send each call on to the real Ollama at localhost:11434. */
  real?: boolean;
}

declare global {
  interface Window {
    __ollama: FakeOllama & { calls: [string, Record<string, unknown>][]; opened: number; cancelled: string[] };
  }
}

async function shell(page: Page, fake: FakeOllama): Promise<void> {
  await page.addInitScript((fake: FakeOllama) => {
    localStorage.setItem('word.vaultAsked', '1');
    // The AI features are behind a switch in Admin › Debug until they are released (client/src/chat/enabled.ts).
    localStorage.setItem('golem.debug', JSON.stringify({ ai: true }));
    const state = (window.__ollama = { ...fake, calls: [], opened: 0, cancelled: [] });
    const providers = [...(fake.providers ?? [])];
    const made = new Map<string, number>();
    const waiting = new Map<string, () => void>();
    class Channel {
      onmessage: (line: string) => void = () => {};
    }
    const later = (ms = 15) => new Promise((r) => setTimeout(r, ms));
    const ollama = async (path: string, body?: string): Promise<string> => {
      if (state.real) {
        const response = await fetch(`http://localhost:11434/api/${path}`, body ? { method: 'POST', body } : {});
        const text = await response.text();
        if (!response.ok) throw JSON.stringify({ status: response.status, body: text });
        return text;
      }
      const json = body ? JSON.parse(body) : {};
      if (path === 'tags') return JSON.stringify({ models: state.installed.map((name) => ({ name })) });
      if (path === 'show') {
        if (!state.installed.includes(json.model)) throw JSON.stringify({ status: 404, body: '{"error":"model not found"}' });
        const ctx = made.get(json.model);
        return JSON.stringify({ model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 }, parameters: `${ctx ? `num_ctx                        ${ctx}\n` : ''}temperature                    0.6` });
      }
      if (path === 'create') {
        made.set(json.model, json.parameters.num_ctx);
        state.installed.push(json.model);
        return '{"status":"success"}';
      }
      return '{}';
    };
    const invoke = async (command: string, args: Record<string, unknown> = {}) => {
      state.calls.push([command, args]);
      switch (command) {
        case 'ollama_status':
          if (!state.status) throw `Command ${command} not found`;
          if (state.real) {
            const version = await fetch('http://localhost:11434/api/version').then((r) => r.json()).then((v) => v.version as string, () => null);
            return { installed: true, version, memory: state.status.memory };
          }
          return state.status;
        case 'ollama_request':
          if (!state.status) throw `Command ${command} not found`;
          return ollama(args.path as string, args.body as string | undefined);
        case 'ollama_open_download':
          state.opened++;
          return null;
        case 'ollama_pull': {
          const channel = args.onEvent as Channel;
          if (state.real) {
            const response = await fetch('http://localhost:11434/api/pull', { method: 'POST', body: JSON.stringify({ model: args.model, stream: true }) });
            const text = await response.text();
            for (const line of text.split('\n').filter(Boolean)) channel.onmessage(line);
            return response.status;
          }
          const total = 5_200_000_000;
          channel.onmessage('{"status":"pulling manifest"}');
          for (const done of [0, 1_300_000_000, 2_600_000_000]) {
            await later();
            channel.onmessage(JSON.stringify({ status: 'pulling abc', digest: 'sha256:abc', total, completed: done }));
          }
          if (state.hold) {
            await new Promise<void>((r) => waiting.set(args.id as string, r));
            throw JSON.stringify({ status: 0, body: 'cancelled' });
          }
          for (const done of [3_900_000_000, total]) {
            await later();
            channel.onmessage(JSON.stringify({ status: 'pulling abc', digest: 'sha256:abc', total, completed: done }));
          }
          channel.onmessage('{"status":"verifying sha256 digest"}');
          channel.onmessage('{"status":"success"}');
          state.installed.push(args.model as string);
          return 200;
        }
        case 'llm_cancel':
          state.cancelled.push(args.id as string);
          waiting.get(args.id as string)?.();
          return null;
        case 'llm_providers':
          return providers;
        case 'llm_provider_save': {
          const input = args.input as { id?: string; kind: 'openai'; label: string; baseUrl: string };
          const saved = { id: input.id ?? `p${providers.length + 1}`, kind: input.kind, label: input.label, baseUrl: input.baseUrl, hasKey: false };
          const at = providers.findIndex((p) => p.id === saved.id);
          if (at >= 0) providers[at] = saved;
          else providers.push(saved);
          return saved;
        }
        case 'llm_provider_remove': {
          const at = providers.findIndex((p) => p.id === args.id);
          if (at >= 0) providers.splice(at, 1);
          return null;
        }
        case 'llm_models':
          return JSON.stringify({ object: 'list', data: state.installed.map((id) => ({ id, created: 1 })) });
        default:
          return null;
      }
    };
    (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke, Channel } };
  }, fake);
}

/** Tools › Options › AI, then Add a Model…: the dialog it opens, over Options. */
async function openAiOptions(app: { menu(a: string, b: string): Promise<void> }, page: Page) {
  await app.menu('Tools', 'Options');
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByRole('tab', { name: 'AI' }).click();
  await options.getByRole('button', { name: 'Add a Model…' }).click();
  return page.getByRole('dialog', { name: 'Add a Model' });
}

const setStatus = (page: Page, status: FakeOllama['status']) => page.evaluate((status) => void (window.__ollama.status = status), status);

test('from nothing installed to a working model: Get Ollama, then download the one recommended, with its window set', async ({ app, page }) => {
  await shell(page, { status: { installed: false, version: null, memory: 16 * GIB }, installed: [] });
  await app.goto('?doc=welcome');
  const dialog = await openAiOptions(app, page);
  // A new model starts on setting one up on this computer.
  await expect(dialog.getByRole('radio', { name: 'On This Computer' })).toHaveAttribute('aria-checked', 'true');
  const status = dialog.getByRole('status').filter({ hasText: 'Ollama' });
  await expect(status).toHaveText('Ollama isn’t installed on this computer.');
  await dialog.getByRole('button', { name: 'Get Ollama' }).click();
  await expect.poll(() => page.evaluate(() => window.__ollama.opened)).toBe(1);
  // It is looked for again while the setup is shown.
  await setStatus(page, { installed: true, version: null, memory: 16 * GIB });
  await expect(status).toHaveText('Ollama is installed but not running. Open Ollama to start it.');
  await setStatus(page, { installed: true, version: '0.40.19', memory: 16 * GIB });
  await expect(status).toHaveText('Ollama is running.');
  // 16 GB: the 8B model is recommended.
  await expect(dialog.getByText('This computer has 16 GB of memory, which suits Qwen3 8B.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Model' })).toContainText('Qwen3 8B, 5.2 GB (recommended)');
  await dialog.getByRole('button', { name: 'Download Qwen3 8B (5.2 GB)' }).click();
  // The download's progress, as a bar with its value; Cancel takes the keyboard.
  const bar = dialog.getByRole('progressbar', { name: 'Download progress' });
  await expect(bar).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await expect(dialog.getByRole('status').filter({ hasText: 'Qwen3 8B is ready' })).toHaveText('Qwen3 8B is ready, and reads up to 16,384 tokens at once. Start a chat to use it.');
  await expect(bar).toBeHidden();
  // Cancel went with the bar: the keyboard is back on the setup's button, which now uses the model Ollama has.
  await expect(dialog.getByRole('button', { name: 'Use Qwen3 8B' })).toBeFocused();
  // Golem's copy has the window, and the provider's context size is that window.
  const calls = await page.evaluate(() => window.__ollama.calls);
  expect(calls.find(([c]) => c === 'ollama_pull')![1]).toMatchObject({ model: 'qwen3:8b' });
  const create = calls.find(([c, a]) => c === 'ollama_request' && a.path === 'create')!;
  expect(JSON.parse(create[1].body as string)).toEqual({ model: 'qwen3:8b-16k', from: 'qwen3:8b', parameters: { num_ctx: 16384 }, stream: false });
  expect(calls.find(([c]) => c === 'llm_provider_save')![1]).toEqual({ input: { kind: 'openai', label: 'Ollama', baseUrl: 'http://localhost:11434/v1' } });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('golem.chat.context')!))).toEqual({ p1: 16384 });
  // Done: it is in the list of models, and a new chat starts with it.
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options.getByRole('list', { name: 'Models' }).getByText('Ollama', { exact: true })).toBeVisible();
  await expect(options.getByRole('button', { name: 'Add a Model…' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options).toBeHidden();
  await app.menu('File', 'New Chat');
  await expect(page.getByRole('complementary', { name: /^Chat: / }).getByRole('button', { name: 'Model' })).toContainText('qwen3:8b-16k');
});

test('Cancel stops the download and says so; the model can be downloaded again', async ({ app, page }) => {
  await shell(page, { status: { installed: true, version: '0.40.19', memory: 8 * GIB }, installed: [], hold: true });
  await app.goto('?doc=welcome');
  const dialog = await openAiOptions(app, page);
  await dialog.getByRole('button', { name: 'Download Qwen3 4B (2.5 GB)' }).click();
  const bar = dialog.getByRole('progressbar', { name: 'Download progress' });
  await expect(bar).toHaveAttribute('aria-valuenow', '50');
  await expect(dialog.getByText('2.6 GB of 5.2 GB')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'stopped' })).toHaveText('The download was stopped. Downloading again carries on where it left off.');
  await expect(bar).toBeHidden();
  expect(await page.evaluate(() => window.__ollama.cancelled.length)).toBe(1);
  await expect(dialog.getByRole('button', { name: 'Download Qwen3 4B (2.5 GB)' })).toBeEnabled();
  // Nothing was set up.
  expect(await page.evaluate(() => window.__ollama.calls.some(([c]) => c === 'llm_provider_save'))).toBe(false);
});

test('another model can be picked; one Ollama has already is used without downloading, on the Ollama provider there is', async ({ app, page }) => {
  const OLLAMA = { id: 'p9', kind: 'openai' as const, label: 'My Ollama', baseUrl: 'http://127.0.0.1:11434/v1', hasKey: false };
  await shell(page, { status: { installed: true, version: '0.40.19', memory: 64 * GIB }, installed: ['qwen3:8b', 'llama3.2:latest'], providers: [OLLAMA] });
  await app.goto('?doc=welcome');
  const dialog = await openAiOptions(app, page);
  // With a model set up already, Add a Model still offers this computer first.
  await expect(dialog.getByRole('radio', { name: 'On This Computer' })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radio', { name: 'On This Computer' })).toBeFocused();
  const model = dialog.getByRole('button', { name: 'Model' });
  await expect(model).toContainText('Qwen3 30B (A3B), 19 GB (recommended)');
  await model.click();
  const list = page.getByRole('listbox');
  await expect(list.getByRole('option', { name: 'llama3.2:latest' })).toBeVisible();
  await list.getByRole('option', { name: 'Qwen3 8B, 5.2 GB' }).click();
  await dialog.getByRole('button', { name: 'Use Qwen3 8B' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'is ready' })).toContainText('reads up to 40,960 tokens');
  // 64 GB would give 64k, but Qwen3 8B takes no more than 40,960.
  const calls = await page.evaluate(() => window.__ollama.calls.map(([c]) => c));
  expect(calls).not.toContain('ollama_pull');
  expect(calls).not.toContain('llm_provider_save');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('golem.chat.context')!))).toEqual({ p9: 40960 });
  expect(await page.evaluate(() => localStorage.getItem('golem.chat.model'))).toBe('p9\nqwen3:8b-40k');
  // Done closes it, back on Add a Model… in Options.
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Options' }).getByRole('button', { name: 'Add a Model…' })).toBeFocused();
});

test('a model is changed in its own dialog: Escape leaves it as it was, Save keeps the change; Remove asks, then takes it off the list', async ({ app, page }) => {
  const JAN = { id: 'p4', kind: 'openai' as const, label: 'Jan', baseUrl: 'http://localhost:1337/v1', hasKey: false };
  await shell(page, { status: { installed: true, version: '0.40.19', memory: 16 * GIB }, installed: [], providers: [JAN] });
  await app.goto('?doc=welcome');
  await app.menu('Tools', 'Options');
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByRole('tab', { name: 'AI' }).click();
  const models = options.getByRole('list', { name: 'Models' });
  await expect(models.getByRole('listitem')).toHaveCount(1);
  await expect(models).toContainText('http://localhost:1337/v1');
  await options.getByRole('button', { name: 'Edit Jan' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit Jan' });
  // A model being changed is what it is: no setting up on this computer, and its name has the keyboard.
  await expect(edit.getByRole('radio', { name: 'On This Computer' })).toHaveCount(0);
  await expect(edit.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await expect(edit.getByRole('textbox', { name: 'Address' })).toHaveValue('http://localhost:1337/v1');
  // Escape closes only this dialog, and the keyboard goes back to Edit.
  await page.keyboard.press('Escape');
  await expect(edit).toBeHidden();
  await expect(options).toBeVisible();
  await expect(options.getByRole('button', { name: 'Edit Jan' })).toBeFocused();
  // Enter in a field saves.
  await options.getByRole('button', { name: 'Edit Jan' }).click();
  await edit.getByRole('spinbutton', { name: 'Context size (tokens)' }).fill('32768');
  await edit.getByRole('spinbutton', { name: 'Context size (tokens)' }).press('Enter');
  await expect(edit).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('golem.chat.context')!))).toEqual({ p4: 32768 });
  // Remove asks first: Cancel keeps it (and the keyboard on its Remove), Remove takes it off.
  await options.getByRole('button', { name: 'Remove Jan' }).click();
  const sure = page.getByRole('alertdialog', { name: 'Remove Jan?' });
  await sure.getByRole('button', { name: 'Cancel' }).click();
  await expect(sure).toBeHidden();
  await expect(options.getByRole('button', { name: 'Remove Jan' })).toBeFocused();
  await options.getByRole('button', { name: 'Remove Jan' }).click();
  await sure.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(models.getByText('No models yet.', { exact: false })).toBeVisible();
  await expect(options.getByRole('button', { name: 'Add a Model…' })).toBeFocused();
});

test('a shell too old for the setup says to update the app', async ({ app, page }) => {
  await shell(page, { status: null, installed: [] });
  await app.goto('?doc=welcome');
  const dialog = await openAiOptions(app, page);
  await expect(dialog.getByRole('status').filter({ hasText: 'Update' })).toHaveText('Update the Golem Docs app to chat with a model.');
  // The other kinds still work as before.
  await dialog.getByRole('radio', { name: 'Other Server' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Address' })).toBeVisible();
});

test('with a real Ollama: qwen3:4b is set up with an 8k window that Ollama reports', async ({ app, page }) => {
  test.skip(!process.env.OLLAMA_E2E, 'needs Ollama running on this computer (OLLAMA_E2E=1)');
  test.setTimeout(15 * 60_000);
  await shell(page, { status: { installed: true, version: null, memory: 8 * GIB }, installed: [], real: true });
  await app.goto('?doc=welcome');
  const dialog = await openAiOptions(app, page);
  await dialog.getByRole('button', { name: /^(Download|Use) Qwen3 4B/ }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Qwen3 4B is ready' })).toBeVisible({ timeout: 14 * 60_000 });
  const show = await page.evaluate(() => fetch('http://localhost:11434/api/show', { method: 'POST', body: '{"model":"qwen3:4b-8k"}' }).then((r) => r.json()));
  expect(show.parameters).toMatch(/num_ctx\s+8192/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('golem.chat.context')!))).toEqual({ p1: 8192 });
});
