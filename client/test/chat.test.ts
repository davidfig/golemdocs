// The AI chat's pure parts (docs/ai-chat.md): the conversation file, the two model APIs, and replies' Markdown.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUsage, frontMatterOf, isConversation, isConversationFile, nestHeadings, NOTES_SPEAKER, titleFromReply, newConversation, parseConversation, SUMMARY_SPEAKER, titleFrom, writeConversation } from '../src/chat/conversation.ts';
import { BRIEF_REQUEST, briefRequest, chatRequest, cutToTokens, documentBudget, documentSystem, earlierRequests, estimateTokens, foldRequest, latestSummary, needsFold, planCompaction, replyReserve, requestTokens, splitSelection, summaryChunks, summaryFromReply, summaryNotes, summaryRequest, withSelection } from '../src/chat/context.ts';
import { groupChats } from '../src/chat/list.ts';
import { failureDetail, failureKind, modelIds, requestBody, StreamReader } from '../src/chat/providers.ts';
import { inline, parseMarkdown, settledLength } from '../src/chat/markdown.ts';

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

test('a reply being written is settled only where nothing still to come changes what is before it', () => {
  assert.equal(settledLength('One.\n\nTwo'), 0, 'not before a line still being written');
  assert.equal(settledLength('One.\n\nTwo.\n'), 6);
  assert.equal(settledLength('```\na\n\nb\n'), 0, 'not inside a code block');
  assert.equal(settledLength('- a\n\n- b\n'), 0, 'not between two items of one list');
  assert.equal(settledLength('1. a\n\n2. b\n'), 0);
  assert.equal(settledLength('- a\n\n  more of a\n'), 0, 'not before an indented line');
  assert.equal(settledLength('- a\n\nAfter.\n'), 5);
  // Whatever is settled at any moment reads the same as it will in the whole reply.
  const whole = '# Plan\n\nFirst **bold** part.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n- one\n\n- two\n  still two\n\n1. first\n\n2. second\n\nA closing paragraph.\n\n> [!tool] read_document: [[Work/Q3]] → 7 words\n\nLast words.\n';
  for (let n = 0; n <= whole.length; n++) {
    const cut = settledLength(whole.slice(0, n));
    assert.deepEqual([...parseMarkdown(whole.slice(0, cut)), ...parseMarkdown(whole.slice(cut))], parseMarkdown(whole), `at ${n}, settled to ${cut}`);
  }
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

// --- Long chats --------------------------------------------------------------------------------------------------------------

const turn = (role: 'user' | 'assistant', text: string) => ({ role, speaker: role === 'user' ? 'David' : 'qwen3-4b', text });
/** A chat of `n` exchanges, each turn about `size` tokens. */
const longChat = (n: number, size: number) => Array.from({ length: n * 2 }, (_, i) => turn(i % 2 ? 'assistant' : 'user', `${i} ${'word '.repeat(Math.round(size * 0.7))}`));

test('long chats: tokens are estimated cautiously, with a token for each CJK character', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('a'.repeat(35)), 10);
  assert.equal(estimateTokens('日本語のテキスト'), 8);
  assert.equal(estimateTokens('한국어'), 3);
});

test('long chats: a chat that fits is sent whole; one that does not has its older turns summarised', () => {
  const turns = longChat(4, 100);
  assert.equal(planCompaction(turns, 200_000), null);
  assert.equal(chatRequest(turns, 200_000).messages.length, 8);
  const plan = planCompaction(turns, 1024)!;
  assert.ok(plan);
  assert.equal(plan.from, 0);
  assert.equal(turns[plan.to].role, 'user', 'the turns kept start with the person');
  assert.ok(plan.to > 0 && plan.to < turns.length);
  assert.equal(plan.previous, null);
});

