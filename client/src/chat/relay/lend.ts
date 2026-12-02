// This computer's choice to lend its models to the account's other devices (Options › AI, docs/ai-relay.md), and the name they see it
// by. Both belong to this computer, so they stay out of the settings that follow the account (settingsSync.ts).

import { t } from '../../i18n/index.ts';

const LEND_KEY = 'golem.ai.lend';
const NAME_KEY = 'golem.ai.computerName';
const DEVICE_KEY = 'golem.ai.device';

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null): void => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage blocked: the choice lasts until the window closes
  }
};

/** Whether this computer lends its models (off until the person turns it on). */
export function lendOn(): boolean {
  return read(LEND_KEY) === 'on';
}

export function setLendOn(on: boolean): void {
  write(LEND_KEY, on ? 'on' : null);
}

/** What this kind of computer is called when the person hasn't named it. */
function defaultName(): string {
  const platform = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Mac/i.test(platform)) return t('chat.relay.defaultMac');
  if (/Windows/i.test(platform)) return t('chat.relay.defaultWindows');
  return t('chat.relay.defaultComputer');
}

/** The name the account's other devices see this computer's models under. */
export function computerName(): string {
  return read(NAME_KEY)?.trim() || defaultName();
}

export function setComputerName(name: string): void {
  write(NAME_KEY, name.trim().slice(0, 100) || null);
}

/** This computer's lasting id at the relay, made the first time it is asked for. */
export function deviceId(): string {
  let id = read(DEVICE_KEY);
  if (!id || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
    id = crypto.randomUUID();
    write(DEVICE_KEY, id);
  }
  return id;
}
