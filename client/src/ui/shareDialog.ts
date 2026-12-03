// Sharing, in one dialog: for a cloud document, the people it is shared with: the owner adds them by
// the email they signed in with, as editors (who can change the document) or viewers (who can only
// look: they open it in the read-only viewer, docs/architecture/viewer.md), and removes them; and its public link, which anyone may
// open in that viewer without signing in, or embed in another website.

import { addFolderShare, addShare, folderPublicLink, folderViewUrl, listFolderShares, listShares, publicLink, publicLinkUrl, removeFolderShare, removeShare, type Share, type ShareRole } from '../cloud.ts';
import { t } from '../i18n/index.ts';
import { avatar } from './avatar.ts';
import { writeClipboardText } from './clipboard.ts';
import { announce } from './announce.ts';
import { CLOSE_ICON, h, iconButton, segmented } from './dom.ts';
import { dialogTitleBar } from './popup.ts';

/** Can edit | Can view: the shared segmented control, set to `value`, with `pick` told of a change. */
function roleChoice(value: ShareRole, pick: (role: ShareRole) => void, label = t('dialogs.share.access')): { el: HTMLElement; set(role: ShareRole): void } {
  const choice = segmented<ShareRole>(
    label,
    [
      { value: 'editor', text: t('dialogs.share.canEdit') },
      { value: 'viewer', text: t('dialogs.share.canView') },
    ],
    (role) => {
      choice.set(role);
      pick(role);
    },
  );
  choice.set(value);
  return choice;
}

export interface ShareTarget {
  name: string;
  /** The cloud document to share with people by email, or why that can't be done. */
  people: { id: string } | { unavailable: string; action?: { label: string; run(): void } };
  /** The files the document's live blocks show (docs/live-blocks.md §6): visitors to its public link see their last results. */
  liveSources?: Promise<string[]>;
  /** An HTML page: the documents it showed parts of when its results were last kept, which everyone it is shared with sees (docs/html-pages.md §5). */
  pageReads?: Promise<string[]>;
  /** What is shared: a document (the default) or a folder, with everything in it (docs/folder-sharing.md). */
  api?: ShareApi;
}

/** How the dialog reads and changes who something is shared with and its public link. */
export interface ShareApi {
  list(id: string): Promise<Share[]>;
  add(id: string, email: string, role: ShareRole): Promise<unknown>;
  remove(id: string, userId: string): Promise<void>;
  link(id: string, change?: 'make' | 'reset' | 'off'): Promise<string | null>;
  linkUrl(token: string, embed?: boolean): string;
  /** Whether its public link can be embedded in another site. */
  embeds: boolean;
  /** What sharing with people gives them, and what the public link does. */
  note(): string;
  publicNote(): string;
}

const documentApi = (): ShareApi => ({
  list: listShares,
  add: addShare,
  remove: removeShare,
  link: publicLink,
  linkUrl: publicLinkUrl,
  embeds: true,
  note: () => t('dialogs.share.note'),
  publicNote: () => t('dialogs.share.publicNote'),
});

const folderApi = (): ShareApi => ({
  list: listFolderShares,
  add: addFolderShare,
  remove: removeFolderShare,
  link: folderPublicLink,
  linkUrl: (token) => folderViewUrl(token, true),
  embeds: false,
  note: () => t('dialogs.share.folderNote'),
  publicNote: () => t('dialogs.share.folderPublicNote'),
});

const section = (heading: string, ...content: (HTMLElement | null)[]): HTMLElement =>
  // Named by its heading, so each section's status line can be told apart (People, Public link).
  h('section', { class: 'wm-share-section', attrs: { 'aria-label': heading } }, h('h3', { text: heading }), ...content);

/** A section's status line, under what it reports on: it takes no room while it has nothing to say. */
function statusLine(): { el: HTMLElement; say(text: string, error?: boolean): void } {
  const el = h('div', { class: 'wm-find-message wm-share-status', attrs: { role: 'status' } });
  return {
    el,
    say(text, error = false) {
      el.textContent = text;
      el.classList.toggle('wm-share-error', error);
    },
  };
}

/** The embed code for a public link: a frame of the viewer, sized like a page column. */
export const embedCode = (url: string, title: string): string =>
  `<iframe src="${url.replace(/&/g, '&amp;')}" title="${title.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" width="800" height="600" style="border:0" allowfullscreen></iframe>`;

