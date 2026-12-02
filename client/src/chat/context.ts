// Keeping a long chat inside its model's context window (docs/ai-chat.md). Pure: estimates a request's size in tokens and decides
// what is sent. While a chat fits, every turn is sent as it is. When the next request would not fit, the model writes notes on the
// older turns (a turn of its own in the file, `## Notes on earlier messages`), added to the notes before them rather than
// rewriting them; once the notes outgrow their share, they are combined into one summary (`## Summary of earlier messages`), which
// stands in for every turn before it. What the person wrote in the summarised turns still goes, as they wrote it. The file keeps
// every turn: only what is sent is shortened.

import { NOTES_SPEAKER, type Turn } from './conversation.ts';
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

/**
 * How the summary is sent: as the system prompt, before the turns kept as they are. The notes in order, then what the person asked
 * for in the turns they replace, as they wrote it: models follow requirements stated in one place far better than ones spread over a
 * conversation, and a summary can drop or blur them (Laban et al. 2025, in the vault's research notes).
 */
export function summarySystem(notes: readonly string[], requests: readonly string[] = [], summarised = 0): string {
  const asked = requests.length ? `\n\n${REQUESTS_PREAMBLE}\n\n${requests.map((r) => `- ${r.replace(/\s*\n\s*/g, ' ')}`).join('\n')}` : '';
  const reread = summarised ? `\n\n${READ_CHAT_HINT.replace('{n}', String(summarised))}` : '';
  return `${SUMMARY_PREAMBLE}\n\n${notes.join('\n\n')}${reread}${asked}`;
}
const SUMMARY_PREAMBLE = 'The earlier part of this conversation has been summarised to save space. Notes on the earlier messages:';
const REQUESTS_PREAMBLE = 'What the person wrote in those earlier messages, in their own words (oldest first):';
/**
 * Said beside the notes to a model with tools: the messages are still there. Asked what it had itself said in a summarised message,
 * Inkling 2 Mini searched the vault before reading the chat (3 times in 4) without it, and read messages 1–8 at once with it. qwen3:4b
 * searched the vault and guessed either way (1 right in 4): small models may not reread on their own.
 */
const READ_CHAT_HINT =
  'Those messages are still in this chat, word for word. When you need something the notes leave out, above all what you yourself said, call read_chat to read messages 1–{n} rather than guess or search the vault.';

/** Asks the model for notes on a part of the chat (sent after those turns, with the notes before them, if any). */
export const SUMMARY_REQUEST =
  'Write notes on the conversation above, so that it can continue without these messages. Notes on what came before it, if any, are kept as they are: add only what is new here, without repeating them. ' +
  'Keep every fact, decision, name, number, date, question still open and piece of code that may matter later, and what the person wants and prefers. ' +
  'Leave out greetings and repetition. Write it as notes in Markdown, in the language of the conversation, without any preamble.';

/** Asks the model to combine the notes so far into one summary. */
export const FOLD_REQUEST =
  'Combine the notes above, oldest first, into one set of notes that stands for all of them. Keep every fact, decision, name, number, date, question still open and piece of code; ' +
  'where a later note changes an earlier one, keep the later. Leave out only repetition. Write it as notes in Markdown, in the language of the notes, without any preamble.';

/** Where the turns that are sent start: after the latest summary or notes, or at the start. */
export function latestSummary(turns: readonly Turn[]): number {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'summary') return i;
  return -1;
}

/** The notes sent for the summarised turns, oldest first: the latest summary of everything before it, and the notes after it. */
export function summaryNotes(turns: readonly Turn[]): string[] {
  let from = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].role === 'summary' && turns[i].speaker !== NOTES_SPEAKER) {
      from = i;
      break;
    }
  }
  return turns
    .slice(from)
    .filter((t) => t.role === 'summary')
    .map((t) => t.text.trim());
}

/** The most of one earlier message that is repeated: about a short paragraph. */
const REQUEST_MAX = 200;

/**
 * What the person wrote in the turns the notes stand for, as they wrote it (each cut to a short paragraph, without the selection it
 * quoted), the newest that fit in `budget` tokens, oldest first.
 */
export function earlierRequests(turns: readonly Turn[], budget: number): string[] {
  return personsWords(turns.slice(0, Math.max(0, latestSummary(turns))), budget);
}

/** What the person wrote in `turns`, each cut to a short paragraph, the newest that fit in `budget` tokens, oldest first. */
function personsWords(turns: readonly Turn[], budget: number): string[] {
  const said = turns
    .filter((t) => t.role === 'user')
    .map((t) => splitSelection(t.text).message.trim())
    .filter(Boolean)
    .map((message) => {
      const { text, cut } = cutToTokens(message, REQUEST_MAX);
      return cut ? `${text.trimEnd()} …` : text;
    });
  const kept: string[] = [];
  let used = 0;
  for (let i = said.length - 1; i >= 0; i--) {
    const n = messageTokens(said[i]);
    if (used + n > budget) break;
    kept.unshift(said[i]);
    used += n;
  }
  return kept;
}

const asMessages = (turns: readonly Turn[]): ChatMessage[] => turns.filter((t) => t.role !== 'summary').map((t) => ({ role: t.role as ChatMessage['role'], content: t.text }));

/**
 * The request for a chat as it stands in a window of `context` tokens: its notes (if any) and the person's earlier messages (up to a
 * sixth of the room) as the system prompt, and every turn after the notes. `tools`: the model has `read_chat`, and is told so.
 */
