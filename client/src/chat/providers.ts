// The two kinds of model API the chat speaks (docs/ai-chat.md): Anthropic's Messages API, and the OpenAI-compatible chat
// completions API that local runtimes (Jan, Ollama, LM Studio, llama-server) and many clouds offer. Pure: builds each one's request
// body and reads its streamed answer, line by line, as the shell hands the lines over.

export type ProviderKind = 'anthropic' | 'openai';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** A tool the model may call: its name, what it does, and its arguments as a JSON schema. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** A call the model made. `bad`: its arguments weren't JSON (cut short, say), so it can't be run. */
export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  bad?: boolean;
}

export interface ToolResult {
  id: string;
  content: string;
  error?: boolean;
}

/**
 * A message within one reply's tool steps: the model's answer that called tools (with Anthropic's own content blocks, which must
 * go back as they came, thinking included), then what those calls gave.
 */
export type StepMessage = { role: 'assistant'; content: string; calls: ToolCall[]; blocks?: unknown[] } | { role: 'tool'; results: ToolResult[] };

export type WireMessage = ChatMessage | StepMessage;

export interface ChatRequest {
  model: string;
  system?: string;
  messages: readonly WireMessage[];
  maxTokens?: number;
  tools?: readonly ToolSpec[];
  /** The tools are listed but may not be called (the last step: it must answer). They stay listed because Anthropic refuses a
   *  conversation with tool calls in it and no tools, and a list that stays the same keeps the cached prefix. */
  noToolCalls?: boolean;
  /** Ask a model that thinks first to think briefly (`reasoning_effort`, OpenAI-compatible APIs only; send it only where it is taken). */
  thinkLess?: boolean;
}

/** What a streamed answer said, piece by piece. */
export type StreamEvent =
  | { kind: 'text'; text: string }
  | { kind: 'usage'; input?: number; output?: number }
  | { kind: 'stop'; reason: string }
  | { kind: 'call'; call: ToolCall }
  | { kind: 'error'; message: string };

const DEFAULT_MAX_TOKENS = 8192;

const isStep = (m: WireMessage): m is StepMessage => m.role === 'tool' || 'calls' in m;

export function requestBody(kind: ProviderKind, request: ChatRequest): string {
  // Two turns in a row from the same side are joined (an API may refuse them), and a conversation must start with the person.
  const messages: WireMessage[] = [];
  for (const m of request.messages) {
    const last = messages[messages.length - 1];
    if (last && !isStep(last) && !isStep(m) && last.role === m.role) last.content += `\n\n${m.content}`;
    else messages.push(isStep(m) ? m : { role: m.role, content: m.content });
  }
  while (messages.length && messages[0].role !== 'user') messages.shift();
  const tools = request.tools?.length ? request.tools : null;
  if (kind === 'anthropic') {
    return JSON.stringify({
      model: request.model,
      max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
      stream: true,
      // What comes before the newest message is the same next time: the API keeps it a while, and reads it again at a tenth of the price.
      cache_control: { type: 'ephemeral' },
      ...(request.system ? { system: request.system } : {}),
      ...(tools && { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }),
      ...(tools && request.noToolCalls && { tool_choice: { type: 'none' } }),
      messages: messages.map(anthropicMessage),
    });
  }
  return JSON.stringify({
    model: request.model,
    stream: true,
    stream_options: { include_usage: true },
    ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
    ...(request.thinkLess && { reasoning_effort: 'low' }),
    ...(tools && { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }),
    ...(tools && request.noToolCalls && { tool_choice: 'none' }),
    messages: [...(request.system ? [{ role: 'system', content: request.system }] : []), ...messages.flatMap(openaiMessages)],
  });
}

function anthropicMessage(m: WireMessage): unknown {
  if (m.role === 'tool') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.error && { is_error: true }) })) };
  if (!('calls' in m)) return m;
  if (m.blocks?.length) return { role: 'assistant', content: m.blocks };
  return { role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))] };
}

