/* cms.inator: gets a picture from someone's computer ready to upload, in their browser. A photo is turned the right way
   up and made no bigger than a page can use; drawing it afresh also leaves its place and camera behind before it's sent.
   The server checks and cleans it again. */
import { kindOf } from '../content/pictures.js';

const LONGEST = 2400, SMALL = 1024 * 1024;

const toBase64 = blob => new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => fail(new Error('This picture couldn\'t be read.')); r.readAsDataURL(blob); });

const made = new WeakSet();   // drawn here, so they're ready as they are, and drawing them again would only blur them
/**
 * A new picture file, no bigger than a page can use, drawn by `paint(canvas, scale)`. `like`: what it's made from, which
 * decides its type. `size` is its full size.
 */
export async function drawn(like, name, { width, height }, paint) {
  const kind = kindOf(new Uint8Array(await like.slice(0, 16).arrayBuffer())), type = kind === 'png' || kind === 'webp' ? 'image/png' : 'image/jpeg', canvas = document.createElement('canvas');
  paint(canvas, Math.min(1, LONGEST / Math.max(width, height)));
  const blob = await new Promise(done => canvas.toBlob(done, type, 0.9)); if (!blob) throw new Error('That couldn\'t be made. Try a smaller copy of the picture.');
  const file = new File([blob], `${name.replace(/\.[^.]*$/, '')}.${type === 'image/png' ? 'png' : 'jpg'}`, { type }); made.add(file);
  return file;
}

/** A file from bytes the site has cleaned already, to send as they are. */
export function asStored(blob, name) { const file = new File([blob], name, { type: blob.type }); made.add(file); return file; }

/** @param {File} file  @returns {Promise<string>} the picture, in base64. */
export async function readyPicture(file) {
  if (made.has(file)) return toBase64(file);
  const kind = kindOf(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  let picture; try { picture = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error(`${file.name} isn't a picture this browser can open. Try a JPEG or PNG copy.`); }
  const { width, height } = picture, scale = Math.min(1, LONGEST / Math.max(width, height));
  // A drawing or screenshot that's small enough goes as it is, so its edges stay sharp.
  if ((kind === 'png' || kind === 'webp') && scale === 1 && file.size <= SMALL) return toBase64(file);
  const canvas = document.createElement('canvas'); canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(done => canvas.toBlob(done, kind === 'png' || kind === 'webp' ? 'image/png' : 'image/jpeg', 0.86));
  if (!blob) throw new Error(`${file.name} couldn't be made ready. Try a smaller copy.`);
  return toBase64(blob);
}
