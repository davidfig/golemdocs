// The Frames panel (Picture › Frames): an animated GIF's frames picked, played, copied, moved, deleted, retimed and changed one
// at a time, with the pointer and the keys, and saved as a GIF the browser reads frame by frame.

import { encodeGif } from '../../client/src/formats/gif.ts';
import { expect, test } from '../fixtures';
import type { App } from '../fixtures';
import { W, browserFrames, colorOnScreen, framesSeen, nearest, openGif, spinner } from './gifHelpers';
import { pictureToScreen } from './helpers';

/** Opens the spinner (its Frames pane opens with it) and holds it on its first frame. */
async function openFrames(app: App, delay = 10) {
  await openGif(app, spinner(delay));
  const strip = app.page.getByRole('listbox', { name: 'Frames' });
  await expect(strip.getByRole('option')).toHaveCount(3);
  await strip.getByRole('option', { name: /^Frame 1 of 3/ }).click();
  return strip;
}

/** The colour of each frame of the GIF as downloaded now, read by the browser's decoder, and their times. */
async function savedFrames(app: App): Promise<{ colors: number[]; ms: number[] }> {
  const file = await app.download(() => app.menu('File', 'Download'));
  const frames = await browserFrames(app.page, file.bytes, [10, 10]);
  return { colors: frames.map((f) => nearest(f.color)), ms: frames.map((f) => f.ms) };
}

