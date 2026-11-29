// The document pane (see docs/panes.md): the editor, with its rulers, as a pane. It is written against a session, the open
// document and everything that shows it, so that when several documents can be open at once (stages 2 to 6) each pane holds
// its own session and this file does not change. Until then there is one session, main.ts's open document.

import { t } from '../i18n/index.ts';
import type { Region } from '../ui/focusRegions.ts';
import { registerPaneKind, type PaneView } from './kinds.ts';

/** One open document and what shows it, as a pane needs it. */
export interface DocumentSession {
  readonly id: string;
  /** Its view: the rulers and the viewport with the canvas and what is drawn over it. */
  readonly el: HTMLElement;
  /** The document's name, or what the pane is called with none open. */
  title(): string;
  /** Gives the document the keyboard. */
  focus(): boolean;
  /** Its F6 stops (a workbook's formula bar, cells and sheet tabs; a page's bar and frame; the text). */
  regions(): Region[];
  /** It is on the screen or not (behind another tab, or another pane maximized). */
  setVisible?(visible: boolean): void;
}

/** The sessions open now. */
export interface DocumentSessions {
  /** The session a document pane shows: by the id it kept, or the one open now. */
  get(id?: string): DocumentSession;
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
    unnamed: true,
    titledByWindow: true,
    create(host, state): PaneView {
      // The pane keeps which session it shows, by id, and asks for it each time: a new open makes a new session behind the same id.
      const id = sessions.get((state as DocumentPaneState | undefined)?.session).id;
      host.save({ session: id } satisfies DocumentPaneState);
      const session = (): DocumentSession => sessions.get(id);
      return {
        el: session().el,
        title: () => session().title(),
        focus: () => session().focus(),
        regions: () => session().regions(),
        setVisible: (visible) => session().setVisible?.(visible),
      };
    },
  });
}
