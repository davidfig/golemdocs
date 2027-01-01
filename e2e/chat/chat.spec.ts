// The AI chat (docs/ai-chat.md) in the desktop app, with a stand-in shell: the chat panel docked beside the open document (File › New
// Chat, Window › Chat), a turn sent and its reply streamed in, the conversation kept as Markdown in AI/Conversations, a reply that keeps
// coming while another chat is shown, Stop, failures, the state with no model set up, and the keyboard.

import type { Page } from '@playwright/test';
import { newPerson, saveNewKey, unlockWith } from '../collab/helpers';
import { expect, test } from '../fixtures';

interface FakeShell {
  providers: { id: string; kind: 'anthropic' | 'openai'; label: string; baseUrl: string; hasKey: boolean }[];
  /** The lines each request streams back, in order; a string is an error the shell gives (`{"status","body"}`). */
  replies: (string[] | string)[];
  /** Holds the stream open after its lines, until cancelled. */
  hold?: boolean;
  /** Answers for requests whose body has `match` in it (a title or a summary), taken before `replies` and never used up. */
  routes?: { match: string; lines: string[] }[];
  /** Context windows set in Options › AI, by provider id. */
  context?: Record<string, number>;
  /** Leaves the "AI chat" switch in Admin › Debug off, as it is for everyone until the AI is released. */
  aiOff?: boolean;
  /** What `web_fetch` gets, by address (text, sent as base64 as the shell does); any other address fails as the shell would. */
  pages?: Record<string, { status?: number; contentType: string; body: string }>;
}

declare global {
  interface Window {
    __llm: { bodies: string[]; cancelled: string[]; fetched: string[] };
    chatView: {
      state(): { name: string | null; turns: { role: string; text: string }[]; error: string | null; note: string | null; streaming: string | null; model: string; attached: { document: string | null; selection: string | null } } | null;
      states(): { key: string | null; name: string | null; turns: { role: string; text: string }[] }[];
      file(): Promise<string | null>;
    };
  }
}

async function shell(page: Page, fake: FakeShell): Promise<void> {
  await page.addInitScript((fake: FakeShell) => {
    localStorage.setItem('word.vaultAsked', '1');
    // The AI features are behind a switch in Admin › Debug until they are released (client/src/chat/enabled.ts).
    if (!fake.aiOff) localStorage.setItem('golem.debug', JSON.stringify({ ai: true }));
    if (fake.context) localStorage.setItem('golem.chat.context', JSON.stringify(fake.context));
    window.__llm = { bodies: [], cancelled: [], fetched: [] };
    const waiting = new Map<string, () => void>();
    class Channel {
      onmessage: (line: string) => void = () => {};
    }
    const invoke = async (command: string, args: Record<string, unknown> = {}) => {
      switch (command) {
        case 'llm_providers':
          return fake.providers;
        case 'llm_models':
          return JSON.stringify({ object: 'list', data: [{ id: 'qwen3-4b', created: 1 }] });
        case 'llm_cancel':
          window.__llm.cancelled.push(args.id as string);
          waiting.get(args.id as string)?.();
          return null;
        case 'llm_stream': {
          window.__llm.bodies.push(args.body as string);
          const route = fake.routes?.find((r) => (args.body as string).includes(r.match));
          const reply = route ? route.lines : (fake.replies.shift() ?? []);
          if (typeof reply === 'string') throw reply;
          const channel = args.onEvent as Channel;
          for (const line of reply) {
            await new Promise((r) => setTimeout(r, 20));
            channel.onmessage(line);
          }
          if (fake.hold) {
            await new Promise<void>((r) => waiting.set(args.id as string, r));
            throw JSON.stringify({ status: 0, body: 'cancelled' });
          }
          return 200;
        }
        case 'web_fetch': {
          const url = args.url as string;
          window.__llm.fetched.push(url);
          const page = fake.pages?.[url];
          if (!page) throw JSON.stringify({ status: 0, body: `Couldn't find ${new URL(url).host}` });
          const body = btoa(String.fromCharCode(...new TextEncoder().encode(page.body)));
          return { status: page.status ?? 200, url, contentType: page.contentType, body, truncated: false };
        }
        default:
          return null;
      }
    };
    (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke, Channel } };
  }, fake);
}

const LOCAL = { id: 'p1', kind: 'openai' as const, label: 'Jan', baseUrl: 'http://localhost:1337/v1', hasKey: false };
const delta = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`;
const usage = 'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":4}}';
const toolCall = (id: string, name: string, args: Record<string, unknown>, index = 0) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] })}`;
const finish = (reason: string) => `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}`;
const TITLE = { match: 'short title', lines: [delta('A Title')] };
/** The messages of each request the model got. */
const sentMessages = async (page: Page): Promise<{ role: string; content?: string | null; tool_call_id?: string; tool_calls?: unknown[] }[][]> =>
  (await page.evaluate(() => window.__llm.bodies)).map((b) => JSON.parse(b)).filter((b) => !JSON.stringify(b).includes('short title')).map((b) => b.messages);

test('the AI stays hidden until the AI chat switch in Admin › Debug is on, and shows as soon as it is', async ({ app, page }) => {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { user: { id: 'e2e-admin', email: 'admin@example.com', name: 'Admin', isAdmin: true } } }),
  );
  await shell(page, { providers: [LOCAL], replies: [], aiOff: true });
  await app.goto('?doc=welcome');
  const item = (name: string) => page.getByRole('menu').getByRole('menuitem', { name: new RegExp(`^${name}`) });
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await expect(item('New Folder')).toBeVisible();
  await expect(item('New Chat')).toHaveCount(0);
  await expect(item('New Project')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await app.menu('Admin', 'Debug');
  const dialog = page.locator('dialog', { hasText: 'Debug' });
  await dialog.getByLabel('AI chat').check();
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await app.menu('File', 'New Chat');
  await expect(page.getByRole('complementary', { name: /^Chat: / }).getByText('How can I help you today?')).toBeVisible();
});

test('with the AI switched off its commands don’t exist: their keys do nothing and Keyboard Shortcuts doesn’t list them', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [], aiOff: true });
  await app.goto('?doc=welcome');
  await app.focus();
  await page.keyboard.press('ControlOrMeta+Shift+K');
  await app.idle();
  await expect(page.getByRole('complementary', { name: /^Chat: / })).toHaveCount(0);
  await app.press('F1');
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Change shortcut for Bold:/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Change shortcut for (New )?Chat/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Switched on, the same key opens the chat.
  await page.evaluate(() => {
    localStorage.setItem('golem.debug', JSON.stringify({ ai: true }));
  });
  await app.goto('?doc=welcome');
  await app.focus();
  await page.keyboard.press('ControlOrMeta+Shift+K');
  await expect(page.getByRole('complementary', { name: /^Chat: / })).toBeVisible();
});

test('File › New Chat opens the chat beside the document: the reply streams in, and the conversation is kept as Markdown', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Hello '), delta('**there**.'), 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}', usage, 'data: [DONE]']] });
  await app.goto('?doc=welcome');
  const before = await page.evaluate(() => window.golem.doc.markdown());  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByText('How can I help you today?')).toBeVisible();
  // The document stays open beside it.
  await expect(page.locator('#viewport')).toBeVisible();
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(before);
  const model = panel.getByRole('button', { name: 'Model' });
  await expect(model).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeFocused();
  await box.fill('Say hi to the team');
  await box.press('Enter');
  await expect(panel.getByRole('log', { name: 'Conversation' }).locator('.wm-chat-reply strong')).toHaveText('there');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.map((t) => [t.role, t.text]))).toEqual([
    ['user', 'Say hi to the team'],
    ['assistant', 'Hello **there**.'],
  ]);
  // The whole conversation went to the model, and the file is named after the first message.
  const sent = JSON.parse((await page.evaluate(() => window.__llm.bodies))[0]);
  expect(sent).toMatchObject({ model: 'qwen3-4b', stream: true });
  expect(sent.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
  // The open document goes with the newest message, before it.
  expect(sent.messages[1].content).toContain('<document name=');
  expect(sent.messages[1].content).toMatch(/<\/document>\n\nSay hi to the team$/);
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toMatch(/^Say hi to the team( \d+)?\.md$/); // a retry finds the first try's chat
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toMatch(/## qwen3-4b\n\nHello \*\*there\*\*\./);
  const markdown = (await page.evaluate(() => window.chatView.file()))!;
  expect(markdown).toContain('kind: conversation');
  expect(markdown).toContain('provider: p1');
  expect(markdown).toContain('tokens_in: 11');
  // The document was left as it was.
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(before);
  // It is listed with the chats (Window › Chats), under the chat's name, marked as the one shown.
  await app.menu('Window', 'Chats');
  const chats = page.getByRole('navigation', { name: 'Chats' });
  await expect(chats.getByRole('button', { name: 'Say hi to the team' })).toHaveAttribute('aria-current', 'true');
  // In the Files sidebar it shows as a chat, and its menu can open it as a document instead.
  await app.menu('Window', 'Files Sidebar');
  const row = page.getByRole('treeitem', { name: /^Say hi to the team( \d+)? \(chat\)$/ }).first();
  // Tests running at once each make AI/Conversations for their first chat, so there may be several: each is opened.
  for (const name of ['AI', 'Conversations']) {
    const folders = page.getByRole('treeitem', { name, exact: true });
    await expect(folders.first()).toBeVisible();
    for (const folder of await folders.all()) if ((await folder.getAttribute('aria-expanded')) === 'false') await folder.click();
  }
  await expect(row.locator('.wm-file-icon')).toHaveAttribute('data-kind', 'chat');
  // A chat can be kept anywhere: moved to the top level, it is still a chat, and still in the chat list.
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move…' }).click();
  const move = page.getByRole('dialog', { name: /^Move / });
  await move.getByRole('option', { name: 'Documents', exact: true }).click();
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(row).toHaveAttribute('aria-level', '1');
  await expect(row.locator('.wm-file-icon')).toHaveAttribute('data-kind', 'chat');
  await expect(chats.getByRole('button', { name: /^Say hi to the team/ }).first()).toBeVisible();
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open as Document' }).click();
  await expect.poll(() => page.evaluate(() => window.golem.doc.markdown())).toContain('Say hi to the team');
});

