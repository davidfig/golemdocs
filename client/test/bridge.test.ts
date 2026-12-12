// The page is the live website, so it can run in a shell older than itself: calls to commands that shell lacks must not break it.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { copyText, desktopBridge, fileManagerName, fromBase64, isMissingCommand, linkBridge, LlmError, llmBridge, macPrinter, macWindowButtons, openExternal, ShellTooOldError, toBase64 } from '../src/desktop/bridge.ts';
import { incomingBridge } from '../src/desktop/incoming.ts';

/** A shell with only the commands in `have`; any other call rejects the way Tauri does. */
function shell(have: Record<string, unknown>, rejection = (command: string) => `Command ${command} not found`) {
  const g = globalThis as Record<string, unknown>;
  g.__TAURI__ = { core: { invoke: async (command: string) => (command in have ? have[command] : Promise.reject(rejection(command))) } };
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__TAURI__;
});

test('isMissingCommand tells a missing or disallowed command from other failures', () => {
  assert.equal(isMissingCommand('Command vault_check not found'), true);
  assert.equal(isMissingCommand('vault_check not allowed by ACL'), true);
  assert.equal(isMissingCommand(new Error('Command x not found')), true);
  assert.equal(isMissingCommand('The folder was not found'), false);
  assert.equal(isMissingCommand('Golem Docs can’t read this folder'), false);
});

test('the access check is skipped by a shell that lacks it, but a real refusal still comes through', async () => {
  shell({});
  await desktopBridge()!.check();
  shell({ vault_check: Promise.reject('Operation not permitted') });
  await assert.rejects(desktopBridge()!.check(), /Operation not permitted/);
});

test('Show in Finder and Open Privacy Settings say the app needs updating when the shell lacks them', async () => {
  shell({});
  await assert.rejects(desktopBridge()!.reveal(), ShellTooOldError);
  await assert.rejects(desktopBridge()!.openPrivacy(), ShellTooOldError);
  shell({}, (command) => `${command} not allowed by ACL`);
  await assert.rejects(desktopBridge()!.reveal(), ShellTooOldError);
});

test('Show in Finder selects the file, and a shell too old to select one shows the vault folder', async () => {
  const calls: unknown[] = [];
  (globalThis as Record<string, unknown>).__TAURI__ = {
    core: {
      invoke: async (command: string, args?: unknown) => {
        calls.push([command, args]);
        if (command !== 'vault_reveal_item') return undefined;
      },
    },
  };
  await desktopBridge()!.revealItem('Notes/a.md');
  assert.deepEqual(calls, [['vault_reveal_item', { path: 'Notes/a.md' }]]);
  shell({ vault_reveal: undefined });
  await desktopBridge()!.revealItem('Notes/a.md');
  shell({});
  await assert.rejects(desktopBridge()!.revealItem('Notes/a.md'), ShellTooOldError);
  shell({ vault_reveal_item: Promise.reject('no vault folder chosen') });
  await assert.rejects(desktopBridge()!.revealItem('Notes/a.md'), /no vault folder chosen/);
});

test('the file manager is named for the system', () => {
  assert.equal(fileManagerName('MacIntel'), 'Finder');
  assert.equal(fileManagerName('Win32'), 'File Explorer');
  assert.equal(fileManagerName('Linux x86_64'), 'Files');
});

test('a new install starts with the default folder, and a shell too old to have one gives none', async () => {
  shell({ vault_use_default: '/Users/someone/GolemDocs' });
  assert.equal(await desktopBridge()!.useDefault(), '/Users/someone/GolemDocs');
  shell({});
  assert.equal(await desktopBridge()!.useDefault(), null);
  shell({ vault_use_default: Promise.reject('Permission denied') });
  await assert.rejects(desktopBridge()!.useDefault(), /Permission denied/);
});

