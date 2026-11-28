// The two kinds of model API the chat speaks (docs/ai-chat.md): Anthropic's Messages API, and the OpenAI-compatible chat
// completions API that local runtimes (Jan, Ollama, LM Studio, llama-server) and many clouds offer. Pure: builds each one's request
// body and reads its streamed answer, line by line, as the shell hands the lines over.

export type ProviderKind = 'anthropic' | 'openai';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  system?: string;
  messages: readonly ChatMessage[];
  maxTokens?: number;
}

/** What a streamed answer said, piece by piece. */
export type StreamEvent =
  | { kind: 'text'; text: string }
  | { kind: 'usage'; input?: number; output?: number }
  | { kind: 'stop'; reason: string }
  | { kind: 'error'; message: string };

const DEFAULT_MAX_TOKENS = 8192;

export function requestBody(kind: ProviderKind, request: ChatRequest): string {
  // Two turns in a row from the same side are joined (an API may refuse them), and a conversation must start with the person.
  const messages: ChatMessage[] = [];
  for (const m of request.messages) {
    const last = messages[messages.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else messages.push({ role: m.role, content: m.content });
  }
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (kind === 'anthropic') {
    return JSON.stringify({
      model: request.model,
      max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
      stream: true,
      ...(request.system ? { system: request.system } : {}),
      messages,
    });
  }
  return JSON.stringify({
    model: request.model,
    stream: true,
    stream_options: { include_usage: true },
    ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
    messages: request.system ? [{ role: 'system', content: request.system }, ...messages] : messages,
  });
}

/** Reads a streamed answer (server-sent events, one line at a time) into what it says. */
export class StreamReader {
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
    return this.kind === 'anthropic' ? anthropicEvents(json) : openaiEvents(json);
  }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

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
