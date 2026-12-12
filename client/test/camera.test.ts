// The camera's arithmetic (src/view/camera.ts): document points to canvas pixels, zoom, pan, fit, clamp.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Camera, clampFlowAxis, CSS_PX_PER_POINT, MIN_PAGE_CSS, zoomAnchor, zoomPercent } from '../src/view/camera.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test('scale is device pixels per point: zoom x 96/72 x dpr', () => {
  const c = new Camera();
  near(c.scale, 96 / 72);
  c.zoom = 2;
  c.dpr = 1.5;
  near(c.scale, 2 * CSS_PX_PER_POINT * 1.5);
});

test('toDocument maps CSS pixels through zoom and the view origin', () => {
  const c = new Camera();
  c.x = 100;
  c.y = 50;
  c.zoom = 2;
  const p = c.toDocument(96, 48);
  near(p.x, 100 + 96 / (2 * CSS_PX_PER_POINT));
  near(p.y, 50 + 48 / (2 * CSS_PX_PER_POINT));
  assert.deepEqual(new Camera().toDocument(0, 0), { x: 0, y: 0 });
  assert.equal(new Camera().toDocument(96, 0).x, 72, 'at 100% 96 CSS px are 72 points');
});

test('zoomAt keeps the document point under the cursor fixed', () => {
  const c = new Camera();
  c.x = 30;
  c.y = -10;
  const before = c.toDocument(200, 120);
  c.zoomAt(200, 120, 3);
  near(c.zoom, 3);
  const after = c.toDocument(200, 120);
  near(after.x, before.x);
  near(after.y, before.y);
  c.zoomAt(5, 5, 1 / 6);
  const again = c.toDocument(5, 5);
  near(c.zoom, 0.5);
  assert.ok(Number.isFinite(again.x));
});

test('zoomAt clamps the zoom, and at the limit the view does not drift', () => {
  const c = new Camera();
  c.maxZoom = 4;
  c.zoomAt(10, 10, 100);
  assert.equal(c.zoom, 4);
  const { x, y } = c;
  c.zoomAt(300, 200, 2); // already at the limit: nothing changes
  assert.equal(c.zoom, 4);
  near(c.x, x);
  near(c.y, y);
  c.minZoom = 0.25;
  c.zoomAt(0, 0, 1e-9);
  assert.equal(c.zoom, 0.25);
});

test('panBy moves by CSS pixels, converted to points at the current zoom', () => {
  const c = new Camera();
  c.panBy(96, -48);
  near(c.x, 72);
  near(c.y, -36);
  c.zoom = 2;
  c.panBy(96, 0);
  near(c.x, 72 + 36);
  c.panBy(0, 0);
  near(c.y, -36);
});

test('fit shows the whole rectangle, centred, limited by the tighter axis', () => {
  const c = new Camera();
  // A wide box in a square view: width limits.
  c.fit({ x: 10, y: 20, width: 200, height: 50 }, 448, 448, 24);
  near(c.zoom, (448 - 48) / (200 * CSS_PX_PER_POINT));
  const topLeft = c.toDocument(0, 0);
  const bottomRight = c.toDocument(448, 448);
  near((topLeft.x + bottomRight.x) / 2, 110);
  near((topLeft.y + bottomRight.y) / 2, 45);
  assert.ok(topLeft.x < 10 && bottomRight.x > 210);
  // A tall box: height limits.
  c.fit({ x: 0, y: 0, width: 50, height: 200 }, 448, 448, 0);
  near(c.zoom, 448 / (200 * CSS_PX_PER_POINT));
});

test('sideRoom is how far clamp lets the view move sideways, with its own padding, and 0 when the pages fit', () => {
  const bounds = { x: 0, y: 0, width: 612, height: 792 };
  for (const [zoom, paddingX] of [[1.5, 24], [1.5, 8], [1.2, 0], [0.5, 24]] as const) {
    const camera = new Camera();
    camera.zoom = zoom;
    camera.x = -1e6;
    camera.clamp(bounds, 800, 600, 24, paddingX);
    const left = camera.x;
    camera.x = 1e6;
    camera.clamp(bounds, 800, 600, 24, paddingX);
    const movedCss = (camera.x - left) * zoom * CSS_PX_PER_POINT;
    assert.ok(Math.abs(movedCss - camera.sideRoom(bounds, 800, paddingX)) < 1e-6, `zoom ${zoom}, padding ${paddingX}`);
  }
  const fits = new Camera();
  fits.zoom = 0.5;
  assert.equal(fits.sideRoom(bounds, 800, 24), 0);
  // The vertical padding is unchanged when only the sideways one is given.
  const tall = new Camera();
  tall.y = -1e6;
  tall.clamp(bounds, 800, 600, 24, 8);
  assert.ok(Math.abs(tall.y - -24 / CSS_PX_PER_POINT) < 1e-9);
});

