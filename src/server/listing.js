/* cms.inator: choosing entries from a list: words, status, tag, author, audience, dates, and problems, together. Works only
   on entries already narrowed to what the person may open. No storage or network here. */
import { readDate } from '../content/dates.js';
import { byWords, flat } from '../content/words.js';
import { PROBLEMS } from '../content/check.js';

export const titleOf = e => String(e.values.title ?? e.values.name ?? e.values.label ?? e.slug);
/** The day it's to appear, and its tags, whatever the site calls those fields. */
export const dateOf = e => (e.date !== undefined ? e.date : e.values.published), tagsOf = e => e.tags ?? [].concat(e.values.tags ?? []).map(String);
export { flat };
export const COLUMNS = { kind: 'Kind', authors: 'Authors', tags: 'Tags', date: 'Date', words: 'Words', address: 'Address' };
const KEYS = 'q status kind tag author read from to problem sort page'.split(' ');

/** What a list was asked for, from an address: only what a list understands, each no longer than it could need to be. */
export function askOf(params) {
  const ask = Object.fromEntries(KEYS.map(k => [k, String(params.get(k) ?? '').trim().slice(0, 200)]).filter(([, v]) => v));
  const col = [...new Set(params.getAll('col'))].filter(c => Object.hasOwn(COLUMNS, c));
  return { ...ask, ...(col.length && { col }), ...(/^[1-9]\d?$/.test(params.get('all') ?? '') && { all: params.get('all') }) };
}
/** The same, as an address's query. `all`, which ticks the boxes, is for now and not worth keeping. */
export function queryOf(ask, { keep = false } = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(ask)) if (v && !(keep && (k === 'all' || k === 'page'))) for (const x of [].concat(v)) p.append(k, x);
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
 * @param {{ entries: object[], ask: object, problems?: Map<string, string[]>, called?: (e: object) => string[] }} o  `called`: names an entry goes by besides its words, such as its authors'. `problems`: what's to fix, by "collection/slug".
 * @returns {{ shown: object[], all: object[], counts: Record<string, number> }}  `all`: the trash, or everything not in it.
 *   `counts`: how many of each status there'd be with everything else asked for left as it is.
 */
export function choose({ entries, ask, problems = new Map(), called = () => [] }) {
  const bin = ask.status === 'trash', words = flat(ask.q ?? '').split(/\s+/).filter(Boolean), kind = Object.hasOwn(PROBLEMS, ask.problem ?? '') ? PROBLEMS[ask.problem][1] : null;
  const when = e => readDate(dateOf(e)) ?? NaN, from = DAY.test(ask.from ?? '') ? Date.parse(ask.from) : NaN, to = DAY.test(ask.to ?? '') ? Date.parse(ask.to) + 86_400_000 : NaN;
  const fits = e => (!ask.kind || e.collection === ask.kind) && (!ask.tag || tagsOf(e).includes(ask.tag)) && (!ask.author || holds(e, 'authors', ask.author))
    && (!ask.read || (ask.read === 'everyone' ? e.visibility === 'public' : ask.read === 'unlisted' ? e.visibility === 'unlisted' : e.groups.includes(ask.read)))
    && (Number.isNaN(from) || when(e) >= from) && (Number.isNaN(to) || when(e) < to)
    && (!kind || (problems.get(`${e.collection}/${e.slug}`) ?? []).some(p => kind.test(p)))
    && (!words.length || (t => words.every(w => t.includes(w)))(flat([titleOf(e), e.slug, written(e.text), written(e.draftText), ...called(e)].join(' '))));
  const found = entries.filter(fits), test = Object.hasOwn(STATUS, ask.status ?? '') ? STATUS[ask.status][1] : () => true;
  const counts = Object.fromEntries(Object.entries(STATUS).map(([k, [, is]]) => [k, found.filter(e => e.trashed === (k === 'trash') && is(e)).length]));
  const all = entries.filter(e => e.trashed === bin), shown = found.filter(e => e.trashed === bin && test(e)); counts[''] = found.filter(e => !e.trashed).length;
  // With words to find, what has them in its title comes first. Otherwise by date, a new draft before everything.
  const inTitle = e => words.length > 0 && words.every(w => flat(titleOf(e)).includes(w)), sort = ask.sort ?? (words.length ? 'best' : entries.some(dateOf) ? 'newest' : 'title');
  const at = e => when(e) || (e.onSite === null ? Infinity : 0), later = (a, b) => (at(a) === at(b) ? 0 : at(b) > at(a) ? 1 : -1);
  shown.sort((a, b) => (sort === 'best' ? inTitle(b) - inTitle(a) || later(a, b) : sort === 'newest' ? later(a, b) : sort === 'oldest' ? later(b, a) : 0) || byWords(titleOf(a), titleOf(b)));
  return { shown, all, counts, sort };
}

/** How many letters have to change, be added, be dropped, or swap places to turn one word into another; `most` + 1 if it's more. */
function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let older = [], old = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; for (let j = 1; j <= b.length; j++) row[j] = Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (a[i - 1] !== b[j - 1]), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? older[j - 2] + 1 : Infinity);
    if (Math.min(...row) > most) return most + 1; [older, old] = [old, row];
  }
  return old[b.length];
}
/** What someone may have meant by words that found nothing: the same, with each unknown word as the nearest one written here. Null if there's none near enough. */
export function meant(entries, q, called = () => []) {
  const count = new Map(); for (const e of entries) for (const w of new Set(flat([titleOf(e), written(e.text), ...called(e)].join(' ')).match(/[\p{L}\p{N}']{3,}/gu) ?? [])) count.set(w, (count.get(w) ?? 0) + 1);
  const words = flat(q ?? '').split(/\s+/).filter(Boolean), all = [...count]; let changed = false;
  const out = words.map(w => {
    if (w.length < 4 || w.length > 40 || all.some(([x]) => x.includes(w))) return w;
    const most = w.length < 8 ? 1 : 2, [best] = all.map(([x, n]) => [x, apart(w, x, most), n]).filter(([, d]) => d <= most).sort((a, b) => a[1] - b[1] || b[2] - a[2] || (a[0] < b[0] ? -1 : 1));
    if (best) changed = true; return best?.[0] ?? w;
  });
  return changed ? out.join(' ') : null;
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
