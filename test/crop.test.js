// Cropping and turning pictures: the sums, and what happens to the entry. How it draws is checked in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragCorner, moveBox, shapeBox, SHAPES, turnBox, turnedSize, wholeOf, wholePixels } from '../src/editor/crop.js';
import { pictureName, swapPicture } from '../src/content/pictures.js';

const size = { width: 1600, height: 1000 }, box = { x: 100, y: 200, width: 300, height: 400 };
const inside = (b, s) => b.x >= -1e-6 && b.y >= -1e-6 && b.x + b.width <= s.width + 1e-6 && b.y + b.height <= s.height + 1e-6 && b.width > 0 && b.height > 0;

test('turning takes the crop with the picture, and four turns come back', () => {
  assert.deepEqual(turnBox(box, size), { x: 400, y: 100, width: 400, height: 300 }); assert.deepEqual(turnedSize(size, 3), { width: 1000, height: 1600 });
  let b = box, s = size; for (let i = 0; i < 4; i++) { b = turnBox(b, s); s = turnedSize(s, 1); assert.ok(inside(b, s)); } assert.deepEqual([b, s], [box, size]);
});

test('a crop is moved and stretched only on the picture, with the other corner still', () => {
  assert.deepEqual(moveBox(box, 9999, -9999, size), { ...box, x: 1300, y: 0 });
  assert.deepEqual(dragCorner(box, 'se', { x: 500, y: 700 }, size), { x: 100, y: 200, width: 400, height: 500 });
  assert.deepEqual(dragCorner(box, 'nw', { x: -50, y: 250 }, size), { x: 0, y: 250, width: 400, height: 350 });
  assert.deepEqual(dragCorner(box, 'se', { x: 0, y: 0 }, size), { x: 100, y: 200, width: 16, height: 16 }, 'never turned inside out');
  let seed = 7; const any = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 4000; i++) {
    const s = { width: 1 + any(900), height: 1 + any(900) }, shape = SHAPES[any(SHAPES.length)][1], c = ['nw', 'ne', 'sw', 'se'][any(4)], from = shapeBox(wholeOf(s), shape);
    const b = dragCorner(from, c, { x: any(2000) - 500, y: any(2000) - 500 }, s, shape); assert.ok(inside(b, s), JSON.stringify({ s, shape, c, b }));
    if (shape) assert.ok(Math.abs(b.width / b.height - shape) < 1e-6); if (c === 'se') assert.ok(Math.abs(b.x - from.x) + Math.abs(b.y - from.y) < 1e-6);
    const w = wholePixels(b, s); assert.ok(inside(w, s) && Object.values(w).every(Number.isInteger));
  }
});

test('a shape is the largest that fits, in the middle', () => { assert.deepEqual(shapeBox(wholeOf(size), 1), { x: 300, y: 0, width: 1000, height: 1000 }); assert.equal(shapeBox(box, null), box); });

test('changing a picture changes it everywhere in the entry, and nothing that only looks like it', () => {
  const t = 'cover: /uploads/a.jpg\n![x](/uploads/a.jpg) /uploads/a.jpg.png https://else.example/uploads/a.jpg /uploads/b/a.jpg';
  assert.equal(swapPicture(t, '/uploads', '/uploads/a.jpg', '/uploads/$&.jpg'), 'cover: /uploads/$&.jpg\n![x](/uploads/$&.jpg) /uploads/a.jpg.png https://else.example/uploads/a.jpg /uploads/b/a.jpg');
});

test('the number that tells two apart while they wait isn\'t kept', async () => {
  const p = { ext: 'jpg', width: 4, height: 3, bytes: new Uint8Array([1]) }; assert.equal(await pictureName('/uploads/steps__2.jpg', p), await pictureName('steps.jpg', p)); assert.match(await pictureName('route-66.jpg', p), /^route-66-4x3-/);
});
