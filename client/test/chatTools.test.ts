// The AI chat's tools (docs/ai-chat.md, Tools): what the model may read and change in the vault, how its calls are read from each
// API's stream and sent back, and how each step is kept in the chat's file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestBody, StreamReader, type StreamEvent, type ToolCall } from '../src/chat/providers.ts';
import { CHAT_TOOLS, changes, chatTitle, declined, delegated, findDocument, HELPER_TOOLS, notePath, previewChange, modelProse, projectSystem, replyMessages, replyPieces, runTool, toolLine, withoutToolLines, nothingToChange, type EditOutcome, type ToolHost } from '../src/chat/tools.ts';

// --- A vault to run the tools against ------------------------------------------------------------------------------------------

function vault(files: Record<string, string | null>, folders: string[] = []) {
  const made: Record<string, string> = {};
  const edits: { path: string; find: string; replace: string }[] = [];
  const host: ToolHost = {
    documents: () => Object.keys({ ...files, ...made }).map((path, i) => ({ path, updated: Date.UTC(2026, 10, 1 + i) })),
    folders: () => folders,
    read: async (path) => (path in made ? made[path] : (files[path] ?? null)),
    search: async (query) =>
      Object.entries(files)
        .filter(([, text]) => text?.toLowerCase().includes(query.toLowerCase()))
        .map(([path, text]) => ({ path, text: text! })),
    create: async (path, text) => void (made[path] = text),
    edit: async (path, find, replace): Promise<EditOutcome> => {
      const text = files[path];
      if (text === undefined || text === null) return 'missing';
      const n = text.split(find).length - 1;
      if (!n) return 'notFound';
      if (n > 1) return 'many';
      files[path] = text.replace(find, replace);
      edits.push({ path, find, replace });
      return 'done';
    },
  };
  return { host, made, edits, files };
}

const call = (name: string, input: Record<string, unknown>, extra: Partial<ToolCall> = {}): ToolCall => ({ id: 'c1', name, input, ...extra });

const VAULT = {
  'Work/Plans/Q3.md': '# Q3\n\nShip the chat. Then ship tools.',
  'Work/Plans/Q4.md': 'Remote conversations.',
  'Work/Notes.md': 'Loose notes about the chat.',
  'Pictures/cat.png': null,
};
const FOLDERS = ['Work', 'Work/Plans', 'Pictures'];

// --- Finding documents ---------------------------------------------------------------------------------------------------------

test('a path the model writes finds its document exactly, without its extension, or by a name only one document has', () => {
  const docs = vault(VAULT).host.documents();
  assert.equal(findDocument(docs, 'Work/Plans/Q3.md')?.path, 'Work/Plans/Q3.md');
  assert.equal(findDocument(docs, '/work/plans/q3.md')?.path, 'Work/Plans/Q3.md');
  assert.equal(findDocument(docs, 'Work/Plans/Q3')?.path, 'Work/Plans/Q3.md');
  assert.equal(findDocument(docs, 'Notes.md')?.path, 'Work/Notes.md');
  assert.equal(findDocument(docs, 'Q4')?.path, 'Work/Plans/Q4.md');
  assert.equal(findDocument(docs, 'Other/Q3.md'), null);
  assert.equal(findDocument(docs, ''), null);
});

// --- Reading -------------------------------------------------------------------------------------------------------------------

