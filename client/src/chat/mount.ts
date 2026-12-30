// The AI chat as panes (docs/panes.md): the Chat pane kind, any number of them, each showing one chat (a chat is shown in one at
// most), and the Chats pane, the list of chats. They are moved, sized, stacked and reached by F6 like any other pane. Small and always
// loaded; the chat panel itself (chat/entry.ts) is fetched the first time a chat pane is made, from Window › Chat, File › New Chat, the
// Chats pane, a conversation opened from the vault, or a layout that had one.

import type { ChatController, ChatHost, ChatProject } from './view.ts';
import { t } from '../i18n/index.ts';
import { iconButton } from '../ui/dom.ts';
import { registerPaneKind } from '../panes/kinds.ts';
import type { PaneSystem } from '../panes/paneSystem.ts';
import { ChatList, NEW_ICON } from './list.ts';

/** The chat pane kind's id. */
export const CHAT_PANE = 'chat';
/** The Chats pane kind's id. */
export const CHATS_PANE = 'chats';

export interface ChatPaneApp {
  /** What a chat panel is given of the app. */
  host: ChatHost;
  /** The pane system, once made. */
  panes(): PaneSystem | null;
}

export interface ChatPane {
  /** A chat pane is in the layout (Window › Chat's tick). */
  readonly open: boolean;
  /** Window › Chat: shows the chat pane last used with the keyboard in its composer, or closes it. */
  toggle(): void;
  /** Window › Chats: shows or closes the list of chats. */
  toggleList(): void;
  /** Window › New Chat Pane: a new chat in a pane of its own, beside the chat pane last used. */
  newPane(): Promise<void>;
  /** File › New Chat: a new chat in the chat pane last used (or a new one); in `project`, one that goes in its folder. */
  newChat(project?: ChatProject): Promise<void>;
  /** A conversation opened (from the vault, or the Chats pane): brought forward where it is shown, else shown in the chat pane last used, or a new pane beside it. */
  openChat(key: string, text?: string, beside?: boolean): Promise<void>;
  /** The library changed: names and the list follow. */
  refresh(): void;
  /** The session is about to lock: replies still coming in chats that are encrypted (by key) are stopped and saved. */
  beforeLock(encrypted: (key: string) => boolean): Promise<void>;
  /** The session locked: chats that are (`locked`, by key) are put away. */
  lock(locked: (key: string) => boolean): void;
  /** The chat pane last used, for the automation API and the tests. */
  state(): ReturnType<ChatController['state']> | null;
  /** Every chat pane's chat, in no set order. */
  states(): ReturnType<ChatController['state']>[];
}

/** What a chat pane keeps in the layout: the chat it shows. */
interface ChatPaneState {
  key?: string;
}

