// Two pictures in panes side by side: each pane draws its own document's picture, whichever pane is active when it is loaded.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { buildPng, buildZip, importFile } from '../files/helpers';
import type { App } from '../fixtures';
import { pngPixels } from '../layout/helpers';

const documentPanes = (page: Page) => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').map(({ title, active, rect }) => ({ title, active, rect: rect! })));

/** The colour shown in the middle of a rectangle. */
async function colorIn(page: Page, rect: { x: number; y: number; width: number; height: number }): Promise<'red' | 'blue' | string> {
  const { data } = pngPixels(await page.screenshot({ clip: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: 2, height: 2 } }));
  const [r, g, b] = data;
  return r! > 150 && b! < 90 ? 'red' : b! > 150 && r! < 90 ? 'blue' : `rgb(${r}, ${g}, ${b})`;
}

/** Keeps each file in this browser: their ids. */
async function keep(app: App, page: Page, files: (readonly [string, Buffer])[]): Promise<string[]> {
  const ids: string[] = [];
  for (const [name, buffer] of files) {
    await importFile(app, { name, buffer });
    const id = () => new URL(page.url()).searchParams.get('doc')?.match(/^local:(.+)/)?.[1];
    await expect.poll(() => !!id() && !ids.includes(id()!), { timeout: 20_000 }).toBe(true);
    ids.push(id()!);
  }
  return ids;
}

/** Opens `first`, and the file called `second` beside it (which has the keyboard then). */
async function sideBySide(app: App, page: Page, first: string, second: string): Promise<void> {
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), first);
  await app.idle();
  await page.evaluate(() => window.golem.panes.show('files'));
  await page.locator('.wm-files .wm-files-file', { hasText: second.replace(/\.\w+$/, '') }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open to the Side' }).click();
}

/** A Word document that is one picture, 6 by 4 inches. */
function pictureDocx(color: [number, number, number]): Buffer {
  const [cx, cy] = [6 * 914400, 4 * 914400];
  const drawing =
    `<w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Picture"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const types = 'http://schemas.openxmlformats.org/package/2006';
  return buildZip([
    { name: '[Content_Types].xml', data: `${xml}<Types xmlns="${types}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>` },
    { name: '_rels/.rels', data: `${xml}<Relationships xmlns="${types}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>` },
    { name: 'word/_rels/document.xml.rels', data: `${xml}<Relationships xmlns="${types}/relationships"><Relationship Id="rId9" Type="${office}/image" Target="media/image1.png"/></Relationships>` },
    { name: 'word/document.xml', data: `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${office}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body><w:p><w:r>${drawing}</w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>` },
    { name: 'word/media/image1.png', data: buildPng(600, 400, color) },
  ]);
}

test('after a reload, each pane shows its own picture, one that was turned and saved with its layers too', async ({ app, page }, info) => {
  // Names of its own: what is saved outlives a test.
  const [red, blue] = ['red', 'blue'].map((name) => `${name} ${info.repeatEachIndex}-${info.retry}.png`) as [string, string];
  await app.goto('?doc=welcome');
  const ids = await keep(app, page, [[red, buildPng(900, 600, [200, 40, 40])], [blue, buildPng(900, 600, [40, 80, 200])]]);
  // Turned, it is kept in the container with its layers, not as the plain file.
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), ids[0]!);
  await app.idle();
  await page.evaluate(() => window.golem.commands.run('image.rotateRight'));
  await expect.poll(() => page.evaluate(() => (window as unknown as { pages: { width: number; height: number }[] }).pages.map((p) => p.width < p.height))).toEqual([true]);
  await app.idle();
  await sideBySide(app, page, ids[0]!, blue);
  await expect.poll(async () => (await documentPanes(page)).map((p) => p.title)).toEqual([red, blue]);
  const colors = async () => {
    const panes = await documentPanes(page);
    return [await colorIn(page, panes[0]!.rect), await colorIn(page, panes[1]!.rect)];
  };
  // The active pane's picture, in Overview.
  const overview = async () => colorIn(page, (await page.locator('.wm-pages-thumb').first().boundingBox())!);
  await expect.poll(colors, { timeout: 15_000 }).toEqual(['red', 'blue']);
  await page.evaluate(() => window.golem.panes.show('pages'));
  await expect.poll(overview, { timeout: 15_000 }).toBe('blue');
  await app.idle();
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await app.ready();
    await expect.poll(async () => (await documentPanes(page)).map((p) => p.title), { timeout: 15_000 }).toEqual([red, blue]);
    await expect.poll(colors, { timeout: 15_000 }).toEqual(['red', 'blue']);
    expect((await documentPanes(page)).map((p) => p.active)).toEqual([true, false]);
    await expect.poll(overview, { timeout: 15_000 }).toBe('red');
  }
});

test('a document converted to a picture has its own pictures in it, not those of the pane beside it', async ({ app, page }, info) => {
  const [red, blue] = ['red doc', 'blue doc'].map((name) => `${name} ${info.repeatEachIndex}-${info.retry}.docx`) as [string, string];
  await app.goto('?doc=welcome');
  const [first] = await keep(app, page, [[red, pictureDocx([200, 40, 40])], [blue, pictureDocx([40, 80, 200])]]);
  await sideBySide(app, page, first!, blue);
  await expect.poll(async () => (await documentPanes(page)).map((p) => p.title)).toEqual([red, blue]);
  await app.idle();
  /** How much red and blue a pane shows. */
  const shown = async (index: number) => {
    const { data } = pngPixels(await page.screenshot({ clip: (await documentPanes(page))[index]!.rect }));
    const count = { red: 0, blue: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 150 && data[i + 2]! < 90 && data[i + 1]! < 90) count.red++;
      else if (data[i + 2]! > 150 && data[i]! < 90) count.blue++;
    }
    // (The active pane's title bar has some red in it too.)
    return count.red > 5000 && count.blue < 500 ? 'red' : count.blue > 5000 && count.red < 5000 ? 'blue' : JSON.stringify(count);
  };
  await expect.poll(async () => [await shown(0), await shown(1)], { timeout: 15_000 }).toEqual(['red', 'blue']);
  const { rect } = (await documentPanes(page))[0]!;
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height - 60);
  await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
  await app.menu('File', 'Convert To', 'PNG Image (.png)');
  await expect.poll(async () => (await documentPanes(page))[0]!.title, { timeout: 30_000 }).toBe(red.replace('.docx', '.png'));
  await app.idle();
  await expect.poll(() => shown(0), { timeout: 10_000 }).toBe('red');
});