export function chatRequest(turns: readonly Turn[], context: number, tools = false): { system?: string; messages: ChatMessage[] } {
  const at = latestSummary(turns);
  const messages = asMessages(turns.slice(at + 1));
  if (at < 0) return { messages };
  const room = context - replyReserve(context);
  // With tools, the model is told the summarised messages (numbered as read_chat numbers them) can be read again.
  const summarised = tools ? turns.slice(0, at).filter((t) => t.role !== 'summary').length : 0;
  return { system: summarySystem(summaryNotes(turns), earlierRequests(turns, Math.floor(room / 6)), summarised), messages };
}

/** Whether the notes have outgrown their share (a quarter of the room), so they are combined into one summary. */
export function needsFold(turns: readonly Turn[], context: number): boolean {
  const notes = summaryNotes(turns);
  return notes.length > 1 && notes.reduce((n, text) => n + messageTokens(text), 0) > Math.floor((context - replyReserve(context)) / 4);
}

/** The request that combines the notes so far into one summary. */
export function foldRequest(notes: readonly string[]): { messages: ChatMessage[] } {
  return { messages: [{ role: 'user', content: `<notes>\n${notes.join('\n\n---\n\n')}\n</notes>\n\n${FOLD_REQUEST}` }] };
}

export function requestTokens(request: { system?: string; messages: readonly ChatMessage[] }): number {
  return (request.system ? messageTokens(request.system) : 0) + request.messages.reduce((n, m) => n + messageTokens(m.content), 0);
}

/** What to summarise before the next request: `turns[from, to)`, after the notes `previous` (if any). */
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
  if (requestTokens(chatRequest(turns, context)) <= room) return null;
  const at = latestSummary(turns);
  const from = at + 1;
  const keepBudget = Math.floor(room / 3);
  let to = turns.length - 1;
  let kept = messageTokens(turns[to]?.text ?? '');
  while (to - 1 >= from && kept + messageTokens(turns[to - 1].text) <= keepBudget) kept += messageTokens(turns[--to].text);
  while (to > from && turns[to].role !== 'user') to--;
  if (to <= from) return null;
  return { from, to, previous: at >= 0 ? summaryNotes(turns.slice(0, from)).join('\n\n') : null };
}

/**
 * The requests for notes on a compaction's turns, in order: the turns are cut into pieces that each fit the room, and each piece
 * gets notes of its own, written with the notes so far beside it, so a history of any length is taken in step by step.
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
 * One request for notes: the notes so far as the system prompt, and one message holding the piece as a transcript (each turn under
 * its side's name, so a piece may start with either side) followed by the request for notes on it.
 */
export function summaryRequest(previous: string | null, chunk: readonly Turn[]): { system?: string; messages: ChatMessage[] } {
  const transcript = chunk.map((turn) => `${turn.role === 'user' ? 'Person' : 'Assistant'}:\n${turn.text}`).join('\n\n---\n\n');
  const messages: ChatMessage[] = [{ role: 'user', content: `<conversation>\n${transcript}\n</conversation>\n\n${SUMMARY_REQUEST}` }];
  return previous ? { system: summarySystem([previous]), messages } : { messages };
}

// --- Continuing in a new chat --------------------------------------------------------------------------------------------------

/**
 * Asks for the first message of a new chat that carries this one on: in the person's voice, with what is still in force. Laban et al.
 * (2025) found that a model lost in a long conversation does better starting again with the requirements gathered in one message.
 */
export const BRIEF_REQUEST =
  'This conversation is moving to a new chat, which will start without any of it. Write the first message of that new chat, as the person, in the first person ("I"): ' +
  'what I am working on and why; every requirement, preference and decision still in force (where a later message changed an earlier one, only the later); ' +
  'the documents involved, by their paths in the vault; what has been done and what is left to do; and any question still open. ' +
  'Keep names, numbers, dates and code exactly as they are. Leave out greetings, how we got here, and anything since dropped. ' +
  'Write only the message, in Markdown, in the language of the conversation, without any preamble.';

/**
 * The request for a new chat's first message (`BRIEF_REQUEST`): the chat's notes (if any) and what the person wrote in the turns not
 * shown, as the system prompt; then the newest turns that fit two thirds of the room, as a transcript. Replies should come without
 * their tool lines (the caller takes them out).
 */
export function briefRequest(turns: readonly Turn[], context: number): { system?: string; messages: ChatMessage[] } {
  const room = context - replyReserve(context) - messageTokens(BRIEF_REQUEST);
  const at = latestSummary(turns);
  const after = turns.slice(at + 1).filter((t) => t.role !== 'summary');
  const budget = Math.max(256, Math.floor((room * 2) / 3));
  let from = after.length;
  let used = 0;
  while (from > 0 && used + messageTokens(after[from - 1].text) <= budget) used += messageTokens(after[--from].text);
  // The newest turn always goes, cut down to what fits.
  if (from === after.length && after.length) from = after.length - 1;
  const shown = after.slice(from).map((turn) => ({ ...turn, text: cutToTokens(turn.text, budget).text }));
  const notes = at >= 0 ? summaryNotes(turns) : [];
  const said = personsWords([...turns.slice(0, Math.max(0, at)), ...after.slice(0, from)], Math.floor(room / 6));
  const system = [
    notes.length ? `${SUMMARY_PREAMBLE}\n\n${notes.join('\n\n')}` : '',
    said.length ? `${notes.length ? REQUESTS_PREAMBLE : 'What the person wrote in the earlier messages not shown here, in their own words (oldest first):'}\n\n${said.map((r) => `- ${r.replace(/\s*\n\s*/g, ' ')}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const transcript = shown.map((turn) => `${turn.role === 'user' ? 'Person' : 'Assistant'}:\n${turn.text}`).join('\n\n---\n\n');
  const messages: ChatMessage[] = [{ role: 'user', content: `<conversation>\n${transcript}\n</conversation>\n\n${BRIEF_REQUEST}` }];
  return system ? { system, messages } : { messages };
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
