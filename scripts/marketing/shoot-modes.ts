// The screenshots on the website's "Ways to work" page (client/home/pages/modes.html): the real app, set up each way the
// page describes, with example documents made here (no one's real notes). Run with `pnpm shoot:modes` while the dev server
// runs on :5173 (or `--url` to another). It writes `client/public/home/modes/<name>.webp`, and `<name>-dark.webp` for the
// site's dark theme where a shot has one. Needs `cwebp` on the PATH (Homebrew: `brew install webp`).

/// <reference lib="dom" />

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { arg, root, URL, type Theme } from './clip.ts';

const VIEWPORT = { width: 1280, height: 800 };
const OUT = path.join(root, 'client/public/home/modes');

// ---------- The example documents ----------

const TOMATOES = `# Tomatoes

San Marzano again this year, along the south fence where they get the afternoon sun. Where everything goes is in [[Garden plan]], and what the seeds cost is in [[Seed order]].

## Planting

- [x] Start seeds indoors, six weeks before the last frost
- [x] Harden them off on the porch for a week
- [ ] Plant out once the nights stay above 10 °C
- [ ] Stake each plant the day it goes in

Bury the stem up to the first leaves: it grows roots all along the buried part. ==Water at the roots, never the leaves==, and early in the day.

## Feeding

Compost when planting, then a handful of [[Comfrey tea]] every two weeks once the first flowers open. Too much nitrogen gives leaves and no fruit.

## Problems last year

| Problem | When | What helped |
| --- | --- | --- |
| Blossom end rot | July | Watering evenly, mulch |
| Split fruit | August | Picking before heavy rain |
| Hornworms | August | Checking leaves at dusk |

## Harvest

Pick when the fruit is fully red and gives a little. San Marzanos are for sauce: see [[Tomato sauce]] in Recipes.

## Notes for next year

- Try two plants of a yellow cherry variety by the shed
- Move the basil closer, it did better in the shade than expected
- Order seeds by March, not April
`;

const CHAPTER = `# Chapter Three

The ferry left at six, and Mara was on it with nothing but the coat she had borrowed and a ticket that said Halvard in faded blue ink. The island rose out of the fog an hour later, grey on grey, a lighthouse and a row of houses that seemed to lean away from the sea.

Nobody met her at the pier. She had not expected anyone to, but she looked anyway, at the fishermen unloading crates and the boy with the bicycle and the woman selling coffee from a cart, as if one of them might turn and say her name.

The address on the letter was at the top of the hill. She walked it slowly, counting the houses, and stopped at the one with the green door. The paint had peeled in long strips. Someone had planted geraniums in a broken boot by the step, and they were the only bright thing on the whole street.

She knocked twice. Inside, a radio was playing something old, a waltz, and it stopped.

“You’re early,” said the man who opened the door. He was older than his letters had made him sound, and taller, and he did not smile. “I thought you’d come on the evening boat.”

“There wasn’t an evening boat,” Mara said. “Not on Sundays.”

He looked at her for a long moment, at the borrowed coat and the bag and her hands, and then he stepped back to let her in. The hall smelled of salt and pipe smoke and something baking. On the wall, between a barometer and a calendar three years out of date, hung a photograph of a girl on this same doorstep, squinting into the sun, and Mara knew before she was close enough to see it that the girl was her mother.

“She stood just there,” the man said, following her eyes. “The summer before she left. Sit down. The kettle’s on. There’s a great deal I should have told you a long time ago.”
`;

const MORNING = `# Monday

Slept badly, the wind had the shutters going all night. Up at six anyway and out with the dog before the rain came in.

Things I want from this week: finish the shelves in the hall, call the plumber about the kitchen tap, and write every morning before I open my email. Twenty minutes is enough. It is always easier once the first sentence is down.

The garden is mostly asleep. The garlic is up, though, a row of green fingers in the bare bed, and the rosemary has come through the frost again.

Reading the book about the lighthouse keepers in the evenings. Slow going, but I like it: a whole life measured in the turning of a lamp.

Lunch with Sam on Thursday. Ask about the trip in the spring, and whether they still want to share a car.
`;

