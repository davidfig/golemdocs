// The list of chats (docs/ai-chat.md): the conversations in AI/Conversations, newest first, the one shown marked. Shown in the chat
// panel's picker today; it is the whole of the Chats pane once panes land (docs/panes.md).

import { h } from '../ui/dom.ts';
import { t } from '../i18n/index.ts';

/** A chat in the list. */
export interface ChatListing {
  key: string;
  name: string;
  updated: number;
}

export class ChatList {
  readonly el: HTMLElement;
  private readonly list: HTMLUListElement;

  constructor(private readonly pick: (key: string) => void) {
    this.list = h('ul', { class: 'wm-chat-list' });
    this.el = h('nav', { class: 'wm-chat-recents', attrs: { 'aria-label': t('chat.chats') } }, h('h2', { class: 'wm-chat-side-heading', text: t('chat.recents') }), this.list);
  }

  /** Draws the chats, newest first, marking `current`. */
  render(chats: readonly ChatListing[], current: string | null): void {
    const sorted = [...chats].sort((a, b) => b.updated - a.updated);
    this.list.replaceChildren(
      ...sorted.map((chat) => {
        const shown = chat.key === current;
        const button = h('button', { class: shown ? 'wm-chat-item current' : 'wm-chat-item', text: chat.name.replace(/\.md$/i, ''), title: chat.name, attrs: { type: 'button', ...(shown ? { 'aria-current': 'true' } : {}) } });
        button.addEventListener('click', () => this.pick(chat.key));
        return h('li', {}, button);
      }),
    );
    if (!sorted.length) this.list.append(h('li', { class: 'wm-chat-empty-list', text: t('chat.noChats') }));
  }

  /** Puts the keyboard on the chat shown, else the first. */
  focus(): void {
    (this.list.querySelector<HTMLElement>('[aria-current]') ?? this.list.querySelector<HTMLElement>('button'))?.focus();
  }
}
