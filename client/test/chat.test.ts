// The AI chat's pure parts (docs/ai-chat.md): the conversation file, the two model APIs, and replies' Markdown.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUsage, isConversation, isConversationFile, nestHeadings, titleFromReply, newConversation, parseConversation, titleFrom, writeConversation } from '../src/chat/conversation.ts';
import { failureDetail, failureKind, modelIds, requestBody, StreamReader } from '../src/chat/providers.ts';
import { inline, parseMarkdown } from '../src/chat/markdown.ts';

// --- The conversation file ------------------------------------------------------------------------------------------------------

const FILE = `---
kind: conversation
user: David
provider: p18c
model: claude-sonnet-5-5
created: 2026-11-28T14:05:00-08:00
---

## David

How does compaction work?

## claude-sonnet-5-5

The file is the record.

\`\`\`md
## Not a turn
\`\`\`

#### A heading of the reply

## David

Thanks
`;

test('a conversation file is read into its turns, and code blocks never start one', () => {
  const c = parseConversation(FILE);
  assert.equal(c.meta.get('model'), 'claude-sonnet-5-5');
  assert.deepEqual(
    c.turns.map((t) => [t.role, t.speaker]),
    [
      ['user', 'David'],
      ['assistant', 'claude-sonnet-5-5'],
      ['user', 'David'],
    ],
  );
  assert.match(c.turns[1].text, /## Not a turn/);
  assert.match(c.turns[1].text, /#### A heading of the reply$/);
});

test('only a file that says kind: conversation is one', () => {
  assert.equal(isConversation(FILE), true);
  assert.equal(isConversation('# Notes\n\n## David\n\nhi'), false);
  assert.equal(isConversation('---\nkind: note\n---\n\n## David'), false);
});

test('writing a conversation and reading it back gives the same conversation', () => {
  const c = parseConversation(FILE);
  const again = parseConversation(writeConversation(c));
  assert.deepEqual([...again.meta], [...c.meta]);
  assert.deepEqual(again.turns, c.turns);
  assert.equal(writeConversation(again), writeConversation(c));
});

test('a reply\'s own headings move down two levels, but not inside code', () => {
  assert.equal(nestHeadings('## Plan\n\n```\n## code\n```\n# Top'), '#### Plan\n\n```\n## code\n```\n### Top');
  assert.equal(nestHeadings('##### deep'), '###### deep');
  assert.equal(nestHeadings('#hashtag'), '#hashtag');
});

test('a new conversation has its kind, who is speaking and when; token counts add up', () => {
  const c = newConversation({ user: 'David', provider: 'p1', model: 'm', created: new Date(2026, 10, 28, 14, 5, 9) });
  assert.equal(c.meta.get('kind'), 'conversation');
  assert.match(c.meta.get('created')!, /^2026-11-28T14:05:09[+-]\d\d:\d\d$/);
  addUsage(c.meta, { input: 10, output: 5 });
  addUsage(c.meta, { input: 7, output: 3 });
  assert.equal(c.meta.get('tokens_in'), '17');
  assert.equal(c.meta.get('tokens_out'), '8');
});

test('front matter values that YAML would misread are quoted, and read back as written', () => {
  const c = newConversation({ user: 'Ann: Lee', provider: 'p1', model: 'yes', created: new Date(0) });
  const text = writeConversation(c);
  assert.match(text, /user: "Ann: Lee"/);
  assert.match(text, /model: "yes"/);
  assert.equal(parseConversation(text).meta.get('user'), 'Ann: Lee');
});

test('a title comes from the first words of the first message, fit for a file name', () => {
  assert.equal(titleFrom('How does compaction work in a single Markdown file?'), 'How does compaction work in a single Markdown file?'.replace(/[?]$/, ' ').trim());
  assert.equal(titleFrom('Fix `src/a.ts`: it fails\n```\nlong code\n```'), 'Fix src a.ts it fails');
  assert.ok(titleFrom('word '.repeat(40)).length <= 60);
  assert.equal(titleFrom('```\nonly code\n```'), '');
});

// --- The model APIs --------------------------------------------------------------------------------------------------------------

test('Anthropic requests carry the system prompt apart, stream, and join turns from the same side', () => {
  const body = JSON.parse(requestBody('anthropic', { model: 'm', system: 'Be brief', messages: [
    { role: 'assistant', content: 'stray' },
    { role: 'user', content: 'a' },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: 'c' },
  ] }));
  assert.equal(body.stream, true);
  assert.equal(body.system, 'Be brief');
  assert.ok(body.max_tokens > 0);
  assert.deepEqual(body.messages, [
    { role: 'user', content: 'a\n\nb' },
    { role: 'assistant', content: 'c' },
  ]);
});

test('OpenAI-compatible requests put the system prompt first and ask for token counts', () => {
  const body = JSON.parse(requestBody('openai', { model: 'qwen', system: 'Be brief', messages: [{ role: 'user', content: 'hi' }] }));
  assert.deepEqual(body.messages[0], { role: 'system', content: 'Be brief' });
  assert.deepEqual(body.stream_options, { include_usage: true });
});

test('an Anthropic stream is read into text, token counts and why it stopped', () => {
  const r = new StreamReader('anthropic');
  const lines = [
    'event: message_start',
    'data: {"type":"message_start","message":{"usage":{"input_tokens":12,"cache_read_input_tokens":3,"output_tokens":1}}}',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}',
    'data: {"type":"ping"}',
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}',
  ];
  const events = lines.flatMap((l) => r.read(l));
  assert.equal(events.filter((e) => e.kind === 'text').map((e) => (e as { text: string }).text).join(''), 'Hello');
  assert.deepEqual(events.filter((e) => e.kind === 'usage'), [
    { kind: 'usage', input: 15, output: 1 },
    { kind: 'usage', output: 9 },
  ]);
  assert.deepEqual(events.at(-1), { kind: 'stop', reason: 'end_turn' });
  assert.deepEqual(r.read('data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'), [{ kind: 'error', message: 'Overloaded' }]);
});

