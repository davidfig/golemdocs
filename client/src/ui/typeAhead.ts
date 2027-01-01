// Typing while a new document is on its way. File › New waits a moment before the document opens (for the folder it goes in, for an
// editor fetched the first time), and until then the old one still has the keyboard. What is typed in that time is meant for the new
// document, so it is held here, and typed into it once it is open.

import type { Making } from '../session/documentSession.ts';
import { isDocumentField, isEditorInput } from './textInput.ts';

/** Something held: how to type it again, into whatever has the keyboard then. */
export type Held =
  | { kind: 'key'; init: KeyboardEventInit }
  | { kind: 'input'; inputType: string; data: string }
  | { kind: 'paste'; text: string; html: string };

/** Keys that are only half of something (a modifier, a dead key, a key an input method takes): never held, and never the old document's. */
const HALF_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn', 'Dead', 'Process', 'Unidentified']);

/** Whether a key press types its character, which then comes as an input event (so that is what is held). */
export function typesText(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>, altGraph: boolean): boolean {
  if ([...e.key].length !== 1) return false;
  // Option on a Mac and AltGr on Windows (Ctrl and Alt together) type characters too.
  return altGraph || (!e.ctrlKey && !e.metaKey);
}

/**
 * What was held as plain text, for a document that has text of its own: words, new lines and tabs, less what Backspace took back. Other
 * keys are left out, as they were pressed with nothing to see (Select All and then typing would replace the document).
 */
export function heldText(held: readonly Held[]): string {
  let text = '';
  const back = (word: boolean): void => void (text = word ? text.replace(/\S*\s*$/, '') : [...text].slice(0, -1).join(''));
  for (const one of held) {
    if (one.kind === 'paste') text += one.text.replace(/\r\n?/g, '\n');
    else if (one.kind === 'input') {
      if (one.inputType === 'insertParagraph' || one.inputType === 'insertLineBreak') text += '\n';
      else if (one.inputType.startsWith('insert')) text += one.data;
      else if (one.inputType.startsWith('delete') && one.inputType.endsWith('Backward')) back(one.inputType === 'deleteWordBackward');
    } else if (one.init.key === 'Enter') text += '\n';
    else if (one.init.key === 'Tab' && !one.init.shiftKey) text += '\t';
    else if (one.init.key === 'Backspace') back(!!(one.init.ctrlKey || one.init.altKey || one.init.metaKey));
  }
  return text;
}

export class TypeAhead {
  private held: Held[] = [];
  /** The latest New still on its way; null when nothing is held. */
  private waiting: Pick<Making, 'asked' | 'pane'> | null = null;
  /** Told what is let go of, by what must not lose it (today's diary entry). */
  private lost: ((text: string) => void) | null = null;

  /** A dialog that has just opened, whose keys are still part of what was being typed (`settle`), and those typed there with nothing else held. */
  private over: { el: HTMLElement; held: Held[]; /** An Escape now is for the dialog. */ escaped: boolean; /** The person has turned to the dialog. */ meant: boolean } | null = null;

  /** When a key was last pressed or text last typed, wherever it went. */
  private typedAt = -Infinity;

  /** While what was held is being typed: those events are for the document. */
  private typing = false;

  /**
   * Whether the loading screen hides the document, which must not be typed into unseen: with nothing being made, what is typed then goes
   * nowhere. Set once the page has that screen.
   */
  covered: () => boolean = () => false;

  /** Keys that go somewhere else than the document: another part of the window, another document, a menu. */
  leaves: (e: KeyboardEvent) => boolean = () => false;

