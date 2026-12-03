// A message that appears over the window for a few seconds: the status line lives in the debug overlay,
// which most people never see. An error (something went wrong) is red; information (a hint, something
// that isn't there yet, a change someone else made) is in the theme's own colours.

import { h } from './dom.ts';
import './toast.css';

const SHOWN_MS = 6000;

let el: HTMLDivElement | null = null;
let timer = 0;

/** What a toast says: something went wrong (red, read out at once), or something to know (neutral, read out politely). */
export type ToastKind = 'error' | 'info';

/** Shows `message` at the bottom of the window (replacing any showing); a click dismisses it. */
export function showToast(message: string, kind: ToastKind = 'error'): void {
  if (!el) {
    el = h('div', { class: 'wm-toast' });
    el.addEventListener('click', () => {
      if (el) el.hidden = true;
    });
    document.body.append(el);
  }
  el.classList.toggle('info', kind === 'info');
  el.setAttribute('role', kind === 'info' ? 'status' : 'alert');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (el) el.hidden = true;
  }, SHOWN_MS);
}
