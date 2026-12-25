// What is being typed over one pane's document goes into that document when the person clicks in another pane, never into the one there.

import type { Page } from '@playwright/test';
import { buildDocx, buildPng, fixture, stored, wordText } from '../files/helpers';
import { expect, test } from '../fixtures';
import { clickOnPage, editMode, makePdf } from '../pdf/helpers';
import { clickPane, drawing, inner, keep, panes, sideBySide, svgOf, typeInNewDrawing, typeOver } from './helpers';

const title = (page: Page) => page.getByLabel('Document name');
const layers = (page: Page) => page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem');
for (const [name, bytes, own] of [
  ['Other.docx', buildDocx(['the other']), (b: Buffer) => wordText(b).includes('the other')],
  ['Other.svg', drawing('other', '#43a047'), (b: Buffer) => svgOf(b).includes('id="other"')],
] as const)
  test(`text typed on a drawing goes into it when the person clicks in the pane of ${name}`, async ({ app, page }) => {
    const [plan, other] = await keep(app, page, [
      ['Plan.svg', drawing('plan', '#e53935')],
      [name, bytes],
    ]);
    await sideBySide(app, page, plan!, other!);
    await expect(layers(page)).toHaveCount(1, { timeout: 30_000 });
    await typeOver(app, page, 'Typed here');
    await clickPane(page, 1);
    await page.waitForTimeout(4000); // longer than either is saved after
    expect.soft(svgOf((await stored(page, plan!)).bytes)).toContain('Typed here');
    const kept = await stored(page, other!);
    expect.soft(kept.name).toBe(name);
    expect.soft(own(kept.bytes), 'the other document is still itself').toBe(true);
    expect.soft(svgOf(kept.bytes).includes('id="plan"'), 'the other document holds the drawing').toBe(false);
    expect((await stored(page, plan!)).name).toBe('Plan.svg');
    expect((await panes(page)).map((p) => p.title.replace(/\.\w+$/, ''))).toEqual(['Plan', 'Other']);
    expect((await panes(page))[1]!.active, 'the keyboard stays where the person went').toBe(true);
    // Back in the drawing, it is still one that can be changed.
    await clickPane(page, 0);
    await expect(layers(page)).toHaveCount(2);
  });

test('text typed on a picture goes into it when the person clicks in the pane of another picture', async ({ app, page }) => {
  const [plan, other] = await keep(app, page, [
    ['Plan.png', buildPng(400, 300)],
    ['Other.png', buildPng(200, 150)],
  ]);
  const before = { plan: await stored(page, plan!), other: await stored(page, other!) };
  await sideBySide(app, page, plan!, other!);
  await typeOver(app, page, 'Typed here');
  await clickPane(page, 1);
  await expect.poll(async () => (await stored(page, plan!)).bytes.equals(before.plan.bytes), { timeout: 20_000 }).toBe(false);
  await page.waitForTimeout(1500);
  expect((await stored(page, other!)).bytes.equals(before.other.bytes), 'the other picture is as it was').toBe(true);
});