const REPORT = `# Community garden: spring report

The garden had its best spring yet. Twelve of the fourteen beds were planted by the end of April, and the new rain barrels meant we did not need the mains water until the first week of June.

## What we planted

| Bed | Crop | Planted | First harvest |
| --- | --- | --- | --- |
| 1–3 | Tomatoes | April 20 | July 12 |
| 4–5 | Beans | May 2 | June 28 |
| 6 | Herbs | April 14 | May 20 |
| 7–8 | Lettuce | March 30 | May 6 |
| 9–12 | Squash and courgettes | May 10 | July 3 |

## What we spent

We spent $640 of the $800 the council gave us. Most of it went on cedar boards for the four new beds and on two rain barrels. The rest stays in the account for autumn bulbs.

## Next steps

1. Repair the fence along the north side before the winter storms.
2. Hold a seed swap in February.
3. Ask the school whether a class would like to take on beds 13 and 14.
`;

const READING = `# Reading notes: The Lighthouse Keepers

A history of the people who kept the lamps lit, from the 1800s until the last lighthouses were automated.

## Chapter 1: The lamp

- The lamp had to be lit at sunset and kept burning until sunrise, every night of the year.
- Keepers wound the clockwork that turned the lens every few hours. In a fog they wound the fog bell too.
- Logbooks recorded the weather, every ship that passed, and every visitor.

## Chapter 2: The families

Many keepers lived at the light with their families. Children rowed to school on the mainland, or were taught at home by whoever had the time.

> The loneliness was the price of the view.

## Questions

- How did supplies reach the lights that were cut off for weeks in winter?
- Compare with the numbers in [[Supply runs]].
`;

const SUPPLY = `Month,Light,Boat,Crates,Days late
January,Ness,Ada,14,6
January,Halvard,Ada,9,11
February,Ness,Ada,12,3
February,Halvard,Mary Ellen,10,0
March,Ness,Mary Ellen,15,0
March,Halvard,Mary Ellen,11,2
April,Ness,Ada,13,0
April,Halvard,Ada,12,0
May,Ness,Mary Ellen,16,0
May,Halvard,Mary Ellen,12,1
June,Ness,Ada,15,0
June,Halvard,Ada,13,0
`;

const NOTES: Record<string, string> = {
  'Garden/Tomatoes.md': TOMATOES,
  'Garden/Garden plan.md': '# Garden plan\n\nTomatoes along the south fence, beans on the trellis, herbs by the shed.\n',
  'Garden/Comfrey tea.md': '# Comfrey tea\n\nA bucket of comfrey leaves, topped up with rain water, left for three weeks.\n',
  'Garden/Seed order.csv': 'Seed,Variety,Packets\nTomato,San Marzano,2\nBasil,Genovese,3\nLettuce,Butterhead,2\n',
  'Recipes/Tomato sauce.md': '# Tomato sauce\n\nTwo kilos of San Marzanos, olive oil, garlic and basil. Cook slowly.\n',
  'Recipes/Sourdough.md': '# Sourdough\n\nFeed the starter the night before.\n',
  'Recipes/Pesto.md': '# Pesto\n\nBasil, pine nuts, garlic, parmesan, olive oil.\n',
  'Reading/The Lighthouse Keepers.md': READING,
  'Reading/Supply runs.csv': SUPPLY,
  'Reading/Books 2026.md': '# Books 2026\n\n- The Lighthouse Keepers\n',
  'Writing/Halvard/Chapter Three.md': CHAPTER,
  'Writing/Halvard/Chapter Two.md': '# Chapter Two\n\nThe letter came on a Tuesday.\n',
  'Writing/Halvard/Chapter One.md': '# Chapter One\n\nMara had never seen the sea.\n',
  'Journal/Monday.md': MORNING,
  'Projects/Community garden report.md': REPORT,
};