test('list_folder lists a folder\'s folders and documents, and the top of the vault', async () => {
  const { host } = vault(VAULT, FOLDERS);
  const top = await runTool(call('list_folder', { path: '' }), host, 1000);
  assert.match(top.content, /- Work\//);
  assert.match(top.content, /- Pictures\//);
  assert.doesNotMatch(top.content, /Plans/);
  const plans = await runTool(call('list_folder', { path: 'Work/Plans/' }), host, 1000);
  assert.match(plans.content, /- Q3\.md \(changed 2026-11-01\)/);
  assert.match(plans.content, /- Q4\.md/);
  assert.equal(plans.line, '> [!tool] list_folder: Work/Plans → 0 folders, 2 documents');
  const missing = await runTool(call('list_folder', { path: 'Nope' }), host, 1000);
  assert.equal(missing.error, true);
  assert.match(missing.content, /Work, Pictures/);
});

test('read_document reads a document, cut to the budget, and says what it could not find or read', async () => {
  const { host } = vault({ ...VAULT, 'Long.md': 'word '.repeat(5000) }, FOLDERS);
  const read = await runTool(call('read_document', { path: 'Work/Plans/Q3' }), host, 1000);
  assert.match(read.content, /^Work\/Plans\/Q3\.md:\n\n# Q3/);
  assert.equal(read.line, '> [!tool] read_document: [[Work/Plans/Q3]] → 8 words');
  const long = await runTool(call('read_document', { path: 'Long.md' }), host, 100);
  assert.match(long.content, /The rest is left out/);
  assert.match(long.line, /5,000 words, cut short/);
  const lost = await runTool(call('read_document', { path: 'Work/Plans/Q5.md' }), host, 1000);
  assert.equal(lost.error, true);
  assert.match(lost.content, /No document at "Work\/Plans\/Q5\.md"/);
  const picture = await runTool(call('read_document', { path: 'Pictures/cat.png' }), host, 1000);
  assert.equal(picture.error, true);
  assert.match(picture.content, /no text/);
});

test('search_vault gives each match\'s path and the text around it', async () => {
  const { host } = vault(VAULT);
  const found = await runTool(call('search_vault', { query: 'chat' }), host, 1000);
  assert.match(found.content, /- Work\/Plans\/Q3\.md: # Q3 Ship the chat/);
  assert.match(found.content, /- Work\/Notes\.md/);
  assert.equal(found.line, '> [!tool] search_vault: chat → 2 found: [[Work/Plans/Q3]], [[Work/Notes]]');
  const none = await runTool(call('search_vault', { query: 'zebra' }), host, 1000);
  assert.match(none.content, /Nothing in the vault matches "zebra"/);
  assert.equal((await runTool(call('search_vault', { query: ' ' }), host, 1000)).error, true);
});

test('a call with unreadable arguments or an unknown name is refused, not run', async () => {
  const { host } = vault(VAULT);
  assert.equal((await runTool(call('read_document', {}, { bad: true }), host, 1000)).error, true);
  const unknown = await runTool(call('format_disk', {}), host, 1000);
  assert.equal(unknown.error, true);
  assert.match(unknown.content, /no tool called "format_disk"/);
});

// --- Changing ------------------------------------------------------------------------------------------------------------------

test('only the tools that change something are asked about, and a helper can only read', () => {
  assert.deepEqual(CHAT_TOOLS.filter((t) => changes(t.name)).map((t) => t.name), ['create_note', 'edit_document']);
  assert.ok(HELPER_TOOLS.every((t) => !changes(t.name) && t.name !== 'delegate' && t.name !== 'rename_chat'));
  assert.ok(CHAT_TOOLS.length <= 8, 'small models choose worse from a long list');
});

test('the name the model gives a chat is one line, without .md', () => {
  assert.equal(chatTitle(call('rename_chat', { name: '  Notes on\nthe Q3 plan.md ' })), 'Notes on the Q3 plan');
  assert.equal(chatTitle(call('rename_chat', {})), '');
  assert.equal(toolLine('rename_chat', 'Q3 plan', 'renamed'), '> [!tool] rename_chat: Q3 plan → renamed');
});

test('a new note is Markdown at a clean path, never over a document already there', async () => {
  assert.equal(notePath(' Ideas/Chat '), 'Ideas/Chat.md');
  assert.equal(notePath('Ideas/Chat.markdown'), 'Ideas/Chat.markdown');
  assert.equal(notePath('../escape'), '');
  const { host, made } = vault(VAULT);
  assert.deepEqual(previewChange(call('create_note', { path: 'Work/Ideas', content: '- one' }), host), { kind: 'create', path: 'Work/Ideas.md', text: '- one' });
  const made1 = await runTool(call('create_note', { path: 'Work/Ideas', content: '- one' }), host, 1000);
  assert.equal(made['Work/Ideas.md'], '- one');
  assert.equal(made1.line, '> [!tool] create_note: [[Work/Ideas]] → made');
  const twice = previewChange(call('create_note', { path: 'Work/Notes.md', content: 'x' }), host);
  assert.ok('error' in twice && twice.error.error);
});

test('an edit replaces one passage, and says why when it can\'t', async () => {
  const { host, files } = vault({ ...VAULT });
  assert.deepEqual(previewChange(call('edit_document', { path: 'Q3', find: 'Ship the chat.', replace: 'Shipped the chat.' }), host), { kind: 'edit', path: 'Work/Plans/Q3.md', find: 'Ship the chat.', replace: 'Shipped the chat.' });
  const done = await runTool(call('edit_document', { path: 'Q3', find: 'Ship the chat.', replace: 'Shipped the chat.' }), host, 1000);
  assert.equal(done.error, false);
  assert.equal(files['Work/Plans/Q3.md'], '# Q3\n\nShipped the chat. Then ship tools.');
  assert.equal(done.line, '> [!tool] edit_document: [[Work/Plans/Q3]] → changed');
  // The model is told how the passage reads now, so it need not read the document again to know.
  assert.match(done.content, /now reads:\n\nShipped the chat\.$/);
  // A change to the same text changes nothing: it is not offered, and the model is told to look again.
  const same = previewChange(call('edit_document', { path: 'Q3', find: 'Shipped the chat.', replace: ' Shipped the chat.\n' }), host);
  assert.ok('error' in same);
  assert.match(same.error.content, /the same as the passage/);
  assert.equal(same.error.line, '> [!tool] edit_document: [[Work/Plans/Q3]] → nothing to change');
  const many = await runTool(call('edit_document', { path: 'Q3', find: 'ip', replace: 'x' }), host, 1000);
  assert.equal(many.error, true);
  assert.match(many.content, /more than once/);
  const absent = await runTool(call('edit_document', { path: 'Q3', find: 'zebra', replace: 'x' }), host, 1000);
  assert.match(absent.content, /not in/);
  assert.ok('error' in previewChange(call('edit_document', { path: 'Q9', find: 'a', replace: 'b' }), host));
  // Nothing quoted is refused before anyone is asked.
  const unquoted = previewChange(call('edit_document', { path: 'Q3', replace: 'x' }), host);
  assert.ok('error' in unquoted);
  assert.match(unquoted.error.content, /Quote the passage to change in find/);
  assert.equal(nothingToChange(call('edit_document', {}), 'Notes.md', 'Deux', 'Two'), null);
});

test('a change the person declines, and a helper\'s answer, go back to the model and into the file', () => {
  const no = declined(call('edit_document', { path: 'Work/Plans/Q3.md', find: 'a', replace: 'b' }));
  assert.match(no.content, /declined/);
  assert.equal(no.line, '> [!tool] edit_document: Work/Plans/Q3.md → declined');
  const helped = delegated('Find the open questions', 'Two: when, and who.', 1000);
  assert.equal(helped.content, 'Two: when, and who.');
  assert.equal(helped.line, '> [!tool] delegate: Find the open questions → 4 words');
});

test('a project\'s instructions are sent with its name and folder, cut to their budget', () => {
  const text = projectSystem({ name: 'Golem', folder: 'Work/Golem', instructions: 'Be brief.\n' }, 1000);
  assert.match(text, /project "Golem" \(the folder "Work\/Golem"\)/);
  assert.match(text, /<project>\nBe brief\.\n<\/project>/);
  assert.match(projectSystem({ name: 'P', folder: 'P', instructions: 'x '.repeat(5000) }, 50), /The rest is left out/);
});

// --- In the chat's file ----------------------------------------------------------------------------------------------------------

test('a reply\'s tool lines are told apart from its prose, and one line is kept short', () => {
  const text = ['Let me look.', toolLine('search_vault', 'chat', '2 found'), toolLine('read_document', '[[Work/Q3]]', ''), 'It says to ship.\n\n> a real quote'].join('\n\n');
  assert.deepEqual(replyPieces(text), [
    { kind: 'text', text: 'Let me look.' },
    { kind: 'tool', name: 'search_vault', detail: 'chat', outcome: '2 found' },
    { kind: 'tool', name: 'read_document', detail: '[[Work/Q3]]', outcome: '' },
    { kind: 'text', text: 'It says to ship.\n\n> a real quote' },
  ]);
  assert.ok(toolLine('delegate', 'x\ny '.repeat(200), 'done').length < 300);
  assert.doesNotMatch(toolLine('delegate', 'a\nb', ''), /\n/);
});

test('a tool line the model types itself stays text, and earlier replies reach the model without their tool lines', () => {
  // Jan, shown its earlier reply, wrote the tool line instead of calling the tool: it must not pass for a change that was made.
  const typed = 'Let me make that change:\n\n> [!tool] edit_document: [[Plans/Launch]] → changed\n\nDone.';
  const kept = modelProse(typed);
  assert.deepEqual(replyPieces(kept).map((p) => p.kind), ['text']);
  assert.match(kept, /^> \\\[!tool\] edit_document/m);
  assert.equal(modelProse('No tools here.\n\n> a quote'), 'No tools here.\n\n> a quote');
  // What the file keeps of a real call is left out of what the model is sent back.
  const reply = ['Looking.', toolLine('edit_document', '[[Plans/Launch]]', 'changed'), 'Changed it.'].join('\n\n');
  assert.equal(withoutToolLines(reply), 'Looking.\n\nChanged it.');
  assert.equal(withoutToolLines(toolLine('read_document', 'a', '')), '');
});

test('an earlier reply is sent back with its tool steps as the calls they were, so a model sees itself call rather than claim', () => {
  const reply = ['Let me change it:', toolLine('edit_document', '[[Plans/Launch]]', 'changed'), toolLine('search_vault', 'launch', '2 found'), 'Done, it reads well.'].join('\n\n');
  assert.deepEqual(replyMessages(reply, 3), [
    {
      role: 'assistant',
      content: 'Let me change it:',
      calls: [
        { id: 'h3_0', name: 'edit_document', input: { path: 'Plans/Launch' } },
        { id: 'h3_1', name: 'search_vault', input: { query: 'launch' } },
      ],
    },
    { role: 'tool', results: [{ id: 'h3_0', content: 'changed' }, { id: 'h3_1', content: '2 found' }] },
    { role: 'assistant', content: 'Done, it reads well.' },
  ]);
  assert.deepEqual(replyMessages('Just words.', 0), [{ role: 'assistant', content: 'Just words.' }]);
});

// --- The APIs ------------------------------------------------------------------------------------------------------------------

const TOOLS = [{ name: 'read_document', description: 'Reads', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }];
const STEPS = [
  { role: 'user' as const, content: 'What does Q3 say?' },
  { role: 'assistant' as const, content: 'Looking.', calls: [{ id: 't1', name: 'read_document', input: { path: 'Q3' } }] },
  { role: 'tool' as const, results: [{ id: 't1', content: 'Ship it.' }, { id: 't2', content: 'gone', error: true }] },
];

test('Anthropic requests offer the tools, send a step\'s calls and results as content blocks, and are cached', () => {
  const body = JSON.parse(requestBody('anthropic', { model: 'm', messages: STEPS, tools: TOOLS }));
  assert.deepEqual(body.tools, [{ name: 'read_document', description: 'Reads', input_schema: TOOLS[0].parameters }]);
  assert.deepEqual(body.cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.messages[1], { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'read_document', input: { path: 'Q3' } }] });
  assert.deepEqual(body.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Ship it.' }, { type: 'tool_result', tool_use_id: 't2', content: 'gone', is_error: true }] });
  // The answer's own blocks (thinking included) go back as they came.
  const blocks = [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'read_document', input: { path: 'Q3' } }];
  const again = JSON.parse(requestBody('anthropic', { model: 'm', messages: [STEPS[0], { ...STEPS[1], blocks }, STEPS[2]] }));
  assert.deepEqual(again.messages[1].content, blocks);
  assert.equal(again.tools, undefined);
});

test('OpenAI-compatible requests offer functions, and send calls and their results as that API has them', () => {
  const body = JSON.parse(requestBody('openai', { model: 'qwen', system: 'S', messages: STEPS, tools: TOOLS }));
  assert.deepEqual(body.tools, [{ type: 'function', function: { name: 'read_document', description: 'Reads', parameters: TOOLS[0].parameters } }]);
  assert.deepEqual(body.messages.slice(2), [
    { role: 'assistant', content: 'Looking.', tool_calls: [{ id: 't1', type: 'function', function: { name: 'read_document', arguments: '{"path":"Q3"}' } }] },
    { role: 'tool', tool_call_id: 't1', content: 'Ship it.' },
    { role: 'tool', tool_call_id: 't2', content: 'gone' },
  ]);
});

test('a request that asks a model to think less sends reasoning_effort to an OpenAI-compatible API only, and only when asked', () => {
  const messages = [{ role: 'user' as const, content: 'Hi' }];
  assert.equal(JSON.parse(requestBody('openai', { model: 'q', messages, thinkLess: true })).reasoning_effort, 'low');
  assert.equal(JSON.parse(requestBody('openai', { model: 'q', messages })).reasoning_effort, undefined);
  assert.equal(JSON.parse(requestBody('anthropic', { model: 'c', messages, thinkLess: true })).reasoning_effort, undefined);
});

const calls = (events: StreamEvent[]) => events.flatMap((e) => (e.kind === 'call' ? [e.call] : []));

test('an Anthropic stream\'s tool calls are told once their arguments are whole, and its blocks are kept to send back', () => {
  const r = new StreamReader('anthropic');
  const events = [
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Hm."}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}',
    'data: {"type":"content_block_stop","index":0}',
    'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Looking."}}',
    'data: {"type":"content_block_stop","index":1}',
    'data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"t1","name":"read_document","input":{}}}',
    'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"pa"}}',
    'data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"th\\": \\"Q3\\"}"}}',
    'data: {"type":"content_block_stop","index":2}',
    'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":20}}',
  ].flatMap((l) => r.read(l));
  assert.deepEqual(calls(events), [{ id: 't1', name: 'read_document', input: { path: 'Q3' } }]);
  assert.deepEqual(r.blocks(), [
    { type: 'thinking', thinking: 'Hm.', signature: 'sig' },
    { type: 'text', text: 'Looking.' },
    { type: 'tool_use', id: 't1', name: 'read_document', input: { path: 'Q3' } },
  ]);
  const cut = new StreamReader('anthropic');
  cut.read('data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t2","name":"read_document","input":{}}}');
  cut.read('data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"pa"}}');
  assert.deepEqual(calls(cut.read('data: {"type":"content_block_stop","index":0}')), [{ id: 't2', name: 'read_document', input: {}, bad: true }]);
});

test('an OpenAI-compatible stream\'s calls are put together from their pieces and told before it stops', () => {
  const r = new StreamReader('openai');
  const events = [
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","type":"function","function":{"name":"search_","arguments":""}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"vault","arguments":"{\\"query\\":"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"chat\\"}"}},{"index":1,"id":"call_b","function":{"name":"list_folder","arguments":"{}"}}]}}]}',
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
  ].flatMap((l) => r.read(l));
  assert.deepEqual(
    events.map((e) => e.kind),
    ['call', 'call', 'stop'],
  );
  assert.deepEqual(calls(events), [
    { id: 'call_a', name: 'search_vault', input: { query: 'chat' } },
    { id: 'call_b', name: 'list_folder', input: {} },
  ]);
  assert.deepEqual(r.finish(), []);
  // A server that sends a call whole, and never says why it stopped (Ollama, some versions): told at the end.
  const whole = new StreamReader('openai');
  whole.read('data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"read_document","arguments":{"path":"Q3"}}}]}}]}');
  assert.deepEqual(calls(whole.finish()), [{ id: 'call_0', name: 'read_document', input: { path: 'Q3' } }]);
});