test('a name typed in the title is given to the document it was typed for, not the one in the pane clicked next', async ({ app, page }) => {
  const [plan, other] = await keep(app, page, [
    ['Plan.docx', buildDocx(['the plan'])],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  await sideBySide(app, page, plan!, other!);
  await title(page).click();
  await title(page).fill('Plan B');
  await clickPane(page, 1);
  await expect.poll(async () => (await stored(page, plan!)).name).toBe('Plan B.docx');
  expect((await stored(page, other!)).name).toBe('Other.docx');
  await expect(title(page)).toHaveValue('Other');
});

test('a drawing left while its editor is starting does not start over the next document, nor stop the next drawing', async ({ app, page }) => {
  // Holds back a worker's answer with what it was asked to convert: the drawing's SVG, which its editor starts from.
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    const hold = { on: false, held };
    (window as unknown as { hold: typeof hold }).hold = hold;
    const asked = new Set<unknown>();
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const message = args[0] as { type?: string; request?: number } | undefined;
      if (hold.on && message?.type === 'convert') asked.add(message.request);
      (post as (...a: unknown[]) => void).apply(this, args);
    } as typeof post;
    const { get, set } = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage')!;
    Object.defineProperty(Worker.prototype, 'onmessage', {
      get,
      set(this: Worker, handler: (event: MessageEvent) => void) {
        set!.call(this, (event: MessageEvent) => {
          if (asked.delete((event.data as { request?: number } | null)?.request)) held.push(() => handler.call(this, event));
          else handler.call(this, event);
        });
      },
    });
  });
  type Held = { hold: { on: boolean; held: (() => void)[] } };
  const hold = (on: boolean) => page.evaluate((v) => void ((window as unknown as Held).hold.on = v), on);
  const waiting = () => page.evaluate(() => (window as unknown as Held).hold.held.length);
  const release = () => page.evaluate(() => (window as unknown as Held).hold.held.splice(0).forEach((answer) => answer()));
  const [plan, picture, other] = await keep(app, page, [
    ['Plan.svg', drawing('plan', '#e53935')],
    ['Next.svg', drawing('next', '#43a047')],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  await page.reload();
  await app.ready();
  for (const next of [other!, picture!]) {
    await hold(true);
    await page.evaluate((id) => void window.golem.doc.open(`local:${id}`), plan!);
    await expect.poll(waiting).toBe(1);
    await hold(false);
    // Another is opened before the drawing's text arrives.
    await page.evaluate((id) => void window.golem.doc.open(`local:${id}`), next);
    await expect(title(page)).toHaveValue(next === other ? 'Other' : 'Next');
    await release();
    await app.idle();
    await page.waitForTimeout(500);
    if (next === other) await expect(layers(page)).toHaveCount(0);
    else await expect(layers(page)).toHaveText([/next/]);
  }
});

test('text typed in a drawing inside a document stays in it when the person clicks in another pane', async ({ app, page }) => {
  const [other, notes] = await keep(app, page, [
    ['Other.docx', buildDocx(['the other'])],
    ['Notes.docx', buildDocx(['the notes'])],
  ]);
  await sideBySide(app, page, notes!, other!);
  await typeInNewDrawing(app, page, 'Typed here');
  await clickPane(page, 1);
  // Back, with a press outside the drawing: done with it, so the document has it with the text.
  await clickPane(page, 0);
  await expect.poll(async () => inner((await stored(page, notes!)).bytes), { timeout: 15_000 }).toContain('Typed here');
  expect(wordText((await stored(page, other!)).bytes)).toContain('the other');
});

test('text typed on a PDF\'s page is saved in it when the person clicks in another pane at once', async ({ app, page }) => {
  const [plan, other] = await keep(app, page, [
    ['Plan.pdf', makePdf({ pages: [[{ text: 'Hello PDF world', x: 40, y: 240, size: 18 }]] })],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  const before = { plan: await stored(page, plan!), other: await stored(page, other!) };
  await sideBySide(app, page, plan!, other!);
  await editMode(page);
  const editor = page.getByRole('textbox', { name: 'Edit text' });
  await expect(async () => {
    await clickOnPage(page, 0, 60, 54);
    await expect(editor).toBeFocused({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Changed');
  await clickPane(page, 1);
  await expect.poll(async () => (await stored(page, plan!)).bytes.equals(before.plan.bytes), { timeout: 15_000 }).toBe(false);
  expect((await stored(page, other!)).bytes.equals(before.other.bytes), 'the other document is not saved for it').toBe(true);
});

for (const [name, bytes] of [
  ['Other.xlsx', () => fixture('sheets/notes.xlsx').buffer],
  ['Other.pptx', () => fixture('slides/review.pptx').buffer],
  ['Other.csv', () => Buffer.from('Meal,Cost\nSoup,4\n')],
  ['Other.html', () => Buffer.from('<!doctype html><title>Other</title><p>the page</p><script>1</script>')],
  ['Other.wav', () => Buffer.concat([Buffer.from('RIFF$\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data', 'latin1'), Buffer.from([0x80, 0x3e, 0, 0]), Buffer.alloc(16000)])],
] as const)
  test(`a drawing inside a document, changed and not Done, is in it after ${name} is opened`, async ({ app, page }) => {
    const [other, notes] = await keep(app, page, [
      [name, bytes()],
      ['Notes.docx', buildDocx(['the notes'])],
    ]);
    await typeInNewDrawing(app, page, 'Typed here');
    await page.keyboard.press('Escape'); // done with the text, not with the drawing
    await page.waitForTimeout(500);
    await page.evaluate((id) => void window.golem.doc.open(`local:${id}`), other!);
    await expect(title(page)).toHaveValue('Other');
    await expect.poll(async () => inner((await stored(page, notes!)).bytes), { timeout: 15_000 }).toContain('Typed here');
    expect((await stored(page, other!)).name).toBe(name);
  });

test('a name being typed in the title is kept when the document is opened again in its place meanwhile', async ({ app, page }) => {
  const [plan] = await keep(app, page, [['Plan.png', buildPng(400, 300)]]);
  await app.idle();
  // Turning the picture takes a moment, and the title is typed in before it is done.
  await page.evaluate(() => {
    void window.golem.commands.run('image.rotateRight');
    const input = document.querySelector<HTMLInputElement>('.wm-doctitle-input')!;
    input.focus();
    input.value = 'Plan B';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  const width = () => page.evaluate(() => (window as unknown as { pages: { width: number; height: number }[] }).pages[0]!).then((p) => p.width / p.height);
  await expect.poll(width, { timeout: 15_000 }).toBeCloseTo(3 / 4, 1);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored(page, plan!)).name, { timeout: 10_000 }).toBe('Plan B.png');
  await expect(title(page)).toHaveValue('Plan B');
});
