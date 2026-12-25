// Typing into a canvas editor: the hidden textarea every editor keeps focus in, and the keys that move, delete and break lines in it.
// One set of keys and one set of input handlers for the document editor and the plain text editor, each giving only what to do with
// the result, so a key or an input method works the same in both.

import type { MoveTarget } from '@golemdocs/editor';
import { IS_MAC } from './shortcuts.ts';
import { clipboardOf, type Clipboard } from './clipboard.ts';

/** What an editing key asks for. */
export type EditKey =
  | { kind: 'move'; to: MoveTarget | 'pageUp' | 'pageDown'; extend: boolean }
  | { kind: 'delete'; direction: 'backward' | 'forward'; unit: 'character' | 'word' | 'line' }
  | { kind: 'enter'; shift: boolean }
  | { kind: 'tab'; backward: boolean }
  | { kind: 'selectAll' }
  | { kind: 'undo' }
  | { kind: 'redo' };

/** Editing keys, as Word (Windows) and macOS text fields map them (the word key is Ctrl on Windows and Option on a Mac; Cmd goes to the line or the document on a Mac). */
export function editKey(e: KeyboardEvent, mac = IS_MAC): EditKey | null {
  const extend = e.shiftKey;
  const word = mac ? e.altKey : e.ctrlKey;
  const line = mac && e.metaKey;
  const move = (to: MoveTarget | 'pageUp' | 'pageDown'): EditKey => ({ kind: 'move', to, extend });
  switch (e.key) {
    case 'ArrowLeft':
      return move(line ? 'lineStart' : word ? 'wordLeft' : 'left');
    case 'ArrowRight':
      return move(line ? 'lineEnd' : word ? 'wordRight' : 'right');
    case 'ArrowUp':
      return move(line ? 'documentStart' : 'up');
    case 'ArrowDown':
      return move(line ? 'documentEnd' : 'down');
    case 'PageUp':
      return move('pageUp');
    case 'PageDown':
      return move('pageDown');
    case 'Home':
      return move(e.ctrlKey || e.metaKey ? 'documentStart' : 'lineStart');
    case 'End':
      return move(e.ctrlKey || e.metaKey ? 'documentEnd' : 'lineEnd');
    case 'Backspace':
      return { kind: 'delete', direction: 'backward', unit: line ? 'line' : word ? 'word' : 'character' };
    case 'Delete':
      return { kind: 'delete', direction: 'forward', unit: word ? 'word' : 'character' };
    case 'Enter':
      return { kind: 'enter', shift: e.shiftKey };
    case 'Tab':
      return { kind: 'tab', backward: e.shiftKey };
  }
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'a') return { kind: 'selectAll' };
  if (mod && e.key.toLowerCase() === 'z') return { kind: e.shiftKey ? 'redo' : 'undo' };
  if (e.ctrlKey && !mac && e.key.toLowerCase() === 'y') return { kind: 'redo' };
  return null;
}

/** The key an input event of the browser stands for (the keyboards of phones send these instead of key presses). */
function keyOfInput(type: string): EditKey | null {
  switch (type) {
    case 'deleteContentBackward':
      return { kind: 'delete', direction: 'backward', unit: 'character' };
    case 'deleteContentForward':
      return { kind: 'delete', direction: 'forward', unit: 'character' };
    case 'deleteWordBackward':
      return { kind: 'delete', direction: 'backward', unit: 'word' };
    case 'deleteWordForward':
      return { kind: 'delete', direction: 'forward', unit: 'word' };
    case 'deleteSoftLineBackward':
    case 'deleteHardLineBackward':
      return { kind: 'delete', direction: 'backward', unit: 'line' };
    case 'insertParagraph':
      return { kind: 'enter', shift: false };
    case 'insertLineBreak':
      return { kind: 'enter', shift: true };
    case 'historyUndo':
      return { kind: 'undo' };
    case 'historyRedo':
      return { kind: 'redo' };
  }
  return null;
}

/**
 * What a composition did to a textarea that held text (`was`, the caret at `caret`) and holds `now`: how many characters it took
 * from before and after the caret, and the text it put in their place. Null when it can't be told (nothing changed).
 */