test('long chats: a summary stands in for every turn before it; the person\'s earlier messages still go, as they wrote them', () => {
  const turns = longChat(4, 100);
  turns.splice(4, 0, { role: 'summary', speaker: SUMMARY_SPEAKER, text: 'They talked about **cats**.' } as never);
  const sent = chatRequest(turns, 8192);
  assert.match(sent.system!, /They talked about \*\*cats\*\*\./);
  assert.deepEqual(
    sent.messages.map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant'],
  );
  // The two messages the person wrote before the summary, in order, and nothing the model wrote.
  assert.deepEqual(earlierRequests(turns, 10_000), [turns[0].text.trim(), turns[2].text.trim()]);
  assert.ok(sent.system!.indexOf(turns[2].text.trim()) > sent.system!.indexOf('cats'));
  assert.ok(!sent.system!.includes(turns[1].text.trim()));
  assert.equal(latestSummary(turns), 4);
  const plan = planCompaction([...turns, ...longChat(3, 100)], 1024)!;
  assert.equal(plan.from, 5);
  assert.equal(plan.previous, 'They talked about **cats**.');
});

test('long chats: the person\'s earlier messages are kept to their share, newest first, each cut short; a quoted selection is left out', () => {
  const said = (text: string) => ({ role: 'user' as const, speaker: 'David', text });
  const turns = [said('> a quoted passage\n\nMake it **shorter**.'), turn('assistant', 'Done.'), said('word '.repeat(2000)), turn('assistant', 'Ok.'), said('Last thing.'), { role: 'summary' as const, speaker: NOTES_SPEAKER, text: 'Notes.' }];
  const all = earlierRequests(turns, 10_000);
  assert.equal(all[0], 'Make it **shorter**.');
  assert.ok(estimateTokens(all[1]) <= 210 && all[1].endsWith('…'), 'a long message is cut');
  assert.equal(all[2], 'Last thing.');
  // A small share keeps the newest that fit.
  assert.deepEqual(earlierRequests(turns, 20), ['Last thing.']);
  assert.deepEqual(earlierRequests(turns.slice(0, 5), 10_000), [], 'nothing summarised, nothing to repeat');
});

test('long chats: each compaction adds notes on its own turns, and a summary combining them stands in for all before it', () => {
  const notes = (text: string) => ({ role: 'summary' as const, speaker: NOTES_SPEAKER, text });
  const fold = (text: string) => ({ role: 'summary' as const, speaker: SUMMARY_SPEAKER, text });
  const turns = [...longChat(1, 50), notes('First notes.'), ...longChat(1, 50), notes('Second notes.'), ...longChat(1, 50)];
  assert.deepEqual(summaryNotes(turns), ['First notes.', 'Second notes.']);
  const sent = chatRequest(turns, 8192).system!;
  assert.ok(sent.indexOf('First notes.') < sent.indexOf('Second notes.'));
  // A model with tools is told, beside the notes, that the messages they stand for can be read again, numbered as read_chat numbers them.
  assert.ok(!sent.includes('read_chat'));
  const summarised = turns.slice(0, turns.lastIndexOf(turns.find((t) => t.text === 'Second notes.')!)).filter((t) => t.role !== 'summary').length;
  assert.ok(chatRequest(turns, 8192, true).system!.includes(`call read_chat to read messages 1–${summarised} rather than guess`));
  assert.equal(planCompaction([...turns, ...longChat(3, 100)], 1024)!.previous, 'First notes.\n\nSecond notes.');
  // A combined summary replaces the notes before it; notes after it add to it.
  const folded = [...turns, fold('All of it.'), ...longChat(1, 50), notes('Third notes.')];
  assert.deepEqual(summaryNotes(folded), ['All of it.', 'Third notes.']);
  assert.ok(!chatRequest(folded, 8192).system!.includes('First notes.'));
  // Combined once the notes outgrow a quarter of the room.
  assert.equal(needsFold(turns, 8192), false);
  assert.equal(needsFold([...turns, notes('word '.repeat(2000))], 8192), true);
  const asked = foldRequest(['First notes.', 'Second notes.']);
  assert.equal(asked.messages.length, 1);
  assert.match(asked.messages[0].content, /^<notes>\nFirst notes\.\n\n---\n\nSecond notes\.\n<\/notes>/);
});

test('long chats: a single message too long to summarise around is sent as it is', () => {
  assert.equal(planCompaction([turn('user', 'word '.repeat(5000))], 1024), null);
});

