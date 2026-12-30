// Documents named in a message: what was left out of a ZIP, what an import skipped.

import { t } from '../i18n/index.ts';

/** Names for a message: the first few, then how many more (a long list would fill the status bar). */
export function nameList(names: readonly string[], shown = 5): string {
  const list = names.slice(0, shown).map((n) => `“${n}”`).join(', ');
  return names.length > shown ? t('app.andMore', { names: list, count: names.length - shown }) : list;
}