// ---------- A ZIP of the documents, stored without compression ----------

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data: Buffer): number => {
  let c = 0xffffffff;
  for (const byte of data) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zip(files: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // names are UTF-8
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    local.push(head, nameBytes, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

// ---------- Driving the app ----------

type Golem = {
  commands: { run(id: string): boolean; list(filter?: string): { id: string; checked?: boolean }[] };
  waitIdle(ms?: number): Promise<void>;
  panes: { list(): { id: string; kind: string; shows: boolean }[]; split(id: string, edge?: string): unknown };
};

/** A fresh browser session in `theme`, with the example documents imported. */
async function session(browser: Browser, theme: Theme): Promise<Page> {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  // Signed out, as a first visit is (the dev server otherwise signs every browser in as its DEV_USER: server/src/auth.ts).
  await context.addCookies([{ name: 'dev_signed_out', value: '1', url: URL }]);
  await context.addInitScript((dark) => {
    try {
      localStorage.setItem('golem.appearance', dark ? 'dark' : 'light');
      localStorage.setItem('golem.darkPages', dark ? 'on' : 'off');
      localStorage.setItem('word.spelling.asYouType', 'off');
      localStorage.setItem('golem.sharedDeviceNotice.dismissed', '1');
    } catch {
      // No storage: the shot just shows them.
    }
  }, theme === 'dark');
  const page = await context.newPage();
  await page.goto(`${URL}/?doc=welcome`);
  await page.waitForFunction(() => (window as unknown as { loaded?: boolean }).loaded === true, null, { timeout: 60_000 });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(page, 'File', /^Import…/)]);
  await chooser.setFiles({ name: 'Examples.zip', mimeType: 'application/zip', buffer: zip(NOTES) });
  await page.waitForFunction(() => /^Imported documents/.test((window as unknown as { status?: string }).status ?? ''), null, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  return page;
}

async function menu(page: Page, top: string, item: RegExp): Promise<void> {
  await page.getByRole('menubar').getByText(top, { exact: true }).click();
  await page.getByRole('menuitem', { name: item }).first().click();
}

/** Opens a document by its folder path, from File › Open. */
async function open(page: Page, file: string): Promise<void> {
  await menu(page, 'File', /^Open…/);
  const screen = page.locator('.wm-dashboard');
  const parts = file.split('/');
  for (const folder of parts.slice(0, -1)) await screen.getByRole('button', { name: `Open folder ${folder}` }).click();
  await screen.getByRole('button', { name: `Open ${parts.at(-1)}` }).click();
  await idle(page);
}

const idle = (page: Page) => page.evaluate(() => (window as unknown as { golem: Golem }).golem.waitIdle(20_000));

/** Runs commands by id, each only if it is not already in the state asked for (`id` on, `!id` off, `^id` just run). */
async function set(page: Page, ...ids: string[]): Promise<void> {
  for (const spec of ids) {
    const off = spec.startsWith('!');
    const always = spec.startsWith('^');
    const id = spec.replace(/^[!^]/, '');
    await page.evaluate(
      ({ id, off, always }) => {
        const golem = (window as unknown as { golem: Golem }).golem;
        const command = golem.commands.list(id).find((c) => c.id === id);
        if (!command) throw new Error(`no command ${id}`);
        if (always || !!command.checked === off) golem.commands.run(id);
      },
      { id, off, always },
    );
    await idle(page);
  }
}

/** The Admin menu only shows for the developer's own account; the caret blinks. */
async function tidy(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[role=menubar] *')) if (el.textContent?.trim() === 'Admin') (el as HTMLElement).style.display = 'none';
  });
  await page.mouse.move(VIEWPORT.width - 2, VIEWPORT.height / 2);
  await page.waitForTimeout(1200);
  await idle(page);
}

async function shoot(page: Page, name: string, theme: Theme, work: string): Promise<void> {
  await tidy(page);
  const png = path.join(work, `${name}.png`);
  await page.screenshot({ path: png });
  const out = path.join(OUT, `${name}${theme === 'dark' ? '-dark' : ''}.webp`);
  const done = spawnSync('cwebp', ['-quiet', '-q', '82', '-m', '6', png, '-o', out], { stdio: 'inherit' });
  if (done.status !== 0) throw new Error('cwebp failed: is it installed? (brew install webp)');
  console.log(path.relative(root, out));
}