test('long chats: a long history is summarised in pieces that each fit', () => {
  const turns = longChat(40, 200);
  const plan = planCompaction(turns, 2048)!;
  const chunks = summaryChunks(turns, plan, 2048);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.flat().length, plan.to - plan.from);
  const room = 2048 - replyReserve(2048);
  for (const [i, chunk] of chunks.entries()) assert.ok(requestTokens(summaryRequest(i ? 'so far' : null, chunk)) <= room, `piece ${i} fits`);
  const asked = summaryRequest('so far', chunks[1]);
  assert.match(asked.system!, /so far/);
  assert.equal(asked.messages.length, 1);
  assert.match(asked.messages[0].content, /^<conversation>\n(Person|Assistant):/);
});

// --- Continuing in a new chat ----------------------------------------------------------------------------------------------------

test('continue in a new chat: a short chat goes whole as a transcript, followed by the request for the first message', () => {
  const turns = [turn('user', 'Plan the launch for Friday.'), turn('assistant', 'Friday it is.')];
  const asked = briefRequest(turns, 8192);
  assert.equal(asked.system, undefined);
  assert.equal(asked.messages.length, 1);
  assert.equal(asked.messages[0].role, 'user');
  assert.equal(asked.messages[0].content, `<conversation>\nPerson:\nPlan the launch for Friday.\n\n---\n\nAssistant:\nFriday it is.\n</conversation>\n\n${BRIEF_REQUEST}`);
});

test('continue in a new chat: after a summary, its notes and what the person wrote before it go first, then only the turns after it', () => {
  const turns = [turn('user', 'Use British spelling.'), turn('assistant', 'Will do.'), { role: 'summary' as const, speaker: NOTES_SPEAKER, text: 'They want British spelling.' }, turn('user', 'Now the title.'), turn('assistant', 'A colour study.')];
  const asked = briefRequest(turns, 8192);
  assert.match(asked.system!, /They want British spelling\./);
  assert.match(asked.system!, /in their own words \(oldest first\):\n\n- Use British spelling\.$/);
  assert.match(asked.messages[0].content, /^<conversation>\nPerson:\nNow the title\.\n\n---\n\nAssistant:\nA colour study\.\n<\/conversation>/);
  assert.ok(!asked.messages[0].content.includes('Will do.'), 'turns the summary stands for are not repeated');
});

test('continue in a new chat: a long chat sends its newest turns that fit, and the person\'s words from the rest', () => {
  const turns = longChat(10, 300);
  const context = 4096;
  const asked = briefRequest(turns, context);
  assert.ok(requestTokens(asked) <= context - replyReserve(context), 'the request fits the window with room for the reply');
  // The newest turn is always in the transcript; the oldest of the person's messages is in the system prompt instead.
  assert.ok(asked.messages[0].content.includes(turns[turns.length - 1].text));
  assert.ok(!asked.messages[0].content.includes(`Person:\n${turns[0].text}`));
  assert.match(asked.system!, /earlier messages not shown here, in their own words/);
  assert.ok(asked.system!.includes(turns[0].text.trim().slice(0, 40)));
});

test('a continued chat names the one it continues in its front matter, read back as written', () => {
  const conversation = newConversation({ user: 'David', provider: 'p1', model: 'qwen3-4b', created: new Date(2026, 10, 29, 9, 0) });
  conversation.meta.set('continues', '[[Launch planning]]');
  const file = writeConversation(conversation);
  assert.match(file, /^continues: "\[\[Launch planning\]\]"$/m);
  assert.equal(parseConversation(file).meta.get('continues'), '[[Launch planning]]');
});