/** The public link: a switch, and while it is on, the address, Copy Link, Copy Embed Code and Regenerate Link. */
function publicSection(api: ShareApi, id: string, name: string, liveSources?: Promise<string[]>): HTMLElement {
  const publicLink = api.link;
  const publicLinkUrl = api.linkUrl;
  const toggle = h('input', { attrs: { type: 'checkbox' } });
  const address = h('input', { class: 'wm-input', attrs: { type: 'text', readonly: '', 'aria-label': t('dialogs.share.publicLinkLabel') } });
  address.addEventListener('focus', () => address.select());
  const copyLink = h('button', { class: 'wm-button', text: t('dialogs.share.copyLink'), attrs: { type: 'button' } });
  const copyEmbed = h('button', { class: 'wm-button', text: t('dialogs.share.copyEmbed'), attrs: { type: 'button' } });
  const reset = h('button', { class: 'wm-button', text: t('dialogs.share.resetLink'), attrs: { type: 'button', title: t('dialogs.share.resetNote') } });
  // One row: the address, then every button for it (the dialog is sized to fit them, see .wm-share-embeds in ui.css).
  const linkRow = h('div', { class: 'wm-share-link' }, address, copyLink, ...(api.embeds ? [copyEmbed] : []), reset);
  const { el: message, say } = statusLine();

  let token: string | null = null;
  const show = (next: string | null) => {
    token = next;
    toggle.checked = !!token;
    linkRow.hidden = !token;
    address.value = token ? publicLinkUrl(token) : '';
  };
  show(null);
  const controls = [toggle, copyLink, copyEmbed, reset];
  const change = (to: 'make' | 'reset' | 'off') => {
    for (const c of controls) c.disabled = true;
    publicLink(id, to).then(
      (next) => {
        show(next);
        say('');
      },
      (error: Error) => {
        show(token); // it didn't change
        say(error.message, true);
      },
    ).finally(() => {
      for (const c of controls) c.disabled = false;
    });
  };
  toggle.addEventListener('change', () => change(toggle.checked ? 'make' : 'off'));
  reset.addEventListener('click', () => change('reset'));
  const copy = (text: string) => writeClipboardText(text).then(() => say(t('dialogs.share.copied')), (error: Error) => say(error.message, true));
  copyLink.addEventListener('click', () => token && void copy(publicLinkUrl(token)));
  copyEmbed.addEventListener('click', () => token && void copy(embedCode(publicLinkUrl(token, true), t('dialogs.share.embedTitle', { name }))));
  publicLink(id).then(show, (error: Error) => say(error.message, true));

  const note = h('p', { class: 'wm-hint', text: api.publicNote() });
  // Live blocks are kept up to date by an app, not by the link: a visitor sees what they showed at the last update.
  const live = h('p', { class: 'wm-hint' });
  live.hidden = true;
  void liveSources?.then((sources) => {
    const names = [...new Set(sources)];
    if (!names.length) return;
    live.textContent = t('dialogs.share.liveNote', { sources: names.join(', ') });
    live.hidden = false;
  });
  return section(t('dialogs.share.publicHeading'), h('label', { class: 'wm-find-case' }, toggle, t('dialogs.share.publicToggle')), note, live, linkRow, message);
}