  /** Made before anything else listens for keys on the window, so nothing acts on a key that is held. */
  constructor(private readonly win: Window) {
    const listen = <K extends keyof WindowEventMap>(type: K, take: (e: WindowEventMap[K]) => void): void =>
      win.addEventListener(
        type,
        (e) => {
          const leaves = e instanceof KeyboardEvent && (HALF_KEYS.has(e.key) || this.leaves(e));
          if (!this.typing && !leaves) this.typedAt = performance.now();
          if (this.typing || !this.forDocument(e.target)) return;
          const over = this.over?.el.contains(e.target as Node) ? this.over : null;
          if (over && type === 'keydown') {
            const { key } = e as KeyboardEvent;
            // Where a first Escape may be the end of the typing, a second one means the dialog.
            if (key === 'Escape' && over.escaped) {
              over.meant = true;
              this.over = null;
              return;
            }
            if (key === 'Escape') over.escaped = true;
            // Tab is not part of what was typed either: there it goes from control to control.
            if (key === 'Escape' || key === 'Tab') {
              e.stopImmediatePropagation();
              e.preventDefault();
              return;
            }
          }
          // Those that go somewhere else than the document work while one is on its way, and are never kept for it.
          if (e instanceof KeyboardEvent && this.leaves(e)) return;
          if (!this.waiting && !this.over?.el.contains(e.target as Node)) {
            if (!this.covered()) return;
            e.stopImmediatePropagation();
            // A key's own default is left to it: the browser's shortcuts, and Tab to a control. What it would type or paste is not.
            if (type !== 'keydown') e.preventDefault();
            if (type === 'compositionend' && e.target instanceof HTMLTextAreaElement) e.target.value = '';
            return;
          }
          e.stopImmediatePropagation();
          take(e);
        },
        true,
      );
    listen('keydown', (e) => this.key(e));
    listen('beforeinput', (e) => {
      // An input method's text is held once it is finished.
      if (e.isComposing || e.inputType === 'insertCompositionText') return;
      e.preventDefault();
      this.keep({ kind: 'input', inputType: e.inputType, data: e.data ?? e.dataTransfer?.getData('text/plain') ?? '' });
    });
    listen('compositionstart', () => {});
    listen('compositionupdate', () => {});
    listen('compositionend', (e) => {
      if (e.data) this.keep({ kind: 'input', inputType: 'insertText', data: e.data });
      if (e.target instanceof HTMLTextAreaElement) e.target.value = '';
    });
    listen('paste', (e) => {
      e.preventDefault();
      this.keep({ kind: 'paste', text: e.clipboardData?.getData('text/plain') ?? '', html: e.clipboardData?.getData('text/html') ?? '' });
    });
    // There is nothing to copy or cut in a document not open yet, and the old one's selection is not what was meant.
    listen('copy', (e) => e.preventDefault());
    listen('cut', (e) => e.preventDefault());
  }

  /**
   * Holds what is typed from now on. The answer ends it: `into` true types it into the document that has the keyboard, false lets it
   * go (the new document never came, and the one still open is not the one it was meant for). When another New has begun since, it is
   * left to that one. `lost` is told the text of what is let go of before that, as something else is asked for or goes on.
   * What is held for another already is that one's: its own `lost` is told it. A New has none, so what it held goes on to the New after
   * it, or to `earlier` of whatever else takes its place.
   */
  hold(mine: Pick<Making, 'asked' | 'pane'>, lost?: (text: string) => void, earlier?: (text: string) => void): (into: boolean) => void {
    if (this.waiting && this.waiting !== mine) {
      if (this.lost) this.drop();
      else if (earlier) {
        const held = this.held.splice(0);
        if (held.length) earlier(heldText(held));
      }
    }
    this.waiting = mine;
    this.lost = lost ?? null;
    return (into) => {
      if (this.waiting !== mine) return;
      this.waiting = this.lost = null;
      const held = this.held.splice(0);
      if (!into) return;
      this.typing = true;
      try {
        for (const one of held) this.type(one);
      } finally {
        this.typing = false;
      }
    };
  }

  /** Ends holding for `mine`, and gives the text of what was held; '' when it holds no more. */
  take(mine: Pick<Making, 'asked' | 'pane'>): string {
    if (this.waiting !== mine) return '';
    this.waiting = this.lost = null;
    return heldText(this.held.splice(0));
  }

  /** Resolves once nothing has been typed for `ms`, wherever: a dialog that opens then isn't answered by the typing it interrupts. */
  async paused(ms = 700): Promise<void> {
    for (let left; (left = this.typedAt + ms - performance.now()) > 0; ) await new Promise((resolve) => setTimeout(resolve, left));
  }

