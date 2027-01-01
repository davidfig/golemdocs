// Tools › Options: preferences that are not tied to one document, on six tabs (General, View, Editing, Drawing, Accessibility, Live Blocks)
// and a seventh, AI, in the desktop app; General, which holds only the desktop app's updates, is left out in a browser.
// Each applies as it is changed and is kept (see drawingOptions.ts). The dialog opens on the tab it was last left on.

import { t } from '../i18n/index.ts';
import { SMOOTHING_LEVELS, lockGuidesOn, penPressureOn, pencilSmoothing, returnToSelectOn, selectAfterPencilOn, setLockGuides, setPenPressure, setPencilSmoothing, setReturnToSelect, setSelectAfterPencil, setShowGuides, showGuidesOn, type Smoothing } from './drawingOptions.ts';
import { AUTOCORRECT_KEYS } from '../layout/autocorrect.ts';
import { autoCorrectOptions, setAutoCorrect } from './autoCorrect.ts';
import { checkRow as check, h, segmented, tabStrip } from './dom.ts';
import { choiceButton } from './dropdown.ts';
import { CARET_WIDTHS, animationsPlay, caretBlinks, caretWidth, setAnimationsPlay, setCaretBlinks, setCaretWidth, type CaretWidth } from './accessibilityOptions.ts';
import { screenReaderOn, setScreenReader } from './screenReader.ts';
import { desktopMenu, isDesktopApp } from '../desktop/bridge.ts';
import { aiShell } from '../chat/enabled.ts';
import { aiPane } from './aiOptions.ts';
import { AUTO_UPDATE_CHOICES, autoUpdateMinutes, setAutoUpdateMinutes, type AutoUpdateMinutes } from '../desktop/autoUpdate.ts';
import { IS_MAC } from './shortcuts.ts';
import { inAppMenuOnMac, keepMenuInFullScreen, setInAppMenuOnMac, setKeepMenuInFullScreen, setTitleRowHiddenOnMac, titleRowHiddenOnMac } from './fullScreen.ts';
import { scrollPastEndOn, setScrollPastEnd } from './scrollOptions.ts';
import { flowOptions, LINE_LENGTHS, setFlowOption, TYPEWRITER_POSITIONS, type FlowOptions, type LineLength, type TypewriterAt } from './flowOptions.ts';
import { footerWordPeriod, setFooterWordPeriod } from './footerWords.ts';
import { WORD_PERIODS, type WordPeriod } from '../wordHistory.ts';
import { showDialog } from './popup.ts';
import { diaryPattern } from '../diary.ts';
import { askDiaryPattern } from './diaryDialog.ts';
import { showReplacements } from './replacementsDialog.ts';
import { LIVE_LIMIT_CHOICES, liveLimitMb, setLiveLimitMb } from '../live/backgroundLimit.ts';

/** Runs menu commands for the settings that are the menu's own (View › Toolbars), so the two can never differ. */
export interface OptionsCommands {
  label(id: string): string;
  checked(id: string): boolean;
  run(id: string): void;
}

/** View › Toolbars' settings, repeated on the View tab. */
const TOOLBAR_SETTINGS = ['view.toolbars', 'view.toolbar.standard', 'view.toolbar.formatting', 'view.toolbarsOneRow'];