test('fit respects the zoom limits, and default padding is 24 px', () => {
  const c = new Camera();
  c.maxZoom = 1;
  c.fit({ x: 0, y: 0, width: 10, height: 10 }, 1000, 1000);
  assert.equal(c.zoom, 1);
  c.minZoom = 0.5;
  c.fit({ x: 0, y: 0, width: 1e6, height: 1e6 }, 1000, 1000);
  assert.equal(c.zoom, 0.5);
  const d = new Camera();
  d.fit({ x: 0, y: 0, width: 100, height: 100 }, 300, 300);
  near(d.zoom, (300 - 48) / (100 * CSS_PX_PER_POINT));
});

test('clamp keeps the view within the content plus padding', () => {
  const bounds = { x: 0, y: 0, width: 1000, height: 2000 };
  const c = new Camera(); // 400x300 CSS px view = 300x225 points at 100%
  c.x = -500;
  c.y = -500;
  c.clamp(bounds, 400, 300, 24);
  near(c.x, -18); // 24 CSS px = 18 points of margin
  near(c.y, -18);
  c.x = 5000;
  c.y = 5000;
  c.clamp(bounds, 400, 300, 24);
  near(c.x, 1000 + 18 - 300);
  near(c.y, 2000 + 18 - 225);
  c.x = 200;
  c.y = 300;
  c.clamp(bounds, 400, 300, 24);
  assert.deepEqual([c.x, c.y], [200, 300], 'inside: untouched');
});

test('clamp centres a document smaller than the view, per axis', () => {
  const c = new Camera();
  c.x = 999;
  c.y = 999;
  // 100x100 points in an 800x600 CSS view (600x450 points): centred on both axes.
  c.clamp({ x: 0, y: 0, width: 100, height: 100 }, 800, 600, 24);
  near(c.x, 50 - 300);
  near(c.y, 50 - 225);
  // Wide in x only.
  const d = new Camera();
  d.x = 999;
  d.y = 9999;
  d.clamp({ x: 0, y: 0, width: 100, height: 5000 }, 800, 600, 0);
  near(d.x, 50 - 300);
  near(d.y, 5000 - 450);
});

test('clampToStart keeps text at the top-left corner, with padding only past its end', () => {
  const c = new Camera(); // 400x300 CSS px view = 300x225 points at 100%
  // Text shorter and narrower than the view sits at its start, not in the middle.
  c.x = -500;
  c.y = 999;
  c.clampToStart({ x: 0, y: 0, width: 100, height: 100 }, 400, 300, 24);
  assert.deepEqual([c.x, c.y], [0, 0]);
  // Nothing before the start is shown, even with padding; the end may be scrolled 24 CSS px (18 points) past.
  const bounds = { x: 0, y: -10, width: 1000, height: 2000 };
  c.x = -50;
  c.y = -50;
  c.clampToStart(bounds, 400, 300, 24);
  assert.deepEqual([c.x, c.y], [0, -10]);
  c.x = 5000;
  c.y = 5000;
  c.clampToStart(bounds, 400, 300, 24);
  near(c.x, 1000 + 18 - 300);
  near(c.y, -10 + 2000 + 18 - 225);
});

test('clamp ignores empty bounds and follows the zoom', () => {
  const c = new Camera();
  c.x = 77;
  c.clamp({ x: 0, y: 0, width: 0, height: 100 }, 100, 100);
  c.clamp({ x: 0, y: 0, width: 100, height: -1 }, 100, 100);
  assert.equal(c.x, 77);
  c.zoom = 2; // a 400 px view is 150 points, padding 12 px = 4.5 points
  c.x = -1000;
  c.clamp({ x: 0, y: 0, width: 1000, height: 1000 }, 400, 400, 12);
  near(c.x, -(12 / (2 * CSS_PX_PER_POINT)));
});

