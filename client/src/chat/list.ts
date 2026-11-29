// The list of chats (docs/ai-chat.md): the conversations in AI/Conversations and the projects' Conversations folders, newest first,
// the one in the chat pane last used marked. It is the whole of the Chats pane (chat/mount.ts). Picking a chat opens it in the chat pane
// last used; with Alt (⌥), or Open in New Pane from its menu, in a new chat pane beside it.

import { h } from '../ui/dom.ts';
import { t } from '../i18n/index.ts';
import { showPopupMenu } from '../ui/popupMenu.ts';
import './list.css';

/** New Chat's drawing (12 by 12): a pencil. */
export const NEW_ICON = 'M2 10h2l5.5-5.5-2-2L2 8zM6.5 3.5l2 2';

/** A chat in the list. */
export interface ChatListing {
  key: string;
  name: string;
  updated: number;
}

export class ChatList {
  readonly el: HTMLElement;
  private readonly list: HTMLUListElement;

  /** `pick`: a chat was picked, to open where chats open (`beside`: in a new pane). */
  constructor(private readonly pick: (key: string, beside: boolean) => void) {
    this.list = h('ul', { class: 'wm-chat-list' });
    this.el = h('nav', { class: 'wm-chat-recents', attrs: { 'aria-label': t('chat.chats') } }, h('h2', { class: 'wm-chat-side-heading', text: t('chat.recents') }), this.list);
  }

  /** Draws the chats, newest first, marking `current`. */
  render(chats: readonly ChatListing[], current: string | null): void {
    const sorted = [...chats].sort((a, b) => b.updated - a.updated);
    const focused = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    this.list.replaceChildren(
      ...sorted.map((chat) => {
        const shown = chat.key === current;
        const name = chat.name.replace(/\.md$/i, '');
        const button = h('button', { class: shown ? 'wm-chat-item current' : 'wm-chat-item', text: name, title: chat.name, attrs: { type: 'button', 'data-key': chat.key, ...(shown ? { 'aria-current': 'true' } : {}) } });
        button.addEventListener('click', (e) => this.pick(chat.key, e.altKey));
        button.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && e.altKey) {
            e.preventDefault();
            this.pick(chat.key, true);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const buttons = [...this.list.querySelectorAll<HTMLElement>('button')];
            buttons[Math.max(0, Math.min(buttons.length - 1, buttons.indexOf(button) + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
          }
        });
        // Its menu (a right-click, or the keyboard's menu key): open here or in a new pane.
        button.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          const box = button.getBoundingClientRect();
          const keyboard = e.button !== 2 || (e.clientX === 0 && e.clientY === 0);
          showPopupMenu(
            [
              { label: t('chat.openChat'), run: () => this.pick(chat.key, false) },
              { label: t('chat.openBeside'), run: () => this.pick(chat.key, true) },
            ],
            keyboard ? box.left : e.clientX,
            keyboard ? box.bottom : e.clientY,
            name,
            () => button.focus(),
          );
        });
        return h('li', {}, button);
      }),
    );
    if (!sorted.length) this.list.append(h('li', { class: 'wm-chat-empty-list', text: t('chat.noChats') }));
    // Drawn again (a chat saved, renamed): the keyboard stays on the chat it was on.
    if (focused) this.list.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  }

  /** Puts the keyboard on the chat shown, else the first. */
  focus(): boolean {
    const target = this.list.querySelector<HTMLElement>('[aria-current]') ?? this.list.querySelector<HTMLElement>('button');
    target?.focus();
    return !!target;
  }
}