/** The dialog's tab strip and the panes under it. */
export function optionsPanel(commands?: OptionsCommands, open?: 'ai'): { tabs: HTMLElement; body: HTMLElement } {
  const smoothing = choiceButton({ label: t('dialogs.options.pencilSmoothing'), groups: () => [{ values: SMOOTHING_LEVELS }], name: (v) => t(`dialogs.options.${v as Smoothing}`), width: 120 }, (v) => {
    smoothing.set(v);
    setPencilSmoothing(v as Smoothing);
  });
  smoothing.set(pencilSmoothing());
  const editList = h('button', { class: 'wm-button', text: t('dialogs.options.editReplacements'), attrs: { type: 'button' } });
  editList.addEventListener('click', () => showReplacements());
  const liveLimit = choiceButton(
    { label: t('dialogs.options.liveLimit'), groups: () => [{ values: LIVE_LIMIT_CHOICES.map(String) }], name: (v) => (v === '0' ? t('dialogs.options.liveNever') : t('dialogs.options.liveMb', { mb: v })), width: 160 },
    (v) => {
      liveLimit.set(v);
      setLiveLimitMb(Number(v));
    },
  );
  liveLimit.set(String(liveLimitMb()));
  const widthNames: Record<CaretWidth, Parameters<typeof t>[0]> = { 1: 'a11y.options.thin', 2: 'a11y.options.medium', 3: 'a11y.options.thick' };
  const widths = segmented(
    t('a11y.options.caretWidth'),
    CARET_WIDTHS.map((w) => ({ value: String(w), text: t(widthNames[w]) })),
    (value) => {
      setCaretWidth(Number(value) as CaretWidth);
      widths.set(value);
    },
  );
  widths.set(String(caretWidth()));
  const footerWords = choiceButton({ label: t('wordCount.footer'), groups: () => [{ values: [...WORD_PERIODS] }], name: (v) => t(`wordCount.footer.${v as WordPeriod}`), width: 200 }, (v) => {
    footerWords.set(v);
    setFooterWordPeriod(v as WordPeriod);
  });
  footerWords.set(footerWordPeriod());
  const autoUpdate = choiceButton(
    { label: t('update.auto'), groups: () => [{ values: AUTO_UPDATE_CHOICES.map(String) }], name: (v) => (v === '0' ? t('update.auto.off') : t('update.auto.after', { minutes: v })), width: 240 },
    (v) => {
      autoUpdate.set(v);
      setAutoUpdateMinutes(Number(v) as AutoUpdateMinutes);
    },
  );
  autoUpdate.set(String(autoUpdateMinutes()));
  const lineLength = choiceButton({ label: t('dialogs.options.lineLength'), groups: () => [{ values: [...LINE_LENGTHS] }], name: (v) => t(`dialogs.options.lineLength.${v as LineLength}`), width: 200 }, (v) => {
    lineLength.set(v);
    setFlowOption('lineLength', v as LineLength);
  });
  lineLength.set(flowOptions().lineLength);
  const typewriterAt = choiceButton({ label: t('dialogs.options.typewriterAt'), groups: () => [{ values: [...TYPEWRITER_POSITIONS] }], name: (v) => t(`dialogs.options.typewriterAt.${v as TypewriterAt}`), width: 200 }, (v) => {
    typewriterAt.set(v);
    setFlowOption('typewriterAt', v as TypewriterAt);
  });
  typewriterAt.set(flowOptions().typewriterAt);
  const flowCheck = (label: string, key: keyof Omit<FlowOptions, 'lineLength' | 'typewriterAt'>) => check(label, flowOptions()[key], (on) => setFlowOption(key, on));
  const typewriterRow = flowCheck(t('dialogs.options.typewriter'), 'typewriter');
  // The desktop app on a Mac: its menus can show in the window too, or the row they would show in can go. Hiding the row wins (the
  // menus have nowhere to show), so the first choice waits while the second is on.
  const macWindowRow = (): HTMLElement[] => {
    const inApp = check(t('dialogs.options.macInAppMenu'), inAppMenuOnMac(), setInAppMenuOnMac);
    const inAppBox = inApp.querySelector('input')!;
    inAppBox.disabled = titleRowHiddenOnMac();
    const hide = check(t('dialogs.options.macHideTitleRow'), titleRowHiddenOnMac(), (on) => {
      inAppBox.disabled = on;
      setTitleRowHiddenOnMac(on);
    });
    return [inApp, hide];
  };
  const fieldset = (legend: string, ...children: HTMLElement[]) => h('fieldset', {}, h('legend', { text: legend }), ...children);
  const row = (label: string, control: HTMLElement) => h('div', { class: 'wm-options-row' }, h('span', { text: label }), control);
  const pane = (...fieldsets: HTMLElement[]) => h('div', { class: 'wm-options-pane' }, ...fieldsets);
  const view = pane(
    fieldset(
      t('dialogs.options.view'),
      row(t('wordCount.footer'), footerWords.el),
      check(t('dialogs.options.scrollPastEnd'), scrollPastEndOn(), setScrollPastEnd),
      check(t('dialogs.options.fullScreenMenu'), keepMenuInFullScreen(), setKeepMenuInFullScreen),
      ...(IS_MAC && desktopMenu() ? macWindowRow() : []),
      flowCheck(t('dialogs.options.outline'), 'outline'),
    ),
    ...(commands ? [toolbarSettings(commands, fieldset)] : []),
    fieldset(
      t('dialogs.options.flow'),
      row(t('dialogs.options.lineLength'), lineLength.el),
      flowCheck(t('dialogs.options.flowPageBreaks'), 'pageBreaks'),
      flowCheck(t('dialogs.options.focusMode'), 'focus'),
      typewriterRow,
      row(t('dialogs.options.typewriterAt'), typewriterAt.el),
      // As in View › Flow Options: keeping the caret still is part of typewriter scrolling, so it turns that on too.
      check(t('dialogs.options.typewriterCaret'), flowOptions().typewriterCaret, (on) => {
        setFlowOption('typewriterCaret', on);
        if (!on) return;
        setFlowOption('typewriter', true);
        typewriterRow.querySelector('input')!.checked = true;
      }),
      h('p', { class: 'wm-hint', text: t('dialogs.options.flowHint') }),
    ),
  );
  const diaryAt = h('span', {});
  const showDiary = (): void => {
    const pattern = diaryPattern();
    diaryAt.textContent = pattern ? `${pattern.folder}/${pattern.file}` : t('diary.options.unset');
  };
  showDiary();
  const changeDiary = h('button', { class: 'wm-button', text: t('diary.options.change'), attrs: { type: 'button' } });
  changeDiary.addEventListener('click', () => void askDiaryPattern().then(showDiary));
  const general = pane(
    // The desktop app updates itself; a browser tab is never reloaded on its own.
    ...(isDesktopApp() ? [fieldset(t('update.auto.legend'), row(t('update.auto'), autoUpdate.el), h('p', { class: 'wm-hint', text: t('update.auto.hint') }))] : []),
  );
  const live = pane(fieldset(t('dialogs.options.live'), row(t('dialogs.options.liveLimit'), liveLimit.el), h('p', { class: 'wm-hint', text: t('dialogs.options.liveHint') })));
  const editing = pane(fieldset(t('dialogs.options.autocorrect'), ...AUTOCORRECT_KEYS.map((rule) => check(t(`dialogs.options.${rule}`), autoCorrectOptions()[rule], (on) => setAutoCorrect(rule, on))), h('div', { class: 'wm-options-row' }, editList)), fieldset(t('diary.options.legend'), h('div', { class: 'wm-options-row' }, diaryAt, changeDiary)));
  const drawing = pane(
    fieldset(
      t('dialogs.options.drawing'),
      row(t('dialogs.options.pencilSmoothing'), smoothing.el),
      check(t('dialogs.options.selectAfterPencil'), selectAfterPencilOn(), setSelectAfterPencil),
      check(t('dialogs.options.returnToSelect'), returnToSelectOn(), setReturnToSelect),
      check(t('dialogs.options.penPressure'), penPressureOn(), setPenPressure),
    ),
    fieldset(t('dialogs.options.guides'), check(t('dialogs.options.showGuides'), showGuidesOn(), setShowGuides), check(t('dialogs.options.lockGuides'), lockGuidesOn(), setLockGuides)),
  );
  const access = pane(
    fieldset(
      t('a11y.options.title'),
      check(t('a11y.options.screenReader'), screenReaderOn(), setScreenReader),
      check(t('a11y.options.caretBlink'), caretBlinks(), setCaretBlinks),
      row(t('a11y.options.caretWidth'), widths.el),
      check(t('a11y.options.playAnimations'), animationsPlay(), setAnimationsPlay),
    ),
  );
  // Models are set up in the desktop app, so only it has the AI tab (docs/ai-chat.md), and only while AI is on: a browser's chat uses
  // a computer's models through the relay (docs/ai-relay.md).
  const llm = aiShell();
  const ai = llm ? aiPane(llm, open === 'ai') : null;
  const panes = (
    [
      [t('dialogs.options.general'), general],
      [t('dialogs.options.view'), view],
      [t('dialogs.options.editing'), editing],
      [t('dialogs.options.drawing'), drawing],
      [t('a11y.options.title'), access],
      [t('dialogs.options.live'), live],
      ...(ai ? [[t('chat.options.tab'), ai] as const] : []),
    ] as const
  ).filter(([, el]) => el.childElementCount > 0);
  const first = open === 'ai' && ai ? panes.length - 1 : Math.min(lastTab, panes.length - 1);
  const tabs = tabStrip(panes, first, (i) => (lastTab = i));
  // Every pane sits in the same cell, so the dialog keeps the size of the largest whichever tab is showing.
  return { tabs, body: h('div', { class: 'wm-options' }, ...panes.map(([, el]) => el)) };
}