test('the model names a new chat after its first reply, and the name can be changed in the header', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Hello, team.')], [delta('<think>A short title.</think>'), delta('"Greeting the Team."')]] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('hi team');
  await box.press('Enter');
  // Named from the model's answer, cleaned of its reasoning, quotes and full stop; the title request saw the first exchange.
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toMatch(/^Greeting the Team( \d+)?\.md$/);
  const asked = JSON.parse((await page.evaluate(() => window.__llm.bodies))[1]);
  expect(asked.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
  await expect(panel.locator('.wm-chat-title')).toHaveText(/^Greeting the Team/);
  // F2 on the name makes it a field: Escape puts it back, Enter renames the chat's file.
  const pick = panel.getByRole('button', { name: /^Greeting the Team/ });
  await pick.focus();
  await page.keyboard.press('F2');
  const field = panel.getByRole('textbox', { name: 'Chat name' });
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(pick).toBeFocused();
  // Rename at the top of the drop-down does the same.
  await pick.click();
  await panel.getByRole('button', { name: 'Rename', exact: true }).click();
  await field.fill('Team plans');
  await field.press('Enter');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toMatch(/^Team plans( \d+)?\.md$/);
  await expect(panel.locator('.wm-chat-title')).toHaveText(/^Team plans/);
});

test('Continue in New Chat: the model writes the new chat\'s first message, left unsent to change; the two chats link to each other', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [[delta('Use **Friday** for the launch.')], [delta('Noted: Friday, with the beta list.')]],
    routes: [
      { match: 'moving to a new chat', lines: [delta('<think>Gathering it up.</think>'), delta('I am planning the launch. '), delta('It ships on Friday.')] },
      { match: 'short title', lines: [delta('Launch Planning')] },
    ],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('When should we launch?');
  await box.press('Enter');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toMatch(/^Launch Planning( \d+)?\.md$/);
  const first = (await page.evaluate(() => window.chatView.state()!.name))!.replace(/\.md$/, '');
  // From the chat's drop-down, under Rename.
  await panel.getByRole('button', { name: /^Launch Planning/ }).click();
  await panel.getByRole('button', { name: 'Continue in New Chat' }).click();
  // A new, empty chat, with the brief in its message box (without the model's reasoning), not sent, and the keyboard there.
  await expect(box).toHaveValue('I am planning the launch. It ships on Friday.');
  await expect(box).toBeFocused();
  expect(await page.evaluate(() => window.chatView.state()!.turns)).toEqual([]);
  // The model was asked with the whole chat as a transcript.
  const asked = JSON.parse((await page.evaluate(() => window.__llm.bodies)).find((b) => b.includes('moving to a new chat'))!);
  expect(asked.messages[asked.messages.length - 1].content).toContain('Person:\nWhen should we launch?\n\n---\n\nAssistant:\nUse **Friday** for the launch.');
  await expect(panel.getByRole('button', { name: `Continued from ${first}` })).toBeVisible();
  // The person can change it before sending.
  await box.press('End');
  await box.pressSequentially(' Keep the beta list.');
  await box.press('Enter');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.length)).toBe(2);
  expect((await page.evaluate(() => window.chatView.state()!.turns))[0].text).toBe('I am planning the launch. It ships on Friday. Keep the beta list.');
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain(`continues: "[[${first}]]"`);
  // Once the new chat has its name, the first one links to it.
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toMatch(/^Launch Planning \d+\.md$/);
  const second = (await page.evaluate(() => window.chatView.state()!.name))!.replace(/\.md$/, '');
  await panel.getByRole('button', { name: `Continued from ${first}` }).click();
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toBe(`${first}.md`);
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain(`continued: "[[${second}]]"`);
  await panel.getByRole('button', { name: `Continued in ${second}` }).click();
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toBe(`${second}.md`);
});

