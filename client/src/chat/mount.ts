// Where the chat panel sits until panes land (docs/panes.md): docked on the right of the workspace, beside whatever is open, with a
// handle on its left edge to size it. Temporary by design: the pane system replaces this file with the Chat and Chats pane kinds, and
// nothing else knows how the panel is placed. Small and always loaded; the panel itself (chat/entry.ts) is fetched the first time
// it is shown.

import type { ChatController, ChatHost } from './view.ts';
import type { Region } from '../ui/focusRegions.ts';

const OPEN_KEY = 'golem.chatDock';
const WIDTH_KEY = 'golem.chatDock.width';
const MIN = 300;
const INITIAL = 420;
const STEP = 16;

export interface ChatDockApp {
  /** The panes' area (`#workspace`): the dock goes on its right, in a row made around it the first time the chat is shown. */
  workspace: HTMLElement;
  /** What the panel is given of the app (all but closing, which the dock does). */
  host: Omit<ChatHost, 'close'>;
  /** The dock was shown or hidden (View › Chat's tick). */
  changed(open: boolean): void;
  /** Words for the resize handle. */
  resizeLabel(): string;
}

export interface ChatDock {
  readonly open: boolean;
  toggle(): void;
  /** Shows the dock (and its panel) without moving the keyboard to it. */
  show(): Promise<ChatController>;
  /** File › New Chat. */
  newChat(): Promise<void>;
  /** A conversation file opened from the vault: shown in the dock, beside what is open. */
  openChat(key: string, text: string): Promise<void>;
  refresh(): void;
  /** Its F6 stop, while shown. */
  region(): Region | null;
  state(): ReturnType<ChatController['state']> | null;
}

export function chatDock(app: ChatDockApp): ChatDock {
  let controller: ChatController | null = null;
  let loading: Promise<ChatController> | null = null;
  let dock: HTMLElement | null = null;
  let open = false;

  const remember = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage unavailable: it lasts for this session only.
    }
  };

  const load = (): Promise<ChatController> =>
    (loading ??= import('./entry.ts').then(({ ChatController }) => {
      controller = new ChatController({ ...app.host, close: () => setOpen(false) });
      dock = document.createElement('div');
      dock.className = 'wm-chat-dock';
      dock.hidden = true;
      dock.append(resizer(dock), controller.el);
      // The pane system places its panes absolutely inside the workspace, so the dock goes beside it rather than in it.
      const row = document.createElement('div');
      row.className = 'wm-chat-row';
      app.workspace.replaceWith(row);
      row.append(app.workspace, dock);
      return controller;
    }));

  function setOpen(to: boolean): void {
    if (open === to) return;
    open = to;
    remember(OPEN_KEY, to ? 'on' : 'off');
    if (dock) dock.hidden = !to;
    if (to) controller?.shown();
    window.dispatchEvent(new Event('resize')); // the document area is narrower or wider: it is laid out again
    app.changed(to);
  }

  async function show(): Promise<ChatController> {
    const chat = await load();
    setOpen(true);
    return chat;
  }

  function resizer(panel: HTMLElement): HTMLElement {
    const handle = document.createElement('div');
    handle.className = 'wm-chat-dock-resizer';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('tabindex', '0');
    handle.setAttribute('aria-label', app.resizeLabel());
    handle.title = app.resizeLabel();
    let width = Number(localStorage.getItem(WIDTH_KEY)) || INITIAL;
    const set = (to: number, keep: boolean) => {
      width = Math.round(Math.max(MIN, Math.min(window.innerWidth * 0.7, to)));
      panel.style.width = `${width}px`;
      handle.setAttribute('aria-valuenow', String(width));
      if (keep) {
        remember(WIDTH_KEY, String(width));
        window.dispatchEvent(new Event('resize'));
      }
    };
    set(width, false);
    // Dragged left, the panel grows: its handle is on its left edge.
    let from: { x: number; width: number } | null = null;
    handle.addEventListener('pointerdown', (e) => {
      from = { x: e.clientX, width };
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('wm-resizing');
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (from) set(from.width - (e.clientX - from.x), false);
    });
    const end = () => {
      if (!from) return;
      from = null;
      handle.classList.remove('wm-resizing');
      set(width, true);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', () => set(INITIAL, true));
    handle.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? STEP : e.key === 'ArrowRight' ? -STEP : 0;
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      set(width + step, true);
    });
    return handle;
  }

  // Open when last left open, on a computer that can chat.
  if (app.host.llm() && localStorage.getItem(OPEN_KEY) === 'on') void show();

  return {
    get open() {
      return open;
    },
    toggle() {
      if (open) setOpen(false);
      else void show().then((chat) => chat.focus());
    },
    show,
    async newChat() {
      const chat = await show();
      chat.newChat();
      chat.focus();
    },
    async openChat(key, text) {
      const chat = await show();
      await chat.open(key, text);
      chat.focus();
    },
    refresh: () => controller?.refresh(),
    region: () => (open && dock && controller ? { el: dock, focus: () => (controller!.focus(), true) } : null),
    state: () => controller?.state() ?? null,
  };
}