test('scrollPastEnd lets the view run half a screen past the end, and is off by default', () => {
  const c = new Camera();
  const bounds = { x: 0, y: 0, width: 600, height: 5000 };
  const pointsPerCss = 1 / (c.zoom * CSS_PX_PER_POINT);
  const view = 800 * pointsPerCss;
  c.y = 1e9;
  c.clamp(bounds, 800, 800);
  near(c.y, 5000 + 24 * pointsPerCss - view);
  c.scrollPastEnd = true;
  c.y = 1e9;
  c.clamp(bounds, 800, 800);
  near(c.y, 5000 + 24 * pointsPerCss - view / 2);
  c.y = -1e9;
  c.clamp(bounds, 800, 800);
  near(c.y, -24 * pointsPerCss);
});

test('scrollPastEnd also applies to text that starts at the top-left corner', () => {
  const c = new Camera();
  c.scrollPastEnd = true;
  const pointsPerCss = 1 / (c.zoom * CSS_PX_PER_POINT);
  c.y = 1e9;
  c.clampToStart({ x: 0, y: 0, width: 600, height: 5000 }, 800, 800);
  near(c.y, 5000 + 24 * pointsPerCss - 400 * pointsPerCss);
});

test('scrollPastEnd leaves a document that fits in the view centered', () => {
  const c = new Camera();
  c.scrollPastEnd = true;
  const bounds = { x: 0, y: 0, width: 600, height: 300 };
  c.y = 1e9;
  c.clamp(bounds, 800, 800);
  const above = c.y;
  c.y = -1e9;
  c.clamp(bounds, 800, 800);
  near(c.y, above); // the same place wherever the view was: the document is centered
  const off = new Camera();
  off.clamp(bounds, 800, 800);
  near(c.y, off.y);
});

test('zoom shows as a whole percentage, with a decimal below 10%', () => {
  assert.equal(zoomPercent(1), 100);
  assert.equal(zoomPercent(0.333), 33);
  assert.equal(zoomPercent(0.08), 8);
  assert.equal(zoomPercent(0.002), 0.2);
});

test('Flow: the text starts at the top of the view, its end may come up to the middle, and it is never centred', () => {
  // A view 600 points tall over text from 0 to 2000, 18 points of padding above it.
  assert.equal(clampFlowAxis(0, 0, 2000, 600, 0.5, 18), 0, 'at the top, where it starts');
  assert.equal(clampFlowAxis(-1000, 0, 2000, 600, 0.5, 18), -18, 'the start comes down only by the padding');
  assert.equal(clampFlowAxis(-1000, 0, 2000, 600, 0.5, 300), -300, 'typewriter scrolling lets the start come down to the middle');
  assert.equal(clampFlowAxis(5000, 0, 2000, 600, 0.5, 18), 1700, 'the end goes up at most to the middle');
  assert.equal(clampFlowAxis(5000, 0, 2000, 600, 1, 18), 1400, 'without scrolling past the end, the end stays at the bottom');
  // Shorter than the view: it stays at the top rather than being centred.
  assert.equal(clampFlowAxis(0, 0, 200, 600, 0.5, 18), 0);
  assert.equal(clampFlowAxis(-150, 0, 200, 600, 0.5, 18), -18);
  assert.equal(clampFlowAxis(100, 0, 200, 600, 1, 18), 0, 'not past its start without scrolling past the end');
});

test('Flow: clampFlow centres the column across the view', () => {
  const camera = new Camera();
  camera.zoom = 1;
  camera.x = 999;
  camera.y = -5000;
  camera.scrollPastEnd = true;
  const cssWidth = 1200;
  const cssHeight = 800;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, cssWidth, cssHeight);
  const viewWidth = cssWidth / CSS_PX_PER_POINT;
  assert.equal(camera.x, 250 - viewWidth / 2);
  assert.equal(camera.y, -24 / CSS_PX_PER_POINT, 'the start sits just below the top, by the padding');
  camera.y = -5000;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, cssWidth, cssHeight, true, 0.5);
  assert.equal(camera.y, -cssHeight / CSS_PX_PER_POINT / 2, 'with typewriter scrolling, down to the middle');
});

test('Flow: typewriter scrolling lets the end come up to the middle even without scrolling past the end', () => {
  const camera = new Camera();
  camera.zoom = 1;
  camera.scrollPastEnd = false;
  const view = 800 / CSS_PX_PER_POINT;
  camera.y = 1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800);
  assert.equal(camera.y, 3000 - view, 'the end stays at the bottom');
  camera.y = 1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, false, 0.5);
  assert.equal(camera.y, 3000 - view / 2, 'the last line can be centred');
});

