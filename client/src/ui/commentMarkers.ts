// Comment markers: while the Comments pane is closed, a small speech bubble in the page's right margin beside each line that
// has a comment, so comments are seen while reading and not only as a faint highlight. Pointing at one (or focusing it) shows
// its thread in a card over the document; clicking it opens the thread in the Comments pane. HTML over the canvas, like the
// pointer layer, placed again whenever the view moves.

import { t } from '../i18n/index.ts';
import { CSS_PX_PER_POINT, type Camera } from '../view/camera.ts';
import { type MarkerGroup, markerGroups } from '../layout/commentMarks.ts';
import { type CommentInfo, commentHeader, commentText } from './commentsPanel.ts';
import { h } from './dom.ts';
import { SEEN_AFTER_MS } from './commentUnread.ts';
import { ICONS } from './icons.ts';
import './comments.css';

export interface MarkerPage {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

export interface CommentMarkersHost {
  camera: Camera;
  /** The page with this id, if it is laid out. */
  page(id: number): MarkerPage | undefined;
  /** Whether markers are wanted now: the Comments pane is closed and the document shows its pages. */
  wanted(): boolean;
  /** Opens a thread (its first comment's id) in the Comments pane. */
  open(id: string): void;
  /** The pointer is on a thread's marker (its first comment's id), or left it (null): its text is drawn stronger meanwhile. */
  point(id: string | null): void;
  /** Follows a link in a comment's text (see CommentsHost.openLink). */
  openLink(href: string): void;
  /** Threads with comments not seen yet (their first comments' ids) whose hover card has stayed up long enough to have been read. */
  seen(threadIds: string[]): void;
}

/** The marker's size and the space between it and the page's edge, in CSS px. */
const SIZE = 22;
const GAP = 6;
/** How long the card stays after the pointer leaves the marker, so it can move onto the card. */
const HIDE_MS = 200;

export class CommentMarkers {
  readonly el = h('div', { class: 'wm-comment-markers' });
  private readonly card = h('div', { class: 'wm-comment wm-comment-hover', attrs: { role: 'tooltip', id: 'wm-comment-hover' } });
  private groups: MarkerGroup<CommentInfo>[] = [];
  private markers: HTMLButtonElement[] = [];
  private shown = '';
  /** The marker whose card is showing. */
  private hovered: HTMLButtonElement | null = null;
  private hideTimer = 0;
  private seenTimer = 0;

  constructor(
    parent: HTMLElement,
    private readonly host: CommentMarkersHost,
  ) {
    parent.append(this.el);
    this.card.hidden = true;
    this.card.addEventListener('pointerenter', () => window.clearTimeout(this.hideTimer));
    this.card.addEventListener('pointerleave', () => this.hideSoon());
    // A press on the card's text is for selecting it, not for the document underneath.
    this.card.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  /** Moves the markers to another document pane's view. */
  attach(parent: HTMLElement): void {
    if (this.el.parentElement !== parent) parent.append(this.el);
  }

  update(comments: readonly CommentInfo[]): void {
    const key = JSON.stringify(comments.map(({ id, author, date, text, parentId, resolved, page, y, unread }) => [id, author, date, text, parentId, resolved, page, y, unread]));
    if (key === this.shown) return;
    this.shown = key;
    this.groups = markerGroups(comments);
    const hoveredAt = this.hovered ? this.markers.indexOf(this.hovered) : -1;
    this.markers = this.groups.map((group) => this.marker(group));
    this.el.replaceChildren(...this.markers);
    // The card that was showing follows its marker (a reply came in while it was open), or goes with it.
    if (hoveredAt >= 0 && this.markers[hoveredAt]) this.show(this.markers[hoveredAt], this.groups[hoveredAt]);
    else this.hide();
    this.position();
  }

  private marker(group: MarkerGroup<CommentInfo>): HTMLButtonElement {
    const count = group.threads.reduce((n, th) => n + 1 + th.replies.length, 0);
    const unread = unreadOf(group).length;
    // New comments: a dot, and said in words ("2 comments, 1 new"), so it isn't shown by colour alone.
    const label = unread ? `${t('panels.comments.marker', { count })}, ${t('panels.comments.markerNew', { count: unread })}` : t('panels.comments.marker', { count });
    const button = h('button', { class: `wm-comment-marker${unread ? ' wm-comment-marker-unread' : ''}`, attrs: { type: 'button', tabindex: '-1', 'aria-label': label, 'aria-describedby': 'wm-comment-hover' } });
    button.innerHTML = ICONS.comment;
    if (count > 1) button.append(h('span', { class: 'wm-comment-marker-count', text: String(count), attrs: { 'aria-hidden': 'true' } }));
    button.addEventListener('pointerenter', () => this.show(button, group));
    button.addEventListener('pointerleave', () => this.hideSoon());
    button.addEventListener('focus', () => this.show(button, group));
    button.addEventListener('blur', () => this.hideSoon());
    // A press on the marker is not a press on the page under it (which would move the caret there first).
    button.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    button.addEventListener('click', () => {
      this.hide();
      this.host.open(group.threads[0].root.id);
    });
    button.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hide();
    });
    return button;
  }