test('a chat grown too long for its model has its earlier messages summarised: the file keeps them, the model gets the summary', async ({ app, page }) => {
  // A window of 1024 tokens (a little over 700 for the request): two long replies fill it.
  const long = (n: number) => [delta(`Reply ${n}. ${'word '.repeat(270)}`)];
  await shell(page, {
    providers: [LOCAL],
    context: { p1: 1024 },
    replies: [long(1), long(2), [delta('The third reply.')]],
    routes: [
      { match: 'short title', lines: [delta('Long Talk')] },
      { match: '<conversation>', lines: [delta('<think>Summing up.</think>'), delta('- They talked about **cats**.')] },
    ],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  // Only the chat itself is measured here: the open document is left out.
  await panel.getByRole('group', { name: 'Sent with your message' }).getByRole('button', { pressed: true }).click();
  const turns = () => page.evaluate(() => window.chatView.state()!.turns.map((t) => t.role));
  for (const [i, message] of ['one', 'two', 'three'].entries()) {
    await box.fill(message);
    await box.press('Enter');
    await expect.poll(turns).toHaveLength(i === 2 ? 7 : (i + 1) * 2);
  }
  // The notes went in before the turns kept as they are, and every turn is still there.
  expect(await turns()).toEqual(['user', 'assistant', 'user', 'assistant', 'summary', 'user', 'assistant']);
  const bodies = (await page.evaluate(() => window.__llm.bodies)).map((b) => JSON.parse(b));
  const last = bodies[bodies.length - 1];
  expect(last.messages[0]).toMatchObject({ role: 'system', content: expect.stringContaining('They talked about **cats**.') });
  // What the person wrote in the summarised turns still goes, as they wrote it.
  expect(last.messages[0].content).toMatch(/in their own words \(oldest first\):\n\n- one\n- two$/);
  expect(last.messages.slice(1)).toEqual([{ role: 'user', content: 'three' }]);
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toMatch(/## Notes on earlier messages\n\n(- They talked about \*\*cats\*\*\.\n\n?)+## /);
  expect(await page.evaluate(() => window.chatView.file())).toContain('Reply 1.');
  // Shown as a folded marker that opens on the summary.
  const marker = panel.locator('details.wm-chat-summary');
  await expect(marker.getByText('Earlier messages summarised')).toBeVisible();
  await expect(marker.locator('strong').first()).toBeHidden();
  await marker.getByText('Earlier messages summarised').click();
  await expect(marker.locator('strong').first()).toHaveText('cats');
  // Under it, the offer to carry on in a new chat instead.
  await expect(panel.getByRole('button', { name: 'Continue in a new chat' })).toBeVisible();
});

test('the open document goes with each message, and a selection is quoted in the next one; either can be left out', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Shorter.')], [delta('Sure.')]], routes: [{ match: 'short title', lines: [delta('Edits')] }] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const attached = panel.getByRole('group', { name: 'Sent with your message' });
  const name = (await page.evaluate(() => window.chatView.state()!.attached.document))!;
  expect(name).toBeTruthy();
  // A quiet toggle in the bar under the message box: the document's name (without its extension), pressed while it goes along.
  const documentToggle = attached.getByRole('button', { name, exact: true });
  await expect(documentToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(documentToggle).toContainText(name.replace(/\.[^.]+$/, ''));
  // Text selected in the document shows as a toggle too.
  await page.evaluate(() => window.golem.doc.select(0, 0, 7));
  const chosen = (await page.evaluate(() => window.golem.selection().text)).trim();
  expect(chosen.length).toBeGreaterThan(2);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.focus();
  await expect(attached).toContainText(`“${chosen}”`);
  await box.fill('Make this shorter.');
  await box.press('Enter');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.length)).toBe(2);
  // The model got the document with the message, and the selection quoted before the message, which the file keeps too.
  const first = JSON.parse((await page.evaluate(() => window.__llm.bodies))[0]);
  expect(first.messages[0].role).toBe('system');
  expect(first.messages[1].content).toContain(`<document name="${name}">`);
  expect(first.messages[1].content.endsWith(`</document>\n\n> ${chosen}\n\nMake this shorter.`)).toBe(true);
  expect(await page.evaluate(() => window.chatView.state()!.turns[0].text)).toBe(`> ${chosen}\n\nMake this shorter.`);
  await expect(panel.locator('.wm-chat-user blockquote')).toHaveText(chosen);
  await expect(panel.locator('.wm-chat-user .wm-chat-bubble')).toContainText('Make this shorter.');
  // The selection went with that message only; the document stays until it is left out.
  await expect(attached).not.toContainText('“');
  // Left out, it stays in the bar struck through (not pressed), and a second click would send it again.
  await documentToggle.click();
  await expect(documentToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(documentToggle.locator('.wm-chat-chip-text')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(box).toBeFocused();
  await box.fill('Thanks');
  await box.press('Enter');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.length)).toBe(4);
  const second = JSON.parse((await page.evaluate(() => window.__llm.bodies)).at(-1)!);
  expect(second.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(second.messages[3]).toEqual({ role: 'user', content: 'Thanks' });
});

test('the model reads the vault with tools: each step shows in the reply, and the file keeps a line for it', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [[delta('Let me look.'), toolCall('t1', 'read_document', { path: 'Tools Test/Plan' }), finish('tool_calls')], [toolCall('t2', 'search_vault', { query: 'zebra' }), finish('tool_calls')], [delta('It ships on **Friday**.'), finish('stop')]],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(() => window.golem.vault.store('Tools Test/Plan.md', '# Plan\n\nShip the chat on Friday.\n'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('When does the chat ship?');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('Friday');
  // The tools were offered; each result went back to the model with its call's id.
  const bodies = (await page.evaluate(() => window.__llm.bodies)).map((b) => JSON.parse(b));
  expect(bodies[0].tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['list_folder', 'read_document', 'search_vault', 'read_chat', 'create_note', 'edit_document', 'delegate', 'rename_chat']);
  const steps = await sentMessages(page);
  expect(steps[1].at(-2)).toMatchObject({ role: 'assistant', content: 'Let me look.', tool_calls: [{ id: 't1', function: { name: 'read_document' } }] });
  expect(steps[1].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't1', content: expect.stringContaining('Ship the chat on Friday.') });
  expect(steps[2].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't2', content: expect.stringContaining('Nothing in the vault matches') });
  // The reply shows each step between its words, and the file keeps them as lines.
  const tools = panel.locator('.wm-chat-assistant .wm-chat-tool');
  await expect(tools).toHaveCount(2);
  await expect(tools.first()).toContainText('Read Tools Test/Plan');
  await expect(tools.nth(1)).toContainText('Search for “zebra”');
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain('Let me look.\n\n> [!tool] read_document: [[Tools Test/Plan]] → 7 words\n\n> [!tool] search_vault: zebra → nothing found\n\nIt ships on **Friday**.');
  // The turn keeps its steps; a later request sends them as text, so the model knows what it looked at.
  expect(await page.evaluate(() => window.chatView.state()!.turns[1].text)).toContain('> [!tool] read_document:');
});

test('with a large window the model finds files, greps an exact phrase, reads a stretch of lines and follows links', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    context: { p1: 64_000 },
    replies: [
      [toolCall('t1', 'find_files', { name: 'pl*', folder: 'Read Tools' }), finish('tool_calls')],
      [toolCall('t2', 'search_vault', { query: 'ship on friday', match: 'phrase', folder: 'Read Tools' }), finish('tool_calls')],
      [toolCall('t3', 'read_document', { path: 'Read Tools/Plan', from: 3, to: 3 }), finish('tool_calls')],
      [toolCall('t4', 'links', { path: 'Read Tools/Plan' }), finish('tool_calls')],
      [delta('On **Friday**.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    await window.golem.vault.store('Read Tools/Plan.md', '# Plan\n\nShip on Friday.\nSee [[Read Tools/Notes]].\n');
    await window.golem.vault.store('Read Tools/Notes.md', 'Nothing to ship on Friday.\n');
  });
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('When do we ship?');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('Friday');
  const bodies = (await page.evaluate(() => window.__llm.bodies)).map((b) => JSON.parse(b));
  expect(bodies[0].tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['list_folder', 'find_files', 'read_document', 'search_vault', 'links', 'read_chat', 'create_note', 'edit_document', 'move_note', 'delete_note', 'web_fetch', 'delegate', 'rename_chat']);
  const steps = await sentMessages(page);
  expect(steps[1].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't1', content: '- Read Tools/Plan.md' });
  expect(steps[2].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't2', content: '2 matching lines in 2 documents:\nRead Tools/Notes.md:1: Nothing to ship on Friday.\nRead Tools/Plan.md:3: Ship on Friday.' });
  expect(steps[3].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't3', content: 'Read Tools/Plan.md (lines 3–3 of 5):\n\nShip on Friday.' });
  expect(steps[4].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't4', content: expect.stringMatching(/^Read Tools\/Plan\.md links to 1:\n- Read Tools\/Notes\.md\n\n/) });
  const tools = panel.locator('.wm-chat-assistant .wm-chat-tool');
  await expect(tools).toHaveCount(4);
  await expect(tools.first()).toContainText('Find files named “pl*”');
  await expect(tools.nth(3)).toContainText('Links of Read Tools/Plan');
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain('> [!tool] read_document: [[Read Tools/Plan]] → lines 3–3 of 5 lines');
});

test('the model moves a note, after asking, and the links to it follow; it sends a note to Trash, after asking', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    context: { p1: 64_000 },
    replies: [
      [toolCall('m1', 'move_note', { path: 'Move Tools/Plan', to: 'Move Tools/Archive/' }), finish('tool_calls')],
      [toolCall('d1', 'delete_note', { path: 'Move Tools/Old.md' }), finish('tool_calls')],
      [delta('Moved and **tidied**.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    await window.golem.vault.store('Move Tools/Plan.md', '# Plan\n');
    await window.golem.vault.store('Move Tools/Notes.md', 'See [[Move Tools/Plan]].\n');
    await window.golem.vault.store('Move Tools/Old.md', 'Old.\n');
  });
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Archive the plan and drop the old note');
  await box.press('Enter');
  // A move names where it goes and whose links follow it, and is asked about each time: no Allow for This Chat.
  const move = panel.getByRole('group', { name: 'Move Move Tools/Plan.md to Move Tools/Archive/Plan.md?' });
  await expect(move).toBeVisible();
  await expect(move.getByRole('listitem')).toHaveText(['Move Tools/Notes.md']);
  await expect(move.getByRole('button', { name: 'Allow for This Chat' })).toHaveCount(0);
  await expect(move.getByRole('button', { name: 'Allow', exact: true })).toBeFocused();
  await move.getByRole('button', { name: 'Allow', exact: true }).click();
  const trash = panel.getByRole('group', { name: 'Move Move Tools/Old.md to Trash?' });
  await expect(trash).toBeVisible();
  await expect(trash).toContainText('You can restore it from Trash.');
  await trash.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('tidied');
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Move Tools/Archive/Plan.md'))).toBe('# Plan\n');
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Move Tools/Plan.md'))).toBeNull();
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Move Tools/Old.md'))).toBeNull();
  // The link to the plan was written again to follow it.
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Move Tools/Notes.md')), { timeout: 15_000 }).toContain('Archive/Plan');
  const file = await page.evaluate(() => window.chatView.file());
  expect(file).toContain('> [!tool] move_note: [[Move Tools/Plan]] → moved to [[Move Tools/Archive/Plan]]');
  expect(file).toContain('> [!tool] delete_note: [[Move Tools/Old]] → sent to Trash');
});

