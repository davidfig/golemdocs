// Keeping a long chat inside its model's context window (docs/ai-chat.md). Pure: estimates a request's size in tokens and decides
// what is sent. While a chat fits, every turn is sent as it is. When the next request would not fit, the older turns are summarised
// by the model, and the summary (a turn of its own in the file, `## Summary of earlier messages`) stands in for every turn before it
// from then on. The file keeps every turn: only what is sent is shortened.

import type { Turn } from './conversation.ts';
import type { ChatMessage } from './providers.ts';

/** Context windows when the person has not set one: Anthropic's models take 200k tokens; a local model is often set up far smaller. */
export const DEFAULT_CONTEXT = { anthropic: 200_000, openai: 8192 } as const;
export const MIN_CONTEXT = 1024;

/** A reply's own room: up to 8k tokens, but never more than a quarter of a small window. */
export function replyReserve(context: number): number {
  return Math.max(256, Math.min(8192, Math.floor(context / 4)));
}

/**
 * About how many tokens a text is. Cautious, so a request is summarised a little early rather than refused: about 3.5 characters a
 * token for Latin text and code, and a token for each CJK character (Han, kana, Hangul), which are often one or more each.
 */
export function estimateTokens(text: string): number {
  let wide = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || c >= 0x20000) wide++;
  }
  return wide + Math.ceil((text.length - wide) / 3.5);
}

/** A message's tokens, with a few for its framing. */
const messageTokens = (text: string) => estimateTokens(text) + 4;

/** How the summary is sent: as the system prompt, before the turns kept as they are. */
export function summarySystem(summary: string): string {
  return `${SUMMARY_PREAMBLE}\n\n${summary}`;
}
const SUMMARY_PREAMBLE = 'The earlier part of this conversation has been summarised to save space. Summary of the earlier messages:';

/** Asks the model to summarise (sent after the turns to summarise, and the summary before them, if any). */
export const SUMMARY_REQUEST =
  'Summarise the conversation above (and the summary of what came before it, if there is one), so that it can continue without the earlier messages. Keep every fact, decision, name, number, ' +
  'question still open and piece of code that may matter later, and what the person wants and prefers. Leave out greetings and ' +
  'repetition. Write it as notes in Markdown, in the language of the conversation, without any preamble.';

/** Where the turns that are sent start: after the latest summary, or at the start. */
export function latestSummary(turns: readonly Turn[]): number {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'summary') return i;
  return -1;
}

const asMessages = (turns: readonly Turn[]): ChatMessage[] => turns.filter((t) => t.role !== 'summary').map((t) => ({ role: t.role as ChatMessage['role'], content: t.text }));

/** The request for a chat as it stands: its latest summary (if any) as the system prompt, and every turn after it. */
export function chatRequest(turns: readonly Turn[]): { system?: string; messages: ChatMessage[] } {
  const at = latestSummary(turns);
  const messages = asMessages(turns.slice(at + 1));
  return at >= 0 ? { system: summarySystem(turns[at].text), messages } : { messages };
}

export function requestTokens(request: { system?: string; messages: readonly ChatMessage[] }): number {
  return (request.system ? messageTokens(request.system) : 0) + request.messages.reduce((n, m) => n + messageTokens(m.content), 0);
}

/** What to summarise before the next request: `turns[from, to)`, folded into the summary `previous` (if any). */
export interface Compaction {
  from: number;
  to: number;
  previous: string | null;
}

/**
 * Whether the chat's next request fits a window of `context` tokens, and if not, which turns to summarise. The latest turns are kept
 * as they are, up to about a third of the room (always the last one, and starting with one of the person's), and the summary goes in
 * before them. `null` when it fits, or when nothing can be summarised (a single huge message is sent as it is, and may be refused).
 */
export function planCompaction(turns: readonly Turn[], context: number, extra = 0): Compaction | null {
  const room = context - replyReserve(context) - extra;
  if (requestTokens(chatRequest(turns)) <= room) return null;
  const at = latestSummary(turns);
  const from = at + 1;
  const keepBudget = Math.floor(room / 3);
  let to = turns.length - 1;
  let kept = messageTokens(turns[to]?.text ?? '');
  while (to - 1 >= from && kept + messageTokens(turns[to - 1].text) <= keepBudget) kept += messageTokens(turns[--to].text);
  while (to > from && turns[to].role !== 'user') to--;
  if (to <= from) return null;
  return { from, to, previous: at >= 0 ? turns[at].text : null };
}