test('folders are listed, made and removed, and a shell too old to list them gives none', async () => {
  shell({ vault_folders: ['Notes', 'Notes/Empty'], vault_make_folder: undefined, vault_remove_folder: false });
  const bridge = desktopBridge()!;
  assert.deepEqual(await bridge.folders(), ['Notes', 'Notes/Empty']);
  await bridge.makeFolder('New');
  assert.equal(await bridge.removeFolder('Notes'), false);
  shell({});
  assert.equal(await desktopBridge()!.folders(), null);
  await assert.rejects(desktopBridge()!.makeFolder('New'), ShellTooOldError);
  shell({ vault_folders: Promise.reject('Permission denied') });
  await assert.rejects(desktopBridge()!.folders(), /Permission denied/);
});

test('a shell that has the commands works as before', async () => {
  shell({ vault_check: undefined, vault_reveal: undefined, vault_open_privacy: undefined });
  const bridge = desktopBridge()!;
  await bridge.check();
  await bridge.reveal();
  await bridge.openPrivacy();
});

/** A shell that records each call, answering from `answer` (a missing command rejects as Tauri does). */
function recordingShell(answer: Record<string, (args: Record<string, unknown> | undefined) => unknown>) {
  const calls: { command: string; args: unknown }[] = [];
  (globalThis as Record<string, unknown>).__TAURI__ = {
    core: {
      invoke: async (command: string, args?: Record<string, unknown>) => {
        calls.push({ command, args });
        return command in answer ? answer[command](args) : Promise.reject(`Command ${command} not found`);
      },
    },
  };
  return calls;
}

test('base64 goes both ways, also for files too large for one call', () => {
  for (const bytes of [new Uint8Array(), Uint8Array.of(0, 255, 254, 62, 63), Uint8Array.from({ length: 200_000 }, (_, i) => (i * 7) % 256)]) {
    const text = toBase64(bytes);
    assert.equal(text, Buffer.from(bytes).toString('base64'));
    assert.deepEqual(fromBase64(text), bytes);
  }
});

test('files are read and written as base64 text, which crosses as one string however the web view carries it', async () => {
  const file = Uint8Array.of(1, 2, 3, 250);
  const calls = recordingShell({ vault_read_base64: () => toBase64(file), vault_write_base64: () => 42 });
  const bridge = desktopBridge()!;
  assert.deepEqual(await bridge.read('a/b.pdf'), file);
  assert.equal(await bridge.write('a/b.pdf', file), 42);
  assert.deepEqual(calls, [
    { command: 'vault_read_base64', args: { path: 'a/b.pdf' } },
    { command: 'vault_write_base64', args: { path: 'a/b.pdf', data: 'AQID+g==' } },
  ]);
});

test('a shell without the base64 commands is sent the raw bytes, and not asked for them again', async () => {
  const file = Uint8Array.of(9, 8, 7);
  const calls = recordingShell({ vault_read: () => [9, 8, 7], vault_write: () => 7 });
  const bridge = desktopBridge()!;
  assert.deepEqual(await bridge.read('x.png'), file);
  assert.equal(await bridge.write('x.png', file), 7);
  assert.equal(await bridge.write('y.png', file), 7);
  assert.deepEqual(calls.map((c) => c.command), ['vault_read_base64', 'vault_read', 'vault_write', 'vault_write']);
  assert.equal(calls[2].args, file, 'the bytes are the body');
});

test('files are dated in whole milliseconds, and a shell that cannot date them is not asked again', async () => {
  const calls = recordingShell({ vault_set_times: () => 1234 });
  assert.equal(await desktopBridge()!.setTimes('a.md', { created: 1000.4, modified: undefined }), 1234);
  assert.deepEqual(calls, [{ command: 'vault_set_times', args: { path: 'a.md', createdMs: 1000, modifiedMs: null } }]);

  const old = recordingShell({});
  const bridge = desktopBridge()!;
  assert.equal(await bridge.setTimes('a.md', { created: 1 }), null);
  assert.equal(await bridge.setTimes('b.md', { created: 1 }), null);
  assert.equal(old.length, 1);
});