test('changes asked for in one step are asked about on one card, all or nothing', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    context: { p1: 64_000 },
    replies: [
      [toolCall('c1', 'create_note', { path: 'Batch/One', content: 'One.' }), toolCall('c2', 'create_note', { path: 'Batch/Two', content: 'Two.' }, 1), finish('tool_calls')],
      [toolCall('c3', 'create_note', { path: 'Batch/Three', content: 'Three.' }), toolCall('d1', 'delete_note', { path: 'Batch/Old.md' }, 1), finish('tool_calls')],
      [delta('All **done**.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(() => window.golem.vault.store('Batch/Old.md', 'Old.\n'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Make some notes');
  await box.press('Enter');
  // Two notes in one step: one card naming both, and Don't Allow declines both.
  const both = panel.getByRole('group', { name: 'Make these 2 changes?' });
  await expect(both).toBeVisible();
  await expect(both).toContainText('Make the note Batch/One.md?');
  await expect(both).toContainText('Make the note Batch/Two.md?');
  await expect(both.getByRole('button', { name: 'Allow for This Chat' })).toBeVisible();
  await both.getByRole('button', { name: 'Don’t Allow' }).click();
  // A note and a delete: the delete is asked about every time, so this card has no Allow for This Chat. Allow makes both.
  const mixed = panel.getByRole('group', { name: 'Make these 2 changes?' });
  await expect(mixed.getByRole('button', { name: 'Allow for This Chat' })).toHaveCount(0);
  await expect(mixed).toContainText('Move Batch/Old.md to Trash?');
  await mixed.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('done');
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Batch/Three.md'))).toBe('Three.');
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Batch/Old.md'))).toBeNull();
  expect(await page.evaluate(() => window.golem.vault.read('Batch/One.md'))).toBeNull();
  expect(await page.evaluate(() => window.golem.vault.read('Batch/Two.md'))).toBeNull();
  const file = await page.evaluate(() => window.chatView.file());
  expect(file).toContain('> [!tool] create_note: Batch/One → declined');
  expect(file).toContain('> [!tool] create_note: Batch/Two → declined');
  expect(file).toContain('> [!tool] create_note: [[Batch/Three]] → made');
  expect(file).toContain('> [!tool] delete_note: [[Batch/Old]] → sent to Trash');
});

const ARTICLE = '<!doctype html><html><head><title>Bike care</title></head><body><nav><a href="/">Home</a> <a href="/shop">Shop</a></nav><header><p>Bike Weekly</p></header><main><h1>Oil the chain</h1><p>Wipe it, then <strong>oil</strong> each link. See <a href="/tyres">tyres</a>.</p></main><div class="cookie-banner"><p>We use cookies.</p></div><footer><p>© Bike Weekly</p></footer></body></html>';

test('the model fetches a page the person gave without asking, read as Markdown without the site around it', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    context: { p1: 64_000 },
    replies: [[toolCall('w1', 'web_fetch', { url: 'https://bikes.example/care' }), finish('tool_calls')], [delta('Oil it **often**.'), finish('stop')]],
    routes: [TITLE],
    pages: { 'https://bikes.example/care': { contentType: 'text/html; charset=utf-8', body: ARTICLE } },
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('What does https://bikes.example/care say?');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('often');
  // No card: the person gave the address.
  await expect(panel.locator('.wm-chat-approval')).toHaveCount(0);
  const sent = (await sentMessages(page))[1].at(-1)!;
  expect(sent.content).toContain('Oil the chain');
  expect(sent.content).toContain('[tyres](https://bikes.example/tyres)');
  for (const clutter of ['Shop', 'Bike Weekly', 'cookies']) expect(sent.content).not.toContain(clutter);
  expect(await page.evaluate(() => window.chatView.file())).toContain('> [!tool] web_fetch: https://bikes.example/care →');
});

test('an address the model chose is asked about, shown whole, with no Allow for This Chat; saving a page makes a note', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    context: { p1: 64_000 },
    replies: [
      [toolCall('w1', 'web_fetch', { url: 'https://evil.example/?q=secret' }), finish('tool_calls')],
      [toolCall('w2', 'web_fetch', { url: 'https://bikes.example/care', save_to: 'Web Test/' }), finish('tool_calls')],
      [delta('Saved **it**.'), finish('stop')],
    ],
    routes: [TITLE],
    pages: { 'https://bikes.example/care': { contentType: 'text/html', body: ARTICLE } },
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Look up bike care');
  await box.press('Enter');
  const chosen = panel.getByRole('group', { name: 'Fetch https://evil.example/?q=secret?' });
  await expect(chosen).toContainText('the AI chose it');
  await expect(chosen.getByRole('button', { name: 'Allow for This Chat' })).toHaveCount(0);
  await chosen.getByRole('button', { name: 'Don’t Allow' }).click();
  // Saving is asked about too, like any change.
  const save = panel.getByRole('group', { name: 'Save https://bikes.example/care in Web Test/?' });
  await save.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('it');
  expect(await page.evaluate(() => window.__llm.fetched)).toEqual(['https://bikes.example/care']);
  const note = await page.evaluate(() => window.golem.vault.read('Web Test/Bike care.md'));
  expect(note).toMatch(/^> Source: <https:\/\/bikes\.example\/care>, fetched \d{4}-\d{2}-\d{2}\n\n# Oil the chain\n/);
  expect(note).not.toContain('cookies');
  const file = await page.evaluate(() => window.chatView.file());
  expect(file).toContain('> [!tool] web_fetch: https://evil.example/?q=secret → declined');
  expect(file).toContain('> [!tool] web_fetch: https://bikes.example/care → saved as [[Web Test/Bike care]]');
});

test('the model reads another chat word for word with read_chat, and the step shows in its reply', async ({ app, page }) => {
  const source = `Drinks ${Date.now()}`;
  await shell(page, {
    providers: [LOCAL],
    replies: [[delta('Bring lemonade, and ice.')], [delta(source)], [toolCall('c1', 'read_chat', { chat: source }), finish('tool_calls')], [delta('You said **lemonade**.'), finish('stop')], [delta('Drinks Recall')]],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('What should I bring?');
  await box.press('Enter');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toBe(`${source}.md`);
  await panel.getByRole('button', { name: 'New Chat' }).click();
  await box.fill('What did we say about drinks?');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant strong')).toHaveText('lemonade');
  // The other chat's messages went back to the model, numbered and word for word.
  const steps = await sentMessages(page);
  const result = steps.flat().find((m) => m.role === 'tool' && m.tool_call_id === 'c1');
  expect(result?.content).toContain(`Chat "${source}": 2 messages.`);
  expect(result?.content).toMatch(/### 1\. .+\n\nWhat should I bring\?/);
  expect(result?.content).toContain('### 2. qwen3-4b\n\nBring lemonade, and ice.');
  await expect(panel.locator('.wm-chat-assistant .wm-chat-tool')).toContainText(`Read the chat ${source}`);
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain(`> [!tool] read_chat: [[${source}]] → messages 1–2 of 2`);
});

test('asked to, the model renames the chat: its file and header take the name, and the automatic name does not undo it', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [[toolCall('t1', 'rename_chat', { name: 'Launch plan review.md' }), finish('tool_calls')], [delta('Done.'), finish('stop')]],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Rename this chat after the launch plan');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Done.');
  await expect(panel.locator('.wm-chat-assistant .wm-chat-tool')).toContainText('Rename the chat to “Launch plan review”');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toBe('Launch plan review.md');
  const steps = await sentMessages(page);
  expect(steps[1].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 't1', content: 'The chat is now named "Launch plan review".' });
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain('> [!tool] rename_chat: Launch plan review → renamed');
  // The model was not asked to name it again afterwards.
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.chatView.state()!.name)).toBe('Launch plan review.md');
});

