// The line from the open comment's card to its text: from the end of the first line of the commented text, along under that line
// to the page's edge, then across to the card, as Word draws it. Shown while a thread is open in the Comments pane and both its
// card and its text are in view, so the card can be told apart from its neighbours even when they have pushed it away from its
// line. Drawn in one SVG over the window, which takes no pointer events.

import './comments.css';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How far below a card's top the line meets it (level with its first line of text), and how far from it the line turns. */
const CARD_Y = 14;
const TURN = 12;

/**
 * The line's corners, in window coordinates, from the first line of the commented text (`text`) on a page whose sides are at
 * `page.left` and `page.right` to a card (`card`) beside the document: null when the card is not to one side of the text.
 */
export function connectorPoints(text: Box, page: { left: number; right: number }, card: Box): [number, number][] | null {
  const y = text.bottom;
  const cardY = Math.min(card.top + CARD_Y, card.bottom);
  if (card.left >= text.right) {
    const turn = Math.max(page.right, card.left - TURN);
    return [
      [text.right, y],
      [turn, y],
      [turn, cardY],
      [card.left, cardY],
    ];
  }
  if (card.right <= text.left) {
    const turn = Math.min(page.left, card.right + TURN);
    return [
      [text.left, y],
      [turn, y],
      [turn, cardY],
      [card.right, cardY],
    ];
  }
  return null;
}

const SVG = 'http://www.w3.org/2000/svg';

export class CommentConnector {
  readonly el = document.createElementNS(SVG, 'svg');
  private readonly line = document.createElementNS(SVG, 'polyline');
  private shown = '';

  constructor() {
    this.el.classList.add('wm-comment-connector');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.append(this.line);
    this.el.style.display = 'none';
    document.body.append(this.el);
  }

  /** Draws the line through these corners (window coordinates), or hides it (null). */
  draw(points: [number, number][] | null): void {
    const key = points ? points.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ') : '';
    if (key === this.shown) return;
    this.shown = key;
    this.el.style.display = key ? '' : 'none';
    if (key) this.line.setAttribute('points', key);
  }
}
