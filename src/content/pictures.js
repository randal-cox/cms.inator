/* cms.inator: picture files. Checks that a file is the picture it says it is, takes out what it says about where and how
   it was made, and names it by its contents, so a stored picture never changes and an old version keeps its own.
   No file or network access here; runs anywhere. */

export const MAX_PICTURE = 5 * 1024 * 1024, MAX_SIDE = 10_000;
export const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export class BadPicture extends Error { constructor(message) { super(message); this.name = 'BadPicture'; } }

const join = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const cut = () => { throw new BadPicture('This picture is damaged or cut short. Try saving it again from where you got it.'); };

/** The way up a camera says a picture is (1 is upright), from its Exif. */
function turned(b) {
  if (ascii(b, 0, 6) !== 'Exif\0\0') return 1;
  const v = new DataView(b.buffer, b.byteOffset + 6, b.length - 6), little = v.getUint16(0) === 0x4949, at = v.getUint32(4, little);
  for (let i = 0, n = v.getUint16(at, little); i < n; i++) if (v.getUint16(at + 2 + i * 12, little) === 0x0112) return v.getUint16(at + 10 + i * 12, little);
  return 1;
}

function jpeg(b) {
  const parts = [b.subarray(0, 2)]; let i = 2, size = null, drawn = false;
  for (;;) {
    if (b[i] !== 0xff) cut();
    while (b[i + 1] === 0xff) i++;
    const m = b[i + 1]; if (m === undefined) cut();
    if (m === 0xd9) { parts.push(b.subarray(i, i + 2)); break; }   // the end; anything after it isn't the picture
    const n = b[i + 2] << 8 | b[i + 3], end = i + 2 + n; if (!(n >= 2) || end > b.length) cut();
    const body = b.subarray(i + 4, end);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) size = { height: body[1] << 8 | body[2], width: body[3] << 8 | body[4] };
    if (m === 0xe1) { let way = 1; try { way = turned(body); } catch { /* unreadable, so it goes with the rest */ } if (way > 1 && way <= 8) throw new BadPicture('This picture is stored on its side. Upload it from the editor, which turns it, or save it the right way up first.'); }
    // Kept: what's needed to draw it, and its colours. Cameras, places, dates, comments, and thumbnails are in the others.
    if (!(m >= 0xe0 && m <= 0xef || m === 0xfe) || m === 0xe0 || m === 0xee || (m === 0xe2 && ascii(body, 0, 11) === 'ICC_PROFILE')) parts.push(b.subarray(i, end));
    i = end;
    if (m === 0xda) { drawn = true; const from = i; while (i < b.length && !(b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++; parts.push(b.subarray(from, i)); }
  }
  if (!drawn) cut();
  return { ext: 'jpg', ...size, bytes: join(parts) };
}

const PNG = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD']);
function png(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), parts = [b.subarray(0, 8)]; let i = 8, size = null, drawn = false;
  for (;;) {
    if (i + 12 > b.length) cut();
    const end = i + 12 + v.getUint32(i), kind = ascii(b, i + 4, 4); if (end > b.length) cut();
    if (kind === 'IHDR') size = { width: v.getUint32(i + 8), height: v.getUint32(i + 12) };
    if (kind === 'IDAT') drawn = true;
    if (PNG.has(kind)) parts.push(b.subarray(i, end));
    i = end;
    if (kind === 'IEND') break;
  }
  if (!drawn) cut();
  return { ext: 'png', ...size, bytes: join(parts) };
}

function webp(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), last = Math.min(b.length, 8 + v.getUint32(4, true)), parts = [b.slice(0, 12)]; let size = null, drawn = false;
  for (let i = 12; i + 8 <= last;) {
    const kind = ascii(b, i, 4), n = v.getUint32(i + 4, true), end = i + 8 + n + (n & 1), d = i + 8; if (d + n > b.length) cut();
    let part = b.slice(i, d + n); if (n & 1) part = join([part, new Uint8Array(1)]);
    if (kind === 'VP8X') { size = { width: 1 + (v.getUint32(d + 4, true) & 0xffffff), height: 1 + (v.getUint32(d + 6, true) >>> 8) }; part[8] &= ~0x0c; }   // and it no longer says it has Exif or XMP
    if (kind === 'VP8 ') { drawn = true; size ??= { width: v.getUint16(d + 6, true) & 0x3fff, height: v.getUint16(d + 8, true) & 0x3fff }; }
    if (kind === 'VP8L') { drawn = true; const bits = v.getUint32(d + 1, true); size ??= { width: 1 + (bits & 0x3fff), height: 1 + (bits >>> 14 & 0x3fff) }; }
    if (kind === 'ANMF') drawn = true;
    if (['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(kind)) parts.push(part);
    i = end;
  }
  if (!drawn) cut();
  const bytes = join(parts); new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  return { ext: 'webp', ...size, bytes };
}

/** What kind of picture these bytes are ('jpg', 'png', 'webp'), or null. Never by the file's name. */
export const kindOf = b => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg' : ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n' ? 'png' : ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' ? 'webp' : null);

/** A picture with nothing in it but the picture: { ext, width, height, bytes }. BadPicture says why not, in words. */
export function cleanPicture(b) {
  if (b.length > MAX_PICTURE) throw new BadPicture('That picture is over 5 MB. Save a smaller copy, and upload that.');
  const kind = kindOf(b);
  if (!kind) throw new BadPicture('Pictures have to be JPEG, PNG, or WebP files.');
  let p; try { p = { jpg: jpeg, png, webp }[kind](b); } catch (e) { if (e instanceof RangeError) cut(); throw e; }
  if (!p.width || !p.height) cut();
  if (Math.max(p.width, p.height) > MAX_SIDE) throw new BadPicture(`That picture is ${p.width} by ${p.height}. The longest side can be ${MAX_SIDE}.`);
  return p;
}

/** The name a picture is stored under: what it was called, its size, and a fingerprint of its contents. The editor adds
    "__2" to tell two apart until then, and that's dropped. */
export async function pictureName(called, { ext, width, height, bytes }) {
  const base = called.replace(/^.*\//, '').replace(/\.[^.]*$/, '').replace(/__\d+$/, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'picture';
  const print = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 8).map(x => x.toString(16).padStart(2, '0')).join('');
  return `${base}-${width}x${height}-${print}.${ext}`;
}
/** The size in such a name, or null: so a page can leave room for a picture without opening it. */
export const sizeIn = path => { const m = /-(\d+)x(\d+)-[0-9a-f]{16}\.[a-z]+$/.exec(path); return m && { width: Number(m[1]), height: Number(m[2]) }; };

/** A pattern for the site's own picture addresses in any text. `address` is where they're served, such as "/uploads". */
export const pictureLinks = address => new RegExp(`(?<![\\p{L}\\p{N}_/.:-])${address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/((?:[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.%-]*/)*[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.%-]*[\\p{L}\\p{N}_])`, 'gu');
/** An address in a text as the name it stands for: caf%C3%A9.png is café.png. */
export const plainAddress = p => { try { return decodeURI(p); } catch { return p; } };
/** A text with one of the site's own pictures changed for another, wherever it's used. */
export const swapPicture = (text, address, from, to) => text.replace(pictureLinks(address), p => (plainAddress(p) === plainAddress(from) ? to : p));
/** The site's own pictures that a text uses, each once. */
export const picturesIn = (text, address) => [...new Set([...text.matchAll(pictureLinks(address))].map(m => plainAddress(m[0])))];