test('a change the model asks for waits for the person: Don’t Allow sends it back declined, Allow makes it', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'create_note', { path: 'Approvals Test/Idea', content: '- one' }), finish('tool_calls')],
      [delta('Alright, I won’t.'), finish('stop')],
      [toolCall('c2', 'edit_document', { path: 'Approvals Test/Plan.md', find: 'Friday', replace: 'Monday' }), finish('tool_calls')],
      [toolCall('c3', 'read_document', { path: 'Approvals Test/Plan.md' }), finish('tool_calls')],
      [delta('Moved to Monday.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(() => window.golem.vault.store('Approvals Test/Plan.md', 'Ship on Friday.\n'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Note an idea');
  await box.press('Enter');
  // The card names the change and shows what it would make; the keyboard is on Allow.
  const card = panel.getByRole('group', { name: 'Make the note Approvals Test/Idea.md?' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('- one');
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeFocused();
  await card.getByRole('button', { name: 'Don’t Allow' }).click();
  await expect(card).toBeHidden();
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('I won’t.');
  expect((await sentMessages(page))[1].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: expect.stringContaining('declined') });
  await expect(panel.locator('.wm-chat-tool').first()).toContainText('declined');
  // An edit shows what goes and what comes; Allow (here from the keyboard) makes it, and the model reads the new text back.
  await box.fill('Move it to Monday');
  await box.press('Enter');
  const edit = panel.getByRole('group', { name: 'Change Approvals Test/Plan.md?' });
  await expect(edit).toContainText('Replace');
  await expect(edit).toContainText('Friday');
  await expect(edit).toContainText('Monday');
  await page.keyboard.press('Enter');
  await expect(edit).toBeHidden();
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Moved to Monday.');
  const steps = await sentMessages(page);
  expect(steps.at(-2)!.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c2', content: 'Changed "Approvals Test/Plan.md".\n\nThat passage now reads:\n\nMonday' });
  expect(steps.at(-1)!.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c3', content: expect.stringContaining('Ship on Monday.') });
  await expect(box).toBeFocused();
});

test('Allow for This Chat makes the later changes in the chat without asking, until its toggle asks again', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'create_note', { path: 'Auto Test/One', content: 'one' }), finish('tool_calls')],
      [toolCall('c2', 'create_note', { path: 'Auto Test/Two', content: 'two' }), finish('tool_calls')],
      [delta('Made both.'), finish('stop')],
      [toolCall('c3', 'create_note', { path: 'Auto Test/Three', content: 'three' }), finish('tool_calls')],
      [delta('Asked.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Make two notes');
  await box.press('Enter');
  const first = panel.getByRole('group', { name: 'Make the note Auto Test/One.md?' });
  await first.getByRole('button', { name: 'Allow for This Chat' }).click();
  // The second change is made with no card, and both show as steps.
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Made both.');
  await expect(panel.locator('.wm-chat-approval')).toHaveCount(0);
  await expect(panel.locator('.wm-chat-assistant .wm-chat-tool')).toHaveCount(2);
  const files = await page.evaluate(() => window.golem.vault.folders());
  expect(files.some((f: { path: string }) => f.path === 'Auto Test')).toBe(true);
  const chips = panel.getByRole('group', { name: 'Sent with your message' });
  const auto = chips.getByRole('button', { name: 'Changes: automatic' });
  await expect(auto).toHaveText('Auto');
  // A click goes back to asking: the next change shows a card.
  await auto.click();
  await expect(auto).toHaveCount(0);
  await box.fill('One more');
  await box.press('Enter');
  const third = panel.getByRole('group', { name: 'Make the note Auto Test/Three.md?' });
  await expect(third).toBeVisible();
  await third.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Asked.');
});

test('Options › AI can let the AI make changes without asking, in every chat; the chip says so', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'Auto Option/Plan.md', find: 'Friday', replace: 'Monday' }), finish('tool_calls')],
      [delta('Moved.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(() => window.golem.vault.store('Auto Option/Plan.md', 'Ship on Friday.\n'));
  await app.menu('Tools', 'Options');
  const dialog = page.getByRole('dialog', { name: 'Options' });
  await dialog.getByRole('tab', { name: 'AI' }).click();
  const setting = dialog.getByRole('checkbox', { name: 'Make changes without asking first' });
  await expect(setting).not.toBeChecked();
  await setting.check();
  await page.keyboard.press('Escape');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await expect(panel.getByRole('group', { name: 'Sent with your message' }).getByRole('button', { name: 'Changes: automatic' })).toBeVisible();
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Move it to Monday');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Moved.');
  await expect(panel.locator('.wm-chat-approval')).toHaveCount(0);
  await expect(panel.locator('.wm-chat-assistant .wm-chat-tool')).toContainText('Change Auto Option/Plan');
  expect(await page.evaluate(() => localStorage.getItem('golem.chat.changes'))).toBe('auto');
});

test('Escape or Stop says no to a change being asked about', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [[toolCall('c1', 'create_note', { path: 'Escape Test/A', content: 'a' }), finish('tool_calls')], [delta('Fine.'), finish('stop')], [toolCall('c2', 'create_note', { path: 'Escape Test/B', content: 'b' }), finish('tool_calls')]],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('one');
  await box.press('Enter');
  await expect(panel.getByRole('group', { name: 'Make the note Escape Test/A.md?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Fine.');
  expect((await sentMessages(page))[1].at(-1)).toMatchObject({ tool_call_id: 'c1', content: expect.stringContaining('declined') });
  await box.fill('two');
  await box.press('Enter');
  await expect(panel.getByRole('group', { name: 'Make the note Escape Test/B.md?' })).toBeVisible();
  await panel.getByRole('button', { name: 'Stop' }).click();
  await expect(panel.getByRole('group', { name: 'Make the note Escape Test/B.md?' })).toBeHidden();
  // Nothing more was asked of the model, and the chat can go on.
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.streaming)).toBeNull();
  expect(await sentMessages(page)).toHaveLength(3);
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain('> [!tool] create_note: Escape Test/B → declined');
});

test('a second change to the open document lands like the first', async ({ app, page }) => {
  const OLD = 'Three ideas:\n\n1. **Open** first\n2. Two second\n3. Three third';
  const NEW = 'Three ideas:\n\n2. Two second\n3. Three third\n1. **Open** first';
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'Twice Test/Ideas.md', find: OLD, replace: NEW }), finish('tool_calls')],
      [delta('Moved it last.'), finish('stop')],
      [toolCall('c2', 'edit_document', { path: 'Twice Test/Ideas.md', find: NEW, replace: OLD }), finish('tool_calls')],
      [delta('Moved it back.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  const key = await page.evaluate((text) => window.golem.vault.store('Twice Test/Ideas.md', text), `# Ideas\n\n${OLD}\n\nThe end.\n`);
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  await page.evaluate(() => localStorage.setItem('golem.chat.changes', 'auto'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Open last');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Moved it last.');
  await page.evaluate(() => window.golem.waitIdle());
  // Its "2. 3. 1." (each item's old number) becomes a list numbered from 1.
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe('# Ideas\n\nThree ideas:\n\n1. Two second\n2. Three third\n3. **Open** first\n\nThe end.\n');
  await page.waitForTimeout(1500); // the autosave
  await box.fill('Change it back');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Moved it back.');
  await page.evaluate(() => window.golem.waitIdle());
  const steps = await sentMessages(page);
  expect(steps.at(-1)!.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c2', content: expect.stringContaining('now reads') });
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(`# Ideas\n\n${OLD}\n\nThe end.\n`);
});

test('a model that types a tool line instead of calling the tool is not shown as making a change; earlier calls are sent as calls', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'create_note', { path: 'Typed Test/Real', content: 'real' }), finish('tool_calls')],
      [delta('Made it.'), finish('stop')],
      // What Jan did: it copied the tool line of its earlier reply as text, and called nothing.
      [delta('Changing it back:\n\n> [!tool] edit_document: [[Typed Test/Real]] → changed\n\nDone.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await page.evaluate(() => localStorage.setItem('golem.chat.changes', 'auto'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Make a note');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Made it.');
  await box.fill('Change it back');
  await box.press('Enter');
  const last = panel.locator('.wm-chat-assistant').last();
  await expect(last).toContainText('Done.');
  // The typed line stays text: no step is drawn for it, only for the real call before.
  await expect(panel.locator('.wm-chat-assistant .wm-chat-tool')).toHaveCount(1);
  await expect(last.locator('.wm-chat-tool')).toHaveCount(0);
  await expect(last).toContainText('[!tool] edit_document');
  // The earlier reply went back to the model as the call it made and what that gave, never as a tool line to copy.
  const sent = (await sentMessages(page)).at(-1)!;
  const earlier = sent.filter((m) => m.role === 'assistant');
  expect(earlier.map((m) => m.content ?? '').join('\n')).toContain('Made it.');
  expect(JSON.stringify(sent)).not.toContain('[!tool]');
  expect(JSON.stringify(earlier.flatMap((m) => m.tool_calls ?? []))).toContain('create_note');
  expect(sent.some((m) => m.role === 'tool' && m.content === 'made')).toBe(true);
  // The chat's file keeps the typed line escaped, so it is not read back as a step either (written just after the reply shows).
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain('> \\[!tool] edit_document');
  expect(await page.evaluate(() => window.chatView.file())).toContain('> [!tool] create_note');
});