function toolbarSettings(commands: OptionsCommands, fieldset: (legend: string, ...children: HTMLElement[]) => HTMLElement): HTMLElement {
  const customize = h('button', { class: 'wm-button', text: commands.label('view.customizeToolbars'), attrs: { type: 'button' } });
  customize.addEventListener('click', () => commands.run('view.customizeToolbars'));
  const checks = TOOLBAR_SETTINGS.map((id) => check(commands.label(id), commands.checked(id), () => commands.run(id)));
  const group = fieldset(t('dialogs.options.toolbars'), ...checks, h('div', { class: 'wm-options-row' }, customize));
  // The menu, Customize (whose dialog gives the focus back here when it closes) or another of these can change them all.
  const sync = () => TOOLBAR_SETTINGS.forEach((id, i) => (checks[i].querySelector('input')!.checked = commands.checked(id)));
  group.addEventListener('change', sync);
  group.addEventListener('focusin', sync);
  return group;
}

/** The tab the dialog was last left on, for the next time it opens (this visit only). */
let lastTab = 0;

export function showOptions(onClose: () => void, commands?: OptionsCommands, open?: 'ai'): void {
  const { tabs, body } = optionsPanel(commands, open);
  showDialog(t('dialogs.options.title'), body, onClose, { top: tabs, className: 'wm-options-dialog' });
}
