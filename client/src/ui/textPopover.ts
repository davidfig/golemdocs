// A small form of one text field, drawn over the document next to what it is about, like the link form (linkPopover.ts):
// opened from a menu or a command, closed by OK, Cancel, Escape or a press elsewhere, with the focus in it. A picture's Alt
// Text (its description, which screen readers read in its place, kept in the file as Word's "descr") and a PDF's notes
// (Insert › Comment on a PDF) are written in it.

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { dialogTitleBar } from './popup.ts';

/** What the form says: its title, the field's label (shown, and the name a screen reader reads), and a hint under it. */
export interface TextPopoverLabels {
  title: string;
  field: string;
  label: string;
  hint?: string;
}

export class TextPopover {
  private readonly root: HTMLDivElement;
  private readonly title: HTMLElement;
  private readonly field: HTMLLabelElement;
  private readonly hint: HTMLDivElement;
  private readonly text: HTMLTextAreaElement;
  private done: ((text: string | undefined) => void) | null = null;

  constructor() {
    this.text = h('textarea', { class: 'wm-input wm-text-popover-field', attrs: { rows: '3', id: 'wm-text-popover-field', spellcheck: 'true' } });
    this.field = h('label', { attrs: { for: 'wm-text-popover-field' } });
    this.hint = h('div', { class: 'wm-hint' });
    const ok = h('button', { class: 'wm-button', text: t('link.ok'), attrs: { type: 'submit' } });
    const cancel = h('button', { class: 'wm-button', text: t('link.cancel'), attrs: { type: 'button' } });
    const form = h('form', { attrs: { method: 'dialog' } }, h('div', { class: 'wm-dialog-body wm-link-body' }, this.field, this.text, this.hint), h('div', { class: 'wm-dialog-buttons' }, ok, cancel));
    const bar = dialogTitleBar('', () => this.end(undefined));
    // Its heading names the form (aria-labelledby), so changing the heading's text renames it.
    this.title = bar.querySelector('span')!;
    this.root = h('div', { class: 'wm-dialog wm-over wm-text-popover', attrs: { role: 'dialog' } }, bar, form);
    this.root.hidden = true;
    // Keys stay in the form: the document's handlers listen on the window. Enter alone is OK; Shift+Enter starts a new line.
    this.root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.end(undefined);
      } else if (e.key === 'Enter' && !e.shiftKey && e.target === this.text) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.end(this.text.value.trim());
    });
    cancel.addEventListener('click', () => this.end(undefined));
    document.addEventListener('pointerdown', (e) => !this.root.hidden && !this.root.contains(e.target as Node) && this.end(undefined), true);
    document.body.append(this.root);
  }

  /** Opens the form below a window point with `text` in it. Resolves with the text as left ('' for none), or undefined if cancelled. */
  edit(labels: TextPopoverLabels, text: string, at: { clientX: number; clientY: number }): Promise<string | undefined> {
    this.end(undefined);
    return new Promise((resolve) => {
      this.done = resolve;
      this.title.textContent = labels.title;
      this.field.textContent = labels.field;
      this.text.setAttribute('aria-label', labels.label);
      this.hint.textContent = labels.hint ?? '';
      this.hint.hidden = !labels.hint;
      this.text.value = text;
      this.root.hidden = false;
      const box = this.root.getBoundingClientRect();
      this.root.style.left = `${Math.max(4, Math.min(at.clientX - 12, window.innerWidth - box.width - 4))}px`;
      const below = at.clientY + 14;
      this.root.style.top = `${below + box.height > window.innerHeight - 4 ? Math.max(4, at.clientY - box.height - 10) : below}px`;
      this.text.focus();
      this.text.select();
    });
  }

  private end(text: string | undefined): void {
    const done = this.done;
    this.done = null;
    this.root.hidden = true;
    done?.(text);
  }
}
