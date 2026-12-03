// The one-line box a text is typed in over a picture or a drawing (the picture tools' Text and Speech Bubble, the vector editor's Text),
// built once so the two editors behave the same. It takes the keys at once, so what is typed straight after the click isn't lost; Enter,
// Escape and a press elsewhere all put the text in (as word processors and other editors do); `cancel` drops it unseen.

import { h } from './dom.ts';

export interface TextEntry {
  readonly input: HTMLInputElement;
  /** Puts the text in, as Enter does. */
  finish(): void;
  /** Takes the box away, putting nothing in. */
  cancel(): void;
  /** Gives the box the keys again (a press on the drawing may have taken them). */
  focus(): void;
}

export function textEntry(parent: HTMLElement, options: { className: string; label: string; value?: string; done: (text: string) => void }): TextEntry {
  const input = h('input', { class: options.className, attrs: { type: 'text', 'aria-label': options.label, autocomplete: 'off' } }) as HTMLInputElement;
  input.value = options.value ?? '';
  let settled = false;
  const settle = (keep: boolean): void => {
    if (settled) return;
    settled = true;
    const text = input.value;
    input.remove();
    if (keep) options.done(text);
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      settle(true);
    }
  });
  input.addEventListener('blur', () => settle(true));
  parent.append(input);
  const focus = (): void => {
    if (!settled && document.activeElement !== input) input.focus({ preventScroll: true });
  };
  focus();
  // And again once the press that opened it is over, in case its own handling moved the focus.
  setTimeout(focus, 0);
  return { input, finish: () => settle(true), cancel: () => settle(false), focus };
}
