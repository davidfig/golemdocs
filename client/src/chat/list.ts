// The list of chats (docs/ai-chat.md): the whole of the Chats pane (chat/mount.ts). The conversations in AI/Conversations and the
// projects' Conversations folders, grouped by project (each project's heading has New Chat in that project), the groups and the chats
// in them newest first, the one in the chat pane last used marked. Picking a chat opens it in the chat pane last used; with Alt (⌥),
// or Open in New Pane from its menu, in a new chat pane beside it.

import { h, iconButton } from '../ui/dom.ts';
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
  /** The folder of the project it is in (docs/ai-chat.md, Projects), or null. */
  project?: string | null;
}

/** A project as the list shows it. */
export interface ListedProject {
  name: string;
  /** Its folder's path in the vault. */
  folder: string;
}

/** A group of the list: a project's chats, or (`project` null) those in no project. */
export interface ChatGroup<P extends ListedProject = ListedProject> {
  project: P | null;
  chats: ChatListing[];
}

/**
 * The chats grouped by project: the groups that have chats, the one with the newest chat first and each newest first, then the
 * projects with no chat yet, by name. The chats in no project are a group like the others.
 */
export function groupChats<P extends ListedProject>(chats: readonly ChatListing[], projects: readonly P[]): ChatGroup<P>[] {
  const byFolder = new Map(projects.map((p) => [p.folder, p]));
  const groups = new Map<string | null, ChatGroup<P>>();
  for (const chat of [...chats].sort((a, b) => b.updated - a.updated)) {
    const project = (chat.project && byFolder.get(chat.project)) || null;
    const id = project?.folder ?? null;
    let group = groups.get(id);
    if (!group) groups.set(id, (group = { project, chats: [] }));
    group.chats.push(chat);
  }
  const empty = projects
    .filter((p) => !groups.has(p.folder))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((project) => ({ project, chats: [] }));
  return [...groups.values(), ...empty];
}

export class ChatList<P extends ListedProject = ListedProject> {
  readonly el: HTMLElement;

  /** `pick`: a chat was picked, to open where chats open (`beside`: in a new pane). `newIn`: New Chat in a project's heading. */
  constructor(
    private readonly pick: (key: string, beside: boolean) => void,
    private readonly newIn: (project: P) => void = () => {},
  ) {
    this.el = h('nav', { class: 'wm-chat-recents', attrs: { 'aria-label': t('chat.chats') } });
  }

  /** Draws the chats, grouped by project when there are projects, marking `current`. */
  render(chats: readonly ChatListing[], current: string | null, projects: readonly P[] = []): void {
    const active = document.activeElement as HTMLElement | null;
    const focused = active && this.el.contains(active) ? active.dataset.key : undefined;
    const groups = groupChats(chats, projects);
    if (!groups.length) groups.push({ project: null, chats: [] });
    this.el.replaceChildren(
      ...groups.map((group) => {
        const title = group.project?.name ?? (projects.length ? t('chat.otherChats') : t('chat.recents'));
        const head = h('div', { class: 'wm-chat-group-head' }, h('h2', { class: 'wm-chat-side-heading', text: title, title: group.project?.folder ?? '' }));
        if (group.project) {
          const project = group.project;
          const add = iconButton('wm-pane-button', NEW_ICON, t('chat.newInProject', { name: project.name }));
          add.dataset.project = project.folder;
          add.addEventListener('click', () => this.newIn(project));
          head.append(add);
        }
        const list = h('ul', { class: 'wm-chat-list', attrs: { 'aria-label': title } }, ...group.chats.map((chat) => this.item(chat, chat.key === current)));
        if (!group.chats.length && !group.project) list.append(h('li', { class: 'wm-chat-empty-list', text: t('chat.noChats') }));
        return h('section', { class: 'wm-chat-group' }, head, list);
      }),
    );
    // Drawn again (a chat saved, renamed): the keyboard stays on the chat it was on.
    if (focused) this.el.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  }

  private item(chat: ChatListing, shown: boolean): HTMLElement {
    const name = chat.name.replace(/\.md$/i, '');
    const button = h('button', { class: shown ? 'wm-chat-item current' : 'wm-chat-item', text: name, title: chat.name, attrs: { type: 'button', 'data-key': chat.key, ...(shown ? { 'aria-current': 'true' } : {}) } });
    button.addEventListener('click', (e) => this.pick(chat.key, e.altKey));
    button.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.altKey) {
        e.preventDefault();
        this.pick(chat.key, true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Up and Down go through every chat, from one project to the next.
        e.preventDefault();
        const items = [...this.el.querySelectorAll<HTMLElement>('.wm-chat-item')];
        items[Math.max(0, Math.min(items.length - 1, items.indexOf(button) + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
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
  }

  /** Puts the keyboard on the chat shown, else the first. */
  focus(): boolean {
    const target = this.el.querySelector<HTMLElement>('.wm-chat-item[aria-current]') ?? this.el.querySelector<HTMLElement>('.wm-chat-item');
    target?.focus();
    return !!target;
  }
}