test('whether a file was downloaded: the shell’s answer, null (unknown) from a shell too old to tell, and a real failure comes through', async () => {
  const calls = recordingShell({ vault_downloaded: (args) => args?.path === 'page.html' });
  const bridge = desktopBridge()!;
  assert.equal(await bridge.downloaded('page.html'), true);
  assert.equal(await bridge.downloaded('mine.html'), false);
  assert.deepEqual(calls, [
    { command: 'vault_downloaded', args: { path: 'page.html' } },
    { command: 'vault_downloaded', args: { path: 'mine.html' } },
  ]);

  recordingShell({});
  assert.equal(await desktopBridge()!.downloaded('page.html'), null, 'the previous shell has no such command: unknown');

  recordingShell({ vault_downloaded: () => Promise.reject('path is outside the vault') });
  await assert.rejects(desktopBridge()!.downloaded('../x.html'), /outside the vault/);
});

test('a real failure of the base64 commands comes through', async () => {
  recordingShell({ vault_write_base64: () => Promise.reject('No space left on device'), vault_write: () => 1 });
  await assert.rejects(desktopBridge()!.write('a.md', Uint8Array.of(1)), /No space left/);
});

test('printing in the Mac app sends the PDF as base64, and a shell without the command says it is too old', async (t) => {
  t.mock.getter(navigator, 'platform', () => 'MacIntel');
  const calls: unknown[] = [];
  (globalThis as Record<string, unknown>).__TAURI__ = {
    core: {
      invoke: async (command: string, args: unknown) => {
        calls.push([command, args]);
      },
    },
  };
  await macPrinter()!.open('Plan.pdf', new Uint8Array([37, 80, 68, 70]));
  assert.deepEqual(calls, [['print_open_pdf', { name: 'Plan.pdf', data: 'JVBERg==' }]]);
  shell({});
  await assert.rejects(macPrinter()!.open('Plan.pdf', new Uint8Array(1)), ShellTooOldError);
});

test('there is no Mac printer in a browser', () => {
  assert.equal(macPrinter(), null);
});

test('the Mac app centres its window buttons in a row, and a shell too old to move them is left alone', async (t) => {
  t.mock.getter(navigator, 'platform', () => 'MacIntel');
  const calls: unknown[] = [];
  (globalThis as Record<string, unknown>).__TAURI__ = { core: { invoke: async (command: string, args: unknown) => void calls.push([command, args]) } };
  macWindowButtons()!.center(25);
  macWindowButtons()!.center(null);
  assert.deepEqual(calls, [
    ['window_buttons_center', { height: 25 }],
    ['window_buttons_center', { height: null }],
  ]);
  const warn = t.mock.method(console, 'warn', () => {});
  shell({});
  macWindowButtons()!.center(25);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(warn.mock.callCount(), 0);
});

test('there are no window buttons to move in a browser', () => {
  assert.equal(macWindowButtons(), null);
});

test('links the app was opened with are taken from the shell, and a shell too old to keep them gives none', async () => {
  shell({ link_pending: ['golemdocs://open?file=a.md'] });
  assert.deepEqual(await linkBridge()!.pending(), ['golemdocs://open?file=a.md']);
  shell({});
  const old = linkBridge()!;
  assert.deepEqual(await old.pending(), []);
  assert.deepEqual(await old.pending(), [], 'and it stops asking');
  shell({ link_pending: Promise.reject('boom') });
  await assert.rejects(linkBridge()!.pending(), /boom/);
});

test('the Mac app takes in files opened with it, and a shell too old to have the list gives none', async () => {
  shell({ incoming_pending: [{ id: '1', name: 'a.md', type: '', size: 3 }] });
  assert.deepEqual((await incomingBridge()!.pending()).map((f) => f.name), ['a.md']);
  shell({});
  assert.deepEqual(await incomingBridge()!.pending(), []);
});

