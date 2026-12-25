// The document's name, centred in the menu bar between the menus and the controls at the right, followed by what describes
// the document (its format chip and save indicator, `meta`) and who else is editing it. Click the name to rename the document.
// A name too long for the room ends in "…"; with too little room the name is left out and the rest stays, centred.

import { t } from '../i18n/index.ts';
import { avatar } from './avatar.ts';
import { h } from './dom.ts';
import type { ChromeState } from './actions.ts';

/** The gap kept beside the title, and the least room worth showing it in. */
const GAP = 12;
const MIN_WIDTH = 72;
/** Room for the field's padding (3px a side) and border around the text, plus a pixel: the field and the measuring span round
 *  the text's width differently, and with none to spare a name that just fits is cut short with "…". The caret after the last
 *  letter sits in the right padding, so the field is the same width whether or not the name is being edited. */
const PADDING = 6 + 2 + 1;
/** While renaming, the field is never narrower than this, so it stays easy to see and click even with the name erased. */
const EDIT_MIN = 48;
/** The people editing together: each avatar's diameter, how far the next starts, and the gap after the title. */
const AVATAR = 18;
const STEP = 12;
const PEOPLE_GAP = 6;
/** The title is cut down to this much before the people beside it give up room. */
const TITLE_MIN = 96;

type People = ChromeState['people'];

export class DocumentTitle {
  readonly el: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly measure: HTMLSpanElement;
  private shown = '';
  private editing = false;
  private fits = true;
  private readonly presence: HTMLDivElement;
  private people: People = [];
  /** How many avatars the presence is built with (the rest are the "…"), and for whom; to rebuild only on a change. */
  private built = '';

