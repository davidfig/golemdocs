// The AI chat (docs/ai-chat.md): a panel docked on the right of the window, beside whatever is open (a document, a workbook, a PDF,
// a page, nothing), as claude.ai's chat sits beside an artifact. Its header picks the chat (the conversations in AI/Conversations),
// starts a new one and closes the panel; under it, the conversation and the composer. Each chat is a conversation file written back
// whole after each turn, apart from the open document; the model is reached through the shell (llmBridge), never from the page.

import { h, iconButton, CLOSE_ICON } from '../ui/dom.ts';
import { choiceButton } from '../ui/dropdown.ts';
import { announce } from '../ui/announce.ts';
import { t } from '../i18n/index.ts';
import { LlmError, ShellTooOldError, type LlmBridge, type LlmProvider } from '../desktop/bridge.ts';
import { addUsage, nestHeadings, newConversation, parseConversation, TITLE_REQUEST, titleFrom, titleFromReply, writeConversation, type Conversation } from './conversation.ts';
import { failureDetail, failureKind, modelIds, requestBody, StreamReader, type ChatMessage } from './providers.ts';
import { renderMarkdown } from './markdown.ts';
import { PROVIDERS_CHANGED } from '../ui/aiOptions.ts';
import './chat.css';

import { ChatList, type ChatListing } from './list.ts';

export type { ChatListing };

/** What the chat panel is given of the app. */
export interface ChatHost {
  /** The shell's model calls; null outside the desktop app. */
  llm(): LlmBridge | null;
  /** The person's name, as their turns are headed. */
  user(): string;
  /** The conversations in AI/Conversations. */
  chats(): ChatListing[];
  /** A conversation file's text, by its key; null when it can't be read. */
  read(key: string): Promise<string | null>;
  /** Keeps a conversation's text: in its file (`key`), or in a new one named `title` in AI/Conversations. Resolves with its key. */
  save(text: string, key: string | null, title: string): Promise<string>;
  /** Renames a chat's file to `title` (never over another file in its folder). Resolves with its new file name, or null if it can't be. */
  rename(key: string, title: string): Promise<string | null>;
  /** Closes the panel. */
  close(): void;
  /** Tools › Options on its AI tab. */
  options(): void;
  copy(text: string): void;
}

/** A model to send to: which provider, and its id there. */
interface ModelChoice {
  provider: string;
  model: string;
}

const MODEL_KEY = 'golem.chat.model';
const SEP = '\n';

const SEND_ICON = 'M6 10V2M2.5 5.5L6 2l3.5 3.5';
const STOP_ICON = 'M3.5 3.5h5v5h-5z';
const NEW_ICON = 'M2 10h2l5.5-5.5-2-2L2 8zM6.5 3.5l2 2';
const COPY_ICON = 'M4 4V2h6v6H8M2 4h6v6H2z';
const RETRY_ICON = 'M9.5 4A4 4 0 1 0 10 7M9.5 1.5V4H7';

/** What the reply being streamed has come to so far. */
interface Streaming {
  id: string;
  text: string;
  usage: { input: number; output: number };
  el: HTMLElement;
  stopped: boolean;
}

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
}

export class ChatController {
  readonly el: HTMLElement;
  private readonly pick: HTMLButtonElement;
  private readonly title: HTMLElement;
  private readonly recents: ChatList;
  private readonly renameButton: HTMLButtonElement;
  private readonly log: HTMLElement;
  private readonly thread: HTMLElement;
  private readonly greeting: HTMLElement;
  private readonly note: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly send: HTMLButtonElement;
  private readonly stop: HTMLButtonElement;
  private readonly modelButton: ReturnType<typeof choiceButton>;

  private session: Session;
  /** Chats with a reply still coming, by key, so opening one again shows it arriving. */
  private readonly live = new Set<Session>();
  private providers: LlmProvider[] = [];
  private models = new Map<string, { id: string; name: string }[]>();
  private modelsLoading: Promise<void> | null = null;
  private modelsLoaded = false;