function openaiMessages(m: WireMessage): unknown[] {
  if (m.role === 'tool') return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content }));
  if (!('calls' in m)) return [m];
  return [{ role: 'assistant', content: m.content || null, tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) }];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** A tool call's arguments, from the JSON the model wrote (nothing written: none). */
function callInput(json: string): { input: Record<string, unknown>; bad?: boolean } {
  if (!json.trim()) return { input: {} };
  try {
    const input = JSON.parse(json) as unknown;
    return input && typeof input === 'object' && !Array.isArray(input) ? { input: input as Record<string, unknown> } : { input: {}, bad: true };
  } catch {
    return { input: {}, bad: true };
  }
}

/**
 * Reads a streamed answer (server-sent events, one line at a time) into what it says. A tool call is told once its arguments are
 * whole. Anthropic's answer is also kept as its content blocks (`blocks`), which a tool step sends back as they came.
 */
export class StreamReader {
  /** Anthropic: the answer's content blocks, by index, as they are built; a tool call's arguments as written so far. */
  private readonly built: { block: Json; json: string }[] = [];
  /** OpenAI-compatible: the calls being written, by index. */
  private readonly pending: { id: string; name: string; json: string }[] = [];
  private callsTold = false;

  constructor(private readonly kind: ProviderKind) {}

  read(line: string): StreamEvent[] {
    if (!line.startsWith('data:')) return [];
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return [];
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return [];
    }
    return this.kind === 'anthropic' ? this.anthropicEvents(json) : this.openaiEvents(json);
  }

  /** The stream ended: calls not yet told (a server that never said why it stopped). */
  finish(): StreamEvent[] {
    return this.kind === 'openai' ? this.openaiCalls() : [];
  }

  /** Anthropic's content blocks, whole, in order (thinking, text, tool calls). */
  blocks(): unknown[] {
    return this.built.filter(Boolean).map(({ block }) => block);
  }

  private anthropicEvents(json: Json): StreamEvent[] {
    if (json.type === 'content_block_start') {
      const block: Json = { ...obj(json.content_block) };
      if (block.type === 'tool_use') block.input = {};
      this.built[num(json.index) ?? this.built.length] = { block, json: '' };
      return [];
    }
    if (json.type === 'content_block_delta') {
      const at = this.built[num(json.index) ?? -1];
      const delta = obj(json.delta);
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        if (at) at.block.text = String(at.block.text ?? '') + delta.text;
        return [{ kind: 'text', text: delta.text }];
      }
      if (!at) return [];
      if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') at.json += delta.partial_json;
      else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') at.block.thinking = String(at.block.thinking ?? '') + delta.thinking;
      else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') at.block.signature = delta.signature;
      return [];
    }
    if (json.type === 'content_block_stop') {
      const at = this.built[num(json.index) ?? -1];
      if (at?.block.type !== 'tool_use') return [];
      const { input, bad } = callInput(at.json);
      at.block.input = input;
      return [{ kind: 'call', call: { id: String(at.block.id ?? ''), name: String(at.block.name ?? ''), input, ...(bad && { bad }) } }];
    }
    return anthropicEvents(json);
  }

  private openaiEvents(json: Json): StreamEvent[] {
    const choice = obj(Array.isArray(json.choices) ? json.choices[0] : undefined);
    const calls = obj(choice.delta).tool_calls;
    if (Array.isArray(calls)) {
      for (const raw of calls) {
        const c = obj(raw);
        const at = num(c.index) ?? this.pending.length;
        const fn = obj(c.function);
        const p = (this.pending[at] ??= { id: '', name: '', json: '' });
        if (typeof c.id === 'string' && c.id) p.id = c.id;
        if (typeof fn.name === 'string') p.name += fn.name;
        if (typeof fn.arguments === 'string') p.json += fn.arguments;
        else if (fn.arguments && typeof fn.arguments === 'object') p.json = JSON.stringify(fn.arguments);
      }
    }
    const events = openaiEvents(json);
    // The calls are whole once the answer says why it stopped.
    const stop = events.findIndex((e) => e.kind === 'stop');
    if (stop >= 0) events.splice(stop, 0, ...this.openaiCalls());
    return events;
  }

  private openaiCalls(): StreamEvent[] {
    if (this.callsTold || !this.pending.length) return [];
    this.callsTold = true;
    return this.pending.filter(Boolean).map((p, i): StreamEvent => {
      const { input, bad } = callInput(p.json);
      return { kind: 'call', call: { id: p.id || `call_${i}`, name: p.name, input, ...(bad && { bad }) } };
    });
  }
}

