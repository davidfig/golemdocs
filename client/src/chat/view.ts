// The AI chat (docs/ai-chat.md): a panel in a chat pane beside whatever is open (a document, a workbook, a PDF, a page, nothing), as
// claude.ai's chat sits beside an artifact. There may be several chat panes, each showing one chat, and a chat is shown in one at most.
// Its header names the chat (renamed there, or continued in a new one) and starts a new one; under it, the conversation and the
// composer. Each chat is a conversation file written back whole after each turn, apart from the open document; the model is reached
// through the shell (llmBridge), never from the page.

import { h, iconButton, smallIcon } from '../ui/dom.ts';
import { choiceButton } from '../ui/dropdown.ts';
import { announce } from '../ui/announce.ts';
import { t, type MessageKey } from '../i18n/index.ts';
import { LlmError, ShellTooOldError, type LlmBridge, type LlmProvider } from '../desktop/bridge.ts';
import { addUsage, frontMatterOf, nestHeadings, newConversation, NOTES_SPEAKER, parseConversation, SUMMARY_SPEAKER, TITLE_REQUEST, titleFrom, titleFromReply, writeConversation, type Conversation, type Role } from './conversation.ts';
import { briefRequest, chatRequest, DEFAULT_CONTEXT, documentBudget, documentSystem, estimateTokens, foldRequest, needsFold, planCompaction, replyReserve, requestTokens, splitSelection, summaryChunks, summaryFromReply, summaryNotes, summaryRequest, withSelection } from './context.ts';
import { contextSize } from './contextSetting.ts';
import { failureDetail, failureKind, modelIds, requestBody, StreamReader, type ChatMessage, type ChatRequest, type StepMessage, type StreamEvent, type ToolCall, type ToolResult, type ToolSpec, type WireMessage } from './providers.ts';
import { pageText } from './webPage.ts';
import { chatTools, CORE_TOOLS, mayAsk, personGave, placeChange, previewStep, webAnswer, chatNotFound, chatTitle, declined, delegated, findChat, HELPER_TOOLS, projectModel, projectPrompt, projectTools, readChat, MAX_STEPS, previewChange, modelProse, replyMessages, replyPieces, runTool, toolLine, toolsSystem, withoutToolLines, type ChangePreview, type ReplyPiece, type ToolHost, type ToolOutcome } from './tools.ts';
import { renderMarkdown, settledLength } from './markdown.ts';
import { AUTO_CHANGES_CHANGED, autoChanges, setAutoChanges } from './changeSetting.ts';
import { PROVIDERS_CHANGED } from './enabled.ts';
import './chat.css';

import { NEW_ICON, type ChatListing } from './list.ts';
import { CHOSEN_MODEL_KEY } from './localModels.ts';

export type { ChatListing };

/** What a chat panel is given of its pane. */
export interface ChatPaneHooks {
  /** Brings its pane forward, with the keyboard. */
  reveal(): void;
  /** The chat it shows changed, or its name did: the pane keeps it and retitles its tab. */
  changed(): void;
  /** Shows the list of chats (the Chats pane). */
  showChats(): void;
}

/** What the chat panel is given of the app. */
export interface ChatHost {
  /** The shell's model calls; null outside the desktop app. */
  llm(): LlmBridge | null;
  /** The person's name, as their turns are headed. */
  user(): string;
  /** Every chat in the vault, with the project each is in. */
  chats(): ChatListing[];
  /** Every project: each folder with a Project.md. */
  projects(): ChatProject[];
  /** A conversation file's text, by its key; null when it can't be read. */
  read(key: string): Promise<string | null>;
  /**
   * Keeps a conversation's text: in its file (`key`), or in a new one named `title`, in `folder` (a vault path) or else in
   * AI/Conversations. Resolves with its key.
   */
  save(text: string, key: string | null, title: string, folder?: string): Promise<string>;
  /** Renames a chat's file to `title` (never over another file in its folder). Resolves with its new file name, or null if it can't be. */
  rename(key: string, title: string): Promise<string | null>;
  /** Tools › Options on its AI tab. */
  options(): void;
  copy(text: string): void;
  /** The document open beside the chat (its name, and the text selected in it), or null. Cheap: read often. */
  document(): { name: string; selection: string } | null;
  /** The open document's contents, as Markdown or text; null when it has none as text (a workbook, a picture). */
  documentText(): Promise<string | null>;
  /** The project a chat belongs to (by its key), or, for a chat not yet saved (null), the open document's; null when none. */
  project(key: string | null): ChatProject | null;
  /** What the model's tools reach of the vault. */
  tools(): ToolHost;
}

/** A project: a folder with a `Project.md`, whose instructions go with every request of the chats in it (docs/ai-chat.md). */
export interface ChatProject {
  name: string;
  /** The folder's path in the vault. */
  folder: string;
  /** Its Project.md's path. */
  path: string;
  /** The projects it is inside (a Project.md in a folder above), the outermost first: their instructions come before its own. */
  outer?: readonly ChatProject[];
}

/** What the model is given of the open document with the next message, as the chips above the message box show it. */
interface Attached {
  document: string | null;
  selection: string | null;
}

/** A model to send to: which provider, and its id there. */
interface ModelChoice {
  provider: string;
  model: string;
}

/** The model last picked, which a new chat starts with (the local setup sets it too). */
const MODEL_KEY = CHOSEN_MODEL_KEY;
/** Models whose server refused a request with tools: they are asked without them from then on (on this computer). */
const NO_TOOLS_KEY = 'golem.chat.noTools';
/** About what a set of tools' descriptions take of a request. */
const toolsTokens = (tools: readonly ToolSpec[]): number => estimateTokens(JSON.stringify(tools)) + 200;
const SEP = '\n';

const SEND_ICON = 'M6 10V2M2.5 5.5L6 2l3.5 3.5';
const STOP_ICON = 'M3.5 3.5h5v5h-5z';
const COPY_ICON = 'M4 4V2h6v6H8M2 4h6v6H2z';
const RETRY_ICON = 'M9.5 4A4 4 0 1 0 10 7M9.5 1.5V4H7';

/** What the reply being streamed has come to so far. */
interface Streaming {
  id: string;
  text: string;
  usage: { input: number; output: number };
  el: HTMLElement;
  stopped: boolean;
  /** Answers the change the person is being asked about (Stop says no). */
  answer?: (ok: boolean) => void;
  /** What is drawn of the reply so far (`drawStreaming`). */
  drawn?: Drawn;
}

/**
 * A reply being written, as drawn: its settled part (`settledLength`) is drawn once and only added to; what follows it is drawn
 * again with each piece of text that comes (`live`), so a long reply costs no more to draw than a short one.
 */
interface Drawn {
  body: HTMLElement;
  /** The length of the text drawn for good. */
  settled: number;
  /** The text the settled length was taken from: a reply that no longer starts with it is drawn again from the start. */
  source: string;
  /** The block of Markdown the settled text ends in, which the text after it carries on. */
  part: HTMLElement | null;
  /** The nodes the text after the settled part was drawn as, taken away at the next draw. */
  live: ChildNode[];
}

/** What one request to the model came back with. */
interface Answer {
  text: string;
  calls: ToolCall[];
  blocks: unknown[];
  error: string | null;
  tooLong: boolean;
  /** The server refused the request because of its tools (a model or server without them). */
  toolsRefused: boolean;
}

// The small drawings (12 by 12) of the bar's toggles: a page, a selection's lines, a folder, a bolt.
const DOCUMENT_ICON = 'M3 1.5h4l2 2v7H3zM7 1.5v2h2';
const SELECTION_ICON = 'M2 3h8M2 6h8M2 9h5';
const FOLDER_ICON = 'M1.5 3h3l1 1h5v5.5h-9z';
const AUTO_ICON = 'M6.5 1L3 7h3l-.5 4L9 5H6z';

/** How each tool's step is shown in a reply. */
const TOOL_LABELS: Record<string, MessageKey> = {
  list_folder: 'chat.tool.listFolder',
  read_document: 'chat.tool.readDocument',
  search_vault: 'chat.tool.searchVault',
  create_note: 'chat.tool.createNote',
  edit_document: 'chat.tool.editDocument',
  delegate: 'chat.tool.delegate',
  rename_chat: 'chat.tool.renameChat',
  read_chat: 'chat.tool.readChat',
  find_files: 'chat.tool.findFiles',
  links: 'chat.tool.links',
  move_note: 'chat.tool.moveNote',
  delete_note: 'chat.tool.deleteNote',
  web_fetch: 'chat.tool.webFetch',
};

/** A change that can be made, as its approval card shows it. */
type Proposed = Exclude<ChangePreview, { error: ToolOutcome }>;

/** How many of the documents whose links a move or delete touches its card names. */
const APPROVAL_LINKS = 8;

/** The question an approval card asks. */
function approvalHeading(preview: Proposed): string {
  switch (preview.kind) {
    case 'create':
      return t('chat.approve.create', { path: preview.path });
    case 'edit':
      return t('chat.approve.edit', { path: preview.path });
    case 'delete':
      return t('chat.approve.delete', { path: preview.path });
    case 'move': {
      const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
      return folderOf(preview.path) === folderOf(preview.to) ? t('chat.approve.rename', { path: preview.path, name: preview.to.slice(preview.to.lastIndexOf('/') + 1) }) : t('chat.approve.move', { path: preview.path, to: preview.to });
    }
    case 'fetch':
      return preview.saveTo === null ? t('chat.approve.fetch', { url: preview.url }) : t('chat.approve.fetchSave', { url: preview.url, path: preview.saveTo });
  }
}

/** What the person wrote in a chat (without the passages quoted from the document): where an address they gave is found. */
const personsWords = (s: Session): string[] => s.conversation.turns.filter((turn) => turn.role === 'user').map((turn) => splitSelection(turn.text).message);