  /** Shows a marker's threads in the card beside it. */
  private show(marker: HTMLButtonElement, group: MarkerGroup<CommentInfo>): void {
    window.clearTimeout(this.hideTimer);
    if (!this.host.wanted()) return;
    this.hovered = marker;
    this.host.point(group.threads[0].root.id);
    // Threads with new comments count as seen once their card has stayed up long enough to read.
    window.clearTimeout(this.seenTimer);
    const unread = unreadOf(group).map((c) => c.id);
    if (unread.length) {
      const threads = group.threads.filter((th) => [th.root, ...th.replies].some((c) => unread.includes(c.id))).map((th) => th.root.id);
      this.seenTimer = window.setTimeout(() => {
        if (this.hovered === marker && !this.card.hidden) this.host.seen(threads);
      }, SEEN_AFTER_MS);
    }
    // A link in the card is followed as in the Comments pane; the card goes away first.
    const follow = (href: string) => {
      this.hide();
      this.host.openLink(href);
    };
    const threads = group.threads.map(({ root, replies }) =>
      h('section', { class: 'wm-comment-hover-thread' }, ...[root, ...replies].map((c) => h('div', { class: 'wm-comment-entry' }, commentHeader(c), commentText(c.text, follow)))),
    );
    this.card.replaceChildren(...threads, h('p', { class: 'wm-comment-count', text: t('panels.comments.markerHint') }));
    if (!this.card.isConnected) document.body.append(this.card);
    this.card.hidden = false;
    this.placeCard();
  }

  /** Puts the card beside its marker: to its right when it fits, else to its left, kept in the window. */
  private placeCard(): void {
    const marker = this.hovered;
    if (!marker || this.card.hidden) return;
    const box = marker.getBoundingClientRect();
    const size = this.card.getBoundingClientRect();
    const right = box.right + GAP + size.width <= window.innerWidth - 4;
    const left = right ? box.right + GAP : Math.max(4, box.left - GAP - size.width);
    const top = Math.max(4, Math.min(box.top, window.innerHeight - size.height - 4));
    this.card.style.left = `${Math.round(left)}px`;
    this.card.style.top = `${Math.round(top)}px`;
  }

  private hideSoon(): void {
    window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      if (this.card.matches(':hover') || (this.hovered && this.hovered === document.activeElement)) return;
      this.hide();
    }, HIDE_MS);
  }

  hide(): void {
    window.clearTimeout(this.hideTimer);
    window.clearTimeout(this.seenTimer);
    if (this.hovered) this.host.point(null);
    this.hovered = null;
    this.card.hidden = true;
  }

  /** Puts each marker beside its line (the view moved), and hides them all while the Comments pane is open. */
  position(): void {
    const wanted = this.host.wanted() && this.groups.length > 0;
    this.el.hidden = !wanted;
    if (!wanted) {
      if (!this.card.hidden) this.hide();
      return;
    }
    const { camera } = this.host;
    const scale = camera.zoom * CSS_PX_PER_POINT;
    const width = this.el.clientWidth;
    let below = -Infinity;
    let lastPage = -1;
    this.groups.forEach((group, i) => {
      const marker = this.markers[i];
      const page = this.host.page(group.page);
      if (!page) {
        marker.style.display = 'none';
        return;
      }
      marker.style.display = '';
      // Outside the page's right edge where the desk shows beside it, else just inside it (a page as wide as the window).
      const edge = (page.x + page.width - camera.x) * scale;
      const x = edge + GAP + SIZE <= width ? edge + GAP : edge - GAP - SIZE;
      // Two lines of a page close together at a small zoom: the lower marker moves down so the two don't overlap. (Pages can sit
      // side by side, in Page Grid, so only markers on the same page push each other.)
      if (group.page !== lastPage) below = -Infinity;
      lastPage = group.page;
      const y = Math.max((page.y + group.y - camera.y) * scale, below);
      below = y + SIZE + 2;
      const transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      if (marker.style.transform !== transform) marker.style.transform = transform;
    });
    this.placeCard();
  }
}

/** The comments of a marker's threads not seen yet. */
function unreadOf(group: MarkerGroup<CommentInfo>): CommentInfo[] {
  return group.threads.flatMap((th) => [th.root, ...th.replies]).filter((c) => c.unread);
}
