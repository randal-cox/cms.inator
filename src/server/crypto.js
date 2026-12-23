/* cms.inator: random tokens and hashes, with the Web Crypto that browsers, Workers, and Node share. */
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** A text scrambled with a key. Without the key, it can't be found by trying every text there is, as an internet address could be. */
export async function keyed(key, text) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)));
}

/** Eight random digits, each equally likely. */
export function randomCode() {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4_200_000_000);   // the largest multiple of 10^8 that fits
  return String(n[0] % 100_000_000).padStart(8, '0');
}
