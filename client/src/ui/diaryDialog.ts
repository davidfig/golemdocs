// The diary's setting: the folder and file name of its entries, asked for the first time File › Today's Diary Entry is used and changed
// from Tools › Options › Editing; and what was typed for an entry that couldn't take it.

import { diaryPath, diaryPattern, setDiaryPattern, type DiaryPattern, type DiaryProblem } from '../diary.ts';
import { t } from '../i18n/index.ts';
import { h, uniqueId } from './dom.ts';
import { copyText } from '../desktop/bridge.ts';
import { showForm } from './popup.ts';

function problemText({ problem, text = '' }: DiaryProblem): string {
  if (problem === 'badName') return t('diary.problem.badName', { name: text });
  if (problem === 'repeated') return t('diary.problem.repeated', { part: text });
  if (problem === 'extension') return t('diary.problem.extension', { extension: text });
  return t(`diary.problem.${problem}`);
}

/** Asks where diary entries go and keeps the answer; null if given up. `settle`: today's entry opens next, as the button says, and may be being typed for (`showForm`). */
export function askDiaryPattern(settle?: (dialog: HTMLElement) => Promise<void>): Promise<DiaryPattern | null> {
  const start = diaryPattern() ?? { folder: t('diary.defaultFolder'), file: 'YYYY-MM-DD.md' };
  const hint = uniqueId('wm-diary-hint');
  const field = (label: string, value: string, maxlength: string) => {
    const input = h('input', { class: 'wm-input', attrs: { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength, 'aria-describedby': hint } }) as HTMLInputElement;
    input.value = value;
    return { input, el: h('label', { class: 'wm-form-field' }, h('span', { text: label }), input) };
  };
  const folder = field(t('diary.folder'), start.folder, '200');
  const file = field(t('diary.file'), start.file, '100');
  const today = h('p', { class: 'wm-hint', attrs: { role: 'status' } });
  const typed = (): DiaryPattern => ({ folder: folder.input.value.trim(), file: file.input.value.trim() });
  const show = (): void => {
    const path = diaryPath(typed(), new Date());
    const at = 'problem' in path ? null : [...path.folders, path.name].join('/');
    today.textContent = at === null ? '' : t('diary.preview', { path: at });
  };
  for (const { input } of [folder, file]) input.addEventListener('input', show);
  show();
  return showForm(t('diary.title'), [h('p', { text: t('diary.intro'), attrs: { id: hint } }), folder.el, file.el, today], t(settle ? 'diary.open' : 'diary.save'), async (say) => {
    const pattern = typed();
    const path = diaryPath(pattern, new Date());
    if ('problem' in path) {
      say(problemText(path));
      (path.field === 'folder' ? folder : file).input.focus();
      return null;
    }
    setDiaryPattern(pattern);
    return pattern;
  }, { settle });
}

/**
 * Offers back what was typed for an entry that couldn't take it (or `forNew`, for a new document the entry took the place of), to copy.
 * `settle` keeps what is still being typed as it opens, which is added. Closed before the person can have meant to, it opens again.
 */
export async function showHeldText(text: string, forNew: boolean, settle: (dialog: HTMLElement) => Promise<{ text: string; meant: boolean }>): Promise<void> {
  const hint = uniqueId('wm-diary-hint');
  const box = h('textarea', { class: 'wm-input', attrs: { rows: '6', readonly: '', 'aria-label': t('diary.held.title'), 'aria-describedby': hint } });
  box.value = text;
  const intro = forNew ? t('diary.held.new') : t('diary.held.intro');
  for (let meant = false; !meant; ) {
    let settling: Promise<void> | undefined;
    const copied = await showForm(
      t('diary.held.title'),
      [h('p', { text: intro, attrs: { id: hint } }), box],
      t('diary.held.copy'),
      async (say) => {
        try {
          await copyText(box.value);
          return true;
        } catch (e) {
          say((e as Error).message);
          return null;
        }
      },
      {
        focus: box,
        settle: (dialog) =>
          (settling = settle(dialog).then((typed) => {
            box.value += typed.text;
            meant = typed.meant;
          })),
      },
    );
    await settling;
    if (copied) return;
  }
}
