// Help › What's New: CHANGELOG.md (repository root, English only) in a dialog over the document, so reading it never moves you off
// what you had open. Only ever import()ed: the changelog grows with every release, so it and this module are one chunk of their own.

import changelog from '../../../CHANGELOG.md?raw';
import { renderMarkdown } from '../chat/markdown.ts';
import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { showDialog } from './popup.ts';

/** The changelog without its top `# What's New in Golem Docs` line: the dialog's title says it. */
export const changelogBody = (md: string): string => md.replace(/^\s*# [^\n]*\n/, '');

let showing = false;

/** Shows What's New; `onClose` runs once it is closed (the editor gets the keyboard back). */
export function showWhatsNew(onClose?: () => void): void {
  if (showing) return;
  showing = true;
  const text = h('div', { class: 'wm-whats-new-text', attrs: { tabindex: '0', role: 'document', 'aria-label': t('app.changelogName') } });
  renderMarkdown(text, changelogBody(changelog), { copy: t('chat.copy'), copied: t('chat.copied') }, (s) => void navigator.clipboard?.writeText(s));
  // Links in it go to web pages, in a new tab (renderMarkdown allows only http, https and mailto).
  showDialog(
    t('app.changelogName'),
    text,
    () => {
      showing = false;
      onClose?.();
    },
    { className: 'wm-whats-new' },
  );
  // The text has the keyboard, so the arrow keys and Page Down scroll it; Tab reaches OK, and Escape closes.
  text.focus();
}
