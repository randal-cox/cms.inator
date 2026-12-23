/* cms.inator: choosing entries from a list: words, status, tag, author, audience, dates, and problems, together. Works only
   on entries already narrowed to what the person may open. No storage or network here. */
import { byWords } from '../content/words.js';
import { PROBLEMS } from '../content/check.js';

export const titleOf = e => String(e.values.title ?? e.values.name ?? e.values.label ?? e.slug);
/** The day it's to appear, and its tags, whatever the site calls those fields. */
export const dateOf = e => (e.date !== undefined ? e.date : e.values.published), tagsOf = e => e.tags ?? [].concat(e.values.tags ?? []).map(String);
export const flat = s => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
export const COLUMNS = { kind: 'Kind', authors: 'Authors', tags: 'Tags', date: 'Date', words: 'Words', address: 'Address' };
const KEYS = 'q status kind tag author read from to problem sort'.split(' ');

/** What a list was asked for, from an address: only what a list understands, each no longer than it could need to be. */
export function askOf(params) {
  const ask = Object.fromEntries(KEYS.map(k => [k, String(params.get(k) ?? '').trim().slice(0, 200)]).filter(([, v]) => v));
  const col = [...new Set(params.getAll('col'))].filter(c => Object.hasOwn(COLUMNS, c));
  return { ...ask, ...(col.length && { col }), ...(params.get('all') && { all: '1' }) };
}
/** The same, as an address's query. `all`, which ticks the boxes, is for now and not worth keeping. */
export function queryOf(ask, { keep = false } = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(ask)) if (v && !(keep && k === 'all')) for (const x of [].concat(v)) p.append(k, x);
  return p.toString();
}

export const STATUS = {
  published: ['Published', e => e.onSite === 'published'], scheduled: ['Scheduled', e => e.onSite === 'scheduled'], off: ['Off the site', e => e.onSite === 'off'],
  draft: ['Drafts', e => e.draft?.stage === 'draft'], review: ['In review', e => e.draft?.stage === 'review'], ready: ['Approved', e => e.draft?.stage === 'ready'],
  restricted: ['Restricted', e => e.visibility === 'groups'], mine: ['Mine', e => e.mine], trash: ['Trash', e => e.trashed]
};
const holds = (e, f, v) => [].concat(e.values[f] ?? []).map(String).includes(v);
// The fields' names aren't something anyone wrote, so "published" finds the word and not every entry.
const written = text => (text ?? '').replace(/^(---\n[\s\S]*?\n---\n|(?!---\n)[\s\S]*$)/, part => (/^(---|[\w-]+:)/.test(part) ? part.replace(/^(---|[\w-]+:)[ \t]*/gm, '') : part));
const DAY = /^\d{4}-\d\d-\d\d$/;

/**
 * @param {{ entries: object[], ask: object, problems?: Map<string, string[]> }} o  `problems`: what's to fix, by "collection/slug".
 * @returns {{ shown: object[], all: object[], counts: Record<string, number> }}  `all`: the trash, or everything not in it.
 *   `counts`: how many of each status there'd be with everything else asked for left as it is.
 */
export function choose({ entries, ask, problems = new Map() }) {
  const bin = ask.status === 'trash', words = flat(ask.q ?? '').split(/\s+/).filter(Boolean), kind = Object.hasOwn(PROBLEMS, ask.problem ?? '') ? PROBLEMS[ask.problem][1] : null;
  const when = e => Date.parse(dateOf(e) ?? ''), from = DAY.test(ask.from ?? '') ? Date.parse(ask.from) : NaN, to = DAY.test(ask.to ?? '') ? Date.parse(ask.to) + 86_400_000 : NaN;
  const fits = e => (!ask.kind || e.collection === ask.kind) && (!ask.tag || tagsOf(e).includes(ask.tag)) && (!ask.author || holds(e, 'authors', ask.author))
    && (!ask.read || (ask.read === 'everyone' ? e.visibility === 'public' : ask.read === 'unlisted' ? e.visibility === 'unlisted' : e.groups.includes(ask.read)))
    && (Number.isNaN(from) || when(e) >= from) && (Number.isNaN(to) || when(e) < to)
    && (!kind || (problems.get(`${e.collection}/${e.slug}`) ?? []).some(p => kind.test(p)))
    && (!words.length || (t => words.every(w => t.includes(w)))(flat([titleOf(e), e.slug, written(e.text), written(e.draftText)].join(' '))));
  const found = entries.filter(fits), test = Object.hasOwn(STATUS, ask.status ?? '') ? STATUS[ask.status][1] : () => true;
  const counts = Object.fromEntries(Object.entries(STATUS).map(([k, [, is]]) => [k, found.filter(e => e.trashed === (k === 'trash') && is(e)).length]));
  const all = entries.filter(e => e.trashed === bin), shown = found.filter(e => e.trashed === bin && test(e)); counts[''] = found.filter(e => !e.trashed).length;
  // With words to find, what has them in its title comes first. Otherwise by date, a new draft before everything.
  const inTitle = e => words.length > 0 && words.every(w => flat(titleOf(e)).includes(w)), sort = ask.sort ?? (words.length ? 'best' : entries.some(dateOf) ? 'newest' : 'title');
  const at = e => when(e) || (e.onSite === null ? Infinity : 0), later = (a, b) => (at(a) === at(b) ? 0 : at(b) > at(a) ? 1 : -1);
  shown.sort((a, b) => (sort === 'best' ? inTitle(b) - inTitle(a) || later(a, b) : sort === 'newest' ? later(a, b) : sort === 'oldest' ? later(b, a) : 0) || byWords(titleOf(a), titleOf(b)));
  return { shown, all, counts, sort };
}

/** Where in an entry's text the words are, for one not found by its title: { before, word, after }, or null. */
export function glimpse(e, q) {
  const words = flat(q ?? '').split(/\s+/).filter(Boolean); if (!words.length || words.every(w => flat(titleOf(e)).includes(w))) return null;
  // The text itself first, and then its fields.
  const lines = [e.text, e.draftText].flatMap(t => { const all = written(t), n = /^---\n/.test(t ?? '') ? all.length - t.slice(t.indexOf('\n---\n', 3) + 5).length : 0; return [all.slice(n), all.slice(0, n).replace(/^\[(.*)\]$/gm, '$1')]; });
  for (const line of [0, 2, 1, 3].flatMap(i => lines[i].split('\n'))) {
    const word = words.find(w => flat(line).includes(w) && !flat(titleOf(e)).includes(w)); if (!word) continue;
    // Letters can grow or shrink when they're flattened, so remember where each came from.
    const from = []; let f = ''; for (let i = 0; i < line.length;) { const c = String.fromCodePoint(line.codePointAt(i)), g = flat(c); for (let n = 0; n < g.length; n++) from.push(i); f += g; i += c.length; }
    const a = f.indexOf(word); if (a < 0) continue;
    const start = from[a], end = from[a + word.length] ?? line.length, left = Math.max(0, line.lastIndexOf(' ', Math.max(0, start - 50)) + 1), right = line.indexOf(' ', end + 60);
    return { before: (left > 0 ? '…' : '') + line.slice(left, start), word: line.slice(start, end), after: right < 0 ? line.slice(end) : line.slice(end, right) + '…' };
  }
  return null;
}