  /**
   * Keeps what is typed into a dialog that has just opened, until nothing has been for `ms` (or it is pressed with the pointer, or Escape
   * is pressed twice): it is the end of what was being typed. It is held with the rest while something holds; otherwise it is the `text`
   * answered. `twice`: a first Escape may still be the typing's, and does nothing. `meant`: the dialog is the person's to close from then on, or was closed by them.
   */
  async settle(el: HTMLElement, ms = 400, twice = false): Promise<{ text: string; meant: boolean }> {
    const over: NonNullable<typeof this.over> = (this.over = { el, held: [], escaped: !twice, meant: false });
    const until = performance.now() + ms;
    const pressed = (): void => void (over.meant = true);
    el.addEventListener('pointerdown', pressed, { once: true, capture: true });
    while (el.isConnected && !over.meant && performance.now() < Math.max(until, this.typedAt + ms)) await new Promise((resolve) => setTimeout(resolve, 20));
    el.removeEventListener('pointerdown', pressed, { capture: true });
    if (this.over === over) this.over = null;
    return { text: heldText(over.held), meant: over.meant || el.isConnected };
  }

  private keep(one: Held): void {
    (this.waiting || !this.over ? this.held : this.over.held).push(one);
  }

  /** Whether anything typed is being held for `mine`. */
  holds(mine: Pick<Making, 'asked' | 'pane'>): boolean {
    return this.waiting === mine && this.held.length > 0;
  }

  /** Whether anything typed is being held. */
  get any(): boolean {
    return this.held.length > 0;
  }

  /** A document begins to open. Another than the one being made, once that was asked for, has taken its place: the keys are its own. */
  opening(making: Pick<Making, 'asked' | 'pane'> | undefined, pane: string): void {
    if (this.waiting?.asked && this.waiting.pane === pane && this.waiting !== making) this.drop();
  }

  /** Something else is asked for in the pane: a New there is not waited for any more. */
  dropFor(pane: string): void {
    if (this.waiting?.pane === pane) this.drop();
  }

  /** The keyboard goes to the pane: a New in another is not what is typed for any more. */
  dropUnless(pane: string): void {
    if (this.waiting && this.waiting.pane !== pane) this.drop();
  }

  /** Lets go of what is held, and holds no more: the document it was for could not be opened. */
  private drop(): void {
    const { held, lost } = this;
    this.waiting = this.lost = null;
    this.held = [];
    if (held.length) lost?.(heldText(held));
  }

  /** Whether the keyboard is on the document (or on nothing): a dialog, a search box or a list keeps its own keys. */
  private forDocument(target: EventTarget | null): boolean {
    const { document } = this.win;
    return target === document.body || target === document.documentElement || isDocumentField(target) || !!this.over?.el.contains(target as Node);
  }

  private key(e: KeyboardEvent): void {
    if (e.isComposing || HALF_KEYS.has(e.key)) return;
    if (typesText(e, e.getModifierState('AltGraph'))) {
      // In a field its text comes next, as an input event. With the keyboard on nothing (no document open) none does.
      if (isDocumentField(e.target)) return;
      e.preventDefault();
      this.keep({ kind: 'input', inputType: 'insertText', data: e.key });
      return;
    }
    // Copy, cut and paste come as events of their own, which only the browser can make.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) return;
    e.preventDefault();
    const { key, code, location, ctrlKey, shiftKey, altKey, metaKey, repeat } = e;
    this.keep({ kind: 'key', init: { key, code, location, ctrlKey, shiftKey, altKey, metaKey, repeat } });
  }

  private type(held: Held): void {
    const { document } = this.win;
    const target = document.activeElement ?? document.body;
    const how = { bubbles: true, cancelable: true, composed: true };
    if (held.kind === 'paste') {
      const clipboardData = new DataTransfer();
      if (held.text) clipboardData.setData('text/plain', held.text);
      if (held.html) clipboardData.setData('text/html', held.html);
      target.dispatchEvent(new ClipboardEvent('paste', { ...how, clipboardData }));
    } else if (held.kind === 'key') {
      const taken = !target.dispatchEvent(new KeyboardEvent('keydown', { ...how, ...held.init }));
      // A cell being typed in is a field of the browser's own, which an event made here doesn't change.
      if (!taken && held.init.key === 'Backspace' && !isEditorInput(target)) document.execCommand('delete');
    } else if (isEditorInput(target)) target.dispatchEvent(new InputEvent('beforeinput', { ...how, inputType: held.inputType, data: held.data }));
    else if (held.data && held.inputType.startsWith('insert')) document.execCommand('insertText', false, held.data);
  }
}
