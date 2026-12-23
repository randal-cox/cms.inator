/* cms.inator: the leak check. Looks through a built site's files for anything that some of the people who can open the file
   shouldn't read: a restricted page at the wrong address, a link to one, its address in a sitemap, feed, or search index, its
   words, or those of a part that's only for some readers. Public files are open to everyone, and ones behind a gate to
   whoever the gate lets in, so a members' page is searched for editors' text too.
   Links to a gate's own front page (/members/) are fine: that's how people get in. */
import { versionsOf } from './access.js';
import { visibilityOf } from './entries.js';
import { passagesOf, textFor } from './passages.js';
import { readNotes } from './footnotes.js';
import { picturesIn } from './pictures.js';

const RUN = 8;   // this many words in a row, the same as a restricted entry's, count as its text
// Written without spaces between words, so each character is taken by itself, as half a word.
const JOINED = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}', ONE = new RegExp(`^[${JOINED}]`, 'u'), WORD = new RegExp(`[${JOINED}]|(?:(?![${JOINED}])[\\p{L}\\p{N}])+`, 'gu');
const size = list => list.reduce((n, w) => n + (ONE.test(w) ? 0.5 : 1), 0);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: "'", rsquo: "'", shy: '' };
const ACCENTS = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', cedil: '\u0327', caron: '\u030c' };
const named = w => { const m = /^([a-z])(grave|acute|circ|tilde|uml|ring|cedil|caron)$/i.exec(w); return ENTITIES[w] ?? (m ? m[1] + ACCENTS[m[2].toLowerCase()] : ' '); };
const decode = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, x, d, n) => x || d ? String.fromCodePoint(Math.min(parseInt(x ?? d, x ? 16 : 10) || 32, 0x10ffff)) : named(n));
// Footnote markers aren't words, and H~2~O is one word, as it is on the page.
const words = s => s.normalize('NFKC').toLowerCase().replace(/\[\^[^\]\s[]+\]:?|[\^~]/g, '').replace(/['’\p{Cf}]/gu, '').match(WORD) ?? [];
const htmlWords = s => words(decode(s.replace(/<sup id="fnref[^>]*>[\s\S]*?<\/sup>/g, '').replace(/<(\/?)(?:b|i|em|strong|a|span|sup|sub|code|mark|abbr)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' ')));
// What a page says out of sight: in attributes (a description, alt text) and comments.
const hidden = s => [...s.matchAll(/=\s*(?:"([^"]*)"|'([^']*)')|<!--([\s\S]*?)-->/g)].map(m => htmlWords(decode(m[1] ?? m[2] ?? m[3])));
// Text in a script or data file, with its escapes read.
const unescaped = s => s.replace(/\\u([0-9a-f]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/\\[nrt]/g, ' ');
const markdownWords = s => words(s.replace(/\{[a-z][^}]*\}/g, ' ').replace(/\]\([^)]*\)/g, ' ').replace(/<[^>]*>/g, ' '));
const runs = list => {
  const out = [];
  for (let i = 0; i < list.length; i++) { let n = 0, j = i; while (j < list.length && n < RUN) n += ONE.test(list[j++]) ? 0.5 : 1; if (n < RUN) break; out.push(list.slice(i, j).join(' ')); }
  return out;
};
/** Whether a text has any of a part's words: a run of them, or all of a short one. */
export function hasWordsOf(text, part) {
  const all = ` ${markdownWords(text).join(' ')} `, mine = markdownWords(part), list = runs(mine);
  return mine.length > 0 && (list.length ? list : [mine.join(' ')]).some(x => all.includes(` ${x} `));
}
const TEXT = /\.(x?html?|xml|xslt?|rss|atom|json|jsonld|geojson|ndjson|webmanifest|txt|text|js|mjs|cjs|css|csv|tsv|md|markdown|svg|map|ya?ml|toml|ini|vtt|srt|ics|vcf|bib|ris|tex|rtf|log)$|(^|\/)\.?[^./]+$/i, LISTS = /\.(xml|rss|atom|json|txt)$/i;
const MARKUP = /\.(x?html?|xml|rss|atom|svg)$/i, NO_TEXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp3|m4a|ogg|oga|opus|wav|flac|mp4|m4v|webm|mov|ogv|wasm)$/i;
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A text and each of its notes by themselves, as either could turn up alone. */
const separately = text => { const { body, notes } = readNotes(text); return [body, ...notes.values()]; };

export const isText = path => TEXT.test(path);
/** The files the check can't look into that could hold text, such as a PDF. Someone has to look at those. */
export const unread = paths => paths.filter(p => !isText(p) && !NO_TEXT.test(p));

/**
 * @param {{ groups: object, entries: { collection, slug, path, entry }[], files: { path: string, text: string }[] }} o
 *   `files`: the built site's text files, with paths from its root ("/essays/masks/index.html").
 *   `media`: the site's picture settings. `others`: the paths of its other files, to find a restricted picture.
 * @returns {string[]} what's wrong, in words. Empty when nothing was found.
 */
export function findLeaks({ groups, entries, files, media = null, others = [] }) {
  const problems = new Set(), insides = new Map();
  /** The groups everyone who can open this path is sure to be in. For a public file, none. */
  const inside = path => { const on = groups.gatesFor(path).map(g => g.id), key = String(on); if (!insides.has(key)) insides.set(key, new Set(groups.expand(on))); return insides.get(key); };
  // Everything there is to read, in pieces: { name, what, gate, text, title }. `gate`: the group it's for, null for everyone,
  // or undefined if that can't be told, and then nobody may have it.
  const pieces = [], pages = [], unlisted = [];
  for (const e of entries) {
    const v = visibilityOf(e.entry), { versions, problem } = versionsOf(groups, e.collection, e.slug, e.entry), name = `${e.collection.name}/${e.slug}`, told = passagesOf(e.entry);
    if (problem) problems.add(`${name}: ${problem}.`);
    const gate = v.kind !== 'groups' ? null : versions[0]?.gate?.id, fields = Object.values(e.entry.values).flat().filter(x => typeof x === 'string');
    const what = v.kind === 'groups' ? `${name}, which is restricted` : name, part = `a part of ${name} that's only for some readers`;
    pieces.push({ name, what, gate, texts: [told.problem ? '' : textFor(e.entry.body, () => false), ...fields], title: String(e.entry.values.title ?? '') });
    // With a mistake in its markers, any of the text could be private.
    if (told.problem) pieces.push({ name, what: part, gate: undefined, texts: [e.entry.body], title: '' });
    else for (const p of told.passages) pieces.push({ name, what: part, gate: versions.find(x => x.gate && x.sees(p.groups))?.gate.id, texts: [...new Set([p.text, ...separately(p.text)])], title: '', whole: true });
    if (v.kind === 'groups') pages.push({ name, gate, open: e.collection.address?.replaceAll('{slug}', e.slug) });
    if (v.kind === 'unlisted' && versions[0]) unlisted.push({ name, address: versions[0].address });
  }
  const may = (path, gate) => gate === null || (gate !== undefined && inside(path).has(gate));

  // Words, with every piece they're in. A passage that's also in something this file's readers may read (a shared quotation) doesn't count.
  const passages = new Map(), phrases = [];
  for (const p of pieces) {
    for (const t of p.texts) for (const r of runs(markdownWords(t))) { if (!passages.has(r)) passages.set(r, []); passages.get(r).push(p); }
    const short = [p.title, ...(p.whole ? p.texts.filter(t => size(markdownWords(t)) < RUN) : [])].map(t => markdownWords(t)).filter(w => size(w) >= 3);
    if (p.gate !== null) for (const w of short) phrases.push({ piece: p, text: ` ${w.join(' ')} ` });
  }
  const said = phrases.length ? pieces.map(p => ({ ...p, all: ` ${p.texts.flatMap(t => markdownWords(t)).join(' ')} ` })) : [];
  const mentions = (text, address) => new RegExp(`${escape(address.replace(/\/$/, ''))}(?![\\w-])`).test(text);
  const gates = groups.list.filter(g => g.gate).map(g => ({ id: g.id, gate: g.gate, inside: new RegExp(`(?:["'(=\\s>]|https?:\\/\\/[^/\\s"'<>]+)(${escape(g.gate)}[\\p{L}\\p{N}][^"'\\s<>)#?]*)`, 'gu') }));
  const where = path => (groups.gatesFor(path).length ? 'a file more people can open' : 'a public file');

  // Pictures only in something restricted.
  if (media) {
    const users = new Map();
    for (const p of pieces) for (const src of picturesIn(p.texts.join('\n'), media.address)) { if (!users.has(src)) users.set(src, []); users.get(src).push(p); }
    const served = new Set(others);
    for (const [src, list] of users) {
      if (served.has(src) && list.every(p => !may(src, p.gate))) problems.add(`${src}: this picture is only in ${list[0].what}, but it's public`);
      // Its copy behind a gate has the same name after the gate's address, and links to that are looked at below.
      const at = new RegExp(`(?:${escape(src)}|${escape(encodeURI(src))})(?![\\w-])`, 'g'), copy = (text, i) => gates.some(g => text.endsWith(g.gate.slice(0, -1), i));
      for (const f of files) if (list.every(p => !may(f.path, p.gate)) && [...f.text.matchAll(at)].some(m => !copy(f.text, m.index))) problems.add(`${f.path}: ${where(f.path)} points to a picture from ${list[0].what}`);
    }
  }

  for (const f of files) {
    const plain = decode(f.text).replaceAll('\\/', '/'), page = f.path.replace(/index\.html$/, ''), open = !groups.gatesFor(f.path).length;
    if (open) for (const e of pages) if (e.open && (page === e.open || page === e.open.replace(/\/$/, '.html'))) problems.add(`${e.name}: it's restricted, but its page is public at ${page}`);
    const told = new Set();
    for (const g of gates) if (!may(f.path, g.id)) for (const [, to] of plain.matchAll(g.inside)) { told.add(to); problems.add(`${f.path}: ${where(f.path)} points to a gated page, ${to}`); break; }
    if (/\.x?html?$/i.test(f.path)) for (const [, , link] of plain.matchAll(/\b(?:href|src|action)\s*=\s*(["']?)([^"'\s>]+)\1/gi)) {
      let to; try { to = decodeURIComponent(new URL(link, 'http://site' + f.path).pathname); } catch { continue; }   // "../members/x" as well
      const g = groups.gatesFor(to).find(g => !may(f.path, g.id) && to.toLowerCase() !== g.gate && to.toLowerCase() + '/' !== g.gate);
      if (g && !told.size) problems.add(`${f.path}: ${where(f.path)} points to a gated page, ${to}`);
    }
    if (open && LISTS.test(f.path)) for (const u of unlisted) if (mentions(plain, u.address)) problems.add(`${f.path}: lists ${u.name}, which is unlisted`);
    const markup = MARKUP.test(f.path), lists = markup ? [htmlWords(f.text), ...hidden(f.text)] : [words(unescaped(plain))], found = new Set();
    for (const r of new Set(lists.flatMap(runs))) { const from = passages.get(r); if (from && from.every(p => !may(f.path, p.gate))) found.add(from[0].what); }
    const all = phrases.length ? ` ${lists.map(l => l.join(' ')).join(' | ')} ` : '';
    for (const t of phrases) if (!may(f.path, t.piece.gate) && all.includes(t.text) && !said.some(p => may(f.path, p.gate) && p.all.includes(t.text))) found.add(t.piece.what);
    for (const what of found) problems.add(`${f.path}: ${where(f.path)} contains text from ${what}`);
  }
  return [...problems];
}
