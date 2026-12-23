/* cms.inator: cropping and turning a picture, in the browser it's being written in. The picture itself isn't changed: this
   gives a new one, and stored pictures never change. The sums come first, and also run in Node; the dialog needs a page. */
import { drawn } from './pictures.js';

/** The shapes to choose from: width over height. null: any shape. */
export const SHAPES = [['Any shape', null], ['Square', 1], ['Wide (16:9)', 16 / 9], ['Photo (3:2)', 3 / 2], ['Upright (2:3)', 2 / 3], ['Portrait (4:5)', 4 / 5]];
const LEAST = 16;   // pixels, unless the picture is smaller
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

/** The size of a picture after so many quarter turns to the right. */
export const turnedSize = ({ width, height }, turns) => (turns % 2 ? { width: height, height: width } : { width, height });
export const wholeOf = ({ width, height }) => ({ x: 0, y: 0, width, height });
/** Where a crop lands when the picture it's on, of this size, is turned a quarter to the right. */
export const turnBox = (b, size) => ({ x: size.height - b.y - b.height, y: b.x, width: b.height, height: b.width });
/** Move a crop, keeping it on the picture. */
export const moveBox = (b, dx, dy, size) => ({ ...b, x: clamp(b.x + dx, 0, size.width - b.width), y: clamp(b.y + dy, 0, size.height - b.height) });
/** The largest crop of a shape that fits inside this one, with the same middle. */
export function shapeBox(b, shape) {
  if (!shape) return b;
  const width = Math.min(b.width, b.height * shape), height = width / shape;
  return { x: b.x + (b.width - width) / 2, y: b.y + (b.height - height) / 2, width, height };
}
/** Drag a corner ('nw', 'ne', 'sw', 'se') to a point. The opposite corner stays where it is. */
export function dragCorner(b, corner, to, size, shape = null) {
  const west = corner[1] === 'w', north = corner[0] === 'n', ax = west ? b.x + b.width : b.x, ay = north ? b.y + b.height : b.y;
  const mostX = west ? ax : size.width - ax, mostY = north ? ay : size.height - ay;
  let width = clamp(west ? ax - to.x : to.x - ax, Math.min(LEAST, mostX), mostX), height = clamp(north ? ay - to.y : to.y - ay, Math.min(LEAST, mostY), mostY);
  if (shape) { width = Math.min(Math.max(width, height * shape), mostX, mostY * shape); height = width / shape; }
  return { x: west ? ax - width : ax, y: north ? ay - height : ay, width, height };
}
/** A crop in whole pixels, still on the picture. */
export function wholePixels(b, size) {
  const x = clamp(Math.round(b.x), 0, size.width - 1), y = clamp(Math.round(b.y), 0, size.height - 1);
  return { x, y, width: clamp(Math.round(b.width), 1, size.width - x), height: clamp(Math.round(b.height), 1, size.height - y) };
}

/**
 * Ask how to crop and turn a picture.
 * @param {{ source: Blob, name: string, turns?: number, box?: object }} o  `source` is the original, and the rest how it was cut last time.
 * @returns {Promise<{ file: File, turns: number, box: object } | null>}  null if they changed nothing, or cancelled.
 */
