/* cms.inator: the leak check. Looks through a built site's files for anything that some of the people who can open the file
   shouldn't read: a restricted page at the wrong address, a link to one, its address in a sitemap, feed, or search index, its
   words, or those of a part that's only for some readers. Public files are open to everyone, and ones behind a gate to
   whoever the gate lets in, so a members' page is searched for editors' text too.
   Links to a gate's own front page (/members/) are fine: that's how people get in. */
import { versionsOf } from './access.js';
import { visibilityOf } from './entries.js';
import { passagesOf, textFor } from './passages.js';
import { readNotes } from './footnotes.js';
import { splitFrontMatter } from './frontmatter.js';
import { GAP, saidIn, untag } from './markdown.js';
import { picturesIn } from './pictures.js';
import { standing } from './standing.js';

const RUN = 8;   // this many words in a row, the same as a restricted entry's, count as its text
const CITED = 12;   // and a citation in the middle of them may be this many words long
// Written without spaces between words, so each character is taken by itself, as half a word.
const JOINED = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}', ONE = new RegExp(`^[${JOINED}]`, 'u'), WORD = new RegExp(`[${JOINED}]|(?:(?![${JOINED}])[\\p{L}\\p{N}])+`, 'gu');
const size = list => list.reduce((n, w) => n + (ONE.test(w) ? 0.5 : 1), 0);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: "'", rsquo: "'", shy: '' };
const ACCENTS = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', cedil: '\u0327', caron: '\u030c' };
const named = w => { const m = /^([a-z])(grave|acute|circ|tilde|uml|ring|cedil|caron)$/i.exec(w); return ENTITIES[w] ?? (m ? m[1] + ACCENTS[m[2].toLowerCase()] : ' '); };
const decode = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, x, d, n) => x || d ? String.fromCodePoint(Math.min(parseInt(x ?? d, x ? 16 : 10) || 32, 0x10ffff)) : named(n));
// Footnote markers aren't words, and H~2~O is one word, as it is on the page.
const words = s => s.normalize('NFKC').toLowerCase().replace(/\[\^[^\]\s[]+\]:?|[\^~]/g, '').replace(/['’\p{Cf}]/gu, '').match(WORD) ?? [];
const INLINE = /<(\/?)(?:b|i|u|s|em|strong|a|span|sup|sub|code|mark|abbr|wbr|del|ins|small|big|font|bdi|bdo|var)\b[^>]*>/gi;
const htmlWords = s => words(decode(untag(untag(s.replace(/<sup id="fnref[^>]*>[\s\S]*?<\/sup>/g, ''), INLINE, ''))));
// What a page says out of sight: in attributes (a description, alt text) and comments.
const hidden = s => [...s.matchAll(/=\s*(?:"([^"]*)"|'([^']*)')/g), ...s.slice(0, s.lastIndexOf('-->') + 3).matchAll(/<!--([\s\S]*?)-->/g)].map(m => htmlWords(decode(m[1] ?? m[2] ?? '')));
// Text in a script or data file, with its escapes read.
const unescaped = s => s.replace(/\\u([0-9a-f]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/\\[nrt]/g, ' ');
// Text in an address, such as a link for sharing: The%20keeper+counted.
const plainly = s => s.replace(/(?:%[0-9a-f]{2})+/gi, m => { try { return decodeURIComponent(m); } catch { return ' '; } }), inAddresses = s => (/%[0-9a-f]{2}/i.test(s) ? s.split(/[\s"'<>]+/).filter(x => /%[0-9a-f]{2}/i.test(x)).map(x => words(plainly(x.replaceAll('+', ' ')))) : []);
/** Every list of words in a file. A page's own words, and those of a page kept inside a feed or a data file, whose tags are escaped. */
function listsIn(path, text, plain) {
  const markup = MARKUP.test(path), bare = markup ? text : unescaped(plain), lists = markup ? [htmlWords(text), ...hidden(text)] : [words(bare)], inner = markup ? (/&(?:lt|#60|#x3c);/i.test(text) ? decode(text) : '') : /<[a-z/!]/i.test(bare) ? bare : '';
  if (inner) lists.push(htmlWords(inner), ...hidden(inner));
  return [...lists, ...inAddresses(plain)];
}
/** What a Markdown text says, as lists of words: { list, gaps, exact }[], as saidIn gives them. `gaps`: which words come after a citation. */
const read = md => saidIn(md).map(({ text, exact }) => { const list = [], gaps = new Set(); text.split(GAP).forEach((t, i) => { if (i) gaps.add(list.length); for (const w of words(t)) list.push(w); }); return { list, gaps, exact }; });
/** Each run of enough words: [from, to] in the list. */
const spans = list => {
  const out = [];
  for (let i = 0; i < list.length; i++) { let n = 0, j = i; while (j < list.length && n < RUN) n += ONE.test(list[j++]) ? 0.5 : 1; if (n < RUN) break; out.push([i, j]); }
  return out;
};
const runs = list => spans(list).map(([i, j]) => list.slice(i, j).join(' '));
/** Whether a text has any of a part's words: a run of them, or all of a short one. */
export function hasWordsOf(text, part) {
  const all = ` ${read(text).map(x => x.list.join(' ')).join(' | ')} `;
  return read(part).some(({ list, exact }, i) => { const long = runs(list); return (long.length ? long : list.length && (i === 0 || (exact && size(list) >= 3)) ? [list.join(' ')] : []).some(x => all.includes(` ${x} `)); });
}

/** Runs that go across a citation, to look for with its words between: by their first words, { run, parts }[]. */
function across({ list, gaps }) {
  if (!gaps.size) return [];
  return spans(list).map(([i, j]) => { const at = [i]; for (let g = i + 1; g < j; g++) if (gaps.has(g)) at.push(g); at.push(j); return { run: list.slice(i, j).join(' '), parts: at.slice(1).map((to, n) => list.slice(at[n], to)) }; }).filter(x => x.parts.length > 1 && x.parts[0].length > 1);
}
const startOf = part => part.slice(0, 3).join(' '), here = (list, part, at) => part.every((w, i) => list[at + i] === w);
/** Does this run start here in the list, with room for a citation between its parts? */
function goesOn(list, at, parts) {
  if (!here(list, parts[0], at)) return false; at += parts[0].length;
  for (const part of parts.slice(1)) { let skip = 0; while (skip <= CITED && !here(list, part, at + skip)) skip++; if (skip > CITED) return false; at += skip + part.length; }
  return true;
}

/** What the front matter holds that couldn't be read as fields, such as a list of things with fields of their own: the words alone. */
function unreadIn(e) {
  if (typeof e.text !== 'string') return '';
  const out = []; let known = false;
  for (const l of (e.collection.kind === 'data' ? e.text : splitFrontMatter(e.text).frontMatter).split(/\r\n|\r|\n/)) {
    const key = /^([A-Za-z_][\w.-]*)[ \t]*:(?=[ \t]|$)/.exec(l)?.[1]; if (key) known = Object.hasOwn(e.entry.values, key) && !e.entry.unreadable.includes(key);
    if (!known && !/^(?:---|\.\.\.)\s*$/.test(l)) out.push(l.replace(/^\s*(?:-\s+)*(?:[\w.-]+\s*:(?=\s|$))?\s*/, ''));
  }
  return out.join('\n');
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
 * @param {{ groups: object, entries: { collection, slug, path, entry, text? }[], files: { path: string, text: string }[], now?: number }} o
 *   An entry's `text` is its whole file. With it, fields that can't be read are looked for too.
 *   `files`: the built site's text files, with paths from its root ("/essays/masks/index.html").
 *   `media`: the site's picture settings. `others`: the paths of its other files, to find a restricted picture.
 * @returns {string[]} what's wrong, in words. Empty when nothing was found.
 */
export function findLeaks({ groups, entries, files, media = null, others = [], now = Date.now() }) {
  const problems = new Set(), insides = new Map();
  /** The groups everyone who can open this path is sure to be in. For a public file, none. */
  const inside = path => { const on = groups.gatesFor(path).map(g => g.id), key = String(on); if (!insides.has(key)) insides.set(key, new Set(groups.expand(on))); return insides.get(key); };
  // Everything there is to read, in pieces: { name, what, gate, on, texts, title }. `gate`: the group it's for, null for everyone,
  // or undefined if that can't be told, and then nobody may have it. `on`: it's on the site now. A draft can't have made anything public.
  const pieces = [], pages = [], unlisted = [];
  for (const e of entries) {
    const v = visibilityOf(e.entry), { versions, problem } = versionsOf(groups, e.collection, e.slug, e.entry), name = `${e.collection.name}/${e.slug}`, told = passagesOf(e.entry);
    if (problem) problems.add(`${name}: ${problem}.`);
    const gate = v.kind !== 'groups' ? null : versions[0]?.gate?.id, fields = Object.values(e.entry.values).flat().filter(x => typeof x === 'string');
    const on = standing(e.entry, now) === 'published', what = v.kind === 'groups' ? `${name}, which is restricted` : name, part = `a part of ${name} that's only for some readers`;
    pieces.push({ name, what, gate, on, texts: [told.problem ? '' : textFor(e.entry.body, () => false), ...fields, unreadIn(e)], title: String(e.entry.values.title ?? '') });
    // With a mistake in its markers, any of the text could be private.
    if (told.problem) pieces.push({ name, what: part, gate: undefined, on, texts: [e.entry.body], title: '' });
    // Of the gates that open for a part, its own is the one with the least behind it: editors may read what's for members too.
    else for (const p of told.passages) pieces.push({ name, what: part, on, gate: versions.filter(x => x.gate && x.sees(p.groups)).map(x => x.gate.id).sort((a, b) => groups.expand([a]).length - groups.expand([b]).length)[0], texts: [...new Set([p.text, ...separately(p.text)])], title: '', whole: true });
    if (v.kind === 'groups') pages.push({ name, gate, open: e.collection.address?.replaceAll('{slug}', e.slug) });
    if (v.kind === 'unlisted' && versions[0]) unlisted.push({ name, address: versions[0].address });
  }
  const may = (path, gate) => gate === null || (gate !== undefined && inside(path).has(gate)), excuses = (path, p) => p.on && may(path, p.gate);
  /** What a file shouldn't have, of the pieces with these words, or null. */
  const wrongly = (path, from) => (from.some(p => excuses(path, p)) ? null : from.find(p => !may(path, p.gate)) ?? null);

  // Words, with every piece they're in. A passage that's also in something this file's readers may read (a shared quotation) doesn't count.
  const passages = new Map(), phrases = [], cited = new Map();
  for (const p of pieces) {
    p.said = p.texts.flatMap(t => read(t).map((x, i) => ({ ...x, exact: i ? x.exact : !!p.whole })));
    for (const x of p.said) {
      for (const r of runs(x.list)) { if (!passages.has(r)) passages.set(r, []); passages.get(r).push(p); }
      if (p.gate !== null) for (const a of across(x)) { const k = startOf(a.parts[0]); if (!cited.has(k)) cited.set(k, new Map()); cited.get(k).set(a.run, a.parts); }
    }
    const short = [...read(p.title).slice(0, 1).map(x => x.list), ...p.said.filter(x => x.exact && size(x.list) < RUN).map(x => x.list)].filter(w => size(w) >= 3);
    if (p.gate !== null) for (const w of new Set(short.map(w => w.join(' ')))) phrases.push({ piece: p, text: ` ${w} ` });
  }
  const said = phrases.length ? pieces.filter(p => p.on).map(p => ({ gate: p.gate, all: ` ${p.said.map(x => x.list.join(' ')).join(' | ')} ` })) : [];
  const mentions = (text, address) => new RegExp(`${escape(address.replace(/\/$/, ''))}(?![\\w-])`).test(text);
  const gates = groups.list.filter(g => g.gate).map(g => ({ id: g.id, gate: g.gate, inside: new RegExp(`(?:["'(=,;\\s>]|https?:\\/\\/[^/\\s"'<>]+)(${escape(g.gate)}[\\p{L}\\p{N}][^"'\\s<>)#?]*)`, 'gu') }));
  const where = path => (groups.gatesFor(path).length ? 'a file more people can open' : 'a public file');

  // Pictures only in something restricted.
  if (media) {
    const users = new Map();
    for (const p of pieces) for (const src of picturesIn(p.texts.join('\n'), media.address)) { if (!users.has(src)) users.set(src, []); users.get(src).push(p); }
    const served = new Set(others);
    for (const [src, list] of users) {
      const own = served.has(src) && wrongly(src, list); if (own) problems.add(`${src}: this picture is only in ${own.what}, but it's public`);
      // Its copy behind a gate has the same name after the gate's address, and links to that are looked at below.
      const at = new RegExp(`(?:${escape(src)}|${escape(encodeURI(src))})(?![\\w-])`, 'g'), copy = (text, i) => gates.some(g => text.endsWith(g.gate.slice(0, -1), i));
      for (const f of files) { const from = wrongly(f.path, list); if (from && [...f.text.matchAll(at)].some(m => !copy(f.text, m.index))) problems.add(`${f.path}: ${where(f.path)} points to a picture from ${from.what}`); }
    }
  }

  for (const f of files) {
    const plain = decode(f.text).replaceAll('\\/', '/'), clear = /%[0-9a-f]{2}/i.test(plain) ? plainly(plain) : plain, page = f.path.replace(/index\.html$/, ''), open = !groups.gatesFor(f.path).length;
    if (open) for (const e of pages) if (e.open && (page === e.open || page === e.open.replace(/\/$/, '.html'))) problems.add(`${e.name}: it's restricted, but its page is public at ${page}`);
    const told = new Set();
    for (const g of gates) if (!may(f.path, g.id)) for (const [, to] of clear.matchAll(g.inside)) { told.add(to); problems.add(`${f.path}: ${where(f.path)} points to a gated page, ${to}`); break; }
    if (/\.x?html?$/i.test(f.path)) for (const link of [...plain.matchAll(/\b(?:href|src|action|poster|data)\s*=\s*(["']?)([^"'\s>]+)\1/gi)].map(m => m[2]).concat([...plain.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].flatMap(m => (m[1] ?? m[2]).split(/,\s*|\s+/).filter(Boolean)))) {
      let to; try { to = decodeURIComponent(new URL(link, 'http://site' + f.path).pathname); } catch { continue; }   // "../members/x" as well
      const g = groups.gatesFor(to).find(g => !may(f.path, g.id) && to.toLowerCase() !== g.gate && to.toLowerCase() + '/' !== g.gate);
      if (g && !told.size) problems.add(`${f.path}: ${where(f.path)} points to a gated page, ${to}`);
    }
    // A tag's own feed is at its own address, so whoever has it knows that already.
    if (open && LISTS.test(f.path)) for (const u of unlisted) if (!f.path.startsWith(u.address) && mentions(clear, u.address)) problems.add(`${f.path}: lists ${u.name}, which is unlisted`);
    const lists = listsIn(f.path, f.text, plain), found = new Set(), look = run => { const from = passages.get(run), p = from && wrongly(f.path, from); if (p) found.add(p.what); };
    new Set(lists.flatMap(runs)).forEach(look);
    if (cited.size) for (const list of lists) for (let i = 0; i < list.length - 1; i++) for (const n of [2, 3]) for (const [run, parts] of cited.get(list.slice(i, i + n).join(' ')) ?? []) if (goesOn(list, i, parts)) look(run);
    const all = phrases.length ? ` ${lists.map(l => l.join(' ')).join(' | ')} ` : '';
    for (const t of phrases) if (!may(f.path, t.piece.gate) && all.includes(t.text) && !said.some(p => may(f.path, p.gate) && p.all.includes(t.text))) found.add(t.piece.what);
    for (const what of found) problems.add(`${f.path}: ${where(f.path)} contains text from ${what}`);
  }
  return [...problems];
}
