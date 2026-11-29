// The AI chat as a pane (docs/panes.md): the Chat pane kind, shown beside the document by default and moved, sized, stacked and
// reached by F6 like any other pane. Small and always loaded; the panel itself (chat/entry.ts) is fetched the first time a chat
// pane is made, from Window › Chat, File › New Chat, a conversation opened from the vault, or a layout that had it.

import type { ChatController, ChatHost } from './view.ts';
import { t } from '../i18n/index.ts';
import { registerPaneKind } from '../panes/kinds.ts';
import type { PaneSystem } from '../panes/paneSystem.ts';

/** The pane kind's id. */
export const CHAT_PANE = 'chat';

export interface ChatPaneApp {
  /** What the panel is given of the app. */
  host: ChatHost;
  /** The pane system, once made. */
  panes(): PaneSystem | null;
}

export interface ChatPane {
  /** A chat pane is in the layout (Window › Chat's tick). */
  readonly open: boolean;
  /** Window › Chat: shows the pane with the keyboard in its composer, or closes it. */
  toggle(): void;
  /** File › New Chat. */
  newChat(): Promise<void>;
  /** A conversation file opened from the vault: shown in the chat pane, beside what is open. */
  openChat(key: string, text: string): Promise<void>;
  refresh(): void;
  state(): ReturnType<ChatController['state']> | null;
}

export function chatPane(app: ChatPaneApp): ChatPane {
  let controller: ChatController | null = null;
  let loading: Promise<ChatController> | null = null;

  // One panel, kept when its pane is closed, so a reply still coming goes on and the chat is as it was when shown again.
  const load = (): Promise<ChatController> =>
    (loading ??= import('./entry.ts').then(({ ChatController }) => (controller = new ChatController(app.host))));

  registerPaneKind({
    id: CHAT_PANE,
    title: () => t('panes.kind.chat'),
    min: { width: 300, height: 200 },
    size: 420,
    single: true,
    // The panel is its own landmark (an aside named Chat panel).
    unnamed: true,
    // Only on a computer that can chat (the desktop app): elsewhere a kept pane takes no room.
    available: () => app.host.llm() !== null,
    home: [{ beside: 'document', edge: 'right' }],
    create: async () => {
      const chat = await load();
      return {
        el: chat.el,
        focus: () => {
          chat.focus();
          return true;
        },
        setVisible: (visible) => {
          if (visible) chat.shown();
        },
      };
    },
  });

  /** Shows the pane (made where it was last, or beside the document) and its panel. */
  async function show(): Promise<ChatController> {
    app.panes()?.show(CHAT_PANE, { focus: false });
    return load();
  }

  /** The keyboard to the composer, once the panel is in its pane (the pane system waits for a view still loading). */
  const focus = () => void app.panes()?.focus(CHAT_PANE);

  return {
    get open() {
      return app.panes()?.has(CHAT_PANE) ?? false;
    },
    toggle() {
      const panes = app.panes();
      if (!panes) return;
      panes.toggle(CHAT_PANE);
      if (panes.showing(CHAT_PANE)) focus();
    },
    async newChat() {
      const chat = await show();
      chat.newChat();
      focus();
    },
    async openChat(key, text) {
      const chat = await show();
      await chat.open(key, text);
      focus();
    },
    refresh: () => controller?.refresh(),
    state: () => controller?.state() ?? null,
  };
}