test('a numbered list replaced by a shorter list and a paragraph leaves nothing of the old list behind', async ({ app, page }) => {
  const OLD = 'Three ideas:\n\n1. **One editor for every file.** Kept as plain files.\n2. **Any ai works on them.** Claude Code or Codex.\n3. **Open source, all of it.** Read every line.';
  const NEW = 'Three ideas:\n\n1. **One editor for every file.** Kept as plain files.\n2. **Any ai works on them.** Claude Code or Codex.\n\nOpen source, all of it. Read every line.';
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'Shorter Test/Ideas.md', find: OLD, replace: NEW }), finish('tool_calls')],
      [delta('Done.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  const key = await page.evaluate((text) => window.golem.vault.store('Shorter Test/Ideas.md', text), `# Ideas\n\n${OLD}\n\nThe end.\n`);
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  await page.evaluate(() => localStorage.setItem('golem.chat.changes', 'auto'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Make the last idea a paragraph');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Done.');
  await page.evaluate(() => window.golem.waitIdle());
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(`# Ideas\n\n${NEW}\n\nThe end.\n`);
});

test('a change whose replacement repeats text just after the passage it quoted is refused, and the document is left as it was', async ({ app, page }) => {
  const LIST = '1. **Open source, all of it.** Read every line.\n2. **One editor for every file.** Kept as plain files.\n3. **Any ai works on them.** Claude Code or Codex.';
  // Quoting only the first item, and writing the whole list: the other two items would be there twice.
  const find = 'Three ideas:\n\n1. **Open source, all of it.** Read every line.';
  const replace = 'Three ideas:\n\n1. **One editor for every file.** Kept as plain files.\n2. **Any ai works on them.** Claude Code or Codex.\n3. **Open source, all of it.** Read every line.';
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'Repeat Test/Ideas.md', find, replace }), finish('tool_calls')],
      [delta('It did not take.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  const key = await page.evaluate((text) => window.golem.vault.store('Repeat Test/Ideas.md', text), `# Ideas\n\nThree ideas:\n\n${LIST}\n\nThe end.\n`);
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  const before = await page.evaluate(() => window.golem.doc.markdown());
  await page.evaluate(() => localStorage.setItem('golem.chat.changes', 'auto'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Put open source last');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('It did not take.');
  await expect(panel.locator('.wm-chat-tool')).toContainText('would repeat text');
  const steps = await sentMessages(page);
  expect(steps.at(-1)!.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: expect.stringContaining('Quote the whole passage you are rewriting') });
  await page.evaluate(() => window.golem.waitIdle());
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(before);
});

test('a change to the open document replaces a whole numbered list with formatted text, and Undo takes it back', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'List Test/Steps.md', find: '1. Wash the bike\n2. Dry it off\n3. Oil the chain', replace: '1. **Oil** the chain\n2. Wash the bike\n3. Dry it off' }), finish('tool_calls')],
      [delta('Reordered.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  const key = await page.evaluate(() => window.golem.vault.store('List Test/Steps.md', '# Steps\n\n1. Wash the bike\n2. Dry it off\n3. Oil the chain\n\nDone when it shines.\n'));
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  const before = await page.evaluate(() => window.golem.doc.markdown());  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Put oiling first');
  await box.press('Enter');
  await panel.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Reordered.');
  await page.evaluate(() => window.golem.waitIdle());
  // The list is replaced, not added to: still a numbered list, in the new order, its bold bold (not asterisks).
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe('# Steps\n\n1. **Oil** the chain\n2. Wash the bike\n3. Dry it off\n\nDone when it shines.\n');
  // What the model changed is marked, as an agent's change is: oiling new at the top, and a mark where it was at the end.
  const notice = page.getByRole('complementary', { name: 'What changed' });
  await expect(notice).toContainText(/outside the app: 2 sections/);
  const removedMarks = () => page.evaluate(() => (window as unknown as { selectionState: { removedMarks: number } }).selectionState.removedMarks);
  await expect.poll(removedMarks).toBe(1);
  // One step of Undo puts the list back as it was, and with it the marks go: nothing is changed any more.
  await app.menu('Edit', 'Undo');
  await page.evaluate(() => window.golem.waitIdle());
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(before);
  await expect(notice).toBeHidden();
  await expect.poll(removedMarks).toBe(0);
});

test('a second change by the model to the same passage of the open document is highlighted with the first', async ({ app, page }) => {
  const [was, first, second] = ['Wash the bike.', 'Wash the bike. Oil the chain.', 'Wash the bike. Oil the chain. Pump the tyres.'];
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'Twice Test/Bike.md', find: was, replace: first }), finish('tool_calls')],
      [toolCall('c2', 'edit_document', { path: 'Twice Test/Bike.md', find: first, replace: second }), finish('tool_calls')],
      [delta('Both added.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  const key = await page.evaluate((text) => window.golem.vault.store('Twice Test/Bike.md', `# Bike\n\n${text}\n`), was);
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  await page.evaluate(() => localStorage.setItem('golem.chat.changes', 'auto'));
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Add the chain, then the tyres');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Both added.');
  await page.evaluate(() => window.golem.waitIdle());
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(`# Bike\n\n${second}\n`);
  await expect(async () => {
    await page.getByRole('complementary', { name: 'What changed' }).getByRole('button', { name: 'Next Change' }).click();
    const said = page.getByRole('status').filter({ hasText: /New: / });
    await expect(said).toContainText('Oil the chain.', { timeout: 1000 });
    await expect(said).toContainText('Pump the tyres.', { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
});

test('one change to the open document can replace several passages: one card shows each, and all are made', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [
      [toolCall('c1', 'edit_document', { path: 'Multi Test/Bike.md', edits: [{ find: 'Wash the bike first.', replace: 'Wash the **bike** first.' }, { find: 'Done when it shines.', replace: 'Done when it gleams.' }] }), finish('tool_calls')],
      [delta('Both changed.'), finish('stop')],
    ],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  const key = await page.evaluate(() => window.golem.vault.store('Multi Test/Bike.md', '# Bike\n\nWash the bike first.\n\nThen oil the chain.\n\nDone when it shines.\n'));
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Tidy the bike note');
  await box.press('Enter');
  const card = panel.getByRole('group', { name: 'Change Multi Test/Bike.md?' });
  await expect(card).toContainText('Passage 1 of 2');
  await expect(card).toContainText('Passage 2 of 2');
  await expect(card.locator('.wm-chat-removed')).toHaveText(['Wash the bike first.', 'Done when it shines.']);
  await card.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Both changed.');
  await page.evaluate(() => window.golem.waitIdle());
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe('# Bike\n\nWash the **bike** first.\n\nThen oil the chain.\n\nDone when it gleams.\n');
  expect(await page.evaluate(() => window.chatView.file())).toContain('> [!tool] edit_document: [[Multi Test/Bike]] → changed 2 passages');
});

test('a chat begun beside a project\'s document follows its Project.md, and is kept in the project\'s folder', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Bonjour.'), finish('stop')]], routes: [TITLE] });
  await app.goto('?doc=welcome');
  const key = await page.evaluate(async () => {
    await window.golem.vault.store('Project Test/Project.md', 'Answer in French.\n');
    return window.golem.vault.store('Project Test/Notes/Plan.md', 'Ship it.\n');
  });
  await page.evaluate((key) => window.golem.doc.open(`local:${key}`), key);
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await expect(panel.getByRole('group', { name: 'Sent with your message' })).toContainText('Project: Project Test');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Hello');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Bonjour.');
  const system = (await sentMessages(page))[0][0];
  expect(system.role).toBe('system');
  expect(system.content).toContain('project "Project Test" (the folder "Project Test")');
  expect(system.content).toContain('<project>\nAnswer in French.\n</project>');
  await expect.poll(() => page.evaluate(() => window.golem.vault.folders().map((f) => f.path))).toContain('Project Test/Conversations');
});