export async function cropPicture({ source, name, turns = 0, box = null }) {
  let picture; try { picture = await createImageBitmap(source, { imageOrientation: 'from-image' }); } catch { throw new Error('This picture couldn\'t be opened.'); }
  const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
  let size = turnedSize(picture, turns), b = box ?? wholeOf(size), shape = null;

  const canvas = el('canvas', { class: 'cms-crop-picture', 'aria-hidden': 'true' }), said = el('p', { class: 'cms-crop-size', role: 'status' }), wrong = el('p', { class: 'cms-bad', role: 'alert' });
  const frame = el('div', { class: 'cms-crop-box', tabindex: '0', role: 'group', 'aria-label': 'The part to keep. Arrow keys move it.' });
  const corners = [['nw', 'Top left'], ['ne', 'Top right'], ['sw', 'Bottom left'], ['se', 'Bottom right']].map(([c, label]) => el('button', { type: 'button', class: `cms-crop-corner cms-crop-${c}`, 'data-corner': c, 'aria-label': `${label} corner. Arrow keys move it.` }));
  frame.append(...corners);
  const stage = el('div', { class: 'cms-crop-stage' }, canvas, frame), shapes = el('select', { id: 'cms-crop-shape' }, ...SHAPES.map(([label], i) => el('option', { value: i }, label)));
  const button = (label, act, cls) => { const x = el('button', { type: 'button', ...(cls && { class: cls }) }, label); x.addEventListener('click', act); return x; };
  const use = button('Use this', finish, 'di-primary');
  const dialog = el('dialog', { class: 'di-editor cms-crop', 'aria-labelledby': 'cms-crop-title' }, el('h2', { id: 'cms-crop-title' }, 'Crop or turn'), el('div', { class: 'cms-crop-tools' }, button('Turn left', () => turn(3)), button('Turn right', () => turn(1)),
    el('label', { for: 'cms-crop-shape' }, 'Shape'), shapes, button('Whole picture', () => { b = shapeBox(wholeOf(size), shape); place(); })), stage, said, wrong,
  el('p', { class: 'cms-crop-note' }, 'This makes a new picture for this entry. The original stays as it is.'), el('div', { class: 'cms-crop-tools' }, use, button('Cancel', () => dialog.close())));

  /** Draw the picture as it's turned. `cut`: only this part of it. */
  function paint(on, scale, cut = wholeOf(size)) {
    on.width = Math.max(1, Math.round(cut.width * scale)); on.height = Math.max(1, Math.round(cut.height * scale));
    const c = on.getContext('2d'); c.imageSmoothingQuality = 'high'; c.scale(on.width / cut.width, on.height / cut.height); c.translate(-cut.x, -cut.y);
    if (turns === 1) c.translate(size.width, 0); if (turns === 2) c.translate(size.width, size.height); if (turns === 3) c.translate(0, size.height);
    c.rotate(turns * Math.PI / 2); c.drawImage(picture, 0, 0);
  }
  function place() {
    for (const [k, of] of [['left', b.x / size.width], ['top', b.y / size.height], ['width', b.width / size.width], ['height', b.height / size.height]]) frame.style[k] = `${of * 100}%`;
    const w = wholePixels(b, size); said.textContent = `${w.width} by ${w.height} pixels`;
  }
  const show = () => { paint(canvas, Math.min(1, 1400 / Math.max(size.width, size.height))); place(); };
  function turn(n) { for (; n; n--) { b = turnBox(b, size); turns = (turns + 1) % 4; size = turnedSize(picture, turns); } b = shapeBox(b, shape); show(); }
  shapes.addEventListener('change', () => { shape = SHAPES[Number(shapes.value)][1]; b = shapeBox(b, shape); place(); });

  // Pointer, pen, or finger; and the arrow keys, with Shift for bigger steps.
  frame.addEventListener('pointerdown', e => {
    if (e.button) return;
    const corner = e.target.dataset.corner, from = b, start = [e.clientX, e.clientY], r = canvas.getBoundingClientRect(), per = size.width / r.width, held = corner ? e.target : frame;
    const drag = m => {
      const dx = (m.clientX - start[0]) * per, dy = (m.clientY - start[1]) * per;
      b = corner ? dragCorner(from, corner, { x: (corner[1] === 'w' ? from.x : from.x + from.width) + dx, y: (corner[0] === 'n' ? from.y : from.y + from.height) + dy }, size, shape) : moveBox(from, dx, dy, size); place();
    };
    const end = () => { for (const [k, f] of [['pointermove', drag], ['pointerup', end], ['pointercancel', end]]) held.removeEventListener(k, f); };
    held.setPointerCapture(e.pointerId); for (const [k, f] of [['pointermove', drag], ['pointerup', end], ['pointercancel', end]]) held.addEventListener(k, f);
    e.preventDefault(); held.focus();
  });
  frame.addEventListener('keydown', e => {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!way) return;
    const step = Math.max(1, Math.round(Math.max(size.width, size.height) / (e.shiftKey ? 20 : 200))), [dx, dy] = way.map(n => n * step), c = e.target.dataset.corner;
    if (!c) b = moveBox(b, dx, dy, size);
    else if (shape) { const grow = (dx * (c[1] === 'w' ? -1 : 1) + dy * (c[0] === 'n' ? -1 : 1)), w = b.width + grow, h = w / shape; b = dragCorner(b, c, { x: c[1] === 'w' ? b.x + b.width - w : b.x + w, y: c[0] === 'n' ? b.y + b.height - h : b.y + h }, size, shape); }
    else b = dragCorner(b, c, { x: (c[1] === 'w' ? b.x : b.x + b.width) + dx, y: (c[0] === 'n' ? b.y : b.y + b.height) + dy }, size);
    e.preventDefault(); place();
  });

  let result = null;
  async function finish() {
    const cut = wholePixels(b, size);
    if (!turns && cut.width === size.width && cut.height === size.height && !box) { dialog.close(); return; }
    use.disabled = true;
    try { result = { file: await drawn(source, name, cut, (on, scale) => paint(on, scale, cut)), turns, box: cut }; dialog.close(); }
    catch (e) { wrong.textContent = e.message; use.disabled = false; }
  }
  document.body.append(dialog); show(); dialog.showModal();
  await new Promise(done => dialog.addEventListener('close', done, { once: true }));
  dialog.remove(); picture.close();
  return result;
}
