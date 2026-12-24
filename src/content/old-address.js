/* cms.inator: a whole address an entry used to have, on this site or the one it came from: "/2024/05/tying-up/" in `formerly`. Anyone who may edit an entry can
   write one, so it has to be one that can't get in the way of the site's own files, or say anything about a private area. Runs anywhere. */
import { canonicalPath } from './groups.js';

const OWN = /^\/(?:account|api|cms|search|sim|theme|you)(?:\/|$)/i, PART = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_~,'!()-]*$/u, LAST = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_~,'!()-]*(?:\.html?)?$/iu;
/** @returns {{ address: string, file: string } | null}  As links write it, and the file that answers there; null if it can't be used. */
export function oldAddress(written, { groups, media = null }) {
  if (typeof written !== 'string' || !written.startsWith('/') || written.length > 1500) return null;
  const path = canonicalPath(written)?.normalize('NFC'); if (!path || path === '/' || path.length > 400 || OWN.test(path) || groups.gatesFor(path.endsWith('/') ? path : path + '/').length || groups.gatesFor(path.toLowerCase() + '/').length) return null;
  if (media && (path.toLowerCase() + '/').startsWith(media.address.toLowerCase() + '/')) return null;
  const parts = path.replace(/^\/|\/$/g, '').split('/'), page = /\.html?$/i.test(path);
  if (parts.length > 12 || parts.some((p, i) => new TextEncoder().encode(p).length > 200 || !(i === parts.length - 1 && !path.endsWith('/') ? LAST : PART).test(p))) return null;
  const address = page || path.endsWith('/') ? path : path + '/'; return { address, file: page ? path : address + 'index.html' };
}
