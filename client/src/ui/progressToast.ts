// A card at the bottom right of the window for work that takes a while (importing a ZIP): what is
// being done, a progress bar and a Cancel button. It doesn't block anything; the work goes on
// behind it, and it is taken away when the work ends.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { estimateSeconds, formatDuration } from './timeLeft.ts';
import './progressToast.css';

/** How long a finished card stays, so it is seen at 100%. */
const FINISH_HOLD_MS = 600;

export interface Progress {
  /** Aborts when Cancel is pressed. */
  readonly signal: AbortSignal;
  /** Moves the bar to `done` of `total`, with `detail` (or "done of total") under the title. */
  update(done: number, total: number, detail?: string): void;
  /** Starts the clock the time left is worked out from: call it when the slow part begins, so a quick first part doesn't skew it. */
  startTimer(): void;
  /** Takes the card away. */
  close(): void;
  /** Fills the bar, then takes the card away after a moment, so a quick finish is seen as one. */
  finish(): void;
}

/** The bar on its own, for a dialog that shows progress inside itself: the same look and role as the card's. */
export function progressBar(label: string): { element: HTMLElement; set(fraction: number): void } {
  const bar = h('div', { class: 'wm-progress-bar' });
  const element = h('div', { class: 'wm-progress-track', attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': label } }, bar);
  return {
    element,
    set(fraction) {
      const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
      bar.style.width = `${percent}%`;
      element.setAttribute('aria-valuenow', String(percent));
    },
  };
}

/** Shows the card with `title` and returns what drives it. A second card stacks above the first. Work that can't be stopped half way passes `cancellable: false`, which leaves out the button. */
export function showProgress(title: string, cancellable = true): Progress {
  const abort = new AbortController();
  const detail = h('div', { class: 'wm-progress-detail' });
  const track = progressBar(title);
  const cancel = h('button', { class: 'wm-progress-cancel', text: t('menus.dialog.cancel'), attrs: { type: 'button' } });
  const card = h(
    'div',
    { class: 'wm-progress', attrs: { role: 'status', 'aria-live': 'polite' } },
    h('div', { class: 'wm-progress-title', text: title }),
    detail,
    track.element,
    ...(cancellable ? [cancel] : []),
  );
  cancel.addEventListener('click', () => {
    abort.abort();
    cancel.disabled = true;
  });
  const stack = (document.querySelector('.wm-progress-stack') as HTMLElement | null) ?? document.body.appendChild(h('div', { class: 'wm-progress-stack' }));
  stack.append(card);
  let furthest = 0;
  let lastTotal = 0;
  let timer: { at: number; fraction: number } | null = null;
  const update = (done: number, total: number, text?: string): void => {
    // Never moves back: the bar only goes forward, whatever order the steps report in.
    const fraction = Math.max(furthest, total > 0 ? Math.min(1, done / total) : 0);
    furthest = fraction;
    track.set(fraction);
    lastTotal = total || lastTotal;
    const base = text ?? t('app.importProgress', { done, total });
    const seconds = timer ? estimateSeconds(fraction, timer.fraction, performance.now() - timer.at) : null;
    detail.textContent = seconds === null || !base ? base : `${base} · ${t('app.timeLeft', { time: formatDuration(seconds) })}`;
  };
  update(0, 0, '');
  const close = (): void => {
    card.remove();
    if (!stack.firstChild) stack.remove();
  };
  return {
    signal: abort.signal,
    update,
    startTimer: () => {
      timer = { at: performance.now(), fraction: furthest };
    },
    close,
    finish: () => {
      update(1, 1, t('app.importProgress', { done: lastTotal, total: lastTotal }));
      setTimeout(close, FINISH_HOLD_MS);
    },
  };
}

/**
 * The card, but only once the work has taken `after` ms, so that quick work doesn't flash it. Its signal is there from the start.
 * `update` with no total only changes the words.
 */
export function showProgressLate(title: string, after = 500): Pick<Progress, 'signal' | 'update' | 'close'> {
  const abort = new AbortController();
  let card: Progress | null = null;
  let last: Parameters<Progress['update']> = [0, 0, ''];
  const timer = setTimeout(() => {
    card = showProgress(title);
    card.signal.addEventListener('abort', () => abort.abort(), { once: true });
    card.update(...last);
  }, after);
  return {
    signal: abort.signal,
    update: (...step) => {
      last = step;
      card?.update(...step);
    },
    close: () => {
      clearTimeout(timer);
      card?.close();
    },
  };
}