/** Two pieces of a reply, a blank line apart. */
const joined = (a: string, b: string): string => [a.trim(), b.trim()].filter(Boolean).join('\n\n');
/** A reply's prose, without its tool lines (to copy it, or name a chat from it). */
const prose = (text: string): string =>
  replyPieces(text)
    .flatMap((p) => (p.kind === 'text' ? [p.text] : []))
    .join('\n\n');

/**
 * One chat as the panel holds it. A reply keeps streaming into its own chat, and is saved to its own file, when the person turns to
 * another chat or another document meanwhile; coming back to the chat shows it still arriving.
 */
interface Session {
  key: string | null;
  name: string;
  conversation: Conversation;
  streaming: Streaming | null;
  failure: string | null;
  /** Saves in order, so a new chat's first save (which makes the file) comes before the next. */
  saving: Promise<void>;
  /** The name it was given from its first message, while the model may still give it a better one (after its first reply). */
  autoName: string | null;
  /** A chat not yet saved: the project it was begun in (its file goes in that project's folder). */
  project?: ChatProject | null;
  /** A model was picked in this chat (so its project's `model:` no longer applies). */
  picked?: boolean;
  /** Allow for This Chat was chosen: the model's changes in this chat are made without asking, until it is closed. */
  allowChanges?: boolean;
  /** Its first message being written from another chat (Continue in New Chat): the request's id, and whether Stop was pressed. */
  briefing?: { id: string; stopped: boolean } | null;
  /** The chat it continues, told of this one's name once it has settled (after its first reply names it). */
  continues?: Session;
}

/**
 * The models every chat pane offers: the providers set up in Options › AI and each one's models, read once for all the panes (and
 * again when Options › AI changes them). Panes hear when they have been read.
 */
class Models {
  providers: LlmProvider[] = [];
  readonly models = new Map<string, { id: string; name: string }[]>();
  loading: Promise<void> | null = null;
  loaded = false;
  /** Why they couldn't be read, shown in each pane's note. */
  error: string | null = null;
  private noToolsSet: Set<string> | null = null;
  private readonly listeners = new Set<() => void>();
  private listening = false;

  /** Models whose server refused a request with tools, on this computer. */
  get noTools(): Set<string> {
    return (this.noToolsSet ??= new Set(JSON.parse(localStorage.getItem(NO_TOOLS_KEY) ?? '[]') as string[]));
  }

  refuseTools(modelKey: string): void {
    this.noTools.add(modelKey);
    localStorage.setItem(NO_TOOLS_KEY, JSON.stringify([...this.noTools]));
  }