test('an OpenAI-compatible stream is read the same way, and its end marker and junk are ignored', () => {
  const r = new StreamReader('openai');
  const events = [
    'data: {"choices":[{"delta":{"role":"assistant"}}]}',
    'data: {"choices":[{"delta":{"content":"Hi"}}]}',
    ': keep-alive',
    'data: not json',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}',
    'data: [DONE]',
  ].flatMap((l) => r.read(l));
  assert.deepEqual(events, [
    { kind: 'text', text: 'Hi' },
    { kind: 'stop', reason: 'stop' },
    { kind: 'usage', input: 5, output: 2 },
  ]);
});

test('model lists are read from either API, newest first', () => {
  assert.deepEqual(modelIds({ data: [
    { id: 'old', display_name: 'Old', created_at: '2025-01-01T00:00:00Z' },
    { id: 'new', display_name: 'New', created_at: '2026-01-01T00:00:00Z' },
  ] }), [
    { id: 'new', name: 'New' },
    { id: 'old', name: 'Old' },
  ]);
  assert.deepEqual(modelIds({ object: 'list', data: [{ id: 'qwen3-4b', created: 1 }] }), [{ id: 'qwen3-4b', name: 'qwen3-4b' }]);
  assert.deepEqual(modelIds('nonsense'), []);
});

test('failures are sorted by what the person can do about them, with the API\'s own message', () => {
  assert.equal(failureKind(0, 'error sending request'), 'unreachable');
  assert.equal(failureKind(401, ''), 'key');
  assert.equal(failureKind(404, ''), 'notFound');
  assert.equal(failureKind(429, ''), 'rateLimit');
  assert.equal(failureKind(529, ''), 'overloaded');
  assert.equal(failureKind(400, '{"error":{"message":"prompt is too long: 210000 tokens"}}'), 'tooLong');
  assert.equal(failureKind(500, ''), 'other');
  assert.equal(failureDetail('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'), 'invalid x-api-key');
  assert.equal(failureDetail('plain'), 'plain');
});

// --- Replies' Markdown ------------------------------------------------------------------------------------------------------------

test('replies: paragraphs, headings, code with its language, lists, quotes and rules', () => {
  const blocks = parseMarkdown('# Title\n\nSome *text* and **bold**.\n\n```ts\nconst a = 1;\n```\n\n- one\n- two\n\n3. three\n4. four\n\n> quoted\n\n---');
  assert.deepEqual(blocks.map((b) => b.t), ['h', 'p', 'code', 'list', 'list', 'quote', 'hr']);
  assert.deepEqual(blocks[2], { t: 'code', lang: 'ts', text: 'const a = 1;' });
  const ordered = blocks[4] as { ordered: boolean; start: number; items: unknown[] };
  assert.equal(ordered.ordered, true);
  assert.equal(ordered.start, 3);
  assert.equal(ordered.items.length, 2);
});

