// Track Updates / Don't Track Updates in a document's or folder's menu (docs/unread.md, "Updates not tracked"), the same in the Files pane and
// on the Documents screen.

import type { Folder } from '../folders.ts';
import { t } from '../i18n/index.ts';
import type { LibraryEntry } from '../sync.ts';
import type { PopupItem } from './popupMenu.ts';

/** What the app says about updates, and the switch. */
export interface UpdatesHost {
  active(): boolean;
  /** Whether they are tracked: 'on', 'off' (turned off for it), or the folder around it that they are turned off for. */
  entryUpdates(entry: Pick<LibraryEntry, 'cloud' | 'vault'>): 'on' | 'off' | Folder;
  folderUpdates(folder: Folder): 'on' | 'off' | Folder;
  /** `id`: the document's in the account, or the folder's. */
  setTracked(id: string, tracked: boolean): void;
}

/** The menu item: the switch, or, inside a folder whose updates are off, a disabled one that says which. */
function item(host: UpdatesHost, id: string, updates: 'on' | 'off' | Folder): PopupItem {
  if (typeof updates === 'object') return { label: t('panels.files.updatesOffIn', { name: updates.name }), run: () => undefined, disabled: true };
  return { label: updates === 'on' ? t('panels.files.dontTrackUpdates') : t('panels.files.trackUpdates'), run: () => host.setTracked(id, updates === 'off') };
}

/** For a document in the account (one only here, or in the vault only, has no updates to track). */
export function entryUpdatesItem(host: UpdatesHost | undefined, entry: LibraryEntry): PopupItem[] {
  return host?.active() && entry.cloud && !entry.vault ? [item(host, entry.cloud.id, host.entryUpdates(entry))] : [];
}

export function folderUpdatesItem(host: UpdatesHost | undefined, folder: Folder): PopupItem[] {
  return host?.active() ? [item(host, folder.id, host.folderUpdates(folder))] : [];
}

/** Whether a document can be marked read or unread: it is in the account, and its updates are tracked. */
export function canMark(host: UpdatesHost | undefined, entry: LibraryEntry): boolean {
  return !!host?.active() && !!entry.cloud && !entry.vault && host.entryUpdates(entry) === 'on';
}
