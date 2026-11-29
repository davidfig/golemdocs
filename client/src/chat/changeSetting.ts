// Whether the AI chat's model makes the changes it asks for without asking first (docs/ai-chat.md, Tools): Tools › Options › AI.
// A preference, so it follows the account (settingsSync.ts). Off unless turned on. Small and static: the Options dialog reads it too.

export const AUTO_CHANGES_KEY = 'golem.chat.changes';
/** Sent on `window` when the choice changes, so an open chat shows it. */
export const AUTO_CHANGES_CHANGED = 'golem-chat-changes';

/** Whether changes are made without asking. */
export function autoChanges(): boolean {
  try {
    return localStorage.getItem(AUTO_CHANGES_KEY) === 'auto';
  } catch {
    return false;
  }
}

export function setAutoChanges(on: boolean): void {
  try {
    if (on) localStorage.setItem(AUTO_CHANGES_KEY, 'auto');
    else localStorage.removeItem(AUTO_CHANGES_KEY);
  } catch {
    // The choice is not kept.
  }
  window.dispatchEvent(new Event(AUTO_CHANGES_CHANGED));
}
