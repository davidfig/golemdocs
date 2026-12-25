// What the tests of several documents open side by side share.

import type { Page } from '@playwright/test';
import { importFile, readZip } from '../files/helpers';
import { expect, type App } from '../fixtures';

export const drawing = (id: string, color: string): Buffer =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><rect id="${id}" x="20" y="20" width="120" height="80" fill="${color}"/></svg>`);

export const panes = (page: Page) => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));

/** Keeps each file in this browser: their ids. */
export async function keep(app: App, page: Page, files: [string, Buffer][]): Promise<string[]> {
  await app.goto('?doc=welcome');
  const ids: string[] = [];
  for (const [name, buffer] of files) {
    await importFile(app, { name, buffer });
    const id = () => new URL(page.url()).searchParams.get('doc')?.match(/^local:(.+)/)?.[1];
    await expect.poll(() => !!id() && !ids.includes(id()!), { timeout: 20_000 }).toBe(true);
    ids.push(id()!);
  }
  return ids;
}

/** Clicks in a document pane (0: the first), as a person does to go on there. */
export async function clickPane(page: Page, index: number): Promise<void> {
  const { rect } = (await panes(page))[index]!;
  await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height - 60);
  await expect.poll(async () => (await panes(page))[index]!.active).toBe(true);
}

/** The two documents side by side, the first pane's with the keyboard. */
export async function sideBySide(app: App, page: Page, first: string, second: string): Promise<void> {
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), first);
  await app.idle();
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await app.idle();
  await clickPane(page, 1);
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), second);
  await app.idle();
  await expect.poll(async () => (await panes(page))[1]!.active).toBe(true);
  await clickPane(page, 0);
  await app.idle();
}

/** A drawing's SVG text, in what is stored of it. */
export function svgOf(bytes: Buffer): string {
  if (bytes.toString('latin1', 0, 2) !== 'PK') return bytes.toString('utf8');
  // Kept in the container as a string of a JSON part.
  return readZip(bytes).map((part) => part.bytes.toString('utf8')).filter((text) => text.includes('<svg')).join('\n').replaceAll('\\"', '"');
}

/** Picks the Text tool and types over the middle of the first pane, leaving the box open. */
export async function typeOver(app: App, page: Page, typed: string): Promise<void> {
  await app.toolbarButton(/^Text$/).click();
  const { rect } = (await panes(page))[0]!;
  await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeFocused();
  await page.keyboard.type(typed);
}

/** Puts a new drawing in the open document and types in it, leaving the box open. */
export async function typeInNewDrawing(app: App, page: Page, typed: string): Promise<void> {
  await app.menu('Insert', 'Drawing');
  await expect(page.getByRole('tree', { name: 'Layers' })).toBeVisible({ timeout: 30_000 });
  await app.toolbarButton(/^Text$/).click();
  const box = (await page.locator('.wm-vector-canvas').first().boundingBox())!;
  const area = await page.evaluate(() => {
    const canvas = document.querySelector('.wm-vector-canvas') as HTMLCanvasElement;
    const { width, height } = canvas;
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    for (let y = 0; y < height; y += 2)
      for (let x = 0; x < width; x += 2) if (data[(y * width + x) * 4 + 3]! > 200) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    const ratio = width / canvas.clientWidth;
    return { x: (x0 + x1) / 2 / ratio, y: (y0 + y1) / 2 / ratio };
  });
  await page.mouse.click(box.x + area.x, box.y + area.y);
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeFocused();
  await page.keyboard.type(typed);
}

/** What a stored document's own file says and the drawings in it, as text. */
export function inner(bytes: Buffer): string {
  return readZip(bytes).map((part) => (part.name.endsWith('.docx') ? inner(part.bytes) : part.name.endsWith('.svg') || part.name === 'word/document.xml' ? part.bytes.toString('utf8') : '')).join('');
}