/** A modal for sharing the open document with people. */
export function showShareDialog(target: ShareTarget): void {
  const api = target.api ?? documentApi();
  const listShares = api.list;
  const addShare = api.add;
  const removeShare = api.remove;
  const dialog = h('dialog', { class: `wm-dialog wm-share${api.embeds ? ' wm-share-embeds' : ''}`, attrs: { 'aria-label': t('dialogs.share.label', { name: target.name }) } });

  const personId = 'id' in target.people ? target.people.id : '';
  const people = h('div', { class: 'wm-share-people', attrs: { role: 'list' } });
  const { el: message, say } = statusLine();

  const email = h('input', { class: 'wm-input', attrs: { type: 'email', placeholder: t('dialogs.share.emailPlaceholder'), 'aria-label': t('dialogs.share.emailLabel'), autocomplete: 'off' } });
  let role: ShareRole = 'editor';
  const roleFor = roleChoice(role, (next) => (role = next));
  const add = h('button', { class: 'wm-button', text: t('dialogs.share.share'), attrs: { type: 'submit' } });
  const form = h('form', { class: 'wm-share-form' }, email, h('div', { class: 'wm-share-access' }, roleFor.el, add));

  const row = (share: Share): HTMLElement => {
    // The name above the address, each cut short on its own if it has to be; the tooltip has both whole.
    const lines = [share.name, share.email].filter((line): line is string => !!line);
    const label = h('div', { class: 'wm-share-person', title: lines.join('\n') }, ...(lines.length ? lines : [t('dialogs.share.unknown')]).map((text) => h('span', { text })));
    // Each person's controls say whose they are: a list of "Access" and "Remove" alone can't be told apart.
    const who = share.name ?? share.email ?? t('dialogs.share.unknown');
    const access = roleChoice(
      share.role,
      (next) => {
        if (!share.email) return access.set(share.role);
        addShare(personId, share.email, next).then(
          () => {
            share.role = next;
            say('');
          },
          (error: Error) => {
            // It didn't change: show the access they still have.
            access.set(share.role);
            say(error.message, true);
          },
        );
      },
      t('a11y.share.access', { name: who }),
    );
    const remove = iconButton('wm-dialog-close', CLOSE_ICON, t('dialogs.share.remove'));
    remove.setAttribute('aria-label', t('a11y.share.remove', { name: who }));
    remove.addEventListener('click', () => {
      remove.disabled = true;
      removeShare(personId, share.userId).then(
        () =>
          void refresh().then(() => {
            // The row with the focus is gone: the keyboard goes back to the address box, and the removal is said.
            announce(t('a11y.share.removed', { name: who }));
            email.focus();
          }),
        (error: Error) => {
          remove.disabled = false;
          say(error.message, true);
        },
      );
    });
    return h('div', { class: 'wm-share-row', attrs: { role: 'listitem' } }, avatar(share.picture, share.name ?? share.email, 24), label, h('div', { class: 'wm-share-access' }, access.el, remove));
  };

  async function refresh(): Promise<void> {
    try {
      const shares = await listShares(personId);
      people.replaceChildren(...(shares.length ? shares.map(row) : [h('p', { class: 'wm-hint', text: t('dialogs.share.nobody') })]));
    } catch (error) {
      say((error as Error).message, true);
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const address = email.value.trim();
    if (!address) return;
    add.disabled = true;
    addShare(personId, address, role).then(
      () => {
        email.value = '';
        say('');
        return refresh();
      },
      (error: Error) => say(error.message, true),
    ).finally(() => (add.disabled = false));
  });

  const done = h('button', { class: 'wm-button', text: t('dialogs.share.done'), attrs: { type: 'button' } });
  done.addEventListener('click', () => dialog.close());

  const peopleSection =
    'id' in target.people
      ? section(t('dialogs.share.peopleHeading'), form, message, h('p', { class: 'wm-hint', text: api.note() }), people)
      : section(t('dialogs.share.peopleHeading'), h('p', { text: target.people.unavailable }), unavailableAction(target.people.action, () => dialog.close()));
  // A page shows parts of other documents, as it last showed them: whoever it is shared with sees those parts.
  const pageNote = h('p', { class: 'wm-hint' });
  pageNote.hidden = true;
  void target.pageReads?.then((names) => {
    if (!names.length) return;
    pageNote.textContent = t('pages.share.reads', { names: names.join(', ') });
    pageNote.hidden = false;
  });
  const body = h('div', { class: 'wm-dialog-body' }, pageNote, peopleSection, 'id' in target.people ? publicSection(api, target.people.id, target.name, target.liveSources) : null);
  dialog.append(dialogTitleBar(t('dialogs.share.title', { name: target.name }), () => dialog.close()), body, h('div', { class: 'wm-dialog-buttons' }, done));
  // Keys stay in the dialog: the document's handlers listen on the window.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  if ('id' in target.people) {
    void refresh();
    // Start in the address, except where that would bring up an on-screen keyboard over the dialog.
    if (!matchMedia('(pointer: coarse)').matches) email.focus();
  } else {
    (dialog.querySelector<HTMLButtonElement>('.wm-share-unavailable') ?? done).focus();
  }
}

/** What to do about sharing being unavailable (Sign in, when signed out): a button that closes the dialog and does it. */
function unavailableAction(action: { label: string; run(): void } | undefined, close: () => void): HTMLElement | null {
  if (!action) return null;
  const button = h('button', { class: 'wm-button wm-share-unavailable', text: action.label, attrs: { type: 'button' } });
  button.addEventListener('click', () => {
    close();
    action.run();
  });
  return h('div', {}, button);
}

/** The sharing dialog for one of the user's own folders: people (to view or edit everything in it) and its public link (to read it). */
export function showFolderShareDialog(folder: { id: string; name: string }): void {
  showShareDialog({ name: folder.name, people: { id: folder.id }, api: folderApi() });
}