export function compositionEdit(was: string, caret: number, now: string): { back: number; forward: number; text: string } | null {
  if (now === was) return null;
  let start = 0;
  while (start < was.length && start < now.length && was[start] === now[start]) start++;
  let end = 0;
  while (end < was.length - start && end < now.length - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  const removedTo = was.length - end;
  return { back: Math.max(0, caret - start), forward: Math.max(0, removedTo - Math.max(caret, start)), text: now.slice(start, now.length - end) };
}

export interface TextInputHandlers {
  /** Text typed, dictated, dropped, or committed by an input method. */
  insert(text: string): void;
  /** An editing key that reached the browser as an input event (a phone's keyboard). */
  key(key: EditKey): void;
  /** An input method is composing: its text so far (null: it finished, and its text arrives through `insert`). */
  compose?(preview: string | null): void;
  /** The text a copy puts on the clipboard (null: nothing is selected, or it cannot be copied). */
  copy(): string | null;
  /** The formatted form of what `copy()` returns, if it has one (put on the clipboard beside the text). */
  copyHtml?(): string | undefined;
  /** After a cut put `copy()`'s text on the clipboard: the selection is deleted. */
  cut(): void;
  /** Something other than text is selected (a picture): it is put on the clipboard (and, for a cut, taken out) by the editor itself; whether it was. */
  copyOther?(cut: boolean): boolean;
  paste(clip: Clipboard): void;
}

/**
 * Gives an editor's textarea the keyboard. A modal dialog that closes hands the focus back to it without moving the document's
 * selection in (Chrome), and then key presses arrive but typed text goes nowhere; focusing it again does nothing, as it already has
 * the focus, so its own selection is set again instead, which brings the document's selection back to it.
 */
export function focusTextInput(input: HTMLTextAreaElement): void {
  if (document.activeElement === input) input.setSelectionRange(input.selectionStart, input.selectionEnd, input.selectionDirection);
  else input.focus({ preventScroll: true });
}

/** The textareas wired by `attachTextInput`: a key or text that comes to one is for the open document. */
const editorInputs = new WeakSet<object>();
export const isEditorInput = (target: unknown): boolean => typeof target === 'object' && target !== null && editorInputs.has(target);

/** Fields of the browser's own that are part of the document all the same (a cell being typed in). */
const documentFields = new WeakSet<object>();
export const documentField = (field: HTMLElement): void => void documentFields.add(field);
/** Whether what is typed in `target` goes into the open document. */
export const isDocumentField = (target: unknown): boolean => isEditorInput(target) || (typeof target === 'object' && target !== null && documentFields.has(target));

/** Wires the textarea an editor keeps focus in: typed text, input methods, copy, cut and paste. Key presses are the editor's (see `editKey`). */
export function attachTextInput(input: HTMLTextAreaElement, h: TextInputHandlers): void {
  editorInputs.add(input);
  // Typed text arrives as input events (after keyboard layouts, dead keys and input methods have done their work), never as raw key presses.
  input.addEventListener('beforeinput', (e) => {
    if (e.isComposing || e.inputType === 'insertCompositionText') return;
    const key = keyOfInput(e.inputType);
    if (key) {
      e.preventDefault();
      h.key(key);
    } else if (e.inputType.startsWith('insert')) {
      e.preventDefault();
      const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
      if (text) h.insert(text);
    }
  });
  // In Screen Reader Mode the textarea holds the text around the caret, and an input method may compose over some of it (Android's
  // Gboard takes the word before the caret back): what it replaced is deleted from the document before its text goes in.
  let before: { value: string; caret: number } | null = null;
  input.addEventListener('compositionstart', () => {
    before = input.value ? { value: input.value, caret: input.selectionEnd } : null;
    h.compose?.('');
  });
  input.addEventListener('compositionupdate', (e) => h.compose?.(e.data));
  input.addEventListener('compositionend', (e) => {
    h.compose?.(null);
    const edit = before ? compositionEdit(before.value, before.caret, input.value) : null;
    before = null;
    if (edit) {
      for (let i = 0; i < edit.back; i++) h.key({ kind: 'delete', direction: 'backward', unit: 'character' });
      for (let i = 0; i < edit.forward; i++) h.key({ kind: 'delete', direction: 'forward', unit: 'character' });
      if (edit.text) h.insert(edit.text);
    } else if (e.data) h.insert(e.data);
    input.value = '';
  });
  input.addEventListener('copy', (e) => {
    if (h.copyOther?.(false)) return e.preventDefault();
    const text = h.copy();
    if (text === null) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
    const html = h.copyHtml?.();
    if (html) e.clipboardData?.setData('text/html', html);
  });
  input.addEventListener('cut', (e) => {
    if (h.copyOther?.(true)) return e.preventDefault();
    const text = h.copy();
    if (text === null) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
    const html = h.copyHtml?.();
    if (html) e.clipboardData?.setData('text/html', html);
    h.cut();
  });
  input.addEventListener('paste', (e) => {
    e.preventDefault();
    h.paste(clipboardOf(e));
  });
}