test.describe('GIF frames', () => {
  test('an animated GIF opens with its Frames pane, playing; closed, it stays closed; a still GIF has none', async ({ app }) => {
    await openGif(app, spinner(20));
    const strip = app.page.getByRole('listbox', { name: 'Frames' });
    await expect(strip.getByRole('option')).toHaveCount(3);
    // Nothing is picked while it plays.
    await expect(strip.getByRole('option', { selected: true })).toHaveCount(0);
    await expect.poll(async () => (await framesSeen(app.page, 1500)).size, { timeout: 10_000 }).toBe(3);
    await app.menu('Picture', 'Frames');
    await expect(strip).toBeHidden();
    await openGif(app, spinner(20), 'again.gif');
    await expect(app.page.getByRole('button', { name: 'Play' })).toHaveCount(0);
    await expect(strip).toBeHidden();
    // Opened again from the menu, it comes back with the next one.
    await app.menu('Picture', 'Frames');
    await expect(strip).toBeVisible();
  });

  test('a still GIF does not open the Frames pane', async ({ app }) => {
    const still = { rgba: new Uint8ClampedArray(4 * 4 * 4).fill(255), delay: 0 };
    await openGif(app, Buffer.from(encodeGif({ width: 4, height: 4, frames: [still] })), 'still.gif');
    await app.page.waitForTimeout(500);
    await expect(app.page.getByRole('listbox', { name: 'Frames' })).toBeHidden();
  });

  test('picking a frame holds the animation on it; Play and Space let it run again', async ({ app }) => {
    const strip = await openFrames(app);
    await expect(strip.getByRole('option', { name: 'Frame 1 of 3, 100 ms' })).toHaveAttribute('aria-selected', 'true');
    await strip.getByRole('option', { name: /^Frame 2 of 3/ }).click();
    await expect.poll(async () => nearest(await colorOnScreen(app.page))).toBe(1);
    // It stays there.
    expect([...(await framesSeen(app.page, 800))]).toEqual([1]);
    await app.press('ArrowRight');
    await expect.poll(async () => nearest(await colorOnScreen(app.page))).toBe(2);
    await expect(strip).toHaveAttribute('aria-activedescendant', (await strip.getByRole('option', { name: /^Frame 3 of 3/ }).getAttribute('id'))!);
    await app.press('Space');
    await expect.poll(async () => (await framesSeen(app.page, 1500)).size, { timeout: 10_000 }).toBe(3);
    await app.page.getByRole('button', { name: 'Pause' }).click();
    await expect(app.page.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'false');
    expect((await framesSeen(app.page, 800)).size).toBe(1);
  });

  test('frames are copied, moved and deleted from the keyboard, and saved in their new order', async ({ app }) => {
    const strip = await openFrames(app);
    await strip.getByRole('option', { name: /^Frame 1 of 3/ }).click();
    // Red copied: red, red, green, blue; the copy is picked.
    await app.menu('Picture', 'Animation', 'Duplicate Frame');
    await expect(strip.getByRole('option')).toHaveCount(4);
    await expect(strip.getByRole('option', { name: /^Frame 2 of 4/ })).toHaveAttribute('aria-selected', 'true');
    // The copy moved after green: red, green, red, blue.
    await strip.focus();
    await app.press('Alt+ArrowRight');
    await expect(strip.getByRole('option', { name: /^Frame 3 of 4/ })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await savedFrames(app)).colors).toEqual([0, 1, 0, 2]);
    // Blue deleted: red, green, red (the download took the keys away from the list).
    await strip.focus();
    await app.press('End');
    await app.press('Delete');
    await expect(strip.getByRole('option')).toHaveCount(3);
    await expect.poll(async () => (await savedFrames(app)).colors).toEqual([0, 1, 0]);
    // Undone, blue is back.
    await app.press('Escape');
    await app.menu('Edit', 'Undo');
    await expect(strip.getByRole('option')).toHaveCount(4);
  });

  test('a colour change goes to the picked frame alone, or to all with All frames on', async ({ app }) => {
    const strip = await openFrames(app);
    await strip.getByRole('option', { name: /^Frame 2 of 3/ }).click();
    await app.menu('Picture', 'Adjustments', 'Invert Colors');
    // Green (0, 200, 0) inverted is (255, 55, 255); red and blue are as they were.
    await expect
      .poll(async () => {
        const file = await app.download(() => app.menu('File', 'Download'));
        return (await browserFrames(app.page, file.bytes, [10, 10])).map((f) => f.color.join());
      })
      .toEqual(['255,0,0,255', '255,55,255,255', '0,0,255,255']);
    await app.page.getByRole('checkbox', { name: 'All frames' }).check();
    await app.menu('Picture', 'Adjustments', 'Invert Colors');
    await expect
      .poll(async () => {
        const file = await app.download(() => app.menu('File', 'Download'));
        return (await browserFrames(app.page, file.bytes, [10, 10])).map((f) => f.color.join());
      })
      .toEqual(['0,255,255,255', '0,200,0,255', '255,255,0,255']);
  });

  test('Frame Timing sets one frame’s time, or every frame’s', async ({ app }) => {
    const strip = await openFrames(app);
    await strip.getByRole('option', { name: /^Frame 2 of 3/ }).dblclick();
    const dialog = app.page.getByRole('dialog', { name: 'Frame Timing' });
    await dialog.getByRole('spinbutton', { name: 'Time:' }).fill('250');
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expect(strip.getByRole('option', { name: 'Frame 2 of 3, 250 ms' })).toBeVisible();
    await expect.poll(async () => (await savedFrames(app)).ms).toEqual([100, 250, 100]);
    await app.menu('Picture', 'Animation', 'Frame Timing…');
    await dialog.getByRole('spinbutton', { name: 'Time:' }).fill('40');
    await dialog.getByRole('checkbox', { name: /every frame/ }).check();
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expect.poll(async () => (await savedFrames(app)).ms).toEqual([40, 40, 40]);
  });

  test('a shape drawn while a frame is picked is on that frame only', async ({ app }) => {
    const strip = await openFrames(app);
    await strip.getByRole('option', { name: /^Frame 3 of 3/ }).click();
    await app.toolbarButton(/^Rectangle$/).click();
    await app.toolbarButton(/^Fill Shapes$/).click();
    const from = await pictureToScreen(app.page, W, 4, 4);
    const to = await pictureToScreen(app.page, W, 26, 16);
    await app.page.mouse.move(from.x, from.y);
    await app.page.mouse.down();
    await app.page.mouse.move(to.x, to.y, { steps: 6 });
    await app.page.mouse.up();
    await app.press('Enter');
    // Drawn in the Draw colour (a red) over blue frame 3 alone: green frame 2 is as it was.
    await expect
      .poll(async () => {
        const file = await app.download(() => app.menu('File', 'Download'));
        return (await browserFrames(app.page, file.bytes, [15, 10])).map((f) => nearest(f.color));
      })
      .toEqual([0, 1, 0]);
    // Picked again, frame 2 shows no shape; frame 3 does.
    await strip.getByRole('option', { name: /^Frame 2 of 3/ }).click();
    await expect.poll(async () => nearest(await colorOnScreen(app.page))).toBe(1);
  });
});