  /** Hears when the models have been read (or read again); gives back a way to stop. */
  listen(listener: () => void): () => void {
    if (!this.listening) {
      this.listening = true;
      window.addEventListener(PROVIDERS_CHANGED, () => this.reload());
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  load(): Promise<void> {
    const llm = chatLlm?.() ?? null;
    if (!llm) return Promise.resolve();
    return (this.loading ??= (async () => {
      this.error = null;
      try {
        this.providers = await llm.providers();
      } catch (error) {
        this.providers = [];
        this.models.clear();
        this.error = error instanceof ShellTooOldError ? t('chat.shellTooOld') : t('chat.failed.other', { detail: String((error as Error).message ?? error) });
      }
      await Promise.all(
        this.providers.map(async (p) => {
          this.models.set(p.id, modelIds(await llm.models(p.id).catch(() => null)));
        }),
      );
    })().finally(() => {
      this.loading = null;
      this.loaded = true;
      for (const listener of this.listeners) listener();
    }));
  }

  /** Providers changed in Options › AI: the models are read again. */
  reload(): void {
    this.models.clear();
    this.loading = null;
    this.loaded = false;
    for (const listener of this.listeners) listener();
    void this.load();
  }
}

const shared = new Models();
/** Each project's Project.md front matter, by its path, once read (null while it is being read); cleared when the vault changes. */
const projectMetas = new Map<string, ReadonlyMap<string, string> | null>();
/** The shell's model calls, as the first chat panel was given them (the same for every panel). */
let chatLlm: (() => LlmBridge | null) | null = null;
/** Every chat panel there is, so a chat is shown in one at most, and a reply drawn wherever its chat is shown. */
const panels = new Set<ChatController>();
/** Chats with a reply still coming, whichever panel began it, so opening one again shows it arriving. */
const live = new Set<Session>();

export class ChatController {
  readonly el: HTMLElement;
  private readonly pick: HTMLButtonElement;
  private readonly title: HTMLElement;
  /** The chat's drop-down: Rename, Continue in New Chat, All Chats. */
  private readonly menu: HTMLElement;
  private readonly renameButton: HTMLButtonElement;
  private readonly continueButton: HTMLButtonElement;
  private readonly log: HTMLElement;
  /** Whether the log keeps to its end as the reply grows: off as soon as the person scrolls up, on again at the end. */
  private follow = true;
  private lastTop = 0;
  private readonly thread: HTMLElement;
  private readonly greeting: HTMLElement;
  /** Over the greeting of a chat with nothing in it yet: the chat it continues (the log, where it goes otherwise, is hidden). */
  private readonly emptyChain: HTMLElement;
  private readonly note: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly chips: HTMLElement;
  /** What the person took off: a document by its name (until another is open), a selection by its text (until it changes). */
  private readonly leftOut: Attached = { document: null, selection: null };
  private attachedKey = '';
  /** The selection already sent, quoted in a message: not offered again until another is made. */
  private sentSelection: string | null = null;
  private readonly send: HTMLButtonElement;
  private readonly stop: HTMLButtonElement;
  private readonly modelButton: ReturnType<typeof choiceButton>;

  private session: Session;
  private approvals = 0;
  /** What it set up outside itself, undone when its pane closes. */
  private readonly cleanups: (() => void)[] = [];

  /** The panel showing a chat, if one is. */
  private static viewer(s: Session): ChatController | null {
    for (const panel of panels) if (panel.session === s) return panel;
    return null;
  }

  constructor(
    private readonly host: ChatHost,
    private readonly pane: ChatPaneHooks | null = null,
  ) {
    chatLlm ??= () => host.llm();
    panels.add(this);
    this.session = this.blank();
    this.title = h('span', { class: 'wm-chat-title' });
    this.pick = h('button', { class: 'wm-chat-pick', attrs: { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false' } }, this.title, h('span', { class: 'wm-dropdown-caret' }));
    this.pick.addEventListener('click', () => this.showMenu(this.menu.hidden));
    const newChat = iconButton('wm-chat-icon', NEW_ICON, t('chat.new'));
    newChat.classList.add('wm-chat-new');
    newChat.addEventListener('click', () => this.newChat());
    // Rename, at the top of the drop-down (as claude.ai has it under a chat's name); double-click or F2 on the name does it too.
    this.renameButton = h('button', { class: 'wm-chat-item wm-chat-rename', text: t('chat.rename'), attrs: { type: 'button' } });
    this.renameButton.addEventListener('click', () => this.startRename());
    // Continue in New Chat: under Rename, for a chat with something in it.
    this.continueButton = h('button', { class: 'wm-chat-item wm-chat-continue', text: t('chat.continue'), attrs: { type: 'button' } });
    this.continueButton.addEventListener('click', () => void this.continueChat());
    // All Chats: the list of chats, in a pane of its own.
    const allChats = h('button', { class: 'wm-chat-item wm-chat-all', text: t('chat.allChats'), attrs: { type: 'button' } });
    allChats.addEventListener('click', () => {
      this.showMenu(false);
      this.pane?.showChats();
    });
    allChats.hidden = !this.pane;
    this.menu = h('div', { class: 'wm-chat-menu', attrs: { role: 'group', 'aria-label': t('chat.actions') } }, this.renameButton, this.continueButton, allChats);
    this.menu.hidden = true;
    // Up and Down go through the drop-down's items.
    this.menu.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...this.menu.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.hidden);
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    });
    this.pick.addEventListener('dblclick', () => this.startRename());
    this.pick.addEventListener('keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        this.startRename();
      }
    });

    this.thread = h('div', { class: 'wm-chat-thread' });
    this.log = h('div', { class: 'wm-chat-log', attrs: { role: 'log', 'aria-label': t('chat.conversation'), tabindex: '-1' } }, this.thread);
    this.greeting = h('p', { class: 'wm-chat-greeting' });
    this.emptyChain = h('div', { class: 'wm-chat-empty-chain' });
    // Scrolling up lets go of the end at once (the wheel before its scroll lands, so a reply's next frame can't pull back);
    // reaching the end again takes it up. A scroll up from content getting shorter is not the person's.
    this.log.addEventListener('wheel', (e) => {
      if (e.deltaY < 0) this.follow = false;
    }, { passive: true });
    this.log.addEventListener('scroll', () => {
      const top = this.log.scrollTop;
      if (top < this.lastTop - 1 && this.log.scrollHeight > top + this.log.clientHeight + 1) this.follow = false;
      if (this.log.scrollHeight - top - this.log.clientHeight < 2) this.follow = true;
      this.lastTop = top;
    });

    this.input = h('textarea', { class: 'wm-chat-input', attrs: { rows: '1', 'aria-label': t('chat.message'), placeholder: t('chat.placeholder') } });
    this.input.addEventListener('input', () => this.fit());
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.submit();
      }
    });
    this.send = iconButton('wm-chat-send', SEND_ICON, t('chat.send'));
    this.send.addEventListener('click', () => void this.submit());
    this.stop = iconButton('wm-chat-send wm-chat-stop', STOP_ICON, t('chat.stop'));
    this.stop.hidden = true;
    this.stop.addEventListener('click', () => this.halt(this.session));
    this.modelButton = choiceButton(
      {
        label: t('chat.model'),
        groups: () => shared.providers.map((p) => ({ heading: p.label, values: (shared.models.get(p.id) ?? []).map((m) => p.id + SEP + m.id) })),
        name: (value) => this.modelName(value),
      },
      (value) => {
        this.modelButton.set(value);
        const [provider, model] = value.split(SEP);
        localStorage.setItem(MODEL_KEY, value);
        this.session.picked = true;
        // A chat not yet begun takes the model picked; one under way is sent to it from now on.
        this.session.conversation.meta.set('provider', provider);
        this.session.conversation.meta.set('model', model);
        this.updateControls();
      },
    );
    this.modelButton.el.classList.add('wm-chat-model');
    this.note = h('p', { class: 'wm-chat-note', attrs: { role: 'status' } });
    this.chips = h('div', { class: 'wm-chat-context', attrs: { role: 'group', 'aria-label': t('chat.context.label') } });
    this.chips.hidden = true;
    const composer = h('div', { class: 'wm-chat-composer' }, this.input, h('div', { class: 'wm-chat-composer-bar' }, this.modelButton.el, this.chips, h('span', { class: 'wm-chat-spacer' }), this.send, this.stop));
    this.el = h(
      'aside',
      // An aside named for its chat (render): with several chat panes, each landmark says which chat it is.
      { class: 'wm-chat-panel' },
      h('header', { class: 'wm-chat-head' }, this.pick, newChat),
      this.menu,
      this.log,
      h('div', { class: 'wm-chat-bottom' }, this.emptyChain, this.greeting, composer, this.note),
    );
    // The list is a drop-down: Escape anywhere in the panel closes it (with no chats yet, the keyboard stays on the name), and so
    // does a press anywhere else.
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.menu.hidden) return;
      e.stopPropagation();
      this.showMenu(false);
      this.pick.focus();
    });
    const pressed = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!this.menu.hidden && !this.menu.contains(at) && !this.pick.contains(at)) this.showMenu(false);
    };
    document.addEventListener('pointerdown', pressed, true);
    this.cleanups.push(() => document.removeEventListener('pointerdown', pressed, true));
    this.cleanups.push(
      shared.listen(() => {
        if (shared.error) this.setNote(shared.error);
        if (shared.loaded) this.pickModel();
        this.updateControls();
      }),
    );
    // The chips follow the open document and its selection: checked when the panel is used, and every second while it shows.
    this.el.addEventListener('focusin', () => this.showAttached());
    this.el.addEventListener('pointerenter', () => this.showAttached());
    const autoChanged = () => this.showAttached();
    window.addEventListener(AUTO_CHANGES_CHANGED, autoChanged);
    this.cleanups.push(() => window.removeEventListener(AUTO_CHANGES_CHANGED, autoChanged));
    const timer = setInterval(() => {
      if (this.el.isConnected && this.el.offsetParent) this.showAttached();
    }, 1000);
    this.cleanups.push(() => clearInterval(timer));
    this.render();
  }

  /** Its pane closed: a reply still coming goes on, and is saved, without it. */
  dispose(): void {
    this.showMenu(false);
    panels.delete(this);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  /** The chat shown, by its key (null for one not saved yet). */
  get key(): string | null {
    return this.session.key;
  }

  /** The chat's name, as its header and its pane's tab show it. */
  get name(): string {
    return this.displayName();
  }

  // --- The open document ------------------------------------------------------------------------------------------------------

  /** What could go with the next message: the open document, and its selection unless that was sent already. */
  private offered(): Attached {
    const open = this.host.document();
    if (!open) return { document: null, selection: null };
    if (this.leftOut.document !== null && this.leftOut.document !== open.name) this.leftOut.document = null;
    const chosen = open.selection.trim() ? open.selection : null;
    if (this.leftOut.selection !== null && this.leftOut.selection !== chosen) this.leftOut.selection = null;
    if (this.sentSelection !== null && this.sentSelection !== chosen) this.sentSelection = null;
    return { document: open.name, selection: chosen !== null && this.sentSelection !== chosen ? chosen : null };
  }

  /** What goes with the next message: what is offered, less what the person left out. */
  private attached(): Attached {
    const { document, selection } = this.offered();
    return { document: document !== null && this.leftOut.document !== document ? document : null, selection: selection !== null && this.leftOut.selection !== selection ? selection : null };
  }

  /**
   * Draws what goes with the next message, in the bar under the message box, as quiet toggles: the open document and the selection
   * (each left out with a click, and shown struck through until clicked again), the project, and "Auto" while changes are made
   * without asking (a click asks again).
   */
  private showAttached(): void {
    const offered = this.offered();
    const project = this.projectOf(this.session);
    const auto = autoChanges() ? 'app' : this.session.allowChanges ? 'chat' : null;
    const key = JSON.stringify([offered, this.leftOut, project?.path, auto]);
    if (key === this.attachedKey) return;
    this.attachedKey = key;
    const toggle = (cls: string, icon: string, text: string, label: string, on: boolean, tip: string, flip: () => void) => {
      const button = h('button', { class: `wm-chat-chip ${cls}`, title: on ? tip : t('chat.context.leftOutTip'), attrs: { type: 'button', 'aria-label': label, 'aria-pressed': String(on) } }, smallIcon('wm-chat-chip-icon', icon), h('span', { class: 'wm-chat-chip-text', text }));
      button.addEventListener('click', () => {
        flip();
        this.showAttached();
        this.input.focus();
      });
      return button;
    };
    const items: HTMLElement[] = [];
    if (offered.document) {
      const name = offered.document;
      const on = this.leftOut.document !== name;
      items.push(toggle('wm-chat-chip-document', DOCUMENT_ICON, name.replace(/\.[^.]+$/, ''), name, on, t('chat.context.documentTip'), () => (this.leftOut.document = on ? name : null)));
    }
    if (offered.selection) {
      const chosen = offered.selection;
      const on = this.leftOut.selection !== chosen;
      const words = chosen.replace(/\s+/g, ' ').trim();
      const quoted = `“${words.length > 24 ? `${words.slice(0, 24)}…` : words}”`;
      items.push(toggle('wm-chat-chip-selection', SELECTION_ICON, quoted, quoted, on, t('chat.context.selectionTip'), () => (this.leftOut.selection = on ? chosen : null)));
    }
    if (project) items.push(h('span', { class: 'wm-chat-chip wm-chat-chip-project', title: t('chat.context.projectTip', { path: project.path }) }, smallIcon('wm-chat-chip-icon', FOLDER_ICON), h('span', { class: 'wm-chat-chip-text', text: t('chat.context.project', { name: project.name }) })));
    // Changes made without asking: for this chat (Allow for This Chat) or everywhere (Options › AI); a click asks first again.
    if (auto) {
      const tip = `${t(auto === 'app' ? 'chat.context.autoChangesAppTip' : 'chat.context.autoChangesChatTip')} ${t('chat.context.askChanges')}`;
      items.push(
        toggle('wm-chat-chip-auto', AUTO_ICON, t('chat.context.auto'), t('chat.context.autoChanges'), true, tip, () => {
          if (auto === 'app') setAutoChanges(false);
          else this.session.allowChanges = false;
        }),
      );
    }
    this.chips.replaceChildren(...items);
    this.chips.hidden = !items.length;
  }

  /** The project a chat belongs to: where its file is, or, before it has one, where the open document is. */
  private projectOf(s: Session): ChatProject | null {
    return s.key ? this.host.project(s.key) : s.project !== undefined ? s.project : this.host.project(null);
  }

  /** The context window of the model the chat is sent to. */
  private contextFor(s: Session): number {
    const choice = this.chosen(s);
    const provider = choice && shared.providers.find((p) => p.id === choice.provider);
    return provider ? contextSize(provider) : DEFAULT_CONTEXT.openai;
  }

  /** The panel was shown: the models are read the first time, and the chat is drawn. */
  shown(): void {
    // Read once for every panel; a panel made after that picks from them at once.
    if (shared.loaded) this.pickModel();
    else void shared.load();
    this.render();
  }

  /** Shows a chat by its key (from the list, or a conversation file opened from the vault). `text`: its file, when already read. */
  async open(key: string, text?: string): Promise<void> {
    this.showMenu(false);
    // A chat is shown in one panel at most: one shown elsewhere is brought forward there.
    const elsewhere = [...panels].find((p) => p !== this && p.session.key === key);
    if (elsewhere) return elsewhere.pane?.reveal();
    const running = [...live].find((s) => s.key === key);
    if (running) return this.show(running);
    const file = text ?? (await this.host.read(key));
    if (file === null) return;
    const entry = this.host.chats().find((c) => c.key === key);
    this.show({ key, name: entry?.name ?? '', conversation: parseConversation(file), streaming: null, failure: null, saving: Promise.resolve(), autoName: null });
  }

  /** New Chat: an empty chat, made a file when its first message is sent. */
  /** A new chat; in `project`, its file goes in that project's Conversations folder (an empty chat shown is moved there). */
  newChat(project?: ChatProject): void {
    this.showMenu(false);
    const s = this.session;
    if (!s.key && !s.conversation.turns.length && !s.streaming && !s.briefing && !s.continues) {
      if (project) {
        s.project = project;
        s.picked = false;
        this.showAttached();
        if (shared.loaded) this.pickModel();
      }
      return this.focus();
    }
    const next = this.blank();
    if (project) next.project = project;
    this.show(next);
  }

  /** The library changed: the list of chats is drawn again (a chat's new name, another device's chat). */
  refresh(): void {
    projectMetas.clear();
    const name = this.session.key ? this.host.chats().find((c) => c.key === this.session.key)?.name : undefined;
    if (name && name !== this.session.name) {
      this.session.name = name;
      this.retitle();
    }
  }

  /** The session is about to lock: an encrypted chat's reply still coming is stopped, and what came of it saved, while its key is here. */
  async beforeLock(encrypted: (key: string) => boolean): Promise<void> {
    // (Those going on in a chat no pane shows now, too.)
    const sessions = [...new Set([this.session, ...live])].filter((s) => s.key && encrypted(s.key));
    for (const s of sessions) if (s.streaming) this.halt(s);
    for (const until = performance.now() + 5000; sessions.some((s) => s.streaming) && performance.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 50));
    await Promise.all(sessions.map((s) => s.saving));
  }

  /** The session locked: a chat that is encrypted is put away, as an open document is. What was typed and not sent stays. */
  lock(locked: (key: string) => boolean): void {
    if (!this.session.key || this.session.streaming || !locked(this.session.key)) return;
    const typed = this.input.value;
    this.show(this.blank());
    this.input.value = typed;
    this.fit();
  }

  focus(): void {
    this.input.focus();
  }

  /** For the automation API and the tests. */
  state() {
    const s = this.session;
    return {
      key: s.key,
      name: s.key ? s.name : null,
      provider: s.conversation.meta.get('provider') ?? '',
      model: s.conversation.meta.get('model') ?? '',
      turns: s.conversation.turns.map((turn) => ({ role: turn.role, speaker: turn.speaker, text: turn.text })),
      streaming: s.streaming?.text ?? null,
      error: s.failure,
      note: this.note.textContent || null,
      models: [...shared.models].flatMap(([provider, list]) => list.map((m) => `${provider}/${m.id}`)),
      chats: this.host.chats().map((c) => c.name),
      attached: this.attached(),
    };
  }

  private blank(): Session {
    return { key: null, name: '', conversation: newConversation({ user: this.host.user(), provider: '', model: '', created: new Date() }), streaming: null, failure: null, saving: Promise.resolve(), autoName: null };
  }

  private show(session: Session): void {
    this.session = session;
    this.follow = true;
    this.input.value = '';
    if (shared.loaded) this.pickModel();
    this.fit();
    this.render();
    this.pane?.changed();
  }

  // --- Models ---------------------------------------------------------------------------------------------------------------

  private pickModel(): void {
    const meta = this.session.conversation.meta;
    const has = (value: string | null) => {
      if (!value) return false;
      const [provider, model] = value.split(SEP);
      return (shared.models.get(provider) ?? []).some((m) => m.id === model);
    };
    // A chat not yet begun in a project whose Project.md names a model starts with it, until a model is picked in the chat.
    if (!this.session.conversation.turns.length && !this.session.picked) {
      const wanted = this.projectWants(this.session);
      if (wanted) {
        meta.set('provider', wanted.provider);
        meta.set('model', wanted.model);
      }
    }
    const own = this.chosen();
    let value = own ? own.provider + SEP + own.model : '';
    if (!has(value)) {
      // A chat keeps the model it was had with, even when this computer can't reach it now.
      if (own?.model && this.session.conversation.turns.length) {
        this.modelButton.set(value);
        return;
      }
      const remembered = localStorage.getItem(MODEL_KEY);
      const first = shared.providers.find((p) => shared.models.get(p.id)?.length);
      value = has(remembered) ? remembered! : first ? first.id + SEP + shared.models.get(first.id)![0].id : '';
      if (value) {
        const [provider, model] = value.split(SEP);
        meta.set('provider', provider);
        meta.set('model', model);
      }
    }
    this.modelButton.set(value);
  }

  /**
   * The model a chat's project names in its Project.md's front matter (`model:`, and `provider:` when given), among the models set
   * up; null when it names none or none matches. Read once and kept (until the vault changes): the first time, the model is picked
   * again once it has been read.
   */
  private projectWants(s: Session): ModelChoice | null {
    const named = this.projectNamesModel(s);
    return named ? projectModel(named.meta, shared.providers, shared.models) : null;
  }

  /**
   * The front matter that names a chat's model, with the project it is from: the nearest Project.md, from the chat's own project
   * outward, that has a `model:`. Null when none does, or while one that comes first is still being read (each is read once and
   * kept until the vault changes; the model is picked again when it has been).
   */
  private projectNamesModel(s: Session): { meta: ReadonlyMap<string, string>; project: ChatProject } | null {
    const project = this.projectOf(s);
    if (!project) return null;
    const levels = [project, ...[...(project.outer ?? [])].reverse()];
    for (const level of levels) {
      if (projectMetas.has(level.path)) continue;
      projectMetas.set(level.path, null);
      void this.host
        .tools()
        .read(level.path)
        .catch(() => null)
        .then((text) => {
          projectMetas.set(level.path, text ? frontMatterOf(text).meta : new Map());
          if (this.session === s && shared.loaded) {
            this.pickModel();
            this.updateControls();
          }
        });
    }
    for (const level of levels) {
      const meta = projectMetas.get(level.path);
      if (!meta) return null;
      if (meta.get('model')?.trim()) return { meta, project: level };
    }
    return null;
  }

  /**
   * The model a chat not yet begun is told to start with by its project's Project.md (`model:`) when none of the models set up is
   * it, with the project's name: a misspelt or missing model would otherwise go unnoticed, the chat quietly starting with another.
   * Null once a model is picked in the chat, or when the project names none or one that is set up.
   */
  private projectMissing(): { model: string; name: string } | null {
    const s = this.session;
    if (s.conversation.turns.length || s.picked) return null;
    const named = this.projectNamesModel(s);
    const model = named?.meta.get('model')?.trim();
    if (!named || !model || projectModel(named.meta, shared.providers, shared.models)) return null;
    return { model, name: named.project.name };
  }

  private chosen(session = this.session): ModelChoice | null {
    const provider = session.conversation.meta.get('provider') ?? '';
    const model = session.conversation.meta.get('model') ?? '';
    return model ? { provider, model } : null;
  }

  private modelName(value: string): string {
    if (!value) return t('chat.noModel');
    const [provider, model] = value.split(SEP);
    return shared.models.get(provider)?.find((m) => m.id === model)?.name ?? model;
  }

  // --- Drawing ---------------------------------------------------------------------------------------------------------------

  private displayName(): string {
    return this.session.key ? this.session.name.replace(/\.md$/i, '') : t('chat.newTitle');
  }

  /** The chat's name changed: its header, its landmark and its pane's tab say so. */
  private retitle(): void {
    this.title.textContent = this.displayName();
    this.el.setAttribute('aria-label', t('chat.panelOf', { name: this.displayName() }));
    this.pane?.changed();
  }

  private showMenu(open: boolean): void {
    this.menu.hidden = !open;
    this.renameButton.hidden = !this.session.key;
    this.continueButton.hidden = !this.session.key || !this.session.conversation.turns.length || !!this.session.streaming;
    this.pick.setAttribute('aria-expanded', String(open));
    if (open) [...this.menu.querySelectorAll<HTMLButtonElement>('button')].find((b) => !b.hidden)?.focus();
  }

  private render(): void {
    const s = this.session;
    const empty = !s.conversation.turns.length && !s.streaming;
    this.el.classList.toggle('wm-chat-empty', empty);
    this.title.textContent = this.displayName();
    this.el.setAttribute('aria-label', t('chat.panelOf', { name: this.displayName() }));
    this.greeting.textContent = empty ? t('chat.greeting') : '';
    const turns = s.conversation.turns;
    const lastIsReply = turns[turns.length - 1]?.role === 'assistant' && !s.streaming;
    const latest = latestSummaryAt(turns);
    const from = this.chainLink(s, 'continues', 'chat.continuedFrom');
    this.emptyChain.replaceChildren(...(empty ? from : []));
    this.thread.replaceChildren(
      ...(empty ? [] : from),
      ...turns.flatMap((turn, i) => [this.turnEl(turn.role, turn.text, lastIsReply && i === turns.length - 1), ...(i === latest && s.key && !s.conversation.meta.get('continued') ? [this.continueOffer()] : [])]),
    );
    if (s.streaming) this.thread.append(s.streaming.el);
    this.thread.append(...this.chainLink(s, 'continued', 'chat.continuedIn'));
    if (s.failure) {
      const retry = h('button', { class: 'wm-button', text: t('chat.retry'), attrs: { type: 'button' } });
      retry.addEventListener('click', () => void this.reply(s));
      this.thread.append(h('div', { class: 'wm-chat-error', attrs: { role: 'alert' } }, h('p', { text: s.failure }), retry));
    }
    this.scrollToEnd();
    this.updateControls();
  }

  private turnEl(role: Role, text: string, last: boolean): HTMLElement {
    if (role === 'user') {
      const { quote, message } = splitSelection(text);
      const bubble = h('div', { class: 'wm-chat-bubble' }, ...(quote ? [h('blockquote', { class: 'wm-chat-quote', text: quote })] : []), message);
      return h('div', { class: 'wm-chat-turn wm-chat-user' }, bubble);
    }
    if (role === 'summary') {
      // Folded away: a marker that the turns above it are no longer sent as they are, which opens on the summary sent instead.
      const body = h('div', { class: 'wm-chat-md' });
      renderMarkdown(body, text, { copy: t('chat.copy'), copied: t('chat.copied') }, (code) => this.host.copy(code));
      return h('details', { class: 'wm-chat-turn wm-chat-summary' }, h('summary', { text: t('chat.summarised') }), body);
    }
    const body = h('div', { class: 'wm-chat-reply wm-chat-md' });
    this.renderReply(body, text);
    const copy = iconButton('wm-chat-action', COPY_ICON, t('chat.copy'));
    copy.addEventListener('click', () => {
      this.host.copy(prose(text));
      announce(t('chat.copied'));
    });
    const actions = h('div', { class: 'wm-chat-actions' }, copy);
    if (last) {
      const retry = iconButton('wm-chat-action', RETRY_ICON, t('chat.retry'));
      retry.addEventListener('click', () => void this.retry());
      actions.append(retry);
    }
    return h('div', { class: 'wm-chat-turn wm-chat-assistant' }, body, actions);
  }

  /** A line linking to the chat this one continues, or is continued in (`continues` / `continued` in its front matter). */
  private chainLink(s: Session, field: 'continues' | 'continued', label: 'chat.continuedFrom' | 'chat.continuedIn'): HTMLElement[] {
    const name = linkTarget(s.conversation.meta.get(field));
    if (!name) return [];
    const link = h('button', { class: 'wm-chat-link-button', text: t(label, { name }), attrs: { type: 'button' } });
    link.addEventListener('click', () => {
      const chat = this.host.chats().find((c) => c.name.replace(/\.md$/i, '') === name);
      if (chat) void this.open(chat.key);
    });
    return [h('p', { class: 'wm-chat-chain' }, link)];
  }

  /** Under the latest summary: the chat is long, and a new one with what matters may serve better. */
  private continueOffer(): HTMLElement {
    const link = h('button', { class: 'wm-chat-link-button', text: t('chat.continueLink'), attrs: { type: 'button' } });
    link.addEventListener('click', () => void this.continueChat());
    return h('p', { class: 'wm-chat-chain' }, link);
  }

  /** A reply's text, with each tool step it took drawn as a line of its own between its paragraphs. */
  private renderReply(body: HTMLElement, text: string): void {
    body.replaceChildren(
      ...replyPieces(text).map((piece) => {
        if (piece.kind === 'tool') return this.toolEl(piece);
        const part = h('div', { class: 'wm-chat-part' });
        renderMarkdown(part, piece.text, { copy: t('chat.copy'), copied: t('chat.copied') }, (code) => this.host.copy(code));
        return part;
      }),
    );
  }

  /** Draws a reply still being written: what is settled is added once, and only the text after it is drawn again. */
  private drawStreaming(streaming: Streaming, body: HTMLElement): void {
    const text = streaming.text;
    let drawn = streaming.drawn;
    if (!drawn || drawn.body !== body || !text.startsWith(drawn.source.slice(0, drawn.settled))) {
      body.replaceChildren();
      drawn = streaming.drawn = { body, settled: 0, source: '', part: null, live: [] };
    }
    for (const node of drawn.live) node.remove();
    drawn.live = [];
    const cut = settledLength(text);
    if (cut > drawn.settled) {
      drawn.part = this.appendReply(body, text.slice(drawn.settled, cut), drawn.part, null);
      drawn.settled = cut;
      drawn.source = text;
    }
    this.appendReply(body, text.slice(drawn.settled), drawn.part, drawn.live);
  }

  /**
   * Adds a stretch of a reply to `body`: its tool lines as steps, its text as Markdown, carrying on in `part` (the block the text
   * before it ended in) until a step comes between. The nodes made go into `made` when given. Gives back the block it ends in.
   */
  private appendReply(body: HTMLElement, text: string, part: HTMLElement | null, made: ChildNode[] | null): HTMLElement | null {
    for (const piece of replyPieces(text)) {
      if (piece.kind === 'tool') {
        const step = this.toolEl(piece);
        body.append(step);
        made?.push(step);
        part = null;
        continue;
      }
      if (!piece.text.trim()) continue;
      if (!part) {
        part = h('div', { class: 'wm-chat-part' });
        body.append(part);
        made?.push(part);
      }
      const scratch = h('div');
      renderMarkdown(scratch, piece.text, { copy: t('chat.copy'), copied: t('chat.copied') }, (code) => this.host.copy(code));
      const nodes = [...scratch.childNodes];
      part.append(...nodes);
      made?.push(...nodes);
    }
    return part;
  }

  private toolEl(piece: Extract<ReplyPiece, { kind: 'tool' }>): HTMLElement {
    const detail = piece.detail.replace(/\[\[([^\]]*)\]\]/g, '$1');
    const key = TOOL_LABELS[piece.name];
    const label = key ? t(key, { detail }) : `${piece.name}: ${detail}`;
    const outcome = piece.outcome.replace(/\[\[([^\]]*)\]\]/g, '$1');
    return h('div', { class: 'wm-chat-tool' }, h('span', { class: 'wm-chat-tool-label', text: label }), ...(outcome ? [h('span', { class: 'wm-chat-tool-outcome', text: outcome })] : []));
  }

  /** Keeps to the end of the log, unless the person has scrolled up from it. */
  private scrollToEnd(): void {
    if (!this.follow) return;
    this.log.scrollTop = this.log.scrollHeight;
    this.lastTop = this.log.scrollTop;
  }

  private fit(): void {
    this.input.style.height = 'auto';
    this.input.style.height = `${Math.min(this.input.scrollHeight, 240)}px`;
    this.updateControls();
  }

  private setNote(text: string, action?: { label: string; run: () => void }): void {
    this.note.replaceChildren(text);
    if (action) {
      const link = h('button', { class: 'wm-chat-link-button', text: action.label, attrs: { type: 'button' } });
      link.addEventListener('click', action.run);
      this.note.append(' ', link);
    }
    this.note.hidden = !text;
  }

  private updateControls(): void {
    const llm = this.host.llm();
    const busy = !!this.session.streaming || !!this.session.briefing;
    const ready = !!llm && !!this.chosen();
    this.input.readOnly = !!this.session.briefing;
    this.input.placeholder = this.session.briefing ? t('chat.briefing') : t('chat.placeholder');
    this.send.hidden = busy;
    this.stop.hidden = !busy;
    this.send.disabled = !ready || !this.input.value.trim();
    this.modelButton.el.disabled = !llm || busy || !shared.providers.length;
    // Through the relay, models are set up on the computer that lends them, so there is no Set Up button here (docs/ai-relay.md).
    const remote = !!llm && 'remote' in llm && llm.remote === true;
    const setUp = remote ? undefined : { label: t('chat.setUp'), run: () => this.host.options() };
    if (!llm) this.setNote(t('chat.inBrowser'));
    else if (shared.loading || !shared.loaded) this.setNote(shared.error ?? '');
    else if (!shared.providers.length) this.setNote(remote ? t('chat.relay.noComputer') : t('chat.noProviders'), setUp);
    else if (!this.chosen()) this.setNote(t('chat.noModels'), setUp);
    else if (this.projectMissing()) this.setNote(t('chat.projectModelMissing', this.projectMissing()!), setUp);
    else if (this.note.textContent && !this.note.querySelector('button')) {
      // a message from loading stays until the next one
    } else this.setNote('');
  }

  // --- Sending ---------------------------------------------------------------------------------------------------------------

  private async submit(): Promise<void> {
    const s = this.session;
    const message = this.input.value.trim();
    if (!message || s.streaming || s.briefing || !this.host.llm() || !this.chosen()) return;
    // A selection goes with this message only, quoted at its start (and kept so in the file); it is not offered again.
    const { selection } = this.attached();
    const text = selection ? withSelection(message, selection, Math.floor(documentBudget(this.contextFor(s)) / 2)) : message;
    if (selection) this.sentSelection = selection;
    if (!s.key && s.project === undefined) s.project = this.host.project(null);
    this.showAttached();
    s.conversation.turns.push({ role: 'user', speaker: s.conversation.meta.get('user') || this.host.user(), text });
    this.follow = true;
    this.input.value = '';
    this.fit();
    s.failure = null;
    this.write(s, titleFrom(message) || t('chat.newTitle'));
    await this.reply(s);
  }

  /** Retry on the last reply: it is taken back and asked for again. */
  private async retry(): Promise<void> {
    const s = this.session;
    if (s.streaming || s.conversation.turns[s.conversation.turns.length - 1]?.role !== 'assistant') return;
    s.conversation.turns.pop();
    this.write(s);
    await this.reply(s);
  }

  /**
   * Asks the model for the chat's next reply, and writes it in when it ends, whichever chat or document is shown by then. The model
   * may call tools on the way (tools.ts): each step's calls are run (a change only once the person allows it) and their results sent
   * back, until it answers or has taken MAX_STEPS steps. A chat grown too long for its model is summarised first (context.ts); if
   * the model still says it is too long, it is summarised once more against half the window and asked again (`tight`).
   */
  private async reply(s: Session, tight = false): Promise<void> {
    const llm = this.host.llm();
    const choice = this.chosen(s);
    if (!llm || !choice || s.streaming) return;
    const provider = shared.providers.find((p) => p.id === choice.provider);
    if (!provider) {
      s.failure = t('chat.failed.noProvider');
      ChatController.viewer(s)?.render();
      return;
    }
    s.failure = null;
    const context = Math.floor(contextSize(provider) / (tight ? 2 : 1));
    const el = h('div', { class: 'wm-chat-turn wm-chat-assistant wm-chat-streaming' }, h('div', { class: 'wm-chat-reply wm-chat-md' }, h('span', { class: 'wm-chat-thinking', attrs: { 'aria-label': t('chat.thinking') } })));
    const streaming: Streaming = { id: crypto.randomUUID(), text: '', usage: { input: 0, output: 0 }, el, stopped: false };
    s.streaming = streaming;
    live.add(s);
    ChatController.viewer(s)?.render();
    const end = () => {
      s.streaming = null;
      live.delete(s);
    };
    // What goes with every request, first what changes least (so a server can reuse its work on the start of the request): what
    // the model can do and the project's instructions in the system prompt, then the conversation, and the open document, as it
    // stands now, with the newest message (never into the file).
    const project = this.projectOf(s);
    // In a project, search_vault shows its own documents first (for helpers too).
    const tools = project ? projectTools(this.host.tools(), project.folder) : this.host.tools();
    const modelKey = provider.id + SEP + choice.model;
    // Tools take about a thousand tokens of every request: a model with a small window (under about 4k) goes without them, and one
    // under ALL_TOOLS_WINDOW gets the core of them (chatTools).
    const offered = chatTools(context);
    const useTools = !shared.noTools.has(modelKey) && toolsTokens(CORE_TOOLS) * 4 <= context;
    const fixed = [useTools ? toolsSystem() : '', project ? await projectPrompt(tools, project, documentBudget(context)) : ''].filter(Boolean).join('\n\n');
    const open = this.attached().document;
    const documentText = open ? documentSystem({ name: open, text: await this.host.documentText() }, documentBudget(context)) : '';
    const extra = requestTokens({ system: joined(fixed, documentText), messages: [] }) + (useTools ? toolsTokens(offered) : 0);
    const compacted = await this.compact(s, llm, provider, choice.model, context, streaming, extra);
    if (compacted !== 'ok') {
      end();
      if (compacted !== 'stopped') s.failure = compacted.error;
      ChatController.viewer(s)?.render();
      return;
    }
    let frame = 0;
    const draw = () => {
      frame = 0;
      this.drawStreaming(streaming, el.querySelector<HTMLElement>('.wm-chat-reply')!);
      ChatController.viewer(s)?.scrollToEnd();
    };
    const sent = chatRequest(s.conversation.turns, context, useTools);
    const system = joined(fixed, sent.system ?? '');
    // Earlier replies with their tool steps as the calls they were (`replyMessages`), or, to a model without tools, without them.
    const history = withDocument(
      sent.messages.flatMap((m, i): WireMessage[] => (m.role !== 'assistant' ? [m] : useTools ? replyMessages(m.content, i) : [{ ...m, content: withoutToolLines(m.content) || '(Done.)' }])),
      documentText,
    );
    const steps: StepMessage[] = [];
    const budget = Math.max(400, Math.floor(documentBudget(context) / 2));
    const maxTokens = provider.kind === 'anthropic' ? replyReserve(context) : undefined;
    // The reply as the file keeps it: each step's text, and a line for each tool it called.
    let done = '';
    let answer: Answer | null = null;
    for (let step = 0; ; step++) {
      const offer = useTools && step < MAX_STEPS;
      answer = await this.stream(llm, provider, { model: choice.model, messages: [...history, ...steps], ...(system && { system }), ...(maxTokens && { maxTokens }), ...(useTools && { tools: offered, noToolCalls: !offer }) }, streaming, (text) => {
        streaming.text = joined(done, modelProse(text));
        frame ||= requestAnimationFrame(draw);
      });
      // A server (or model) that can't take tools: asked again without them, now and from then on.
      if (answer.toolsRefused && step === 0 && !streaming.stopped) {
        shared.refuseTools(modelKey);
        if (frame) cancelAnimationFrame(frame);
        end();
        return this.reply(s, tight);
      }
      done = joined(done, modelProse(answer.text));
      streaming.text = done;
      if (answer.error || streaming.stopped || !answer.calls.length || !offer) break;
      const results: ToolResult[] = [];
      // The step's changes are asked about together, before any is made: one card, all or nothing. A move or a delete is asked about
      // every time, whatever the chat was allowed (alwaysAsks), and so is fetching an address the person didn't give; saving what is
      // fetched is asked about as any change is.
      const words = personsWords(s);
      const asking = !autoChanges() && !s.allowChanges;
      const { previews, ask } = await previewStep(answer.calls, tools, (p) => (p.kind === 'fetch' ? !personGave(p.url, words) || (p.saveTo !== null && asking) : p.kind === 'move' || p.kind === 'delete' || asking));
      const asked = !ask.length || (!streaming.stopped && (await this.approve(s, streaming, ask.map((id) => previews.get(id) as Proposed))));
      for (const call of answer.calls) {
        const preview = previews.get(call.id);
        const change = preview && { preview, allowed: !ask.includes(call.id) || asked };
        // A change said no to (Stop on its card included) is kept as declined; anything else left when Stop was pressed is not run.
        const outcome: ToolOutcome = streaming.stopped && change?.allowed !== false ? { content: 'Stopped by the person.', error: true, line: '' } : await this.runCall(s, call, tools, llm, provider, choice.model, context, streaming, budget, change);
        results.push({ id: call.id, content: outcome.content, ...(outcome.error && { error: true }) });
        if (outcome.line) done = joined(done, outcome.line);
        streaming.text = done;
        frame ||= requestAnimationFrame(draw);
      }
      steps.push({ role: 'assistant', content: answer.text, calls: answer.calls, ...(provider.kind === 'anthropic' && { blocks: answer.blocks }) }, { role: 'tool', results });
      if (streaming.stopped) break;
    }
    if (frame) cancelAnimationFrame(frame);
    end();
    const error = answer?.error ?? null;
    const text = done.trim();
    // A reply that came (or was stopped part way) is kept; a failure with nothing to show keeps nothing.
    if (text && (!error || streaming.stopped || steps.length)) {
      s.conversation.turns.push({ role: 'assistant', speaker: choice.model, text: nestHeadings(text) });
      addUsage(s.conversation.meta, streaming.usage);
      this.write(s);
      announce(t('chat.replied'));
      if (s.conversation.turns.length === 2 && !streaming.stopped) void this.nameChat(s, provider, choice.model).then(() => s.saving).then(() => this.linkBack(s));
    }
    if (answer?.tooLong && !text && !tight && !streaming.stopped) return this.reply(s, true);
    if (error && !streaming.stopped) s.failure = error;
    ChatController.viewer(s)?.render();
  }

  /** Sends one request and reads its answer: its text (told to `onText` as it grows), the tools it called, and any failure. */
  private async stream(llm: LlmBridge, provider: LlmProvider, request: ChatRequest, streaming: Streaming, onText?: (text: string) => void): Promise<Answer> {
    const reader = new StreamReader(provider.kind);
    const answer: Answer = { text: '', calls: [], blocks: [], error: null, tooLong: false, toolsRefused: false };
    const usage = { input: 0, output: 0 };
    const take = (events: StreamEvent[]) => {
      for (const event of events) {
        if (event.kind === 'text') {
          answer.text += event.text;
          onText?.(answer.text);
        } else if (event.kind === 'usage') {
          if (event.input !== undefined) usage.input = event.input;
          if (event.output !== undefined) usage.output = event.output;
        } else if (event.kind === 'call') answer.calls.push(event.call);
        else if (event.kind === 'error') answer.error = event.message;
      }
    };
    streaming.id = crypto.randomUUID();
    try {
      const status = await llm.stream(provider.id, requestBody(provider.kind, request), streaming.id, (line) => take(reader.read(line)));
      take(reader.finish());
      if (status >= 400) answer.error = t('chat.failed.other', { detail: `HTTP ${status}` });
    } catch (e) {
      if (e instanceof LlmError) {
        if (!e.cancelled) answer.error = this.failureMessage(e);
        answer.tooLong = !e.cancelled && failureKind(e.status, e.body) === 'tooLong';
        answer.toolsRefused = !e.cancelled && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 403 && e.status !== 429 && !!request.tools?.length && /tool|function/i.test(e.body);
      } else if (e instanceof ShellTooOldError) answer.error = t('chat.shellTooOld');
      else answer.error = t('chat.failed.other', { detail: String((e as Error)?.message ?? e) });
    }
    answer.blocks = reader.blocks();
    streaming.usage.input += usage.input;
    streaming.usage.output += usage.output;
    return answer;
  }

  /**
   * Runs one tool the model called: a change as previewed for its step and allowed or not (`change`, see `previewStep`), a helper's
   * task, or a read.
   */
  private async runCall(s: Session, call: ToolCall, tools: ToolHost, llm: LlmBridge, provider: LlmProvider, model: string, context: number, streaming: Streaming, budget: number, change?: { preview: ChangePreview; allowed: boolean }): Promise<ToolOutcome> {
    const failed = (e: unknown): ToolOutcome => ({ content: `It failed: ${String((e as Error)?.message ?? e)}`, error: true, line: toolLine(call.name, String(call.input.path ?? call.input.task ?? ''), 'failed') });
    if (mayAsk(call.name)) {
      const preview = change?.preview ?? (await previewChange(call, tools));
      if ('error' in preview) return preview.error;
      if (!change?.allowed) return declined(call);
      if (preview.kind === 'fetch') return this.fetchWeb(call, tools, llm, streaming, preview, budget).catch(failed);
      return (preview.kind === 'move' || preview.kind === 'delete' ? placeChange(call, tools, preview) : runTool(call, tools, budget)).catch(failed);
    }
    if (call.name === 'delegate') {
      const task = String(call.input.task ?? '').trim();
      if (!task) return { content: 'Give the helper a task.', error: true, line: toolLine('delegate', '', 'failed') };
      return delegated(task, await this.runHelper(llm, provider, model, context, task, streaming, tools, budget), budget);
    }
    if (call.name === 'rename_chat') return this.renameByModel(s, call).catch(failed);
    if (call.name === 'read_chat') return this.readChatByModel(s, call, budget).catch(failed);
    return runTool(call, tools, budget).catch(failed);
  }

  /**
   * The `read_chat` tool: this chat's messages as it holds them (a reply being written is not one yet), or another chat's from its
   * file, as `readChat` gives them.
   */
  private async readChatByModel(s: Session, call: ToolCall, budget: number): Promise<ToolOutcome> {
    const asked = String(call.input.chat ?? '').trim();
    const here = !asked || (!!s.key && findChat([{ name: s.name }], asked) !== null);
    if (here) return readChat({ name: s.key ? s.name : t('chat.newTitle'), turns: s.conversation.turns, here: true }, call.input, budget);
    const chats = this.host.chats();
    const found = findChat(chats, asked);
    if (!found) return chatNotFound(chats, asked);
    const shown = [...panels].find((p) => p.session.key === found.key)?.session ?? [...live].find((other) => other.key === found.key);
    const text = shown ? null : await this.host.read(found.key);
    if (!shown && text === null) return { content: `"${found.name}" could not be read.`, error: true, line: toolLine('read_chat', found.name, 'failed') };
    return readChat({ name: found.name, turns: shown ? shown.conversation.turns : parseConversation(text!).turns, here: false }, call.input, budget);
  }

  /** The `rename_chat` tool: the chat's file is renamed at once (after its save), as the header's Rename does. */
  private async renameByModel(s: Session, call: ToolCall): Promise<ToolOutcome> {
    const title = chatTitle(call);
    if (!title) return { content: 'Give the chat a name.', error: true, line: toolLine('rename_chat', '', 'failed') };
    await s.saving;
    if (!s.key) return { content: 'The chat is not saved yet, so it cannot be renamed.', error: true, line: toolLine('rename_chat', title, 'failed') };
    s.autoName = null;
    const name = await this.host.rename(s.key, title);
    if (!name) return { content: 'It could not be renamed.', error: true, line: toolLine('rename_chat', title, 'failed') };
    s.name = name;
    ChatController.viewer(s)?.retitle();
    return { content: `The chat is now named "${name.replace(/\.md$/i, '')}".`, line: toolLine('rename_chat', title, 'renamed') };
  }

  /**
   * A helper (the `delegate` tool): the same model, asked again with a fresh context, the task and the reading tools, until it
   * answers. Only its answer goes back to the chat. Shown as a status line in the reply while it works; Stop ends it.
   */
  private async runHelper(llm: LlmBridge, provider: LlmProvider, model: string, context: number, task: string, streaming: Streaming, tools: ToolHost, budget: number): Promise<string> {
    const status = h('p', { class: 'wm-chat-status', text: t('chat.helperWorking') });
    streaming.el.append(status);
    const messages: WireMessage[] = [{ role: 'user', content: task }];
    const steps: StepMessage[] = [];
    try {
      for (let step = 0; ; step++) {
        const answer = await this.stream(llm, provider, { model, system: toolsSystem(true), messages: [...messages, ...steps], ...(provider.kind === 'anthropic' && { maxTokens: replyReserve(context) }), tools: HELPER_TOOLS, noToolCalls: step >= MAX_STEPS }, streaming);
        if (answer.error) return `The helper failed: ${answer.error}`;
        if (streaming.stopped || !answer.calls.length || step >= MAX_STEPS) return answer.text;
        const results: ToolResult[] = [];
        for (const call of answer.calls) {
          // The helper only reads: a call to anything else (a model may name a tool it wasn't given) is refused, never run.
          const outcome = !HELPER_TOOLS.some((spec) => spec.name === call.name)
            ? { content: `The helper can only read: ${call.name} isn't one of its tools.`, error: true, line: '' }
            : await runTool(call, tools, budget).catch((e: unknown) => ({ content: `It failed: ${String((e as Error)?.message ?? e)}`, error: true, line: '' }));
          results.push({ id: call.id, content: outcome.content, ...(outcome.error && { error: true }) });
        }
        steps.push({ role: 'assistant', content: answer.text, calls: answer.calls, ...(provider.kind === 'anthropic' && { blocks: answer.blocks }) }, { role: 'tool', results });
      }
    } finally {
      status.remove();
    }
  }

  /**
   * Fetches a web page or file (the shell does: the page can't reach other sites) and tells the model what it says, or saves it in
   * the vault. Run under the reply's id, so Stop ends it.
   */
  private async fetchWeb(call: ToolCall, tools: ToolHost, llm: LlmBridge, streaming: Streaming, preview: { url: string; saveTo: string | null }, budget: number): Promise<ToolOutcome> {
    const page = await llm.fetch(preview.url, streaming.id);
    const read = page.status < 400 ? await pageText(page) : null;
    return webAnswer(call, preview, page, read, tools, budget);
  }

  /**
   * Asks the person whether to make the changes the model asked for in one step: a card in the reply, with what each would make or
   * change, and Allow and Don't Allow for all of them together. Escape or Stop is no.
   */
  private approve(s: Session, streaming: Streaming, previews: readonly Proposed[]): Promise<boolean> {
    return new Promise((resolve) => {
      const id = `wm-chat-approve-${++this.approvals}`;
      const heading = previews.length === 1 ? approvalHeading(previews[0]!) : t('chat.approve.batch', { count: previews.length });
      const title = h('p', { class: 'wm-chat-approval-title', text: heading, attrs: { id } });
      const text = (cls: string, value: string) => h('pre', { class: `wm-chat-approval-text ${cls}`, text: value, attrs: { tabindex: '0' } });
      const label = (value: string) => h('p', { class: 'wm-chat-approval-label', text: value });
      // The documents whose links the change touches, the first few named.
      const linked = (paths: readonly string[] | null, key: 'chat.approve.linksFollow' | 'chat.approve.linksBreak') => {
        if (!paths?.length) return [];
        const shown = paths.slice(0, APPROVAL_LINKS);
        const more = paths.length - shown.length;
        return [label(t(key)), h('ul', { class: 'wm-chat-approval-list' }, ...shown.map((p) => h('li', { text: p })), ...(more > 0 ? [h('li', { text: t('chat.approve.more', { count: more }) })] : []))];
      };
      const words = personsWords(s);
      // An address the model chose: said so, and shown whole, since the address itself can carry text out of the vault.
      const chosen = (preview: Proposed) => preview.kind === 'fetch' && !personGave(preview.url, words);
      const bodyOf = (preview: Proposed): HTMLElement[] =>
        preview.kind === 'fetch'
          ? chosen(preview)
            ? [label(t('chat.approve.fetchChosen')), text('', preview.url)]
            : []
          : preview.kind === 'create'
          ? [text('wm-chat-added', preview.text || t('chat.approve.nothing'))]
          : preview.kind === 'edit'
            ? preview.edits.flatMap((edit, n) => [
                ...(preview.edits.length > 1 ? [h('p', { class: 'wm-chat-approval-passage', text: t('chat.approve.passage', { n: n + 1, count: preview.edits.length }) })] : []),
                label(t('chat.approve.before')),
                text('wm-chat-removed', edit.find),
                label(t('chat.approve.after')),
                text('wm-chat-added', edit.replace || t('chat.approve.nothing')),
              ])
            : preview.kind === 'move'
              ? linked(preview.linkedFrom, 'chat.approve.linksFollow')
              : [...(preview.folder ? [label(t('chat.approve.deleteFolder', { count: preview.count }))] : []), label(t('chat.approve.restore')), ...linked(preview.linkedFrom, 'chat.approve.linksBreak')];
      // Several: each change under its own question, in the order the model asked for them.
      const body =
        previews.length === 1
          ? bodyOf(previews[0]!)
          : previews.map((preview) => h('div', { class: 'wm-chat-approval-item' }, h('p', { class: 'wm-chat-approval-item-title', text: approvalHeading(preview) }), ...bodyOf(preview)));
      const allow = h('button', { class: 'wm-button wm-primary', text: t('chat.approve.allow'), attrs: { type: 'button' } });
      const always = h('button', { class: 'wm-button', text: t('chat.approve.allowChat'), attrs: { type: 'button' } });
      const deny = h('button', { class: 'wm-button', text: t('chat.approve.deny'), attrs: { type: 'button' } });
      // A move or a delete is asked about each time, so a card with one has no Allow for This Chat.
      const asksEachTime = previews.some((preview) => preview.kind === 'move' || preview.kind === 'delete' || chosen(preview));
      const card = h('div', { class: 'wm-chat-approval', attrs: { role: 'group', 'aria-labelledby': id } }, title, ...body, h('div', { class: 'wm-chat-approval-buttons' }, deny, ...(asksEachTime ? [] : [always]), allow));
      const finish = (ok: boolean) => {
        if (streaming.answer !== finish) return;
        streaming.answer = undefined;
        const refocus = card.contains(document.activeElement);
        card.remove();
        if (refocus) ChatController.viewer(s)?.input.focus();
        resolve(ok);
      };
      streaming.answer = finish;
      allow.addEventListener('click', () => finish(true));
      // This change and every later one in this chat, until it is closed (the chips show it, and say how to ask again).
      always.addEventListener('click', () => {
        s.allowChanges = true;
        finish(true);
        this.showAttached();
      });
      deny.addEventListener('click', () => finish(false));
      card.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      });
      streaming.el.append(card);
      const shown = ChatController.viewer(s);
      if (shown) {
        shown.scrollToEnd();
        announce(heading);
        allow.focus();
      }
    });
  }

  /**
   * Summarises the chat's older turns when its next request would not fit `context` tokens: notes on them are written into the chat
   * (and its file) before the turns kept as they are, added to the notes before them; when the notes have outgrown their share, a
   * summary combining them follows. Shown in the reply's place while they are written; Stop ends it, and nothing is kept.
   */
  private async compact(s: Session, llm: LlmBridge, provider: LlmProvider, model: string, context: number, streaming: Streaming, extra: number): Promise<'ok' | 'stopped' | { error: string }> {
    const turns = s.conversation.turns;
    const plan = planCompaction(turns, context, extra);
    if (!plan) return 'ok';
    const status = h('p', { class: 'wm-chat-status', text: t('chat.summarising') });
    streaming.el.prepend(status);
    if (ChatController.viewer(s)) announce(t('chat.summarising'));
    const usage = { input: 0, output: 0 };
    /** One request for notes or a summary: what the model wrote, or why there is none. */
    const write = async (request: { system?: string; messages: ChatMessage[] }): Promise<string | 'stopped' | { error: string }> => {
      const reader = new StreamReader(provider.kind);
      let text = '';
      let error: string | null = null;
      streaming.id = crypto.randomUUID();
      try {
        // The reply's own allowance: a model that thinks first spends much of it on its reasoning (Inkling 2 Mini up to 2k tokens).
        const body = requestBody(provider.kind, { model, ...request, maxTokens: replyReserve(context), thinkLess: onThisComputer(provider) });
        const code = await llm.stream(provider.id, body, streaming.id, (line) => {
          for (const event of reader.read(line)) {
            if (event.kind === 'text') text += event.text;
            else if (event.kind === 'usage') {
              usage.input += event.input ?? 0;
              usage.output += event.output ?? 0;
            } else if (event.kind === 'error') error = event.message;
          }
        });
        if (code >= 400) error = t('chat.failed.other', { detail: `HTTP ${code}` });
      } catch (e) {
        if (e instanceof LlmError && e.cancelled) return 'stopped';
        error = e instanceof LlmError ? this.failureMessage(e) : e instanceof ShellTooOldError ? t('chat.shellTooOld') : t('chat.failed.other', { detail: String((e as Error)?.message ?? e) });
      }
      if (streaming.stopped) return 'stopped';
      const written = summaryFromReply(text);
      return error || !written ? { error: t('chat.failed.summary', { detail: error ?? '' }).trim() } : written;
    };
    // Each piece gets notes of its own, written with the notes so far beside it.
    let previous = plan.previous;
    const notes: string[] = [];
    for (const chunk of summaryChunks(turns, plan, context)) {
      const written = await write(summaryRequest(previous, chunk));
      if (typeof written !== 'string') return written;
      notes.push(written);
      previous = previous ? `${previous}\n\n${written}` : written;
    }
    if (!notes.length) {
      status.remove();
      return 'ok';
    }
    turns.splice(plan.to, 0, { role: 'summary', speaker: NOTES_SPEAKER, text: nestHeadings(notes.join('\n\n')) });
    // Notes grown past their share are combined into one summary after them. Failing that, the notes stand as they are.
    if (needsFold(turns, context)) {
      const folded = await write(foldRequest(summaryNotes(turns)));
      if (folded === 'stopped') {
        turns.splice(plan.to, 1);
        return 'stopped';
      }
      if (typeof folded === 'string') turns.splice(plan.to + 1, 0, { role: 'summary', speaker: SUMMARY_SPEAKER, text: nestHeadings(folded) });
    }
    status.remove();
    addUsage(s.conversation.meta, usage);
    this.write(s);
    ChatController.viewer(s)?.render();
    return 'ok';
  }

  private failureMessage(e: LlmError): string {
    const detail = failureDetail(e.body);
    switch (failureKind(e.status, e.body)) {
      case 'unreachable':
        return t('chat.failed.unreachable', { detail });
      case 'key':
        return t('chat.failed.key');
      case 'notFound':
        return t('chat.failed.notFound', { detail });
      case 'rateLimit':
        return t('chat.failed.rateLimit');
      case 'overloaded':
        return t('chat.failed.overloaded');
      case 'tooLong':
        return t('chat.failed.tooLong');
      default:
        return t('chat.failed.other', { detail: detail || `HTTP ${e.status}` });
    }
  }

  /** Stop: the reply ends where it is and is kept. */
  private halt(s: Session): void {
    if (s.briefing) {
      s.briefing.stopped = true;
      void this.host.llm()?.cancel(s.briefing.id).catch(() => undefined);
      return;
    }
    const streaming = s.streaming;
    if (!streaming) return;
    streaming.stopped = true;
    streaming.answer?.(false);
    void this.host.llm()?.cancel(streaming.id).catch(() => undefined);
  }

  /** Saves the chat as it stands. A new chat becomes a file named `title` (its first message). */
  private write(s: Session, title?: string): void {
    const text = writeConversation(s.conversation);
    s.saving = s.saving
      .then(async () => {
        const key = await this.host.save(text, s.key, title ?? t('chat.newTitle'), s.key ? undefined : s.project ? `${s.project.folder}/Conversations` : undefined);
        if (!s.key) {
          s.key = key;
          s.name = this.host.chats().find((c) => c.key === key)?.name ?? `${title}.md`;
          s.autoName = s.name;
          ChatController.viewer(s)?.retitle();
        }
      })
      .catch(() => undefined);
  }

  // --- Naming ----------------------------------------------------------------------------------------------------------------

  /**
   * After a new chat's first reply, the model is asked for a short title, and the chat (named from its first message until then) is
   * renamed to it, unless the person has named it meanwhile. Nothing is shown if it fails: the first message's name stays.
   */
  private async nameChat(s: Session, provider: LlmProvider, model: string): Promise<void> {
    const llm = this.host.llm();
    await s.saving;
    const [first, reply] = s.conversation.turns;
    if (!llm || !s.key || !s.autoName || s.name !== s.autoName || !first || !reply) return;
    const messages: ChatMessage[] = [
      { role: 'user', content: first.text },
      { role: 'assistant', content: prose(reply.text).slice(0, 2000) },
      { role: 'user', content: TITLE_REQUEST },
    ];
    const reader = new StreamReader(provider.kind);
    let text = '';
    try {
      const status = await llm.stream(provider.id, requestBody(provider.kind, { model, messages }), crypto.randomUUID(), (line) => {
        for (const event of reader.read(line)) if (event.kind === 'text') text += event.text;
      });
      if (status >= 400) return;
    } catch {
      return;
    }
    const title = titleFromReply(text);
    if (title && s.name === s.autoName) this.renameTo(s, title);
  }

  /** Renames a chat's file, after any save under way. */
  private renameTo(s: Session, title: string): void {
    s.autoName = null;
    s.saving = s.saving
      .then(async () => {
        if (!s.key) return;
        const name = await this.host.rename(s.key, title);
        if (!name) return;
        s.name = name;
        ChatController.viewer(s)?.retitle();
      })
      .catch(() => undefined);
  }

  // --- Continuing in a new chat -------------------------------------------------------------------------------------------------

  /**
   * Continue in New Chat: the model writes the first message of a new chat from this one (what the person wants and has decided, what is
   * done and left), streamed into the new chat's message box for the person to change and send. The new chat names the one it continues
   * (`continues` in its front matter); that one is given the new chat's name once its first reply has named it (`continued`).
   */
  async continueChat(): Promise<void> {
    const from = this.session;
    const llm = this.host.llm();
    const choice = this.chosen(from);
    this.showMenu(false);
    if (!from.key || !from.conversation.turns.length || from.streaming || from.briefing || !llm || !choice) return;
    const provider = shared.providers.find((p) => p.id === choice.provider);
    if (!provider) return;
    await from.saving;
    const next = this.blank();
    next.conversation.meta.set('provider', choice.provider);
    next.conversation.meta.set('model', choice.model);
    next.conversation.meta.set('continues', `[[${from.name.replace(/\.md$/i, '')}]]`);
    next.continues = from;
    // It goes where the chat it continues would put a new one: its project's Conversations folder, or AI/Conversations.
    next.project = this.projectOf(from);
    const briefing = { id: crypto.randomUUID(), stopped: false };
    next.briefing = briefing;
    this.show(next);
    announce(t('chat.briefing'));
    const turns = from.conversation.turns.map((turn) => (turn.role === 'assistant' ? { ...turn, text: withoutToolLines(turn.text) } : turn));
    const context = contextSize(provider);
    const reader = new StreamReader(provider.kind);
    let text = '';
    let error: string | null = null;
    const shown = () => {
      if (this.session !== next) return;
      this.input.value = summaryFromReply(text);
      this.fit();
    };
    try {
      const body = requestBody(provider.kind, { model: choice.model, ...briefRequest(turns, context), maxTokens: replyReserve(context), thinkLess: onThisComputer(provider) });
      const code = await llm.stream(provider.id, body, briefing.id, (line) => {
        for (const event of reader.read(line)) {
          if (event.kind === 'text') {
            text += event.text;
            shown();
          } else if (event.kind === 'error') error = event.message;
        }
      });
      if (code >= 400) error ??= `HTTP ${code}`;
    } catch (e) {
      if (!(e instanceof LlmError && e.cancelled)) error = e instanceof LlmError ? this.failureMessage(e) : e instanceof ShellTooOldError ? t('chat.shellTooOld') : String((e as Error)?.message ?? e);
    }
    next.briefing = null;
    if (this.session !== next) return;
    shown();
    this.updateControls();
    // Nothing written (a model that spent its allowance thinking) is a failure too, not an empty box.
    if (!error && !briefing.stopped && !this.input.value.trim()) error = '';
    if (error !== null && !briefing.stopped) this.setNote(t('chat.failed.brief', { detail: error }).trim());
    else if (!briefing.stopped) announce(t('chat.briefReady'));
    this.focus();
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
  }

  /** A continuing chat has its name: the chat it continues says where it went on. */
  private linkBack(s: Session): void {
    const from = s.continues;
    if (!from || !s.key) return;
    s.continues = undefined;
    from.conversation.meta.set('continued', `[[${s.name.replace(/\.md$/i, '')}]]`);
    this.write(from);
    ChatController.viewer(from)?.render();
  }

  /** The chat's name becomes a field in the header: Enter or leaving it renames the chat, Escape puts it back. */
  private startRename(): void {
    const s = this.session;
    if (!s.key || this.pick.hidden) return;
    this.showMenu(false);
    const before = this.displayName();
    const field = h('input', { class: 'wm-input wm-chat-name-input', attrs: { type: 'text', 'aria-label': t('chat.renameLabel'), value: before } });
    this.pick.hidden = true;
    this.pick.after(field);
    field.focus();
    field.select();
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const typed = field.value.trim();
      field.remove();
      this.pick.hidden = false;
      this.pick.focus();
      if (keep && typed && typed !== before && s === this.session) {
        this.title.textContent = typed;
        this.renameTo(s, typed);
      }
    };
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    field.addEventListener('blur', () => finish(true));
  }
}

