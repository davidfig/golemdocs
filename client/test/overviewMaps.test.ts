// The Overview pane's maps of what has no pages (ui/flowMap.ts): a text file's blocks of rows drawn as marks
// (textEditor/textMap.ts), and a recording's time down the panel as a waveform, a ruler or a strip of frames (media/mediaMap.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAP_BLOCK, drawMapRows, textMapPieces, type MapRow } from '../src/textEditor/textMap.ts';
import { drawSoundPiece, mediaMapPieces } from '../src/media/mediaMap.ts';
import { packColor } from '@golemdocs/layout';

test('a text file’s map: blocks of entries, each from its first entry’s top to the next block’s', () => {
  // 600 entries, the 10th wrapped over three rows: 14 points a row.
  const rows = (entry: number) => (entry > 10 ? entry + 2 : entry > 9 ? entry + 0 : entry);
  const pieces = textMapPieces({ count: 600, top: (entry) => rows(entry) * 14 }, 960);
  assert.equal(pieces.length, Math.ceil(600 / MAP_BLOCK));
  assert.deepEqual(pieces[0], { id: 0, y: 0, width: 960, height: (MAP_BLOCK + 2) * 14 });
  assert.equal(pieces[1].y, pieces[0].y + pieces[0].height);
  assert.equal(pieces.at(-1)!.y + pieces.at(-1)!.height, (600 + 2) * 14);
  assert.deepEqual(textMapPieces({ count: 0, top: () => 0 }, 960), []);
});

test('a text file’s map: each character a mark in its colour where its cell is, spaces and the gap between rows left as the page', () => {
  const red = packColor(0xcc0000);
  const row = (at: number, text: string, colors: Uint32Array | null = null): MapRow => ({ at, text, row: { from: 0, to: text.length, cells: text.length }, color: packColor(0x000000), colors });
  const w = 20;
  const h = 18;
  // Rows 6 pixels tall, cells 2 wide: "a b" on the first row, a red "x" on the third (the second is a line given two rows).
  const pixels = drawMapRows([row(0, 'a b'), row(2, 'x', new Uint32Array([red]))], w, h, 6, 2, { dark: false, forced: null });
  const at = (x: number, y: number) => [...pixels.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  assert.ok(at(0, 3)[0] < 128, 'the "a"');
  assert.deepEqual(at(2, 3), [255, 255, 255], 'the space');
  assert.ok(at(4, 3)[0] < 128, 'the "b"');
  assert.deepEqual(at(0, 0), [255, 255, 255], 'above the mark: the gap between rows');
  assert.deepEqual(at(0, 9), [255, 255, 255], 'the row the first line was given but doesn’t fill');
  const x = at(0, 15);
  assert.ok(x[0] > 128 && x[1] < 128, 'the red "x" is red');
  // In the system's contrast colours: the page and the text only.
  const forced = drawMapRows([row(0, 'a')], w, h, 6, 2, { dark: false, forced: { page: 0x000000, text: 0xffff00 } });
  assert.deepEqual([...forced.slice(0, 3)], [0, 0, 0]);
  assert.ok(forced[(3 * w) * 4] > 128 && forced[(3 * w) * 4 + 2] < 128, 'the mark in the text colour');
});

test('a recording’s map: its sound fits the panel’s height whatever the panel’s width; a video is a frame a stretch, shaped as the video', () => {
  const panel = { width: 200, height: 640 };
  const sound = mediaMapPieces(40, null, panel);
  assert.equal(sound.length, 4, 'pieces about 160 pixels tall');
  assert.equal(sound[0].y, 0);
  assert.equal(sound.at(-1)!.y + sound.at(-1)!.height, 40, 'the whole length');
  // Drawn at the panel's width, the pieces are as tall as the panel together: the waveform shows whole, never stretched past it.
  const tall = sound.reduce((sum, p) => sum + (panel.width * p.height) / p.width, 0);
  assert.ok(Math.abs(tall - panel.height) < 1e-6);
  // A wider panel: still the panel's height.
  const wide = mediaMapPieces(40, null, { width: 400, height: 640 });
  assert.ok(Math.abs(wide.reduce((sum, p) => sum + (400 * p.height) / p.width, 0) - 640) < 1e-6);
  assert.deepEqual(mediaMapPieces(40, null, { width: 0, height: 0 }), [], 'nothing until the panel has a size');
  const frames = mediaMapPieces(30, { width: 320, height: 180 }, panel);
  assert.equal(frames.length, 15, 'a frame every 2 seconds');
  assert.ok(Math.abs(frames[0].width / frames[0].height - 320 / 180) < 1e-9, 'each the video’s shape');
  assert.equal(mediaMapPieces(3600, { width: 16, height: 9 }, panel).length, 60, 'at most 60 frames');
  assert.deepEqual(mediaMapPieces(0, null, panel), [], 'nothing before the length is known');
});

test('a stretch of sound: as wide as it is loud, or a ruler of its minutes when there is no waveform', () => {
  const colors = { page: 0xffffff, wave: 0x0000ff, tick: 0x888888 };
  // Ten seconds: silent, then loud.
  const peaks = new Float32Array([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  const piece = { id: 0, y: 0, width: 5, height: 10 };
  const w = 20;
  const pixels = drawSoundPiece(peaks, 10, piece, w, 20, colors);
  const blue = (x: number, y: number) => pixels[(y * w + x) * 4 + 2] === 255 && pixels[(y * w + x) * 4] === 0;
  assert.ok(!blue(2, 5), 'quiet: only a thread in the middle');
  assert.ok(blue(2, 15) && blue(17, 15), 'loud: nearly the whole width');
  // No waveform: a long tick at the minute, a short one at 70 seconds.
  const ruler = drawSoundPiece(null, 120, { id: 4, y: 60, width: 5, height: 15 }, w, 30, colors);
  const ink = (x: number, y: number) => ruler[(y * w + x) * 4] !== 255;
  assert.ok(ink(10, 0) && !ink(10, 20), 'the minute’s tick is long');
  assert.ok(ink(2, 20) && !ink(8, 20), 'ten seconds later, a short one');
  // Three hours in 600 pixels (18 seconds a pixel): ticks every 10 seconds, or a minute, would touch, so they are 5 minutes apart
  // (about 17 pixels), every half hour a long one.
  const hours = drawSoundPiece(null, 10_800, { id: 0, y: 0, width: 5, height: 10_800 }, w, 600, colors);
  const marked = (y: number) => hours[(y * w + 2) * 4] !== 255;
  const starts = Array.from({ length: 600 }, (_, y) => y).filter((y) => marked(y) && (y === 0 || !marked(y - 1)));
  assert.equal(starts.length, 36, 'a tick every 5 minutes');
  assert.ok(hours[(100 * w + 10) * 4] !== 255, 'the half hour’s tick (100 pixels down) is long');
  assert.equal(hours[(starts[1]! * w + 10) * 4], 255, 'the others short');
});