test('Flow: with the typewriter line near the top, the first and last lines can both reach it', () => {
  const camera = new Camera();
  camera.zoom = 1;
  camera.scrollPastEnd = true;
  const view = 800 / CSS_PX_PER_POINT;
  camera.y = -1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, 0.15);
  assert.ok(Math.abs(camera.y - -view * 0.15) < 1e-9, 'the start comes down only to the line, not to the middle');
  camera.y = 1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, 0.15);
  assert.ok(Math.abs(camera.y - (3000 - view * 0.15)) < 1e-9, 'the end goes up past the middle, to the line');
  camera.y = 1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, 2 / 3);
  assert.equal(camera.y, 3000 - view / 2, 'a line below the middle still lets the end come up to the middle when scrolling past the end');
});

test('Flow: keeping the caret still across lets the column move sideways, as far as bringing either edge to the middle', () => {
  const camera = new Camera();
  camera.zoom = 1;
  const half = 1200 / CSS_PX_PER_POINT / 2;
  camera.x = 100 - half; // the caret, 100 pt into the column, at the middle of the view
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, 0.5, 24, true);
  assert.equal(camera.x, 100 - half, 'the column is left where the caret put it');
  camera.x = 1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, 0.5, 24, true);
  assert.equal(camera.x, 500 - half, 'no further than the right edge at the middle');
  camera.x = -1e6;
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, 0.5, 24, true);
  assert.equal(camera.x, -half, 'no further than the left edge at the middle');
  camera.clampFlow({ x: 0, y: 0, width: 500, height: 3000 }, 1200, 800, true, false, 24, true);
  assert.equal(camera.x, 250 - half, 'without typewriter scrolling the column is centred again');
});

test('All Pages fits a short document whole, centered', () => {
  const camera = new Camera();
  const page = { x: 0, y: 0, width: 612, height: 792 };
  const bounds = { x: 0, y: 0, width: 612, height: 3 * 792 + 40 };
  camera.fitAll(bounds, page, 1200, 800);
  const zoomY = (800 - 48) / (bounds.height * CSS_PX_PER_POINT);
  assert.ok(Math.abs(camera.zoom - zoomY) < 1e-9, 'the three pages fit the height');
  assert.ok(Math.abs(camera.toDocument(600, 400).y - bounds.height / 2) < 1e-6, 'centered on the document');
});

test('All Pages on a long document keeps pages legible and stays on the page being read', () => {
  const camera = new Camera();
  const gap = 20;
  const page = (n: number) => ({ x: 0, y: n * (792 + gap), width: 612, height: 792 });
  const bounds = { x: 0, y: 0, width: 612, height: 112 * (792 + gap) };
  const reading = page(55);
  camera.fitAll(bounds, reading, 1440, 800);
  assert.ok(Math.abs(reading.height * camera.zoom * CSS_PX_PER_POINT - MIN_PAGE_CSS) < 1e-6, 'a page is as small as it gets, no smaller');
  assert.ok(camera.zoom > camera.minZoom * 2, 'nowhere near 1%');
  const middle = camera.toDocument(720, 400);
  assert.ok(middle.y >= reading.y && middle.y <= reading.y + reading.height, 'page 56 is in the middle of the view');
});

test('clamp with top: pages shorter than the view sit at its top, not in the middle (a phone at page width)', () => {
  const camera = new Camera();
  camera.zoom = 0.46;
  const page = { x: 0, y: 0, width: 612, height: 792 };
  // 390 × 730 CSS px: the page is about 486 px tall.
  camera.y = 300;
  camera.clamp(page, 390, 730, 24, 24, true);
  const pointsPerCss = 1 / (camera.zoom * CSS_PX_PER_POINT);
  near(camera.y, -24 * pointsPerCss);
  // Without it (a picture, a drawing), it is centred.
  camera.clamp(page, 390, 730, 24, 24);
  assert.ok(camera.y < -100 * pointsPerCss, 'centred, far below the top');
  // A page taller than the view scrolls as before, with or without.
  camera.zoom = 2;
  camera.y = 200;
  camera.clamp(page, 390, 730, 24, 24, true);
  near(camera.y, 200);
});

test('a zoom keeps the caret where it is while it is in view, else the middle of the view', () => {
  assert.deepEqual(zoomAnchor({ x: 120, y: 40 }, 800, 600), { x: 120, y: 40 });
  assert.deepEqual(zoomAnchor({ x: 120, y: 900 }, 800, 600), { x: 400, y: 300 }, 'scrolled away from the caret');
  assert.deepEqual(zoomAnchor(null, 800, 600), { x: 400, y: 300 });
});