/** Each shot: its name, whether it has a dark version, and how to set the app up for it. */
const SHOTS: { name: string; themes: Theme[]; setup: (page: Page) => Promise<void> }[] = [
  {
    // Like Obsidian: the folder on the left, the note in Flow, the map of the whole note on the right.
    name: 'notes',
    themes: ['light', 'dark'],
    setup: async (page) => {
      await open(page, 'Garden/Tomatoes.md');
      await set(page, 'view.flow', 'view.lineLength.medium', 'view.filesPanel', 'view.pagesPanel', '!view.ruler');
    },
  },
  {
    // A novel, full screen, in the dark: nothing but the words.
    name: 'novel',
    themes: ['dark'],
    setup: async (page) => {
      await open(page, 'Writing/Halvard/Chapter Three.md');
      await set(page, '!view.filesPanel', '!view.pagesPanel', 'view.flow', 'view.lineLength.medium', '!view.toolbars', '!view.footer', 'view.fullScreen');
      await page.waitForTimeout(5000); // the "Press Esc to leave full screen" note fades
    },
  },
  {
    // Writing mode with the toolbars off: Flow, Focus Mode and Typewriter Scrolling.
    name: 'writing',
    themes: ['light', 'dark'],
    setup: async (page) => {
      await open(page, 'Journal/Monday.md');
      await set(page, '!view.filesPanel', '!view.pagesPanel', 'view.mode.writing', '!view.toolbars');
      await page.keyboard.press('Control+End');
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
    },
  },
  {
    // The Word way: pages, the ruler and the toolbars.
    name: 'print',
    themes: ['light', 'dark'],
    setup: async (page) => {
      await open(page, 'Projects/Community garden report.md');
      await set(page, '!view.filesPanel', '!view.pagesPanel', 'view.print', 'view.ruler', 'view.toolbars');
    },
  },
  {
    // Research: notes on the left, the numbers on the right.
    name: 'side-by-side',
    themes: ['light', 'dark'],
    setup: async (page) => {
      await open(page, 'Reading/The Lighthouse Keepers.md');
      await set(page, '!view.filesPanel', '!view.pagesPanel', 'view.flow', '!view.ruler');
      await set(page, '^window.splitRight');
      await open(page, 'Reading/Supply runs.csv');
    },
  },
  {
    // A whole manuscript at once: Page Grid.
    name: 'grid',
    themes: ['light', 'dark'],
    setup: async (page) => {
      await page.goto(`${URL}/?doc=war-and-peace`);
      await page.waitForFunction(() => (window as unknown as { loaded?: boolean }).loaded === true, null, { timeout: 60_000 });
      await idle(page);
      await set(page, '!view.filesPanel', '!view.pagesPanel', 'view.grid');
      // Zoomed out to every page the grid is a texture; a few rows of pages still read as pages.
      await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
      await page.keyboard.down('Control');
      for (let i = 0; i < 40; i++) {
        const zoom = await page.evaluate(() => (window as unknown as { camera: { zoom: number } }).camera.zoom);
        if (zoom >= 0.09) break;
        await page.mouse.wheel(0, -25);
        await page.waitForTimeout(60);
      }
      await page.keyboard.up('Control');
      await page.waitForTimeout(2500);
    },
  },
];

const only = arg('only', '');
mkdirSync(OUT, { recursive: true });
const work = mkdtempSync(path.join(os.tmpdir(), 'golem-modes-'));
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
try {
  for (const shot of SHOTS.filter((s) => !only || only.split(',').includes(s.name))) {
    for (const theme of shot.themes) {
      const page = await session(browser, theme);
      await shot.setup(page);
      await shoot(page, shot.name, theme, work);
      await page.context().close();
    }
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