test('replies: an unfinished code block (still streaming) shows what has come so far', () => {
  assert.deepEqual(parseMarkdown('```py\nprint(1)'), [{ t: 'code', lang: 'py', text: 'print(1)' }]);
});

test('replies: tables with alignment', () => {
  const [table] = parseMarkdown('| a | b |\n|:--|--:|\n| 1 | 2 |');
  assert.equal(table.t, 'table');
  const t = table as { head: unknown[]; rows: unknown[][]; align: unknown[] };
  assert.equal(t.head.length, 2);
  assert.equal(t.rows.length, 1);
  assert.deepEqual(t.align, ['left', 'right']);
});

test('replies: inline emphasis, code, links, and nothing unsafe', () => {
  assert.deepEqual(inline('a **b** `c` _d_'), [
    { t: 'text', text: 'a ' },
    { t: 'strong', children: [{ t: 'text', text: 'b' }] },
    { t: 'text', text: ' ' },
    { t: 'code', text: 'c' },
    { t: 'text', text: ' ' },
    { t: 'em', children: [{ t: 'text', text: 'd' }] },
  ]);
  assert.deepEqual(inline('[docs](https://golemdocs.com)'), [{ t: 'link', href: 'https://golemdocs.com', children: [{ t: 'text', text: 'docs' }] }]);
  // A javascript: link keeps its text and loses its address.
  assert.deepEqual(inline('[x](javascript:alert(1))'), [{ t: 'text', text: 'x' }, { t: 'text', text: ')' }]);
  // HTML is text.
  assert.deepEqual(inline('<img src=x onerror=alert(1)>'), [{ t: 'text', text: '<img src=x onerror=alert(1)>' }]);
  assert.deepEqual(inline('snake_case_name'), [{ t: 'text', text: 'snake_case_name' }]);
  assert.deepEqual(inline('see https://example.com.'), [
    { t: 'text', text: 'see ' },
    { t: 'link', href: 'https://example.com', children: [{ t: 'text', text: 'https://example.com' }] },
    { t: 'text', text: '.' },
  ]);
});

test('a conversation file is known by its contents, wherever it is', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const chat = '---\nkind: conversation\nuser: David\n---\n\n## David\n\nHi\n';
  assert.equal(isConversationFile('Work/Plans/Hi.md', bytes(chat)), true);
  assert.equal(isConversationFile('Hi.MD', bytes('\ufeff' + chat)), true);
  // Not a chat: another kind, no front matter, not Markdown, or a .md kept as a document (a zip).
  assert.equal(isConversationFile('Note.md', bytes('---\nkind: note\n---\n\nText\n')), false);
  assert.equal(isConversationFile('Note.md', bytes('# Note\n\nkind: conversation\n')), false);
  assert.equal(isConversationFile('Hi.txt', bytes(chat)), false);
  assert.equal(isConversationFile('Hi.md', new Uint8Array([0x50, 0x4b, 0x03, 0x04])), false);
});

test('a title from the model is cleaned into a chat name', () => {
  assert.equal(titleFromReply('Greeting the Team'), 'Greeting the Team');
  assert.equal(titleFromReply('"Greeting the Team."'), 'Greeting the Team');
  assert.equal(titleFromReply('Title: **Planning the Launch**'), 'Planning the Launch');
  assert.equal(titleFromReply('<think>They want a title.\nShort.</think>\n\nWeekend Hiking Plans'), 'Weekend Hiking Plans');
  assert.equal(titleFromReply('Budget review\n\nThis title fits because…'), 'Budget review');
  assert.equal(titleFromReply('「週末の計画」'), '「週末の計画」');
  assert.equal(titleFromReply('Q3: costs / risks?'), 'Q3 costs risks');
  // Still thinking when it stopped, or nothing at all: no name.
  assert.equal(titleFromReply('<think>Let me consider'), '');
  assert.equal(titleFromReply('   '), '');
});