test('the Mac app copies through the shell, and an older shell through the page', async () => {
  const copied: string[] = [];
  const g = globalThis as Record<string, unknown>;
  const clip = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(`page:${text}`) } });
  try {
    g.__TAURI__ = { core: { invoke: async (command: string, args: { text: string }) => void copied.push(`${command}:${args.text}`) } };
    await copyText('a');
    shell({});
    await copyText('b');
    shell({ clipboard_write_text: Promise.reject('pbcopy failed') });
    await assert.rejects(copyText('c'), /pbcopy failed/);
    assert.deepEqual(copied, ['clipboard_write_text:a', 'page:b']);
  } finally {
    if (clip) Object.defineProperty(navigator, 'clipboard', clip);
    else delete (navigator as unknown as Record<string, unknown>).clipboard;
  }
});

test('the app log is written through the shell, a shell too old to keep one is not asked again, and nothing rejects', async () => {
  const lines: string[] = [];
  const g = globalThis as Record<string, unknown>;
  g.__TAURI__ = { core: { invoke: async (command: string, args?: { line: string }) => (command === 'app_log' ? void lines.push(args!.line) : Promise.reject(`Command ${command} not found`)) } };
  await desktopBridge()!.log!('sync idle');
  assert.deepEqual(lines, ['sync idle']);
  let asked = 0;
  g.__TAURI__ = { core: { invoke: async (command: string) => (asked++, Promise.reject(`Command ${command} not found`)) } };
  const old = desktopBridge()!;
  await old.log!('one');
  await old.log!('two');
  assert.equal(asked, 1);
  shell({ app_log: Promise.reject('Permission denied') });
  await desktopBridge()!.log!('still fine');
});

test('model calls: a shell without them is too old, and its errors become LlmError with the status', async () => {
  shell({});
  await assert.rejects(llmBridge()!.providers(), ShellTooOldError);
  shell({ llm_models: Promise.reject(JSON.stringify({ status: 401, body: 'invalid x-api-key' })) });
  const error = await llmBridge()!.models('p1').then(() => null, (e: unknown) => e);
  assert.ok(error instanceof LlmError);
  assert.equal(error.status, 401);
  assert.equal(error.body, 'invalid x-api-key');
  shell({ llm_models: Promise.reject(JSON.stringify({ status: 0, body: 'cancelled' })) });
  const stopped = await llmBridge()!.models('p1').then(() => null, (e: unknown) => e);
  assert.ok(stopped instanceof LlmError && stopped.cancelled);
});

test('a streamed model call hands each line to the caller through a channel, and needs a shell with channels', async () => {
  const g = globalThis as Record<string, unknown>;
  class Channel<T> {
    onmessage: (message: T) => void = () => {};
  }
  let sent: Record<string, unknown> | undefined;
  g.__TAURI__ = {
    core: {
      Channel,
      invoke: async (command: string, args: Record<string, unknown>) => {
        if (command !== 'llm_stream') return Promise.reject(`Command ${command} not found`);
        sent = args;
        const channel = args.onEvent as Channel<string>;
        channel.onmessage('data: {"a":1}');
        channel.onmessage('data: [DONE]');
        return 200;
      },
    },
  };
  const lines: string[] = [];
  assert.equal(await llmBridge()!.stream('p1', '{"x":1}', 'r1', (l) => lines.push(l)), 200);
  assert.deepEqual(lines, ['data: {"a":1}', 'data: [DONE]']);
  assert.equal(sent!.provider, 'p1');
  assert.equal(sent!.body, '{"x":1}');
  assert.equal(sent!.id, 'r1');
  g.__TAURI__ = { core: { invoke: async () => 200 } };
  await assert.rejects(llmBridge()!.stream('p1', '{}', 'r2', () => {}), ShellTooOldError);
});

