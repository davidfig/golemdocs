// A document shown read-only inside a dialog: the embeddable viewer in a frame (the site's /view?frame, viewer/host.ts), sent the bytes
// by message as any host sends them, with this app's look (dark pages, high contrast, Screen Reader Mode, language). The trash preview
// is this.

import { openExternal } from '../desktop/bridge.ts';
import { getLocale } from '../i18n/index.ts';
import { readFromViewer, type ToViewer } from '../viewer/protocol.ts';
import { h } from './dom.ts';
import { kindFromName } from './formats.ts';
import { screenReaderOn } from './screenReader.ts';
import { currentScheme, pagesDark } from './theme.ts';
import { savedViewMode } from './viewMode.ts';
import { showToast } from './toast.ts';

/** The viewer page, waiting for a file by message. */
export const VIEWER_FRAME = '/view?frame';

export interface ViewerFrame {
  frame: HTMLIFrameElement;
  /** Stops listening to the frame (the dialog closed). */
  dispose(): void;
}

/**
 * A frame showing `name`'s `bytes` (read when the frame is ready), with `className`. `opened` runs once it shows them, `failed` with the
 * reason if it can't, and `escape` when Escape is pressed in it (with its find bar closed).
 */
export function viewerFrame(
  className: string,
  name: string,
  bytes: Promise<ArrayBuffer>,
  on: { opened(): void; failed(message: string): void; escape(): void },
): ViewerFrame {
  const frame = h('iframe', { class: className, attrs: { src: VIEWER_FRAME, title: name } });
  const fromViewer = (event: MessageEvent): void => {
    if (event.source !== frame.contentWindow) return;
    const message = readFromViewer(event.data);
    if (!message) return;
    switch (message.type) {
      case 'golemdocs:ready':
        bytes.then(
          (file) => {
            const open: ToViewer = {
              type: 'golemdocs:open',
              bytes: file,
              name,
              fontBase: '/fonts/',
              dark: pagesDark(),
              locale: getLocale(),
              screenReader: screenReaderOn(),
              contrast: currentScheme() === 'contrast',
              statusBar: true,
              view: savedViewMode(kindFromName(name)),
            };
            frame.contentWindow?.postMessage(open, location.origin, [file]);
          },
          (error: unknown) => on.failed((error as Error).message),
        );
        break;
      case 'golemdocs:opened':
        on.opened();
        break;
      case 'golemdocs:error':
        on.failed(message.message);
        break;
      case 'golemdocs:link':
        void openExternal(message.url).catch((e: Error) => showToast(e.message));
        break;
      case 'golemdocs:key':
        if (message.key === 'Escape') on.escape();
        break;
    }
  };
  window.addEventListener('message', fromViewer);
  return { frame, dispose: () => window.removeEventListener('message', fromViewer) };
}