  constructor(private readonly host: ChatHost) {
    this.session = this.blank();
    this.title = h('span', { class: 'wm-chat-title' });
    this.pick = h('button', { class: 'wm-chat-pick', attrs: { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': t('chat.chats') } }, this.title, h('span', { class: 'wm-dropdown-caret' }));
    this.pick.addEventListener('click', () => this.showRecents(this.recents.el.hidden));
    const newChat = iconButton('wm-chat-icon', NEW_ICON, t('chat.new'));
    newChat.classList.add('wm-chat-new');
    newChat.addEventListener('click', () => this.newChat());
    const close = iconButton('wm-chat-icon', CLOSE_ICON, t('chat.closePanel'));
    close.addEventListener('click', () => host.close());
    this.recents = new ChatList((key) => void this.open(key));
    this.recents.el.hidden = true;
    // Rename, at the top of the drop-down (as claude.ai has it under a chat's name); double-click or F2 on the name does it too.
    this.renameButton = h('button', { class: 'wm-chat-item wm-chat-rename', text: t('chat.rename'), attrs: { type: 'button' } });
    this.renameButton.addEventListener('click', () => this.startRename());
    this.recents.el.prepend(this.renameButton);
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
        groups: () => this.providers.map((p) => ({ heading: p.label, values: (this.models.get(p.id) ?? []).map((m) => p.id + SEP + m.id) })),
        name: (value) => this.modelName(value),
      },
      (value) => {
        this.modelButton.set(value);
        const [provider, model] = value.split(SEP);
        localStorage.setItem(MODEL_KEY, value);
        // A chat not yet begun takes the model picked; one under way is sent to it from now on.
        this.session.conversation.meta.set('provider', provider);
        this.session.conversation.meta.set('model', model);
        this.updateControls();
      },
    );
    this.modelButton.el.classList.add('wm-chat-model');
    this.note = h('p', { class: 'wm-chat-note', attrs: { role: 'status' } });
    const composer = h('div', { class: 'wm-chat-composer' }, this.input, h('div', { class: 'wm-chat-composer-bar' }, this.modelButton.el, h('span', { class: 'wm-chat-spacer' }), this.send, this.stop));
    this.el = h(
      'aside',
      { class: 'wm-chat-panel', attrs: { 'aria-label': t('chat.panel') } },
      h('header', { class: 'wm-chat-head' }, this.pick, newChat, close),
      this.recents.el,
      this.log,
      h('div', { class: 'wm-chat-bottom' }, this.greeting, composer, this.note),
    );
    // The list is a drop-down: Escape anywhere in the panel closes it (with no chats yet, the keyboard stays on the name), and so
    // does a press anywhere else.
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.recents.el.hidden) return;
      e.stopPropagation();
      this.showRecents(false);
      this.pick.focus();
    });
    document.addEventListener(
      'pointerdown',
      (e) => {
        const at = e.target as Node;
        if (!this.recents.el.hidden && !this.recents.el.contains(at) && !this.pick.contains(at)) this.showRecents(false);
      },
      true,
    );
    window.addEventListener(PROVIDERS_CHANGED, () => this.reloadModels());
    this.render();
  }

  /** The panel was shown: the models are read the first time, and the chat is drawn. */
  shown(): void {
    if (!this.modelsLoaded) void this.loadModels();
    this.renderList();
    this.render();
  }

  /** Shows a chat by its key (from the list, or a conversation file opened from the vault). `text`: its file, when already read. */
  async open(key: string, text?: string): Promise<void> {
    this.showRecents(false);
    const live = [...this.live].find((s) => s.key === key);
    if (live) return this.show(live);
    const file = text ?? (await this.host.read(key));
    if (file === null) return;
    const entry = this.host.chats().find((c) => c.key === key);
    this.show({ key, name: entry?.name ?? '', conversation: parseConversation(file), streaming: null, failure: null, saving: Promise.resolve(), autoName: null });
  }

  /** New Chat: an empty chat, made a file when its first message is sent. */
  newChat(): void {
    this.showRecents(false);
    if (!this.session.conversation.turns.length && !this.session.streaming) return this.focus();
    this.show(this.blank());
  }

  /** The library changed: the list of chats is drawn again (a chat's new name, another device's chat). */
  refresh(): void {
    this.renderList();
    const name = this.session.key ? this.host.chats().find((c) => c.key === this.session.key)?.name : undefined;
    if (name && name !== this.session.name) {
      this.session.name = name;
      this.title.textContent = this.displayName();
    }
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
      models: [...this.models].flatMap(([provider, list]) => list.map((m) => `${provider}/${m.id}`)),
      chats: this.host.chats().map((c) => c.name),
    };
  }

  private blank(): Session {
    return { key: null, name: '', conversation: newConversation({ user: this.host.user(), provider: '', model: '', created: new Date() }), streaming: null, failure: null, saving: Promise.resolve(), autoName: null };
  }

  private show(session: Session): void {
    this.session = session;
    this.input.value = '';
    if (this.modelsLoaded) this.pickModel();
    this.fit();
    this.renderList();
    this.render();
  }

  // --- Models ---------------------------------------------------------------------------------------------------------------

  private loadModels(): Promise<void> {
    const llm = this.host.llm();
    if (!llm) {
      this.updateControls();
      return Promise.resolve();
    }
    return (this.modelsLoading ??= (async () => {
      try {
        this.providers = await llm.providers();
      } catch (error) {
        this.providers = [];
        this.models.clear();
        this.setNote(error instanceof ShellTooOldError ? t('chat.shellTooOld') : t('chat.failed.other', { detail: String((error as Error).message ?? error) }));
      }
      await Promise.all(
        this.providers.map(async (p) => {
          this.models.set(p.id, modelIds(await llm.models(p.id).catch(() => null)));
        }),
      );
    })().finally(() => {
      this.modelsLoading = null;
      this.modelsLoaded = true;
      this.pickModel();
      this.updateControls();
    }));
  }

  /** Providers changed in Options › AI: the list of models is read again. */
  reloadModels(): void {
    this.models.clear();
    this.modelsLoading = null;
    void this.loadModels();
  }

  private pickModel(): void {
    const meta = this.session.conversation.meta;
    const has = (value: string | null) => {
      if (!value) return false;
      const [provider, model] = value.split(SEP);
      return (this.models.get(provider) ?? []).some((m) => m.id === model);
    };
    const own = this.chosen();
    let value = own ? own.provider + SEP + own.model : '';
    if (!has(value)) {
      // A chat keeps the model it was had with, even when this computer can't reach it now.
      if (own?.model && this.session.conversation.turns.length) {
        this.modelButton.set(value);
        return;
      }
      const remembered = localStorage.getItem(MODEL_KEY);
      const first = this.providers.find((p) => this.models.get(p.id)?.length);
      value = has(remembered) ? remembered! : first ? first.id + SEP + this.models.get(first.id)![0].id : '';
      if (value) {
        const [provider, model] = value.split(SEP);
        meta.set('provider', provider);
        meta.set('model', model);
      }
    }
    this.modelButton.set(value);
  }

  private chosen(session = this.session): ModelChoice | null {
    const provider = session.conversation.meta.get('provider') ?? '';
    const model = session.conversation.meta.get('model') ?? '';
    return model ? { provider, model } : null;
  }

  private modelName(value: string): string {
    if (!value) return t('chat.noModel');
    const [provider, model] = value.split(SEP);
    return this.models.get(provider)?.find((m) => m.id === model)?.name ?? model;
  }

  // --- Drawing ---------------------------------------------------------------------------------------------------------------

  private displayName(): string {
    return this.session.key ? this.session.name.replace(/\.md$/i, '') : t('chat.newTitle');
  }

  private showRecents(open: boolean): void {
    this.recents.el.hidden = !open;
    this.renameButton.hidden = !this.session.key;
    this.pick.setAttribute('aria-expanded', String(open));
    if (open) {
      this.renderList();
      this.recents.focus();
    }
  }

  private renderList(): void {
    this.recents.render(this.host.chats(), this.session.key);
  }

  private render(): void {
    const s = this.session;
    const empty = !s.conversation.turns.length && !s.streaming;
    this.el.classList.toggle('wm-chat-empty', empty);
    this.title.textContent = this.displayName();
    this.greeting.textContent = empty ? t('chat.greeting') : '';
    const turns = s.conversation.turns;
    const lastIsReply = turns[turns.length - 1]?.role === 'assistant' && !s.streaming;
    this.thread.replaceChildren(...turns.map((turn, i) => this.turnEl(turn.role, turn.text, lastIsReply && i === turns.length - 1)));
    if (s.streaming) this.thread.append(s.streaming.el);
    if (s.failure) {
      const retry = h('button', { class: 'wm-button', text: t('chat.retry'), attrs: { type: 'button' } });
      retry.addEventListener('click', () => void this.reply(s));
      this.thread.append(h('div', { class: 'wm-chat-error', attrs: { role: 'alert' } }, h('p', { text: s.failure }), retry));
    }
    this.scrollToEnd();
    this.updateControls();
  }

  private turnEl(role: 'user' | 'assistant', text: string, last: boolean): HTMLElement {
    if (role === 'user') return h('div', { class: 'wm-chat-turn wm-chat-user' }, h('div', { class: 'wm-chat-bubble', text }));
    const body = h('div', { class: 'wm-chat-reply wm-chat-md' });
    renderMarkdown(body, text, { copy: t('chat.copy'), copied: t('chat.copied') }, (code) => this.host.copy(code));
    const copy = iconButton('wm-chat-action', COPY_ICON, t('chat.copy'));
    copy.addEventListener('click', () => {
      this.host.copy(text);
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

  private scrollToEnd(): void {
    this.log.scrollTop = this.log.scrollHeight;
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
    const busy = !!this.session.streaming;
    const ready = !!llm && !!this.chosen();
    this.send.hidden = busy;
    this.stop.hidden = !busy;
    this.send.disabled = !ready || !this.input.value.trim();
    this.modelButton.el.disabled = !llm || busy || !this.providers.length;
    if (!llm) this.setNote(t('chat.inBrowser'));
    else if (this.modelsLoading || !this.modelsLoaded) this.setNote('');
    else if (!this.providers.length) this.setNote(t('chat.noProviders'), { label: t('chat.setUp'), run: () => this.host.options() });
    else if (!this.chosen()) this.setNote(t('chat.noModels'), { label: t('chat.setUp'), run: () => this.host.options() });
    else if (this.note.textContent && !this.note.querySelector('button')) {
      // a message from loading stays until the next one
    } else this.setNote('');
  }

  // --- Sending ---------------------------------------------------------------------------------------------------------------

  private async submit(): Promise<void> {
    const s = this.session;
    const message = this.input.value.trim();
    if (!message || s.streaming || !this.host.llm() || !this.chosen()) return;
    s.conversation.turns.push({ role: 'user', speaker: s.conversation.meta.get('user') || this.host.user(), text: message });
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

  /** Asks the model for the chat's next reply, and writes it in when it ends, whichever chat or document is shown by then. */
  private async reply(s: Session): Promise<void> {
    const llm = this.host.llm();
    const choice = this.chosen(s);
    if (!llm || !choice || s.streaming) return;
    const provider = this.providers.find((p) => p.id === choice.provider);
    if (!provider) {
      s.failure = t('chat.failed.noProvider');
      if (s === this.session) this.render();
      return;
    }
    s.failure = null;
    const messages: ChatMessage[] = s.conversation.turns.map((turn) => ({ role: turn.role, content: turn.text }));
    const el = h('div', { class: 'wm-chat-turn wm-chat-assistant wm-chat-streaming' }, h('div', { class: 'wm-chat-reply wm-chat-md' }, h('span', { class: 'wm-chat-thinking', attrs: { 'aria-label': t('chat.thinking') } })));
    const streaming: Streaming = { id: crypto.randomUUID(), text: '', usage: { input: 0, output: 0 }, el, stopped: false };
    s.streaming = streaming;
    this.live.add(s);
    if (s === this.session) this.render();
    const reader = new StreamReader(provider.kind);
    let error: string | null = null;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const body = el.firstElementChild as HTMLElement;
      const atEnd = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
      renderMarkdown(body, streaming.text, { copy: t('chat.copy'), copied: t('chat.copied') }, (code) => this.host.copy(code));
      if (atEnd && s === this.session) this.scrollToEnd();
    };
    try {
      const status = await llm.stream(provider.id, requestBody(provider.kind, { model: choice.model, messages }), streaming.id, (line) => {
        for (const event of reader.read(line)) {
          if (event.kind === 'text') {
            streaming.text += event.text;
            frame ||= requestAnimationFrame(draw);
          } else if (event.kind === 'usage') {
            if (event.input !== undefined) streaming.usage.input = event.input;
            if (event.output !== undefined) streaming.usage.output = event.output;
          } else if (event.kind === 'error') error = event.message;
        }
      });
      if (status >= 400) error = t('chat.failed.other', { detail: `HTTP ${status}` });
    } catch (e) {
      if (e instanceof LlmError) {
        if (!e.cancelled) error = this.failureMessage(e);
      } else if (e instanceof ShellTooOldError) error = t('chat.shellTooOld');
      else error = t('chat.failed.other', { detail: String((e as Error)?.message ?? e) });
    }
    if (frame) cancelAnimationFrame(frame);
    s.streaming = null;
    this.live.delete(s);
    const text = streaming.text.trim();
    // A reply that came (or was stopped part way) is kept; a failure with nothing to show keeps nothing.
    if (text && (!error || streaming.stopped)) {
      s.conversation.turns.push({ role: 'assistant', speaker: choice.model, text: nestHeadings(text) });
      addUsage(s.conversation.meta, streaming.usage);
      this.write(s);
      announce(t('chat.replied'));
      if (s.conversation.turns.length === 2 && !streaming.stopped) void this.nameChat(s, provider, choice.model);
    }
    if (error && !streaming.stopped) s.failure = error;
    if (s === this.session) this.render();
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
    const streaming = s.streaming;
    if (!streaming) return;
    streaming.stopped = true;
    void this.host.llm()?.cancel(streaming.id).catch(() => undefined);
  }

  /** Saves the chat as it stands. A new chat becomes a file named `title` (its first message). */
  private write(s: Session, title?: string): void {
    const text = writeConversation(s.conversation);
    s.saving = s.saving
      .then(async () => {
        const key = await this.host.save(text, s.key, title ?? t('chat.newTitle'));
        if (!s.key) {
          s.key = key;
          s.name = this.host.chats().find((c) => c.key === key)?.name ?? `${title}.md`;
          s.autoName = s.name;
          if (s === this.session) {
            this.title.textContent = this.displayName();
            this.renderList();
          }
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
      { role: 'assistant', content: reply.text.slice(0, 2000) },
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
        if (s === this.session) this.title.textContent = this.displayName();
        this.renderList();
      })
      .catch(() => undefined);
  }

  /** The chat's name becomes a field in the header: Enter or leaving it renames the chat, Escape puts it back. */
  private startRename(): void {
    const s = this.session;
    if (!s.key || this.pick.hidden) return;
    this.showRecents(false);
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
