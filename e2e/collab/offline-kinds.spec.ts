// What was changed offline in a file that is never merged (a drawing, a picture, a PDF, a deck), while someone else has it open with a change of
// their own: whichever stays the document, the other is kept beside it, in a copy or in its Version History.

import type { Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { fixture } from '../files/helpers';
import { makePng, pictureToScreen } from '../layout/helpers';
import { makePdf, selectBetween, showPage } from '../pdf/helpers';
import { accountBytes, cloudDocs, roomOf, shareWith, unzip, uploadDoc } from './helpers';
import { fileRow, openTimed, slowPerson, SlowNetwork } from './slowNetwork';

const W = 400;
type Side = 'mine' | 'theirs';

interface Kind {
  name: string;
  bytes: Buffer;
  /** Changes the open file: something else for each. */
  change(app: App, side: Side): Promise<void>;
  /** Whether a file has that change. */
  has(file: Buffer, side: Side): boolean;
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

type Slides = { state(): { slides: { title: string }[]; editing: unknown } | null; screenOf(name: string): { x: number; y: number } | null };
const slides = <T>(page: Page, read: (editor: Slides) => T) => page.evaluate(`(${read.toString()})(window.slidesEditor)`) as Promise<T>;

/** What was drawn or marked in a stored file, as the app keeps it beside the original (none in one it hasn't saved yet). */
function added(file: Buffer): string {
  if (file.subarray(0, 2).toString() !== 'PK') return '';
  return Object.entries(unzip(file)).filter(([name]) => name.startsWith('extensions/')).map(([, part]) => part.toString('utf8')).join('\n');
}

const KINDS: Kind[] = [
  {
    name: 'drawing.svg',
    bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><circle id="green" cx="300" cy="100" r="60" fill="#43a047"/></svg>'),
    async change({ page }, side) {
      await page.locator('.wm-vector-canvas').waitFor({ timeout: 30_000 });
      await new App(page).toolbarButton(side === 'mine' ? 'Rectangle' : 'Ellipse').click();
      const box = (await page.locator('.wm-vector-canvas').boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await drag(page, { x: x - 40, y: y - 30 }, { x: x + 40, y: y + 30 });
    },
    has: (file, side) => (side === 'mine' ? /<rect/ : /<ellipse/).test(added(file)),
  },
  {
    name: 'picture.png',
    bytes: makePng(W, 300, () => [255, 255, 255, 255]),
    async change(app, side) {
      const y = side === 'mine' ? 60 : 220;
      await app.toolbarButton(/^Line$/).click();
      await drag(app.page, await pictureToScreen(app.page, W, 40, y), await pictureToScreen(app.page, W, 340, y));
    },
    has: (file, side) => (side === 'mine' ? /"y": ?(59\.9|60)/ : /"y": ?(219\.9|220)/).test(added(file)),
  },
  {
    name: 'paper.pdf',
    bytes: makePdf({ pages: [[{ text: 'Hello PDF world', x: 40, y: 240, size: 18 }, { text: 'Second line of text', x: 40, y: 200, size: 18 }]] }),
    async change({ page }, side) {
      await showPage(page, 0);
      const y = side === 'mine' ? 54 : 94;
      await selectBetween(page, 0, [41, y], [120, y]);
      await page.getByRole('button', { name: side === 'mine' ? 'Highlight' : 'Underline', exact: true }).click();
    },
    has: (file, side) => (side === 'mine' ? /highlight/ : /underline/).test(added(file)),
  },
  {
    name: 'deck.pptx',
    bytes: fixture('slides/review.pptx').buffer,
    async change({ page }, side) {
      await expect.poll(() => slides(page, (e) => e?.state()?.slides.length ?? 0), { timeout: 30_000 }).toBeGreaterThan(0);
      const at = (await slides(page, (e) => e.screenOf('Title 1')))!;
      const box = (await page.locator('#canvas').boundingBox())!;
      await page.mouse.click(box.x + at.x, box.y + at.y, { clickCount: 2 });
      await expect.poll(() => slides(page, (e) => e.state()?.editing ?? null)).not.toBeNull();
      await page.keyboard.press('End');
      await page.keyboard.type(side === 'mine' ? ' OLD' : ' THEIRS');
      await page.keyboard.press('Escape');
    },
    has: (file, side) => Object.entries(unzip(file)).some(([name, part]) => /slides\/slide\d+\.xml$/.test(name) && part.toString('utf8').includes(side === 'mine' ? 'OLD' : 'THEIRS')),
  },
];

/** Every file the account has of it: the document, copies made of it, and the versions of each. */
async function kept(page: Page, stem: string): Promise<{ where: string; file: Buffer }[]> {
  const all: { where: string; file: Buffer }[] = [];
  for (const doc of await cloudDocs(page)) {
    if (!doc.name.startsWith(stem)) continue;
    all.push({ where: doc.name, file: await accountBytes(page, doc.id) });
    const versions = (await (await page.request.get(`/api/documents/${doc.id}/versions`)).json()) as { version: number }[];
    for (const { version } of versions) all.push({ where: `${doc.name} (history)`, file: Buffer.from(await (await page.request.get(`/api/documents/${doc.id}/versions/${version}`)).body()) });
  }
  return all;
}

for (const { name, bytes, change, has } of KINDS)
  for (const as of ['device', 'person'] as const)
    test(`${name} changed offline and sent, then opened while ${as === 'device' ? 'another device' : 'someone else'} has it with a change on its way: both changes are kept`, async ({ browser }) => {
      test.setTimeout(240_000);
      const [slow, far] = await Promise.all([SlowNetwork.start(), SlowNetwork.start()]);
      const me = await slowPerson(browser, slow);
      const other = await slowPerson(browser, far, as === 'device' ? me.email : undefined);
      const { page, app } = me;
      const isSave = (id: string) => (request: string) => request.startsWith(`PUT /api/documents/${id}`) && !/thumbnail|index/.test(request);
      try {
        await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
        const { id } = await uploadDoc(page, name, bytes);
        await page.goto('/?doc=welcome');
        await app.ready();
        if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
        await openTimed(page, 'Elsewhere.md', 30_000);
        await openTimed(page, name, 30_000);
        await page.waitForTimeout(2500);
        await me.context.setOffline(true);
        await change(app, 'mine');
        await page.waitForTimeout(4000); // saved here
        await fileRow(page, 'Elsewhere.md').click();
        await expect.poll(() => app.text().catch(() => ''), { timeout: 20_000 }).toContain('Another');
        slow.cut();

        if (as === 'person') await shareWith(page, id, other.email, 'editor');
        await other.app.goto(`?doc=${as === 'device' ? 'cloud' : 'shared'}:${id}`);
        await expect.poll(async () => (await roomOf(other.page).catch(() => null))?.people.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
        await expect.poll(async () => ((await roomOf(other.page).catch(() => null)) as { mode?: string } | null)?.mode, { timeout: 90_000 }).toBe('solo');
        far.hold = isSave(id);
        await change(other.app, 'theirs');
        await expect.poll(() => far.asked.filter(isSave(id)).length, { timeout: 30_000 }).toBeGreaterThan(0);
        await me.context.setOffline(false);
        await expect.poll(async () => (await kept(page, name.split('.')[0]!)).some((one) => has(one.file, 'mine')), { timeout: 60_000 }).toBe(true);
        await fileRow(page, name).click();
        await page.waitForTimeout(4000);
        far.fast();
        for (const side of ['mine', 'theirs'] as const) await expect.poll(async () => (await kept(page, name.split('.')[0]!)).some((one) => has(one.file, side)), { timeout: 60_000, message: side }).toBe(true);
        await page.waitForTimeout(10_000); // and nothing takes them away
        const all = await kept(page, name.split('.')[0]!);
        console.log(name, as, JSON.stringify(all.map((one) => [one.where, has(one.file, 'mine') && 'mine', has(one.file, 'theirs') && 'theirs'])));
        for (const side of ['mine', 'theirs'] as const) expect(all.some((one) => has(one.file, side)), side).toBe(true);
      } finally {
        slow.fast();
        far.fast();
        await me.context.close();
        await other.context.close();
        slow.close();
        far.close();
      }
    });