/**
 * The summary requests for a compaction, in order: the turns to summarise are cut into pieces that each fit the room, and each
 * piece is summarised together with the summary so far, so a history of any length is folded in step by step.
 */
export function summaryChunks(turns: readonly Turn[], plan: Compaction, context: number): Turn[][] {
  const room = context - replyReserve(context) - messageTokens(SUMMARY_REQUEST);
  // The summary so far takes up to a quarter of the room, and each piece the rest.
  const budget = Math.max(256, Math.floor(room * 0.75));
  const chunks: Turn[][] = [];
  let chunk: Turn[] = [];
  let size = 0;
  for (const turn of turns.slice(plan.from, plan.to)) {
    const n = messageTokens(turn.text);
    if (chunk.length && size + n > budget) {
      chunks.push(chunk);
      chunk = [];
      size = 0;
    }
    // A turn too long for any request is cut down to what fits.
    const fitted = n > budget ? { ...turn, text: turn.text.slice(0, Math.floor(budget * 3)) } : turn;
    chunk.push(fitted);
    size += messageTokens(fitted.text);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

/**
 * One summary request: the summary so far as the system prompt, and one message holding the piece as a transcript (each turn under
 * its side's name, so a piece may start with either side) followed by the request to summarise.
 */
export function summaryRequest(previous: string | null, chunk: readonly Turn[]): { system?: string; messages: ChatMessage[] } {
  const transcript = chunk.map((turn) => `${turn.role === 'user' ? 'Person' : 'Assistant'}:\n${turn.text}`).join('\n\n---\n\n');
  const messages: ChatMessage[] = [{ role: 'user', content: `<conversation>\n${transcript}\n</conversation>\n\n${SUMMARY_REQUEST}` }];
  return previous ? { system: summarySystem(previous), messages } : { messages };
}

// --- The open document -------------------------------------------------------------------------------------------------------

/** At most half the request's room goes to the open document; a selection quoted in a message gets at most a quarter. */
export function documentBudget(context: number): number {
  return Math.floor((context - replyReserve(context)) / 2);
}

/** `text` cut to about `budget` tokens, or as it is when it fits. */
export function cutToTokens(text: string, budget: number): { text: string; cut: boolean } {
  if (estimateTokens(text) <= budget) return { text, cut: false };
  let end = Math.min(text.length, Math.floor(budget * 3.5));
  while (end > 0 && estimateTokens(text.slice(0, end)) > budget) end = Math.floor(end * 0.85);
  return { text: text.slice(0, end), cut: true };
}

const DOCUMENT_CUT = '[The rest of the document is left out: it is too long for the model.]';

/**
 * What the model is told of the document open beside the chat: its name, and its contents (Markdown or text) cut to `budget`
 * tokens, or only its name when it has none as text (a workbook, a picture). Sent with every request, as it stands then; never
 * kept in the chat's file.
 */
export function documentSystem(doc: { name: string; text: string | null }, budget: number): string {
  const head = `The person is working in Golem Docs, with the document "${doc.name}" open beside this chat.`;
  if (doc.text === null || !doc.text.trim()) return `${head} Its contents can't be shown here.`;
  const { text, cut } = cutToTokens(doc.text, budget);
  return `${head} Its contents:\n\n<document name="${doc.name.replace(/"/g, "'")}">\n${text}${cut ? `\n\n${DOCUMENT_CUT}` : ''}\n</document>`;
}

/**
 * A message with the text selected in the document quoted before it, as it is sent and kept in the file: the selection as a
 * Markdown quote (cut to `budget` tokens), then the message.
 */
export function withSelection(message: string, selection: string, budget: number): string {
  const chosen = selection.trim();
  if (!chosen) return message;
  const { text, cut } = cutToTokens(chosen, budget);
  const quote = `${text}${cut ? ' …' : ''}`
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
  return `${quote}\n\n${message}`;
}

/** A person's turn split back into the selection it quotes (its leading Markdown quote, if any) and what they wrote. */
export function splitSelection(text: string): { quote: string; message: string } {
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && /^>( |$)/.test(lines[i])) i++;
  if (!i || i === lines.length) return { quote: '', message: text };
  return {
    quote: lines
      .slice(0, i)
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n'),
    message: lines.slice(i).join('\n').trim(),
  };
}

/** The summary a model wrote, without any reasoning it showed first. */
export function summaryFromReply(reply: string): string {
  return reply
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, '')
    .trim();
}
