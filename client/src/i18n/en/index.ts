// The English catalog, the source every translation is made from. One file per area of the UI;
// keys are `area.name` and unique across the files (test/i18n.test.ts checks).

import { a11y } from './a11y.ts';
import { a11ySheet } from './a11ySheet.ts';
import { app } from './app.ts';
import { chat } from './chat.ts';
import { chrome } from './chrome.ts';
import { columns } from './columns.ts';
import { dialogs } from './dialogs.ts';
import { diary } from './diary.ts';
import { encryption } from './encryption.ts';
import { history } from './history.ts';
import { textEditor } from './textEditor.ts';
import { sheet } from './sheet.ts';
import { shapes } from './shapes.ts';
import { slides } from './slides.ts';
import { link } from './link.ts';
import { live } from './live.ts';
import { math } from './math.ts';
import { media } from './media.ts';
import { menus } from './menus.ts';
import { pages } from './pages.ts';
import { pageSetup } from './pageSetup.ts';
import { panels } from './panels.ts';
import { panes } from './panes.ts';
import { format } from './format.ts';
import { paragraph } from './paragraph.ts';
import { pasteSpecial } from './pasteSpecial.ts';
import { picture } from './picture.ts';
import { properties } from './properties.ts';
import { scripts } from './scripts.ts';
import { spelling } from './spelling.ts';
import { table } from './table.ts';
import { vault } from './vault.ts';
import { vector } from './vector.ts';
import { viewer } from './viewer.ts';
import { wordCount } from './wordCount.ts';

export const catalogs = [a11y, a11ySheet, app, chat, chrome, columns, dialogs, diary, encryption, history, textEditor, sheet, shapes, slides, link, live, math, media, menus, pages, pageSetup, panels, panes, format, paragraph, pasteSpecial, picture, properties, scripts, spelling, table, vault, vector, viewer, wordCount] as const;

export const en = Object.assign({}, ...catalogs) as UnionToIntersection<(typeof catalogs)[number]>;

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
