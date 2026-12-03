// File ▸ Page Setup: the margins, paper and orientation of the pages, and where the change applies.
// A modal dialog with two tabs like the others' style; the editor sets them (see @golemdocs/editor setPage).
// Sizes are shown in inches, or in centimetres in every language but English.

import { getLocale, t, type MessageKey } from '../i18n/index.ts';
import { h, tabList } from './dom.ts';
import { choiceButton } from './dropdown.ts';
import { dialogTitleBar } from './popup.ts';

/** Twips, and how the page is oriented, as the editor keeps them. */
export interface PageState {
  width: number;
  height: number;
  landscape: boolean;
  top: number;
  bottom: number;
  left: number;
  right: number;
  gutter: number;
  header: number;
  footer: number;
}

export interface PageChoice extends PageState {
  scope: 'document' | 'section' | 'forward';
}

/** Paper sizes by name, portrait, twips. */
const PAPER: [string, number, number][] = [
  ['Letter', 12240, 15840],
  ['Legal', 12240, 20160],
  ['Executive', 10440, 15120],
  ['A3', 16838, 23811],
  ['A4', 11906, 16838],
  ['A5', 8391, 11906],
];
const CUSTOM = 'custom';
/** How far a size shown in a box (to two decimals, so 0.005 in out) can be from a paper's and still be that paper. */
const SAME_PAPER = 8;
/** Twips in the smallest page or text area, an inch. */
const MIN = 1440;

/** What is wrong with a page setup, and the field to fix: the first problem found, or null when the setup can be applied. */
export function pageProblem(page: PageState): { field: Exclude<keyof PageState, 'landscape'>; message: MessageKey } | null {
  for (const field of ['width', 'height'] as const) if (!Number.isFinite(page[field]) || page[field] < MIN) return { field, message: 'pageSetup.tooSmall' };
  for (const field of ['top', 'bottom', 'left', 'right', 'gutter', 'header', 'footer'] as const) {
    if (!Number.isFinite(page[field]) || page[field] < 0) return { field, message: 'pageSetup.negative' };
  }
  if (page.left + page.right + page.gutter > page.width - MIN) return { field: page.left >= page.right ? 'left' : 'right', message: 'pageSetup.noRoomAcross' };
  if (page.top + page.bottom > page.height - MIN) return { field: page.top >= page.bottom ? 'top' : 'bottom', message: 'pageSetup.noRoomDown' };
  return null;
}

const metric = (): boolean => getLocale() !== 'en';
const perUnit = (): number => (metric() ? 1440 / 2.54 : 1440);
const show = (twips: number): string => String(Math.round((twips / perUnit()) * 100) / 100);

