// The AI chat (docs/ai-chat.md) in the desktop app, with a stand-in shell: the chat panel docked beside the open document (File › New
// Chat, View › Chat), a turn sent and its reply streamed in, the conversation kept as Markdown in AI/Conversations, a reply that keeps
// coming while another chat is shown, Stop, failures, the state with no model set up, and the keyboard.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';

interface FakeShell {
  providers: { id: string; kind: 'anthropic' | 'openai'; label: string; baseUrl: string; hasKey: boolean }[];
  /** The lines each request streams back, in order; a string is an error the shell gives (`{"status","body"}`). */
  replies: (string[] | string)[];
  /** Holds the stream open after its lines, until cancelled. */
  hold?: boolean;
}

declare global {
  interface Window {
    __llm: { bodies: string[]; cancelled: string[] };
    chatView: {
      state(): { name: string | null; turns: { role: string; text: string }[]; error: string | null; note: string | null; streaming: string | null; model: string } | null;
      file(): Promise<string | null>;
    };
  }
}

async function shell(page: Page, fake: FakeShell): Promise<void> {
  await page.addInitScript((fake: FakeShell) => {
    localStorage.setItem('word.vaultAsked', '1');
    window.__llm = { bodies: [], cancelled: [] };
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
          const reply = fake.replies.shift() ?? [];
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

test('File › New Chat opens the chat beside the document: the reply streams in, and the conversation is kept as Markdown', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Hello '), delta('**there**.'), 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}', usage, 'data: [DONE]']] });
  await app.goto('?doc=welcome');
  const before = await page.evaluate(() => window.golem.doc.markdown());
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: 'Chat panel' });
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
  expect(JSON.parse((await page.evaluate(() => window.__llm.bodies))[0])).toMatchObject({ model: 'qwen3-4b', stream: true, messages: [{ role: 'user', content: 'Say hi to the team' }] });
  await expect.poll(() => page.evaluate(() => window.chatView.state()!.name)).toMatch(/^Say hi to the team( \d+)?\.md$/); // a retry finds the first try's chat
  await expect.poll(() => page.evaluate(() => window.chatView.file())).toMatch(/## qwen3-4b\n\nHello \*\*there\*\*\./);
  const markdown = (await page.evaluate(() => window.chatView.file()))!;
  expect(markdown).toContain('kind: conversation');
  expect(markdown).toContain('provider: p1');
  expect(markdown).toContain('tokens_in: 11');
  // The document was left as it was.
  expect(await page.evaluate(() => window.golem.doc.markdown())).toBe(before);
  // It is listed with the chats, under the chat's name, marked as the one shown.
  await panel.getByRole('button', { name: 'Chats' }).click();
  await expect(panel.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'Say hi to the team' })).toHaveAttribute('aria-current', 'true');
  // In the Files sidebar it shows as a chat, and its menu can open it as a document instead.
  await page.keyboard.press('Escape');
  await app.menu('View', 'Files Sidebar');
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
  await panel.getByRole('button', { name: 'Chats' }).click();
  await expect(panel.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: /^Say hi to the team/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open as Document' }).click();
  await expect.poll(() => page.evaluate(() => window.golem.doc.markdown())).toContain('Say hi to the team');
});

test('the model names a new chat after its first reply, and the name can be changed in the header', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [[delta('Hello, team.')], [delta('<think>A short title.</think>'), delta('"Greeting the Team."')]] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: 'Chat panel' });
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
  const pick = panel.getByRole('button', { name: 'Chats' });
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

test('a reply keeps coming while another chat is shown, and is there when its chat is shown again', async ({ app, page }) => {
  const words = Array.from({ length: 30 }, (_, i) => delta(`w${i} `));
  await shell(page, { providers: [LOCAL], replies: [[...words, 'data: [DONE]']] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const panel = page.getByRole('complementary', { name: 'Chat panel' });
  await expect(panel.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Tell me a long story');
  await box.press('Enter');
  await expect(panel.locator('.wm-chat-streaming')).toContainText('w0');
  await panel.getByRole('button', { name: 'New Chat' }).click();
  await expect(panel.getByText('How can I help you today?')).toBeVisible();
  await panel.getByRole('button', { name: 'Chats' }).click();
  await panel.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'Tell me a long story' }).click();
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

test('a failed call says why, keeps nothing half-written, and Retry asks again', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [JSON.stringify({ status: 0, body: 'error sending request: connection refused' }), [delta('Back now.')]] });
  await app.goto('?doc=welcome');
  await app.menu('File', 'New Chat');
  const box = page.getByRole('textbox', { name: 'Message' });
  await expect(page.getByRole('button', { name: 'Model' })).toContainText('qwen3-4b');
  await box.fill('Are you there?');
  await box.press('Enter');
  const alert = page.getByRole('alert');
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
  const dialog = page.getByRole('dialog', { name: 'Options' });
  await expect(dialog.getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByText('No models yet.')).toBeVisible();
});

test('View › Chat shows and hides the panel, ⌘⇧K too; it is named, sized from the keyboard, and an F6 stop', async ({ app, page }) => {
  await shell(page, { providers: [LOCAL], replies: [] });
  await app.goto('?doc=welcome');
  const panel = page.getByRole('complementary', { name: 'Chat panel' });
  await app.menu('View', 'Chat');
  await expect(panel).toBeVisible();
  const box = panel.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeFocused();
  // The handle on its left edge: Left widens it.
  const handle = page.getByRole('separator', { name: 'Resize sidebar' }).and(page.locator('.wm-chat-dock-resizer'));
  const width = Number(await handle.getAttribute('aria-valuenow'));
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 16));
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
  // The chats drop down from the header, and Escape closes them.
  await panel.getByRole('button', { name: 'Chats' }).click();
  await expect(panel.getByRole('navigation', { name: 'Chats' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('navigation', { name: 'Chats' })).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Shift+K');
  await expect(panel).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Shift+K');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close chat panel' }).click();
  await expect(panel).toBeHidden();
});

test('in a browser, the chat is not offered', async ({ app }) => {
  await app.goto('?doc=welcome');
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await expect(app.page.getByRole('menu').getByRole('menuitem', { name: /^New Audio Recording/ })).toBeVisible();
  await expect(app.page.getByRole('menu').getByRole('menuitem', { name: /^New Chat/ })).toHaveCount(0);
  await app.page.keyboard.press('Escape');
  await app.menubar.getByRole('menuitem', { name: /^View$/ }).click();
  await expect(app.page.getByRole('menu').getByRole('menuitemcheckbox', { name: /^Chat(\s|$)/ })).toHaveCount(0);
});