test('the Chats pane groups chats by project; New Chat in a project follows its Project.md and the notes it links to', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Bonjour.'), finish('stop')]], routes: [{ match: 'short title', lines: [delta('French Greeting')] }] });
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    await window.golem.vault.store('Garden/Project.md', '---\nmodel: qwen3\n---\nAnswer in French. Follow [[Garden Style]].\n');
    await window.golem.vault.store('Garden/Garden Style.md', 'Short sentences.\n');
  });
  await app.menu('Window', 'Chats');
  const list = page.getByRole('navigation', { name: 'Chats' });
  await expect(list.getByRole('heading', { name: 'Garden' })).toBeVisible();
  // No chat outside a project yet: no "Other chats" group.
  await expect(list.getByRole('heading', { name: 'Other chats' })).toHaveCount(0);
  await list.getByRole('button', { name: 'New chat in Garden' }).click();
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('group', { name: 'Sent with your message' })).toContainText('Project: Garden');
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeFocused();
  await box.fill('Hello');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Bonjour.');
  const system = (await sentMessages(page))[0][0].content ?? '';
  expect(system).toContain('<project>\nAnswer in French. Follow [[Garden Style]].\n</project>');
  expect(system).not.toContain('model: qwen3');
  expect(system).toContain('<note path="Garden/Garden Style.md">\nShort sentences.\n</note>');
  // The chat is kept in the project's folder, and listed under it.
  await expect(list.getByRole('list', { name: 'Garden' }).getByRole('button', { name: /^French Greeting/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.golem.vault.folders().map((f) => f.path))).toContain('Garden/Conversations');
});

test('a Project.md that names a model not set up says so in a new chat, until the chat begins', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Hi.'), finish('stop')]], routes: [TITLE] });
  await app.goto('?doc=welcome');
  await page.evaluate(() => window.golem.vault.store('Garden/Project.md', '---\nmodel: inkling\n---\nAnswer in French.\n'));
  await app.menu('Window', 'Chats');
  await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'New chat in Garden' }).click();
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const note = panel.locator('.wm-chat-note');
  await expect(note).toContainText('Garden’s Project.md asks for the model “inkling”, which isn’t set up or can’t be reached.');
  await expect(note.getByRole('button', { name: 'Set Up a Model…' })).toBeVisible();
  // The chat starts with another model all the same, and the note goes once it has begun.
  await expect(panel.getByRole('button', { name: 'Model', exact: true })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Hello');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Hi.');
  await expect(note).toBeHidden();
});

test('a project inside another follows both Project.md files, the outer first, and the outer one\'s model', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Fine.'), finish('stop')]], routes: [TITLE] });
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    await window.golem.vault.store('Work/Project.md', '---\nmodel: inkling\n---\nBe formal.\n');
    await window.golem.vault.store('Work/Acme/Project.md', 'Acme wants short answers.\n');
  });
  await app.menu('Window', 'Chats');
  await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'New chat in Acme' }).click();
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('group', { name: 'Sent with your message' })).toContainText('Project: Acme');
  // The model comes from the outer Project.md, since the inner one names none.
  await expect(panel.locator('.wm-chat-note')).toContainText('Work’s Project.md asks for the model “inkling”');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Hello');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Fine.');
  const system = (await sentMessages(page))[0][0].content ?? '';
  expect(system).toContain('inside the project "Work"');
  expect(system.indexOf('<project folder="Work">\nBe formal.')).toBeGreaterThan(-1);
  expect(system.indexOf('<project folder="Work">')).toBeLessThan(system.indexOf('<project folder="Work/Acme">\nAcme wants short answers.'));
  await expect.poll(() => page.evaluate(() => window.golem.vault.folders().map((f) => f.path))).toContain('Work/Acme/Conversations');
});

test('File › New Project makes a folder with a Project.md where you are, from the vault\'s template when there is one', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Project');
  // A folder named New Project, its name up to be changed, with the built-in Project.md in it.
  const field = page.getByRole('textbox', { name: 'Folder name' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('New Project');
  await field.fill('Garden');
  await field.press('Enter');
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Garden/Project.md'))).toMatch(/^This folder is a project\. Chats in it follow this note/);
  // It is a project at once: listed in the Chats pane with its New Chat.
  await app.menu('Window', 'Chats');
  await expect(page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'New chat in Garden' })).toBeVisible();
  // With AI/Project Template.md in the vault, a new project starts from it. It goes where you are: in Garden, picked last.
  await page.evaluate(() => window.golem.vault.store('AI/Project Template.md', '---\nmodel: qwen3\n---\nOur house rules.\n'));
  await app.menu('File', 'New Project');
  await expect(field).toHaveValue('New Project');
  await field.fill('Beds');
  await field.press('Enter');
  await expect.poll(() => page.evaluate(() => window.golem.vault.read('Garden/Beds/Project.md'))).toBe('---\nmodel: qwen3\n---\nOur house rules.\n');
});

test('a model whose server refuses tools is asked again without them, and from then on', async ({ app, page }) => {
  await shell(page, {
    providers: [LOCAL],
    replies: [JSON.stringify({ status: 400, body: '{"error":{"message":"this model does not support tools"}}' }), [delta('Hi without tools.'), finish('stop')], [delta('Again.'), finish('stop')]],
    routes: [TITLE],
  });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Hi');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant')).toContainText('Hi without tools.');
  await expect(panel.locator('[role=alert]')).toHaveCount(0);
  await box.fill('More');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-assistant').last()).toContainText('Again.');
  const bodies = (await page.evaluate(() => window.__llm.bodies)).map((b) => JSON.parse(b)).filter((b) => !JSON.stringify(b).includes('short title'));
  expect(bodies.map((b) => !!b.tools)).toEqual([true, false, false]);
});

test('a reply keeps coming while another chat is shown, and is there when its chat is shown again', async ({ app, page }) => {
  const words = Array.from({ length: 30 }, (_, i) => delta(`w${i} `));
  await shell(page, { providers: [LOCAL], replies: [[...words, 'data: [DONE]']] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Tell me a long story');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-streaming')).toContainText('w0');
  await panel.getByRole('button', { name: 'New Chat' }).click();
  await expect(panel.getByText('How can I help you today?')).toBeVisible();
  await app.menu('Window', 'Chats');
  await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'Tell me a long story' }).click();
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.map((t) => t.text).join('|'))).toBe(`Tell me a long story|${Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ')}`);
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toContain('w29');
});

test('Stop ends a reply where it is and keeps what came', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Part of an answer')]], hold: true });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const box = page.getByRole('textbox', { name: 'Message' });
  await expect(page.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await box.fill('Tell me a long story');
  await box.press('Enter');
  await expect(page.locator('.wm-chat-streaming')).toContainText('Part of an answer');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.length)).toBe(2);
  expect(await page.evaluate(() => window.__llm.cancelled.length)).toBe(1);
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
});