/** Asks for the page setup: resolves with the choice, or `undefined` on Cancel. */
export function showPageSetupDialog(current: PageState): Promise<PageChoice | undefined> {
  return new Promise((resolve) => {
    const unit = t(metric() ? 'pageSetup.unitCm' : 'pageSetup.unitIn');
    const numbers = new Map<string, HTMLInputElement>();
    const labels = new Map<string, string>();
    const fieldLabel = (id: string): string => labels.get(id) ?? id;
    const field = (id: string, label: string, twips: number): HTMLElement => {
      labels.set(id, label.replace(/[:：]$/, ''));
      const input = h('input', { class: 'wm-input', attrs: { type: 'number', min: '0', step: '0.05', 'aria-label': label.replace(/[:：]$/, '') } });
      input.value = show(twips);
      numbers.set(id, input);
      return h('label', { class: 'wm-page-field' }, h('span', { text: label }), input, h('span', { class: 'wm-page-unit', text: unit }));
    };

    // Margins.
    const orientation = (value: 'portrait' | 'landscape', label: string) => {
      const input = h('input', { attrs: { type: 'radio', name: 'orientation', value } });
      input.checked = (value === 'landscape') === current.landscape;
      return { input, label: h('label', { class: 'wm-find-case' }, input, label) };
    };
    const portrait = orientation('portrait', t('pageSetup.portrait'));
    const landscape = orientation('landscape', t('pageSetup.landscape'));
    const marginsTab = h(
      'div',
      { class: 'wm-page-tab', attrs: { role: 'tabpanel' } },
      h(
        'div',
        { class: 'wm-page-grid' },
        field('top', t('pageSetup.top'), current.top),
        field('bottom', t('pageSetup.bottom'), current.bottom),
        field('left', t('pageSetup.left'), current.left),
        field('right', t('pageSetup.right'), current.right),
        field('gutter', t('pageSetup.gutter'), current.gutter),
      ),
      h('label', { text: t('pageSetup.orientation') }),
      h('div', { class: 'wm-page-orientation' }, portrait.label, landscape.label),
      h('label', { text: t('pageSetup.fromEdge') }),
      h('div', { class: 'wm-page-grid' }, field('header', t('pageSetup.header'), current.header), field('footer', t('pageSetup.footer'), current.footer)),
    );

    // Paper.
    const size = choiceButton({ label: t('pageSetup.paperSize'), fill: true, groups: () => [{ values: [...PAPER.map(([name]) => name), CUSTOM] }], name: (v) => (v === CUSTOM ? t('pageSetup.custom') : v) }, (v) => {
      size.set(v);
      const paper = PAPER.find(([name]) => name === v);
      if (!paper) return;
      const tall = !landscape.input.checked;
      numbers.get('width')!.value = show(tall ? paper[1] : paper[2]);
      numbers.get('height')!.value = show(tall ? paper[2] : paper[1]);
    });
    const paperTab = h(
      'div',
      { class: 'wm-page-tab', attrs: { role: 'tabpanel' } },
      h('label', { text: t('pageSetup.paperSize') }),
      size.el,
      h('div', { class: 'wm-page-grid' }, field('width', t('pageSetup.width'), current.width), field('height', t('pageSetup.height'), current.height)),
    );

    const scopes = { section: t('pageSetup.applySection'), document: t('pageSetup.applyDocument'), forward: t('pageSetup.applyForward') };
    const scope = choiceButton({ label: t('pageSetup.apply'), fill: true, groups: () => [{ values: Object.keys(scopes) }], name: (v) => scopes[v as PageChoice['scope']] }, (v) => scope.set(v));
    scope.set('section');
    const message = h('div', { class: 'wm-find-message', attrs: { role: 'alert' } });

    const twips = (id: string): number => Math.round(Number(numbers.get(id)!.value) * perUnit());
    /** The paper size that the width and height fields say (either way up), or custom. */
    const syncSize = () => {
      const [w, h2] = [twips('width'), twips('height')].sort((a, b) => a - b);
      size.set(PAPER.find(([, pw, ph]) => Math.abs(pw - w) <= SAME_PAPER && Math.abs(ph - h2) <= SAME_PAPER)?.[0] ?? CUSTOM);
    };
    syncSize();
    numbers.get('width')!.addEventListener('input', syncSize);
    numbers.get('height')!.addEventListener('input', syncSize);
    // Turning the page on its side swaps its width and height.
    for (const { input } of [portrait, landscape]) {
      input.addEventListener('change', () => {
        const [w, h2] = [numbers.get('width')!, numbers.get('height')!];
        const wide = landscape.input.checked;
        if ((Number(w.value) > Number(h2.value)) !== wide) [w.value, h2.value] = [h2.value, w.value];
      });
    }

    // Tabs.
    const tabs = h('div', { class: 'wm-find-tabs', attrs: { role: 'tablist' } });
    const panes: [HTMLElement, HTMLElement][] = [];
    const select = (i: number) => panes.forEach(([button, pane], k) => {
      button.setAttribute('aria-selected', String(k === i));
      pane.hidden = k !== i;
    });
    [[t('pageSetup.tabMargins'), marginsTab], [t('pageSetup.tabPaper'), paperTab]].forEach(([label, pane], i) => {
      const button = h('button', { class: 'wm-find-tab', text: label as string, attrs: { type: 'button', role: 'tab' } });
      button.addEventListener('click', () => select(i));
      tabs.append(button);
      panes.push([button, pane as HTMLElement]);
    });
    select(0);
    tabList(tabs, panes.map(([, pane]) => pane));

    const ok = h('button', { class: 'wm-button', text: t('pageSetup.ok'), attrs: { type: 'submit' } });
    const cancel = h('button', { class: 'wm-button', text: t('pageSetup.cancel'), attrs: { type: 'button' } });
    const form = h(
      'form',
      // A number box's step is how far its arrows go, not a limit on what can be typed (A4 is 8.27 in, line spacing can be 1.08): the submit handler below checks the values.
      { attrs: { method: 'dialog', novalidate: '' } },
      tabs,
      h('div', { class: 'wm-dialog-body wm-link-body' }, marginsTab, paperTab, h('label', { text: t('pageSetup.apply') }), scope.el, message),
      h('div', { class: 'wm-dialog-buttons' }, h('span', { class: 'wm-link-actions' }, ok, cancel)),
    );
    const dialog = h('dialog', { class: 'wm-dialog wm-link wm-pagesetup', attrs: { 'aria-label': t('pageSetup.title') } }, dialogTitleBar(t('pageSetup.title'), () => dialog.close()), form);

    let result: PageChoice | undefined;
    // Keys stay in the dialog: the document's handlers listen on the window.
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    cancel.addEventListener('click', () => dialog.close());
    const read = (): PageState => {
      // A named paper is written at its exact size, not at what its rounded boxes come to.
      const paper = PAPER.find(([name]) => name === size.value);
      const wide = twips('width') > twips('height');
      return {
        width: paper ? paper[wide ? 2 : 1] : twips('width'),
        height: paper ? paper[wide ? 1 : 2] : twips('height'),
        landscape: landscape.input.checked,
        top: twips('top'),
        bottom: twips('bottom'),
        left: twips('left'),
        right: twips('right'),
        gutter: twips('gutter'),
        header: twips('header'),
        footer: twips('footer'),
      };
    };
    /** Says what is wrong, if anything, and marks the field at fault; whether the values can be applied. */
    const check = (): ReturnType<typeof pageProblem> => {
      const problem = pageProblem(read());
      for (const [id, input] of numbers) input.toggleAttribute('aria-invalid', id === problem?.field);
      message.textContent = problem ? t(problem.message, { field: fieldLabel(problem.field) }) : '';
      return problem;
    };
    // Once a problem has been shown, it follows the values: it goes as soon as they are right.
    form.addEventListener('input', () => message.textContent && check());
    form.addEventListener('change', () => message.textContent && check());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const problem = check();
      if (problem) {
        // The field at fault, on its tab.
        select(problem.field === 'width' || problem.field === 'height' ? 1 : 0);
        numbers.get(problem.field)!.focus();
        return;
      }
      result = { ...read(), scope: scope.value as PageChoice['scope'] };
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    numbers.get('top')!.select();
  });
}