test('Ollama calls: a shell from before the guided setup is too old, though its model calls work', async () => {
  shell({ llm_providers: [] });
  assert.deepEqual(await llmBridge()!.providers(), []);
  const ollama = llmBridge()!.ollama;
  await assert.rejects(ollama.status(), ShellTooOldError);
  await assert.rejects(ollama.call('tags'), ShellTooOldError);
  await assert.rejects(ollama.openDownload(), ShellTooOldError);
  // A shell with channels but no pull command.
  (globalThis as { __TAURI__: { core: Record<string, unknown> } }).__TAURI__.core.Channel = class {};
  await assert.rejects(ollama.pull('qwen3:8b', 'd1', () => {}), ShellTooOldError);
});

test('Ollama calls send their JSON to the shell, parse its answers and pass on its failures', async () => {
  const g = globalThis as Record<string, unknown>;
  class Channel<T> {
    onmessage: (message: T) => void = () => {};
  }
  const sent: [string, Record<string, unknown>][] = [];
  g.__TAURI__ = {
    core: {
      Channel,
      invoke: async (command: string, args: Record<string, unknown> = {}) => {
        sent.push([command, args]);
        if (command === 'ollama_status') return { installed: true, version: '0.40.19', memory: 17179869184 };
        if (command === 'ollama_request' && args.path === 'show') return Promise.reject(JSON.stringify({ status: 404, body: '{"error":"model not found"}' }));
        if (command === 'ollama_request') return '{"models":[]}';
        if (command === 'ollama_pull') {
          (args.onEvent as Channel<string>).onmessage('{"status":"success"}');
          return 200;
        }
        return Promise.reject(`Command ${command} not found`);
      },
    },
  };
  const ollama = llmBridge()!.ollama;
  assert.deepEqual(await ollama.status(), { installed: true, version: '0.40.19', memory: 17179869184 });
  assert.deepEqual(await ollama.call('tags'), { models: [] });
  assert.deepEqual(sent.at(-1), ['ollama_request', { path: 'tags' }]);
  const missing = await ollama.call('show', { model: 'x' }).then(() => null, (e: unknown) => e);
  assert.ok(missing instanceof LlmError && missing.status === 404);
  assert.deepEqual(sent.at(-1), ['ollama_request', { path: 'show', body: '{"model":"x"}' }]);
  const lines: string[] = [];
  assert.equal(await ollama.pull('qwen3:8b', 'd1', (l) => lines.push(l)), 200);
  assert.deepEqual(lines, ['{"status":"success"}']);
  assert.equal(sent.at(-1)![1].model, 'qwen3:8b');
  assert.equal(sent.at(-1)![1].id, 'd1');
});

test('model calls are not offered in a browser', () => {
  assert.equal(llmBridge(), null);
});

test('a link opens in the system browser through the desktop shell, and a shell without the command says to update', async () => {
  const opened: string[] = [];
  const g = globalThis as Record<string, unknown>;
  g.__TAURI__ = { core: { invoke: async (command: string, args: { url: string }) => void opened.push(`${command}:${args.url}`) } };
  await openExternal('https://example.com/a?b=1&c=2');
  assert.deepEqual(opened, ['link_open_external:https://example.com/a?b=1&c=2']);
  shell({});
  await assert.rejects(openExternal('https://example.com'), ShellTooOldError);
  shell({ link_open_external: Promise.reject('Not a web address: file:///x') });
  await assert.rejects(openExternal('https://example.com'), /Not a web address/);
});

test('in a browser a link opens in a new tab', async () => {
  const g = globalThis as Record<string, unknown>;
  const had = 'window' in g;
  const tabs: unknown[][] = [];
  if (!had) g.window = g;
  const before = (g.window as Record<string, unknown>).open;
  (g.window as Record<string, unknown>).open = (...args: unknown[]) => void tabs.push(args);
  try {
    await openExternal('https://example.com');
    assert.deepEqual(tabs, [['https://example.com', '_blank', 'noopener,noreferrer']]);
  } finally {
    (g.window as Record<string, unknown>).open = before;
    if (!had) delete g.window;
  }
});
