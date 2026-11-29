// The guided setup of a model on this computer (docs/ai-chat.md, "A model on this computer"): which model Ollama should download
// for this computer's memory, how large a context window to give it, and reading what Ollama says while it downloads. Pure: the
// setup itself is ui/localModelSetup.ts. The list lives in page code so a website deploy can change the picks.

/** Ollama's OpenAI-compatible address, which the chat talks to. Its own API is the same server without `/v1`. */
export const OLLAMA_BASE_URL = 'http://localhost:11434/v1';

/** Where the chat keeps the model last picked, which a new chat starts with (`MODEL_KEY` in view.ts imports it): `<provider id>\n<model>`. */
export const CHOSEN_MODEL_KEY = 'golem.chat.model';

const GB = 1e9;
const GIB = 1024 ** 3;

/** A model Ollama can download, as its library lists it. */
export interface LocalModel {
  /** Ollama's name for it (`family:tag`). */
  id: string;
  /** What the setup calls it. */
  name: string;
  /** The download, in bytes (as ollama.com shows it). */
  size: number;
  /** The longest context the model itself takes. */
  maxContext: number;
}

/**
 * The models offered, smallest first. Each calls tools reliably (the chat's notes and document edits depend on it) and carries
 * Ollama's "tools" badge. Picked from ollama.com/library on 2026-11-29: Qwen3 at every size (one family, so they behave alike),
 * and gpt-oss as a second choice in between.
 */
export const LOCAL_MODELS: readonly LocalModel[] = [
  { id: 'qwen3:4b', name: 'Qwen3 4B', size: 2.5 * GB, maxContext: 262_144 },
  { id: 'qwen3:8b', name: 'Qwen3 8B', size: 5.2 * GB, maxContext: 40_960 },
  { id: 'qwen3:14b', name: 'Qwen3 14B', size: 9.3 * GB, maxContext: 40_960 },
  { id: 'gpt-oss:20b', name: 'gpt-oss 20B', size: 14 * GB, maxContext: 131_072 },
  // Qwen3-30B-A3B: a mixture of experts, 30B parameters of which 3B work on each token, so it answers about as fast as the 4B.
  { id: 'qwen3:30b', name: 'Qwen3 30B (A3B)', size: 19 * GB, maxContext: 262_144 },
];

/**
 * The one model recommended for a computer with `memory` bytes: about 4B parameters for 8 GB, 8B for 16 GB, and the 30B mixture
 * of experts from 32 GB. Memory unknown (0): the smallest, which runs anywhere.
 */
export function recommendedModel(memory: number): LocalModel {
  const id = memory <= 0 || memory < 12 * GIB ? 'qwen3:4b' : memory < 30 * GIB ? 'qwen3:8b' : 'qwen3:30b';
  return LOCAL_MODELS.find((m) => m.id === id)!;
}

/** Whether a model is worth offering on this computer: it and its window take no more than about two thirds of the memory. */
export function fitsMemory(model: Pick<LocalModel, 'size'>, memory: number): boolean {
  return memory <= 0 ? model.size < 4 * GB : model.size <= memory * 0.65;
}

/**
 * The context window to give a model on this computer, in tokens: 8k with 8 GB, 16k with 16 GB, 32k with 32 GB, 64k with more,
 * never more than the model takes. Ollama's own default is far smaller (4,096 below 24 GB of graphics memory), and Golem sets it
 * so its count of a chat's tokens matches what the model really reads.
 */
export function contextWindow(memory: number, maxContext = Infinity): number {
  const tokens = memory <= 0 || memory < 12 * GIB ? 8192 : memory < 30 * GIB ? 16_384 : memory < 60 * GIB ? 32_768 : 65_536;
  return Math.min(tokens, maxContext);
}

/** The name of Golem's copy of `model` with a `tokens` window: `qwen3:8b` with 16k is `qwen3:8b-16k`. */
export function variantName(model: string, tokens: number): string {
  const [family, tag = 'latest'] = model.split(':');
  return `${family}:${tag}-${Math.round(tokens / 1024)}k`;
}

/** The request that makes Golem's copy of `model` with its window set (Ollama's `/api/create`). */
export function createRequest(model: string, tokens: number): { model: string; from: string; parameters: { num_ctx: number }; stream: false } {
  return { model: variantName(model, tokens), from: model, parameters: { num_ctx: tokens }, stream: false };
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});

/** The models Ollama has downloaded (`/api/tags`), by name. */
export function installedModels(tags: unknown): string[] {
  const models = obj(tags).models;
  return Array.isArray(models) ? models.map((m) => obj(m).name).filter((n): n is string => typeof n === 'string') : [];
}

/** Whether `model` is among `installed` (a name without a tag is `:latest`). */
export function hasModel(installed: readonly string[], model: string): boolean {
  const full = (name: string) => (name.includes(':') ? name : `${name}:latest`);
  return installed.some((name) => full(name) === full(model));
}

/** The longest context a model takes, from Ollama's `/api/show` (`<architecture>.context_length`), if it says. */
export function showContextLength(show: unknown): number | undefined {
  const info = obj(obj(show).model_info);
  for (const [key, value] of Object.entries(info)) if (key.endsWith('.context_length') && typeof value === 'number') return value;
  return undefined;
}

/** The window a model was made with, from `/api/show`'s `parameters` (`num_ctx 16384`), if one was set. */
export function showNumCtx(show: unknown): number | undefined {
  const parameters = obj(show).parameters;
  const match = typeof parameters === 'string' ? /(?:^|\n)\s*num_ctx\s+(\d+)/.exec(parameters) : null;
  return match ? Number(match[1]) : undefined;
}

/** How far a download has got. `total` 0: not yet known. */
export interface PullProgress {
  done: number;
  total: number;
  /** Ollama's last word on it (`pulling manifest`, `verifying sha256 digest`, `success`). */
  status: string;
  /** What went wrong, when Ollama said so. */
  error?: string;
  finished: boolean;
}

/**
 * Reads the lines Ollama streams while it downloads (`/api/pull`): one JSON object per line, for each of the model's files in
 * turn (`digest`, `total`, `completed`), then `success`. The bar counts every file's bytes, so it never runs back.
 */
export class PullReader {
  private readonly files = new Map<string, { done: number; total: number }>();
  private state: PullProgress = { done: 0, total: 0, status: '', finished: false };

  read(line: string): PullProgress {
    let json: Json;
    try {
      json = obj(JSON.parse(line));
    } catch {
      return this.state;
    }
    if (typeof json.error === 'string') return (this.state = { ...this.state, error: json.error });
    const status = typeof json.status === 'string' ? json.status : this.state.status;
    if (typeof json.digest === 'string' && typeof json.total === 'number') {
      const was = this.files.get(json.digest);
      const completed = typeof json.completed === 'number' ? json.completed : (was?.done ?? 0);
      this.files.set(json.digest, { total: json.total, done: Math.max(was?.done ?? 0, Math.min(completed, json.total)) });
    }
    let done = 0;
    let total = 0;
    for (const file of this.files.values()) {
      done += file.done;
      total += file.total;
    }
    const finished = status === 'success';
    return (this.state = { done: finished ? total : done, total, status, finished });
  }

  get progress(): PullProgress {
    return this.state;
  }
}