/** The conversation's messages with the open document put before the newest of the person's (it changes most, so it goes last). */
function withDocument(messages: readonly WireMessage[], documentText: string): WireMessage[] {
  const out = [...messages];
  if (!documentText) return out;
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== 'user') continue;
    out[i] = { role: 'user', content: `${documentText}\n\n${m.content}` };
    break;
  }
  return out;
}

/** Where the latest summary is (the one the offer to continue goes under), or -1. */
function latestSummaryAt(turns: readonly { role: Role }[]): number {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'summary') return i;
  return -1;
}

/** The chat a `continues` or `continued` field names (`[[name]]`, or a bare name), or null. */
function linkTarget(value: string | undefined): string | null {
  const name = value?.trim().replace(/^\[\[|\]\]$/g, '').replace(/\|.*$/, '').trim();
  return name || null;
}

/**
 * A runtime on this computer (Ollama, LM Studio, llama-server), which takes `reasoning_effort` or ignores it. Summaries and briefs ask
 * it to think briefly: Inkling 2 Mini otherwise reasons for half a minute first, and qwen3 can spend the whole allowance on it. A cloud
 * model that doesn't think may refuse the field, so it isn't sent there.
 */
function onThisComputer(provider: LlmProvider): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(provider.baseUrl).hostname);
  } catch {
    return false;
  }
}