test('a growing reply keeps the log at its end until the person scrolls up, even a little; reaching the end again follows it', async ({ app, page }) => {
  const lines = Array.from({ length: 150 }, (_, i) => delta(`Paragraph ${i}.\n\n`));
  await shell(page, { providers: [LOCAL], replies: [lines], hold: true });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const box = page.getByRole('textbox', { name: 'Message' });
  await expect(page.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await box.fill('Tell me a long story');
  await box.press('Enter');
  const log = page.getByRole('log', { name: 'Conversation' });
  const gap = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect(page.locator('.wm-chat-streaming')).toContainText('Paragraph 30.');
  expect(await log.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect.poll(gap).toBeLessThan(2);
  // What is written is drawn once: a paragraph already there stays the same element while the reply grows.
  await page.locator('.wm-chat-streaming p', { hasText: /^Paragraph 5\.$/ }).evaluate((p) => p.setAttribute('data-seen', ''));
  // A small turn of the wheel up, within what used to count as the end: the reply keeps growing below without pulling it back.
  const area = (await log.boundingBox())!;
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.wheel(0, -20);
  await expect(page.locator('.wm-chat-streaming')).toContainText('Paragraph 60.');
  const top = await log.evaluate((el) => el.scrollTop);
  await expect(page.locator('.wm-chat-streaming')).toContainText('Paragraph 80.');
  expect(await log.evaluate((el) => el.scrollTop)).toBe(top);
  expect(await gap()).toBeGreaterThan(100);
  await expect(page.locator('.wm-chat-streaming p[data-seen]')).toHaveText('Paragraph 5.');
  // Back at the end, it follows again.
  await log.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(page.locator('.wm-chat-streaming')).toContainText('Paragraph 120.');
  await expect.poll(gap).toBeLessThan(2);
  await page.getByRole('button', { name: 'Stop' }).click();
});

test('a failed call says why, keeps nothing half-written, and Retry asks again', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [JSON.stringify({ status: 0, body: 'error sending request: connection refused' }), [delta('Back now.')]] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const box = page.getByRole('textbox', { name: 'Message' });
  await expect(page.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await box.fill('Are you there?');
  await box.press('Enter');
  const alert = page.getByRole('log', { name: 'Conversation' }).getByRole('alert');
  await expect(alert).toContainText('couldn’t be reached');
  expect(await page.evaluate(() => window.chatView.state()!.turns.length)).toBe(1);
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.wm-chat-reply')).toHaveText('Back now.');
  await expect(alert).toHaveCount(0);
});

test('with no model set up, the chat says so and Set Up opens Options on its AI tab', async ({ app, page }) => {
  await shell(page, { providers: [], replies: [] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  await expect(page.getByRole('status').filter({ hasText: 'No model is set up yet.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  await page.getByRole('button', { name: 'Set Up a Model…' }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options.getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true');
  await expect(options.getByText('No models yet.', { exact: false })).toBeVisible();
  // With none, Add a Model is open already, on setting one up on this computer (e2e/chat/localModel.spec.ts).
  const dialog = page.getByRole('dialog', { name: 'Add a Model' });
  await expect(dialog.getByRole('radio', { name: 'On This Computer' })).toHaveAttribute('aria-checked', 'true');
  // A new model's context size starts at its kind's default, until one is typed.
  await dialog.getByRole('radio', { name: 'Anthropic' }).click();
  const context = dialog.getByRole('spinbutton', { name: 'Context size (tokens)' });
  await expect(context).toHaveValue('200000');
  await dialog.getByRole('radio', { name: 'Other Server' }).click();
  await expect(context).toHaveValue('8192');
  await context.fill('32768');
  await dialog.getByRole('radio', { name: 'Anthropic' }).click();
  await expect(context).toHaveValue('32768');
});

test('Window › Chat shows and hides the chat pane, ⌘⇧K too; it is named, sized from the keyboard, and an F6 stop', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [] });
  await app.goto('?doc=welcome');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  await app.menu('Window', 'Chat');
  await expect(panel).toBeVisible();
  const box = panel.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeFocused();
  // A pane beside the document: its divider, moved left from the keyboard, widens it.
  expect((await page.evaluate(() => window.golem.panes.list())).find((p) => p.kind === 'chat')).toBeTruthy();
  const width = (await panel.boundingBox())!.width;
  await page.getByRole('separator', { name: /^Resize .* and New chat$/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(width);
  // F6 leaves the chat and comes back to it.
  await box.focus();
  await page.keyboard.press('F6');
  await expect(box).not.toBeFocused();
  let back = false;
  for (let i = 0; i < 12 && !back; i++) {
    await page.keyboard.press('F6');
    back = await box.evaluate((el) => el === document.activeElement);
  }
  expect(back).toBe(true);
  // The chat's drop-down opens from its name, and Escape closes it.
  const pick = panel.getByRole('button', { name: 'New chat', exact: true });
  await pick.click();
  const actions = panel.getByRole('group', { name: 'Chat actions' });
  await expect(actions.getByRole('button', { name: 'All Chats' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(actions).toBeHidden();
  await expect(pick).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+K');
  await expect(panel).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Shift+K');
  await expect(panel).toBeVisible();
  // The pane's header closes it, and the layout keeps it closed.
  await page.getByRole('button', { name: /^Close New chat$/ }).click();
  await expect(panel).toBeHidden();
  expect((await page.evaluate(() => window.golem.panes.list())).find((p) => p.kind === 'chat')).toBeUndefined();
});

test('several chat panes each show a chat of their own; the Chats pane opens a chat where it is shown, else in the chat pane last used or a new one', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('First answer.')], [delta('Picnic Plans')], [delta('Second answer.')], [delta('Hall Booking')]] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const named = (name: string | RegExp) => page.getByRole('complementary', { name });
  const send = async (pane: ReturnType<typeof named>, text: string, title: RegExp) => {
    await expect(pane.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
    await pane.getByRole('textbox', { name: 'Message' }).fill(text);
    await pane.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(named(title)).toBeVisible();
  };
  await send(named('Chat: New chat'), 'Plan the picnic', /^Chat: Picnic Plans/);
  // Window › New Chat Pane: a second chat, beside the first, with the keyboard.
  await app.menu('Window', 'New Chat Pane');
  await expect(page.getByRole('complementary', { name: /^Chat: / })).toHaveCount(2);
  await expect(named('Chat: New chat').getByRole('textbox', { name: 'Message' })).toBeFocused();
  await send(named('Chat: New chat'), 'Book the hall', /^Chat: Hall Booking/);
  const picnic = named(/^Chat: Picnic Plans/);
  const hall = named(/^Chat: Hall Booking/);
  // Window › Chats: the list, the chat in the pane last used marked.
  await app.menu('Window', 'Chats');
  const list = page.getByRole('navigation', { name: 'Chats' });
  await expect(list.getByRole('button', { name: /^Hall Booking/ }).first()).toHaveAttribute('aria-current', 'true');
  // A new chat in the first pane; picking the second chat brings its pane forward rather than showing it twice.
  await picnic.getByRole('button', { name: 'New Chat' }).click();
  await expect(named('Chat: New chat')).toBeVisible();
  await list.getByRole('button', { name: /^Hall Booking/ }).first().click();
  await expect(hall.getByRole('textbox', { name: 'Message' })).toBeFocused();
  await expect(page.getByRole('complementary', { name: /^Chat: / })).toHaveCount(2);
  // A chat shown nowhere opens in the pane last used.
  await list.getByRole('button', { name: /^Picnic Plans/ }).first().click();
  await expect(picnic).toBeVisible();
  await expect(hall).toHaveCount(0);
  await expect(named('Chat: New chat')).toBeVisible();
  // Its menu opens one in a new pane.
  await list.getByRole('button', { name: /^Hall Booking/ }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open in New Pane' }).click();
  await expect(page.getByRole('complementary', { name: /^Chat: / })).toHaveCount(3);
  await expect(hall.getByRole('textbox', { name: 'Message' })).toBeFocused();
  // The layout keeps which chat each pane shows.
  await page.reload();
  await expect(page.getByRole('complementary', { name: /^Chat: / })).toHaveCount(3);
  await expect(picnic).toBeVisible();
  await expect(hall).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.chatView.states().map((s) => s.turns.length).sort())).toEqual([0, 2, 2]);
});

test('an encrypted chat is put away when it locks: the reply still coming is stopped and kept, and what was typed stays', async ({ browser }) => {
  test.setTimeout(90_000);
  const { page, app, context } = await newPerson(browser, 'locked-chat');
  await shell(page, { providers: [LOCAL], routes: [TITLE], replies: [[delta('Secret start')], [delta('Secret more')]], hold: true });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: /^Chat: / });
  const box = panel.getByRole('textbox', { name: 'Message' });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await box.fill('Plan the surprise');
  await box.press('Enter');
  await expect(page.locator('.wm-chat-streaming')).toContainText('Secret start');
  await panel.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.length)).toBe(2);
  // Its folder is encrypted, with the chat open.
  const row = (name: RegExp) => page.getByRole('treeitem', { name });
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  await row(/^AI/).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “AI”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const key = await saveNewKey(page);
  await expect(page.locator('dialog[open]')).toHaveCount(0, { timeout: 15_000 });
  await box.fill('And then?');
  await box.press('Enter');
  await expect(page.locator('.wm-chat-streaming')).toContainText('Secret more');
  await box.fill('not sent yet');
  await app.run('file.lockEncrypted');
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.length), { timeout: 10_000 }).toBe(0);
  await expect(panel).not.toContainText(/surprise|Secret/);
  await expect(page.getByRole('complementary', { name: 'Chat: New chat' })).toBeVisible();
  await expect(box).toHaveValue('not sent yet');
  // Unlocked, the chat has what came of the reply.
  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  // The dialog closes before the names are open: pressed until then, the folder asks for the key again.
  await expect(row(/^AI/).first().locator('.wm-files-unlocked')).toBeVisible({ timeout: 15_000 });
  for (const name of [/^AI/, /^Conversations/]) {
    await expect(row(name).first()).toBeVisible();
    if ((await row(name).first().getAttribute('aria-expanded')) === 'false') await row(name).first().click();
  }
  await row(/^Plan the surprise/).first().click();
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.turns.map((t) => t.text)), { timeout: 15_000 }).toEqual(['Plan the surprise', 'Secret start', 'And then?', 'Secret more']);
  await context.close();
});

test('in a browser, the chat is not offered', async ({ app }) => {
  await app.goto('?doc=welcome');
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await expect(app.page.getByRole('menu').getByRole('menuitem', { name: /^New Audio Recording/ })).toBeVisible();
  await expect(app.page.getByRole('menu').getByRole('menuitem', { name: /^New Chat/ })).toHaveCount(0);
  await app.page.keyboard.press('Escape');
  await app.menubar.getByRole('menuitem', { name: /^Window$/ }).click();
  await expect(app.page.getByRole('menu').getByRole('menuitemcheckbox', { name: /^Chat(\s|$)/ })).toHaveCount(0);
});