  /**
   * @param menus the menu bar: the title sits to the right of its last visible child
   * @param controls the controls at the right: the title stops short of them
   * @param meta shown right after the name (the format and save indicator); kept when the name has no room
   * @param renamer what gives the document shown now a new name (the app cleans it, and `show` is called with what was kept): taken when the
   *   name starts being edited, as another document may be the one shown by the time it has been typed (a click in its pane ends the typing)
   */
  constructor(
    private readonly menus: HTMLElement,
    private readonly controls: HTMLElement,
    private readonly meta: HTMLElement,
    private readonly renamer: () => (name: string) => void,
    private readonly focusEditor: () => void,
  ) {
    this.input = h('input', { class: 'wm-doctitle-input', attrs: { type: 'text', spellcheck: 'false', autocomplete: 'off', maxlength: '120', 'aria-label': t('chrome.title.label') } });
    this.measure = h('span', { class: 'wm-doctitle-measure', attrs: { 'aria-hidden': 'true' } });
    this.presence = h('div', { class: 'wm-presence', attrs: { role: 'img' } });
    this.el = h('div', { class: 'wm-doctitle', attrs: { hidden: '' } }, this.input, meta, this.presence, this.measure);
    // Clicking the name selects all of it, so typing replaces it. Chrome keeps the selection a focus makes; WebKit (Safari, and the
    // desktop app's window) lets the mouse button's release put the caret at the click and drop it, so that release is cancelled
    // when it ends the click that gave the field focus.
    let focusedByPress = false;
    this.input.addEventListener('mousedown', () => {
      focusedByPress = document.activeElement !== this.input;
    });
    this.input.addEventListener('mouseup', (e) => {
      if (!focusedByPress) return;
      focusedByPress = false;
      e.preventDefault();
      this.input.select();
    });
    let was = '';
    let rename = (_name: string): void => {};
    this.input.addEventListener('focus', () => {
      this.editing = true;
      was = this.input.value;
      rename = this.renamer();
      this.input.select();
      this.place();
    });
    this.input.addEventListener('blur', () => {
      this.editing = false;
      const value = this.input.value;
      if (value.trim() && value !== was) rename(value);
      this.input.value = this.shown;
      this.place();
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.input.blur();
        this.focusEditor();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.input.value = was;
        this.input.blur();
        this.focusEditor();
      }
      e.stopPropagation();
    });
    this.input.addEventListener('input', () => this.place());
    // The room changes with the window, and with the menus' and controls' own widths.
    const observer = new ResizeObserver(() => this.place());
    observer.observe(menus);
    observer.observe(controls);
    observer.observe(meta);
  }

  /** Shows `name` (`editable`: whether a click may rename it). */
  show(name: string, editable: boolean): void {
    this.input.readOnly = !editable;
    this.el.classList.toggle('readonly', !editable);
    this.el.title = editable ? t('chrome.title.tip') : '';
    if (name !== this.shown) {
      this.shown = name;
      if (!this.editing) this.input.value = name;
    }
    this.place();
  }

  /** Shows who else is editing: their avatars beside the name, as many as fit, then "…". Nobody else: nothing. */
  setPeople(people: People): void {
    this.people = people;
    this.place();
  }

  /** Whether the title is showing: when not, renaming asks in a dialog instead. */
  get visible(): boolean {
    // Hidden with the row it sits in (the Mac window's top row, Tools › Options) as well as for want of room.
    return this.fits && !this.el.hidden && this.el.getClientRects().length > 0;
  }

  focus(): void {
    this.input.focus();
  }

  private place(): void {
    const parent = this.el.offsetParent ?? this.el.parentElement;
    if (!parent) return;
    const origin = parent.getBoundingClientRect().left;
    let left = 0;
    for (const child of Array.from(this.menus.children)) {
      const rect = child.getBoundingClientRect();
      if (rect.width > 0) left = Math.max(left, rect.right);
    }
    const right = this.controls.getBoundingClientRect().left;
    const room = right - left - 2 * GAP;
    // The format and save indicator come first: without room for them as well, the name gives way. (Shown to be measured.)
    this.el.hidden = false;
    const metaWidth = Math.ceil(this.meta.offsetWidth);
    // A name erased while renaming is still being typed: the field stays.
    const named = this.editing || this.input.value !== '';
    const nameRoom = room - metaWidth - PEOPLE_GAP;
    this.fits = named && nameRoom >= MIN_WIDTH;
    this.el.hidden = !named || room < metaWidth;
    this.input.hidden = !this.fits;
    if (this.el.hidden) return;
    if (!this.fits) {
      this.presence.hidden = true;
      this.el.style.width = `${metaWidth}px`;
      this.el.style.left = `${left + GAP + (room - metaWidth) / 2 - origin}px`;
      return;
    }
    this.measure.textContent = this.input.value;
    const textWidth = Math.ceil(this.measure.getBoundingClientRect().width) + PADDING;
    const titleWidth = Math.min(nameRoom, this.editing ? Math.max(EDIT_MIN, textWidth) : textWidth);
    const shown = this.showPeople(nameRoom - Math.min(titleWidth, TITLE_MIN) - PEOPLE_GAP);
    // How far the format chip tucks under the end of the name's field (ui.css, `.wm-doctitle-meta`'s negative margin), or the gap
    // between them where both are boxed (a contrast theme).
    const tuck = -(parseFloat(getComputedStyle(this.meta).marginLeft) || 0);
    const beside = metaWidth - tuck + (shown ? PEOPLE_GAP + shown : 0);
    let width = Math.min(room, titleWidth + beside);
    this.el.style.width = `${width}px`;
    // The field has the last word: if its text still overflows (the span measured it short), widen by what is cut off.
    const cut = this.input.scrollWidth - this.input.clientWidth;
    if (cut > 0) {
      width = Math.min(room, width + cut);
      this.el.style.width = `${width}px`;
    }
    // A letter typed before the field widened may have scrolled the text: once it all fits, it starts at the left again.
    if (this.input.scrollWidth <= this.input.clientWidth) this.input.scrollLeft = 0;
    // Centred, while renaming too: the field grows on both sides as the name is typed, so what shows is where the name will
    // sit once renamed, and Enter moves nothing.
    this.el.style.left = `${left + GAP + (room - width) / 2 - origin}px`;
  }

  /** Draws the avatars that fit in `space` pixels (all of them, or some and a "…"); returns the width used. */
  private showPeople(space: number): number {
    const count = this.people.length;
    const widthOf = (n: number) => (n > 0 ? AVATAR + (n - 1) * STEP : 0);
    let avatars = count;
    let more = false;
    if (widthOf(count) > space) {
      more = true;
      // Leave a slot for the "…".
      avatars = 0;
      while (avatars < count && widthOf(avatars + 2) <= space) avatars++;
    }
    const width = widthOf(avatars + (more ? 1 : 0));
    if (count < 1 || width > space || width === 0) {
      this.presence.hidden = true;
      return 0;
    }
    this.presence.hidden = false;
    const key = `${avatars}/${more}/${this.people.map((p) => `${p.name}\n${p.picture ?? ''}\n${p.color}`).join('\n')}`;
    if (key !== this.built) {
      this.built = key;
      const label = this.people.map((p) => p.name).join('\n');
      this.presence.title = label;
      this.presence.setAttribute('aria-label', label);
      const color = (c: number) => `#${(c & 0xffffff).toString(16).padStart(6, '0')}`;
      const items = this.people.slice(0, avatars).map((p) => {
        const el = avatar(p.picture, p.name, AVATAR);
        el.style.borderColor = color(p.color);
        return el;
      });
      if (more) {
        const dots = avatar(null, '…', AVATAR);
        dots.classList.add('wm-presence-more');
        items.push(dots);
      }
      this.presence.replaceChildren(...items);
    }
    return width;
  }
}
