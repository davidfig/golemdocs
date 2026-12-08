// GIFs open as GIFs, play, are edited frame by frame, and are saved as GIFs the browser reads frame by frame.

import { expect, test } from '../fixtures';
import { formatLabel, status } from '../files/helpers';
import { COLORS, H, W, browserFrames, framesSeen, openGif, spinner } from './gifHelpers';
import { makePng, openPicture, pngPixels } from './helpers';

test.describe('GIF pictures', () => {
  test('a GIF opens as a GIF, plays, and downloads as the same GIF', async ({ app }) => {
    const gif = spinner(25);
    await openGif(app, gif);
    expect(await formatLabel(app.page)).toBe('GIF Image');
    await expect(app.page).toHaveTitle('spin.gif - Golem Docs');
    // A quarter of a second a frame: all three show within two seconds.
    await expect.poll(async () => (await framesSeen(app.page, 2000)).size, { timeout: 10_000 }).toBe(3);
    const file = await app.download(() => app.menu('File', 'Download'));
    expect(file.name).toMatch(/\.gif$/);
    expect(file.bytes.equals(gif)).toBe(true);
  });

  test('an edit changes every frame, and what is saved is a GIF the browser reads frame by frame', async ({ app }) => {
    await openGif(app, spinner(10));
    await app.toolbarButton('Rotate Right').click();
    // Turned a quarter clockwise: 20 × 30, the white corner pixel now at the top right.
    await expect
      .poll(async () => {
        const file = await app.download(() => app.menu('File', 'Download'));
        return (await browserFrames(app.page, file.bytes, [H - 1, 0])).map((f) => [f.width, f.height, f.color.join()]);
      })
      .toEqual(COLORS.map(() => [H, W, '255,255,255,255']));
    const file = await app.download(() => app.menu('File', 'Download'));
    const frames = await browserFrames(app.page, file.bytes, [5, 15]);
    expect(frames.map((f) => f.color)).toEqual(COLORS.map((c) => [...c]));
    expect(frames.map((f) => f.ms)).toEqual([100, 100, 100]);
  });

  test('with Play animated pictures off, a GIF shows its first frame; on again, it plays', async ({ app }) => {
    await openGif(app, spinner(20));
    await app.menu('Tools', 'Options');
    const options = app.page.getByRole('dialog', { name: 'Options' });
    await options.getByRole('tab', { name: 'Accessibility' }).click();
    const play = options.getByRole('checkbox', { name: 'Play animated pictures' });
    await expect(play).toBeChecked();
    await play.uncheck();
    await app.press('Escape');
    await expect(options).toBeHidden();
    expect([...(await framesSeen(app.page, 1500))]).toEqual([0]);
    await app.menu('Tools', 'Options');
    await options.getByRole('tab', { name: 'Accessibility' }).click();
    await play.check();
    await app.press('Escape');
    await expect.poll(async () => (await framesSeen(app.page, 1500)).size, { timeout: 10_000 }).toBe(3);
  });

  test('Convert To PNG downloads the first frame, and back to GIF it is the whole animation again', async ({ app }) => {
    await openGif(app, spinner(10));
    await app.menu('File', 'Convert To', 'PNG Image (.png)');
    await expect.poll(() => formatLabel(app.page)).toBe('PNG Image');
    await expect.poll(() => status(app.page)).toContain('only its first frame');
    const png = await app.download(() => app.menu('File', 'Download'));
    expect(png.name).toMatch(/\.png$/);
    const still = pngPixels(png.bytes);
    expect([still.width, still.height]).toEqual([W, H]);
    expect([...still.data.subarray((5 * W + 5) * 4, (5 * W + 5) * 4 + 4)]).toEqual([...COLORS[0]]);
    await app.menu('File', 'Convert To', 'GIF Image (.gif)');
    await expect.poll(() => formatLabel(app.page)).toBe('GIF Image');
    await expect.poll(() => status(app.page)).toContain('up to 256 colors');
    const back = await app.download(() => app.menu('File', 'Download'));
    expect(back.name).toMatch(/\.gif$/);
    const frames = await browserFrames(app.page, back.bytes, [5, 5]);
    // The document kept the GIF itself (a converted picture keeps its own bytes): nothing was lost on the way.
    expect(frames.map((f) => f.color)).toEqual(COLORS.map((c) => [...c]));
  });

  test('a PNG converted to GIF downloads as a still GIF of its colours', async ({ app }) => {
    await openPicture(app, makePng(40, 10, (x) => (x < 20 ? [255, 0, 0, 255] : [0, 0, 255, 255])), 'halves.png');
    await app.menu('File', 'Convert To', 'GIF Image (.gif)');
    await expect.poll(() => formatLabel(app.page)).toBe('GIF Image');
    const gif = await app.download(() => app.menu('File', 'Download'));
    expect(gif.name).toBe('halves.gif');
    const left = await browserFrames(app.page, gif.bytes, [5, 5]);
    const right = await browserFrames(app.page, gif.bytes, [35, 5]);
    expect(left.map((f) => [f.width, f.height, f.color])).toEqual([[40, 10, [255, 0, 0, 255]]]);
    expect(right.map((f) => f.color)).toEqual([[0, 0, 255, 255]]);
  });

  test('a GIF picture converted to PDF keeps its picture (its first frame)', async ({ app }) => {
    await openGif(app, spinner(10));
    await app.menu('File', 'Convert To', 'PDF (.pdf)');
    await expect.poll(() => formatLabel(app.page)).toMatch(/PDF/);
    const pdf = await app.download(() => app.menu('File', 'Download'));
    expect(pdf.bytes.toString('latin1')).toMatch(/\/Subtype\s*\/Image/);
  });
});
