/* cms.inator: the leak check. Looks through a built site's public files for anything that belongs behind a gate:
   a restricted page at a public address, a link to one, its address in a sitemap, feed, or search index, or its words.
   Links to a gate's own front page (/members/) are fine: that's how people get in. */
import { addressOf } from './access.js';
import { visibilityOf } from './entries.js';
import { picturesIn } from './pictures.js';

const RUN = 8;   // this many words in a row, the same as a restricted entry's, count as its text
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, x, d, n) => x || d ? String.fromCodePoint(Math.min(parseInt(x ?? d, x ? 16 : 10) || 32, 0x10ffff)) : ENTITIES[n] ?? all);
const words = s => s.normalize('NFKC').toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
const htmlWords = s => words(decode(s.replace(/<(\/?)(?:b|i|em|strong|a|span|sup|sub|code|mark|abbr)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' ')));
const markdownWords = s => words(s.replace(/\{[a-z][^}]*\}/g, ' ').replace(/\]\([^)]*\)/g, ' ').replace(/<[^>]*>/g, ' '));
const runs = list => { const out = []; for (let i = 0; i + RUN <= list.length; i++) out.push(list.slice(i, i + RUN).join(' ')); return out; };
const TEXT = /\.(html?|xml|rss|atom|json|webmanifest|txt|js|mjs|css|csv|md|svg|map)$/i, LISTS = /\.(xml|rss|atom|json|txt)$/i;
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const isText = path => TEXT.test(path);

/**
 * @param {{ groups: object, entries: { collection, slug, path, entry }[], files: { path: string, text: string }[] }} o
 *   `files`: the built site's text files, with paths from its root ("/essays/masks/index.html").
 *   `media`: the site's picture settings. `others`: the paths of its other files, to find a restricted picture.
 * @returns {string[]} what's wrong, in words. Empty when nothing was found.
 */
export function findLeaks({ groups, entries, files, media = null, others = [] }) {
  const problems = new Set(), open = files.filter(f => !groups.gatesFor(f.path).length);
  const restricted = [], unlisted = [], shared = new Set();
  for (const e of entries) {
    const v = visibilityOf(e.entry), a = addressOf(groups, e.collection, e.slug, e.entry), name = `${e.collection.name}/${e.slug}`;
    if (a.problem) problems.add(`${name}: ${a.problem}.`);
    if (v.kind === 'groups') restricted.push({ ...e, name, address: a.address, open: e.collection.address?.replaceAll('{slug}', e.slug) });
    else { if (v.kind === 'unlisted' && a.address) unlisted.push({ name, address: a.address }); for (const r of runs(markdownWords(e.entry.body))) shared.add(r); }
  }
  // Words, by which restricted entry they come from. Passages a public entry has too (a shared quotation) don't count.
  const passages = new Map(), titles = [];
  for (const e of restricted) {
    const text = [e.entry.body, ...Object.entries(e.entry.values).filter(([, v]) => typeof v === 'string').map(([, v]) => v)];
    for (const t of text) for (const r of runs(markdownWords(t))) if (!shared.has(r)) passages.set(r, e.name);
    const title = words(String(e.entry.values.title ?? ''));
    if (title.length >= 3) titles.push({ name: e.name, text: ` ${title.join(' ')} ` });
  }
  const mentions = (text, address) => new RegExp(`${escape(address.replace(/\/$/, ''))}(?![\\w-])`).test(text);
  const gates = groups.list.filter(g => g.gate).map(g => ({ gate: g.gate, inside: new RegExp(`(?:["'(=\\s>]|https?:\\/\\/[^/\\s"'<>]+)(${escape(g.gate)}[\\p{L}\\p{N}][^"'\\s<>)#?]*)`, 'u') }));

  // Pictures only restricted entries use.
  if (media) {
    const of = e => picturesIn([e.entry.body, ...Object.values(e.entry.values).flat().filter(v => typeof v === 'string')].join('\n'), media.address);
    const fine = new Set(entries.filter(e => visibilityOf(e.entry).kind !== 'groups').flatMap(of)), served = new Set(others);
    for (const e of restricted) for (const p of of(e)) if (!fine.has(p)) {
      if (served.has(p)) problems.add(`${p}: this picture is only in ${e.name}, which is restricted, but it's public`);
      for (const f of open) if (mentions(f.text, p)) problems.add(`${f.path}: a public file points to a picture from ${e.name}, which is restricted`);
    }
  }

  for (const f of open) {
    const plain = decode(f.text).replaceAll('\\/', '/'), page = f.path.replace(/index\.html$/, '');
    for (const e of restricted) if (e.open && (page === e.open || page === e.open.replace(/\/$/, '.html'))) problems.add(`${e.name}: it's restricted, but its page is public at ${page}`);
    for (const { inside } of gates) { const m = inside.exec(plain); if (m) problems.add(`${f.path}: a public file points to a gated page, ${m[1]}`); }
    if (/\.html?$/i.test(f.path)) for (const [, , link] of plain.matchAll(/\b(?:href|src|action)\s*=\s*(["']?)([^"'\s>]+)\1/gi)) {
      let to; try { to = decodeURIComponent(new URL(link, 'http://site' + f.path).pathname); } catch { continue; }   // "../members/x" as well
      const g = groups.gatesFor(to).find(g => to.toLowerCase() !== g.gate && to.toLowerCase() + '/' !== g.gate);
      if (g && !gates.some(x => x.inside.test(plain))) problems.add(`${f.path}: a public file points to a gated page, ${to}`);
    }
    if (LISTS.test(f.path)) for (const u of unlisted) if (mentions(plain, u.address)) problems.add(`${f.path}: lists ${u.name}, which is unlisted`);
    const list = /\.(html?|xml|rss|atom|svg)$/i.test(f.path) ? htmlWords(f.text) : words(plain);
    const found = new Set(runs(list).map(r => passages.get(r)).filter(Boolean));
    const all = titles.length ? ` ${list.join(' ')} ` : '';
    for (const t of titles) if (all.includes(t.text)) found.add(t.name);
    for (const name of found) problems.add(`${f.path}: a public file contains text from ${name}, which is restricted`);
  }
  return [...problems];
}
