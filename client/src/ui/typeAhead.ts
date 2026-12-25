// Typing while a new document is on its way. File › New waits a moment before the document opens (for the folder it goes in, for an
// editor fetched the first time), and until then the old one still has the keyboard. What is typed in that time is meant for the new
// document, so it is held here, and typed into it once it is open.

import type { Making } from '../session/documentSession.ts';
import { isDocumentField, isEditorInput } from './textInput.ts';

/** Something held: how to type it again, into whatever has the keyboard then. */
type Held =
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

export class TypeAhead {
  private held: Held[] = [];
  /** The latest New still on its way; null when nothing is held. */
  private waiting: Making | null = null;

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
          if (this.typing || !this.forDocument(e.target)) return;
          // Those that go somewhere else than the document work while one is on its way, and are never kept for it.
          if (e instanceof KeyboardEvent && this.leaves(e)) return;
          if (!this.waiting) {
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
      this.held.push({ kind: 'input', inputType: e.inputType, data: e.data ?? e.dataTransfer?.getData('text/plain') ?? '' });
    });
    listen('compositionstart', () => {});
    listen('compositionupdate', () => {});
    listen('compositionend', (e) => {
      if (e.data) this.held.push({ kind: 'input', inputType: 'insertText', data: e.data });
      if (e.target instanceof HTMLTextAreaElement) e.target.value = '';
    });
    listen('paste', (e) => {
      e.preventDefault();
      this.held.push({ kind: 'paste', text: e.clipboardData?.getData('text/plain') ?? '', html: e.clipboardData?.getData('text/html') ?? '' });
    });
    // There is nothing to copy or cut in a document not open yet, and the old one's selection is not what was meant.
    listen('copy', (e) => e.preventDefault());
    listen('cut', (e) => e.preventDefault());
  }

  /**
   * Holds what is typed from now on. The answer ends it: `into` true types it into the document that has the keyboard, false lets it
   * go (the new document never came, and the one still open is not the one it was meant for). When another New has begun since, it is
   * left to that one.
   */
  hold(mine: Making): (into: boolean) => void {
    this.waiting = mine;
    return (into) => {
      if (this.waiting !== mine) return;
      this.waiting = null;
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

  /** Whether anything typed is being held. */
  get any(): boolean {
    return this.held.length > 0;
  }

  /** A document begins to open. Another than the one being made, once that was asked for, has taken its place: the keys are its own. */
  opening(making: Making | undefined, pane: string): void {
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
    this.waiting = null;
    this.held = [];
  }

  /** Whether the keyboard is on the document (or on nothing): a dialog, a search box or a list keeps its own keys. */
  private forDocument(target: EventTarget | null): boolean {
    const { document } = this.win;
    return target === document.body || target === document.documentElement || isDocumentField(target);
  }

  private key(e: KeyboardEvent): void {
    if (e.isComposing || HALF_KEYS.has(e.key)) return;
    if (typesText(e, e.getModifierState('AltGraph'))) {
      // In a field its text comes next, as an input event. With the keyboard on nothing (no document open) none does.
      if (isDocumentField(e.target)) return;
      e.preventDefault();
      this.held.push({ kind: 'input', inputType: 'insertText', data: e.key });
      return;
    }
    // Copy, cut and paste come as events of their own, which only the browser can make.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) return;
    e.preventDefault();
    const { key, code, location, ctrlKey, shiftKey, altKey, metaKey, repeat } = e;
    this.held.push({ kind: 'key', init: { key, code, location, ctrlKey, shiftKey, altKey, metaKey, repeat } });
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