function anthropicEvents(json: Json): StreamEvent[] {
  switch (json.type) {
    case 'message_start': {
      const usage = obj(obj(json.message).usage);
      const input = (num(usage.input_tokens) ?? 0) + (num(usage.cache_read_input_tokens) ?? 0) + (num(usage.cache_creation_input_tokens) ?? 0);
      return [{ kind: 'usage', input, output: num(usage.output_tokens) }];
    }
    case 'content_block_delta': {
      const delta = obj(json.delta);
      return delta.type === 'text_delta' && typeof delta.text === 'string' ? [{ kind: 'text', text: delta.text }] : [];
    }
    case 'message_delta': {
      const events: StreamEvent[] = [];
      const output = num(obj(json.usage).output_tokens);
      if (output !== undefined) events.push({ kind: 'usage', output });
      const reason = obj(json.delta).stop_reason;
      if (typeof reason === 'string') events.push({ kind: 'stop', reason });
      return events;
    }
    case 'error':
      return [{ kind: 'error', message: String(obj(json.error).message ?? 'error') }];
    default:
      return [];
  }
}

function openaiEvents(json: Json): StreamEvent[] {
  const events: StreamEvent[] = [];
  if (json.error) events.push({ kind: 'error', message: String(obj(json.error).message ?? json.error) });
  const choice = obj(Array.isArray(json.choices) ? json.choices[0] : undefined);
  const content = obj(choice.delta).content;
  if (typeof content === 'string' && content) events.push({ kind: 'text', text: content });
  if (typeof choice.finish_reason === 'string') events.push({ kind: 'stop', reason: choice.finish_reason });
  const usage = obj(json.usage);
  if (json.usage) events.push({ kind: 'usage', input: num(usage.prompt_tokens), output: num(usage.completion_tokens) });
  return events;
}

/** The model ids in a `/models` answer (both APIs list them under `data`), newest first where the answer says when. */
export function modelIds(answer: unknown): { id: string; name: string }[] {
  const data = obj(answer).data;
  if (!Array.isArray(data)) return [];
  return data
    .map((m) => obj(m))
    .filter((m) => typeof m.id === 'string')
    .map((m) => ({ id: m.id as string, name: typeof m.display_name === 'string' ? m.display_name : (m.id as string), created: num(m.created) ?? (typeof m.created_at === 'string' ? Date.parse(m.created_at) / 1000 : 0) }))
    .sort((a, b) => b.created - a.created)
    .map(({ id, name }) => ({ id, name }));
}

/** What went wrong with a call, by its HTTP status, so the view can say it plainly. */
export type FailureKind = 'unreachable' | 'key' | 'notFound' | 'rateLimit' | 'overloaded' | 'tooLong' | 'other';

export function failureKind(status: number, body: string): FailureKind {
  if (status === 0) return 'unreachable';
  if (status === 401 || status === 403) return 'key';
  if (status === 404) return 'notFound';
  if (status === 429) return 'rateLimit';
  if (status === 529 || status === 503 || /overloaded/i.test(body)) return 'overloaded';
  if (status === 400 && /too long|context|maximum.*tokens|prompt is too long/i.test(body)) return 'tooLong';
  return 'other';
}

/** The message inside an API's error body (`{"error": {"message": ...}}` in both), else the body itself, shortened. */
export function failureDetail(body: string): string {
  try {
    const message = obj(obj(JSON.parse(body)).error).message;
    if (typeof message === 'string') return message;
  } catch {
    // not JSON
  }
  return body.length > 300 ? `${body.slice(0, 300)}…` : body;
}