export function chatPane(app: ChatPaneApp): ChatPane {
  let code: Promise<typeof import('./entry.ts')> | null = null;
  const loadCode = () => (code ??= import('./entry.ts'));
  /** The chat panes' panels, by pane id. */
  const panels = new Map<string, ChatController>();
  /** Panes being made, waited for by what opens a chat in one. */
  const waiting = new Map<string, (chat: ChatController) => void>();
  /** The chat pane last used (pressed in, typed in, or opened). */
  let last: string | null = null;
  /** The chat the last chat pane closed showed: Window › Chat opens it again. */
  let closedKey: string | null = null;
  let list: ChatList<ChatProject> | null = null;

  const lastPanel = (): ChatController | null => (last ? (panels.get(last) ?? null) : null);
  const drawList = () => list?.render(app.host.chats(), lastPanel()?.key ?? null, app.host.projects());
  const used = (id: string) => {
    if (last === id) return;
    last = id;
    drawList();
  };

  registerPaneKind({
    id: CHAT_PANE,
    title: () => t('panes.kind.chat'),
    min: { width: 300, height: 200 },
    size: 420,
    // The panel is its own landmark (an aside named for its chat).
    unnamed: true,
    // Only on a computer that can chat (the desktop app): elsewhere a kept pane takes no room.
    available: () => app.host.llm() !== null,
    home: [{ beside: 'document', edge: 'right' }],
    create: async (host, state) => {
      const { ChatController } = await loadCode();
      const chat: ChatController = new ChatController(app.host, {
        reveal: () => host.reveal(),
        changed: () => {
          host.save(chat.key ? ({ key: chat.key } satisfies ChatPaneState) : null);
          host.changed();
          drawList();
        },
        showChats: () => showList(true),
      });
      panels.set(host.id, chat);
      last ??= host.id;
      chat.el.addEventListener('focusin', () => used(host.id));
      chat.el.addEventListener('pointerdown', () => used(host.id));
      const key = (state as ChatPaneState | null)?.key;
      if (key) void chat.open(key);
      waiting.get(host.id)?.(chat);
      waiting.delete(host.id);
      return {
        el: chat.el,
        title: () => chat.name,
        focus: () => {
          chat.focus();
          return true;
        },
        setVisible: (visible) => {
          if (visible) chat.shown();
        },
        dispose: () => {
          closedKey = chat.key;
          chat.dispose();
          panels.delete(host.id);
          if (last === host.id) last = panels.keys().next().value ?? null;
          drawList();
        },
      };
    },
  });

  registerPaneKind({
    id: CHATS_PANE,
    title: () => t('panes.kind.chats'),
    min: { width: 180, height: 160 },
    size: 240,
    single: true,
    available: () => app.host.llm() !== null,
    home: [
      { beside: CHAT_PANE, edge: 'left' },
      { beside: 'document', edge: 'right' },
    ],
    create: () => {
      list = new ChatList<ChatProject>(
        (key, beside) => void openChat(key, undefined, beside),
        (project) => void newChat(project),
      );
      const add = iconButton('wm-pane-button', NEW_ICON, t('chat.new'));
      add.addEventListener('click', () => void newChat());
      drawList();
      return {
        el: list.el,
        actions: [add],
        focus: () => list?.focus() ?? false,
        setVisible: (visible) => {
          if (visible) drawList();
        },
        dispose: () => {
          list = null;
        },
      };
    },
  });

  /** The panel of a pane being made, once it is. */
  function made(id: string): Promise<ChatController> {
    const known = panels.get(id);
    if (known) return Promise.resolve(known);
    return new Promise((resolve) => waiting.set(id, resolve));
  }

  /** A new chat pane, beside the one last used (or where a chat pane was last, or beside the document). */
  async function addPane(state?: ChatPaneState): Promise<ChatController | null> {
    const panes = app.panes();
    if (!panes) return null;
    const beside = last && panels.has(last) ? last : undefined;
    const id = panes.show(CHAT_PANE, { focus: false, ...(state && { state }), ...(beside && { besidePane: beside, edge: 'right' as const }) });
    if (!id) return null;
    used(id);
    return made(id);
  }

  /** The chat pane last used, shown; a new one when there is none. */
  async function lastShown(state?: ChatPaneState): Promise<ChatController | null> {
    const panes = app.panes();
    if (!panes) return null;
    if (last && panels.has(last)) {
      panes.reveal(last, false);
      return panels.get(last)!;
    }
    return addPane(state);
  }

  const focusLast = () => {
    if (last) app.panes()?.focus(last);
  };

  function showList(focus: boolean): void {
    const panes = app.panes();
    if (!panes) return;
    panes.show(CHATS_PANE, { focus });
  }

  async function newChat(project?: ChatProject): Promise<void> {
    const chat = await lastShown();
    chat?.newChat(project);
    focusLast();
  }

  async function openChat(key: string, text?: string, beside = false): Promise<void> {
    const panes = app.panes();
    if (!panes) return;
    const shownIn = [...panels].find(([, chat]) => chat.key === key)?.[0];
    if (shownIn) {
      used(shownIn);
      panes.focus(shownIn);
      return;
    }
    const chat = beside ? await addPane() : await lastShown();
    if (!chat) return;
    await chat.open(key, text);
    focusLast();
  }

  return {
    get open() {
      return app.panes()?.has(CHAT_PANE) ?? false;
    },
    toggle() {
      const panes = app.panes();
      if (!panes) return;
      const id = last && panels.has(last) ? last : null;
      const shown = id ? panes.list().find((p) => p.id === id)?.visible : false;
      if (id && shown) {
        panes.close(id);
        return;
      }
      if (id) {
        panes.reveal(id, true);
        return;
      }
      // No chat pane: one is made, showing the chat the last one closed on.
      void addPane(closedKey ? { key: closedKey } : undefined).then(() => focusLast());
    },
    toggleList() {
      const panes = app.panes();
      if (!panes) return;
      panes.toggle(CHATS_PANE);
      if (panes.showing(CHATS_PANE)) panes.focus(CHATS_PANE);
    },
    async newPane() {
      await addPane();
      focusLast();
    },
    newChat,
    openChat,
    refresh() {
      for (const chat of panels.values()) chat.refresh();
      drawList();
    },
    async beforeLock(encrypted) {
      await Promise.all([...panels.values()].map((chat) => chat.beforeLock(encrypted)));
    },
    lock(locked) {
      for (const chat of panels.values()) chat.lock(locked);
    },
    state: () => lastPanel()?.state() ?? null,
    states: () => [...panels.values()].map((chat) => chat.state()),
  };
}
