// The Window menu's commands (see docs/panes.md): showing panes, splitting and moving the one with the keyboard, going from pane
// to pane. Each pane's own menu (its header's ⋯ button) has the same commands, in the same order, for that pane.

import { t } from '../i18n/index.ts';
import type { CommandSpec } from '../ui/commands.ts';
import { cmd, sep, sub, type MenuItem } from '../ui/menu.ts';
import type { PaneSystem } from './paneSystem.ts';

/** The commands; `panes` is null until the pane system is made. */
export function paneCommands(panes: () => PaneSystem | null): CommandSpec[] {
  const p = panes;
  const active = () => p()?.active ?? '';
  const show = (id: string, kind: string, label: string): CommandSpec => ({
    id,
    label,
    run: () => p()?.toggle(kind),
    // Ticked only while it is on the screen; with nothing to show for this document (no comments, not a drawing) it is greyed out,
    // since showing it would show nothing (it stays in the layout, and appears once there is).
    checked: () => !!p()?.showing(kind),
    enabled: () => !!p()?.showing(kind) || !!p()?.canShow(kind),
    takesKeyboard: true,
  });
  return [
    show('window.comments', 'comments', t('panes.kind.comments')),
    show('window.search', 'search', t('panes.kind.search')),
    show('window.layers', 'layers', t('panes.kind.layers')),
    show('window.frames', 'frames', t('panes.kind.frames')),
    { id: 'window.splitRight', label: t('panes.splitRight'), run: () => p()?.split(active(), 'right'), enabled: () => !!p()?.canSplit(active()), takesKeyboard: true },
    { id: 'window.splitDown', label: t('panes.splitDown'), run: () => p()?.split(active(), 'bottom'), enabled: () => !!p()?.canSplit(active()), takesKeyboard: true },
    { id: 'window.moveLeft', label: t('panes.moveLeft'), run: () => p()?.moveToward(active(), 'left'), enabled: () => !!p()?.canMoveToward(active(), 'left'), takesKeyboard: true },
    { id: 'window.moveRight', label: t('panes.moveRight'), run: () => p()?.moveToward(active(), 'right'), enabled: () => !!p()?.canMoveToward(active(), 'right'), takesKeyboard: true },
    { id: 'window.moveUp', label: t('panes.moveUp'), run: () => p()?.moveToward(active(), 'top'), enabled: () => !!p()?.canMoveToward(active(), 'top'), takesKeyboard: true },
    { id: 'window.moveDown', label: t('panes.moveDown'), run: () => p()?.moveToward(active(), 'bottom'), enabled: () => !!p()?.canMoveToward(active(), 'bottom'), takesKeyboard: true },
    { id: 'window.nextPane', label: t('panes.next'), run: () => p()?.cycle(false), takesKeyboard: true },
    { id: 'window.previousPane', label: t('panes.previous'), run: () => p()?.cycle(true), takesKeyboard: true },
    { id: 'window.maximize', label: t('panes.maximize'), run: () => p()?.toggleMaximized(), checked: () => !!p()?.isMaximized, takesKeyboard: true },
    { id: 'window.evenOut', label: t('panes.evenOut'), run: () => p()?.evenOut(), takesKeyboard: true },
    { id: 'window.closePane', label: t('panes.closePane'), run: () => p()?.close(active()), enabled: () => !!p()?.canClose(active()), takesKeyboard: true },
  ];
}

/**
 * The Window menu: the panes to show (Files, Pages and Outline keep their View-era commands), then splitting and moving the
 * pane with the keyboard, then getting around and sizing.
 */
export function windowMenu(panes: () => PaneSystem | null): MenuItem[] {
  // Move Next To › a pane › a side: built when opened, from the panes showing then.
  const nextTo = sub(t('panes.moveNextTo'), () => {
    const p = panes();
    return (p?.nextToChoices(p.active) ?? []).map((c) => sub(c.label, c.places.map((place): MenuItem => ({ type: 'item', label: place.label, run: place.run, enabled: place.enabled }))));
  });
  const swapWith = sub(t('panes.swapWith'), () => {
    const p = panes();
    return (p?.swapChoices(p.active) ?? []).map((c): MenuItem => ({ type: 'item', label: c.label, run: c.run }));
  });
  return [
    cmd('view.filesPanel'),
    cmd('view.pagesPanel'),
    cmd('view.outline'),
    cmd('window.comments'),
    cmd('window.search'),
    cmd('window.layers'),
    cmd('window.frames'),
    sep,
    cmd('view.chatPanel'),
    cmd('window.chats'),
    cmd('window.newChatPane'),
    sep,
    cmd('window.splitRight'),
    cmd('window.splitDown'),
    sub(t('chrome.sub.movePane'), [cmd('window.moveLeft'), cmd('window.moveRight'), cmd('window.moveUp'), cmd('window.moveDown')]),
    nextTo,
    swapWith,
    sep,
    cmd('window.nextPane'),
    cmd('window.previousPane'),
    cmd('window.maximize'),
    cmd('window.evenOut'),
    cmd('window.closePane'),
  ];
}
