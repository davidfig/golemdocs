// The document pane (see docs/panes.md): the editor, with its rulers, as a pane. It is written against a session, the open
// document and everything that shows it, so that when several documents can be open at once (stages 2 to 6) each pane holds
// its own session and this file does not change. Until then there is one session, main.ts's open document.

import { t } from '../i18n/index.ts';
import type { Region } from '../ui/focusRegions.ts';
import type { PopupItem } from '../ui/popupMenu.ts';
import { registerPaneKind, type PaneView } from './kinds.ts';

/** One open document and what shows it, as a pane needs it. */
export interface DocumentSession {
  readonly id: string;
  /** Its view: the rulers and the viewport with the canvas and what is drawn over it. */
  readonly el: HTMLElement;
  /** The part of `el` the document shows in, named after it when the pane is not the first. */
  readonly viewport: HTMLElement;
  /** The document's name, or what the pane is called with none open. */
  title(): string;
  /** Its name without the extension, as the title row shows it beside the format chip. */
  shortTitle(): string;
  /** Nothing is open in it (File › Close). */
  empty(): boolean;
  /** Gives the document the keyboard. */
  focus(): boolean;
  /** Its F6 stops (a workbook's formula bar, cells and sheet tabs; a page's bar and frame; the text). */
  regions(): Region[];
  /** It is on the screen or not (behind another tab, or another pane maximized). */
  setVisible?(visible: boolean): void;
}

/** The sessions open now. */
export interface DocumentSessions {
  /** The session a document pane shows, by the id it kept; with none, the first pane's. Undefined for an id no longer open. */
  get(id?: string): DocumentSession | undefined;
  /** A new session, for another document pane (docs/panes-stage-4.md), with the pane's id, which it keeps across restarts. */
  create(pane: string): DocumentSession;
  /** The pane showing session `id` was closed: let it go. */
  release(id: string): void;
  /** Whether Split Right and Split Down make another document pane (docs/panes-stage-4.md). */
  splits(): boolean;
  /** Whether the document session `id` shows can be renamed from its pane's header (not a built-in page, nor one shared with you). */
  renamable(id: string): boolean;
  /** Entries of its own at the top of the menu of the tab showing session `id` (Convert To). */
  menu?(id: string): PopupItem[];
  /** Renames the document session `id` shows (the app cleans the name). */
  rename(id: string, name: string): void;
}

/** The pane state a document pane keeps: which session it shows. */
interface DocumentPaneState {
  session?: string;
}

export const DOCUMENT_PANE = 'document';

/** Registers the document pane kind. */
export function registerDocumentPane(sessions: DocumentSessions): void {
  registerPaneKind({
    id: DOCUMENT_PANE,
    title: () => t('panes.kind.document'),
    min: { width: 240, height: 160 },
    grows: true,
    // One document at a time until several can be open (docs/panes.md, stages 2 to 6).
    single: true,
    fixed: true,
    splits: () => sessions.splits(),
    unnamed: true,
    titledByWindow: true,
    create(host, state): PaneView {
      // The pane keeps which session it shows, by id, and asks for it each time: a new open makes a new session behind the same id.
      // The first document pane shows the first session; another (or one whose session is gone, after a reload) gets a new one.
      const kept = (state as DocumentPaneState | undefined)?.session;
      const id = (kept !== undefined && sessions.get(kept)?.id) || (host.id === DOCUMENT_PANE ? sessions.get()!.id : sessions.create(host.id).id);
      host.save({ session: id } satisfies DocumentPaneState);
      const session = (): DocumentSession => sessions.get(id) ?? sessions.get()!;
      return {
        el: session().el,
        title: () => {
          const shown = session();
          const name = shown.title();
          // Another document pane is a region of the page (the first is its `main`), named after its document for a screen reader.
          if (host.id !== DOCUMENT_PANE && shown.viewport.getAttribute('aria-label') !== name) shown.viewport.setAttribute('aria-label', name);
          return name;
        },
        shortTitle: () => session().shortTitle(),
        empty: () => session().empty(),
        menu: () => sessions.menu?.(session().id) ?? [],
        renamable: () => sessions.renamable(session().id),
        rename: (name) => sessions.rename(session().id, name),
        focus: () => session().focus(),
        regions: () => session().regions(),
        setVisible: (visible) => session().setVisible?.(visible),
        dispose: () => {
          if (host.id !== DOCUMENT_PANE) sessions.release(id);
        },
      };
    },
  });
}