test('long chats: the summary turn is kept in the file under its own heading', () => {
  const file = writeConversation({
    meta: new Map([['kind', 'conversation'], ['user', 'David']]),
    turns: [turn('user', 'Hi'), { role: 'summary', speaker: NOTES_SPEAKER, text: 'Some notes' }, { role: 'summary', speaker: SUMMARY_SPEAKER, text: 'Notes' }, turn('user', 'Again')],
  });
  assert.match(file, /## Notes on earlier messages\n\nSome notes\n\n## Summary of earlier messages\n\nNotes/);
  assert.deepEqual(
    parseConversation(file).turns.map((t) => [t.role, t.speaker]),
    [
      ['user', 'David'],
      ['summary', NOTES_SPEAKER],
      ['summary', SUMMARY_SPEAKER],
      ['user', 'David'],
    ],
  );
  assert.equal(summaryFromReply('<think>hmm</think>\n- a\n- b'), '- a\n- b');
});

// --- The open document -------------------------------------------------------------------------------------------------------

test('the open document: its name and contents go to the model, cut to their share of the window', () => {
  assert.match(documentSystem({ name: 'Plan.docx', text: '# Plan\n\nShip it.' }, 1000), /"Plan\.docx" open beside this chat[\s\S]*<document name="Plan\.docx">\n# Plan\n\nShip it\.\n<\/document>$/);
  assert.match(documentSystem({ name: 'Orders.xlsx', text: null }, 1000), /"Orders\.xlsx" open beside this chat\. Its contents can't be shown here\.$/);
  const long = documentSystem({ name: 'Book.txt', text: 'word '.repeat(10_000) }, 500);
  assert.ok(estimateTokens(long) < 600);
  assert.match(long, /The rest of the document is left out/);
  assert.equal(documentBudget(8192), Math.floor((8192 - replyReserve(8192)) / 2));
  const cut = cutToTokens('日本語'.repeat(1000), 100);
  assert.ok(cut.cut && estimateTokens(cut.text) <= 100);
});

test('the open document: room for it is kept when deciding whether to summarise', () => {
  const turns = longChat(2, 100);
  assert.equal(planCompaction(turns, 2048), null);
  assert.ok(planCompaction(turns, 2048, 1200));
});

test('the selection: quoted at the start of the message, and split back out to be shown', () => {
  const text = withSelection('Make this shorter.', 'First line\n\nSecond line', 100);
  assert.equal(text, '> First line\n>\n> Second line\n\nMake this shorter.');
  assert.deepEqual(splitSelection(text), { quote: 'First line\n\nSecond line', message: 'Make this shorter.' });
  assert.equal(withSelection('Hi', '  ', 100), 'Hi');
  assert.deepEqual(splitSelection('No quote here'), { quote: '', message: 'No quote here' });
  // A message that is only a quote is shown as it is.
  assert.deepEqual(splitSelection('> just a quote'), { quote: '', message: '> just a quote' });
  assert.match(withSelection('Q', 'word '.repeat(1000), 50), /^> word[^\n]* …\n\nQ$/);
});

test('a Markdown file\'s front matter is read apart from its body', () => {
  const { meta, body } = frontMatterOf('---\nmodel: "qwen3:8b"\nprovider: ollama\n---\n# Golem\n\nBe brief.');
  assert.equal(meta.get('model'), 'qwen3:8b');
  assert.equal(meta.get('provider'), 'ollama');
  assert.match(body, /^# Golem/);
  assert.equal(frontMatterOf('No front matter.').meta.size, 0);
});

test('the list of chats is grouped by project: the newest first, then projects with no chat yet', () => {
  const projects = [
    { name: 'Zebra', folder: 'Z' },
    { name: 'Golem', folder: 'Work/Golem' },
    { name: 'Alpha', folder: 'A' },
  ];
  const chats = [
    { key: '1', name: 'Old loose', updated: 1 },
    { key: '2', name: 'Golem old', updated: 2, project: 'Work/Golem' },
    { key: '3', name: 'Newest loose', updated: 5, project: null },
    { key: '4', name: 'Golem new', updated: 4, project: 'Work/Golem' },
    { key: '5', name: 'Gone project', updated: 3, project: 'Deleted' },
  ];
  const groups = groupChats(chats, projects);
  assert.deepEqual(
    groups.map((g) => [g.project?.name ?? null, g.chats.map((c) => c.key)]),
    [
      [null, ['3', '5', '1']],
      ['Golem', ['4', '2']],
      ['Alpha', []],
      ['Zebra', []],
    ],
  );
  assert.deepEqual(groupChats([], []), []);
});
