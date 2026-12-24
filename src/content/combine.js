/* cms.inator: two people changed an entry at once. This puts both changes together where they have nothing to do with each
   other, and otherwise says what clashes and changes nothing. It never picks a side. Two rules keep words from reaching
   readers they weren't meant for: a change to who can read the entry always clashes, and text is only combined inside each
   part between the same marker lines, so nothing crosses one. The writer still looks it over and saves. Runs anywhere. */
import { joinFrontMatter, splitFrontMatter } from './frontmatter.js';
import { readPassages, zonesOf } from './passages.js';
import { readFrontMatter, readYaml, splitComment, writeFrontMatter, writeYaml } from './yaml.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), MOST = 4e6;

/** How often each comment is there. */
const comments = text => { const n = new Map(); for (const l of text.split('\n')) { const c = splitComment(l)[1].trim(); if (c) n.set(c, (n.get(c) ?? 0) + 1); } return n; };

/**
 * The fields: theirs, with what I changed written in. `take`, { name: 'mine' | 'theirs' }, settles ones we both changed: someone has chosen.
 * Who can read the entry can't be settled that way. Gives { text, clash: [], theirs: names } or { clash: names, unsure? }.
 */
export function combineFields(base, mine, theirs, data = false, take = {}) {
  const read = data ? readYaml : readFrontMatter, write = data ? writeYaml : writeFrontMatter, all = [base, mine, theirs], [b, m, t] = all.map(read);
  const names = [...new Set([b, m, t].flatMap(x => x.order))], differ = (x, y, n) => x.order.includes(n) !== y.order.includes(n) || !same(x.values[n], y.values[n]);
  // What can't be read (nested values, stray lines, comments) has to be as it was on my side. Theirs is kept as it is.
  const rest = (text, x) => write(text, Object.fromEntries(x.order.filter(n => x.editable[n]).map(n => [n, undefined]))).trim();
  if ([b, m, t].some(x => x.stray || new Set(x.order).size !== x.order.length) || (rest(base, b) !== rest(mine, m) && base.trim())) return { clash: names.filter(n => differ(b, m, n)), unsure: true };
  const changed = names.filter(n => differ(b, m, n)), clash = changed.filter(n => differ(b, t, n) && differ(m, t, n) && (n === 'visibility' || !['mine', 'theirs'].includes(take[n])));
  if ((differ(b, m, 'visibility') || differ(b, t, 'visibility')) && !clash.includes('visibility')) clash.push('visibility');
  if (clash.length) return { clash };
  const clashed = list => list.filter(n => take[n] === 'theirs');   // someone chose the other side's, comment and all
  const kept = changed.filter(n => !differ(b, t, n) || take[n] !== 'theirs'), changes = Object.fromEntries(kept.map(n => [n, m.values[n]]));
  try {
    const text = write(theirs, changes), now = read(text), wanted = n => (kept.includes(n) ? m : t);
    if (names.some(n => differ(now, wanted(n), n))) return { clash: changed, unsure: true };
    // Values are what's compared, so a comment beside one that I added, changed, or took out could be dropped without a word.
    const given = Object.fromEntries(clashed(names).map(n => [n, undefined])), [cb, cm, cn] = [base, mine, text].map(x => comments(write(x, given)));
    if ([...new Set([...cb.keys(), ...cm.keys()])].some(c => { const was = cb.get(c) ?? 0, is = cm.get(c) ?? 0, got = cn.get(c) ?? 0; return is > was ? got < is : is < was && got >= was; })) return { clash: [], unsure: true };
    return { text, clash: [], theirs: names.filter(n => differ(b, t, n)) };
  } catch { return { clash: changed, unsure: true }; }
}

/** Paragraphs, each with the blank lines after it. A fenced block is one, blank lines and all. */
function paragraphs(text) {
  const out = []; let fence = null, ended = true;
  for (const l of text.split(/(?<=\n)/)) {
    if (!l) continue;
    const blank = !l.trim();
    if (blank && !fence) { if (out.length) out.at(-1).gap += l; else out.push({ text: '', gap: l }); ended = true; continue; }
    if (ended) out.push({ text: '', gap: '' });
    ended = false; out.at(-1).text += l;
    const f = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(l);
    if (f && !fence) fence = f[1]; else if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
  }
  return out;
}

/** What turns `a` into `b`: [{ from, to, put }], as paragraphs of `a` from–to replaced by `put`. Null if there's too much to compare. */
function edits(a, b) {
  const key = p => p.text.trimEnd(); let s = 0, x = a.length, y = b.length;
  while (s < x && s < y && key(a[s]) === key(b[s])) s++;
  while (x > s && y > s && key(a[x - 1]) === key(b[y - 1])) { x--; y--; }
  const n = x - s, m = y - s, w = m + 1; if (n * m > MOST) return null;
  const best = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * w + j] = key(a[s + i]) === key(b[s + j]) ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
  const out = []; let i = 0, j = 0, open = null;
  while (i < n || j < m) {
    if (i < n && j < m && key(a[s + i]) === key(b[s + j])) { open = null; i++; j++; continue; }
    if (!open) out.push(open = { from: s + i, to: s + i, put: [] });
    if (j < m && (i === n || best[i * w + j + 1] >= best[(i + 1) * w + j])) open.put.push(b[s + j++]); else { i++; open.to = s + i; }
  }
  return out;
}

/** One part of the text, both sides' changes in it. Null if they touch the same paragraph, or the same place between two. */
function combinePart(base, mine, theirs) {
  if (mine === theirs || theirs === base) return { text: mine, theirs: 0 };
  const a = paragraphs(base), m = edits(a, paragraphs(mine)), t = edits(a, paragraphs(theirs)); if (!m || !t) return null;
  if (mine === base) return { text: theirs, theirs: t.length };
  const alike = (x, y) => x.from === y.from && x.to === y.to && same(x.put.map(p => p.text.trimEnd()), y.put.map(p => p.text.trimEnd()));
  const touch = (x, y) => (x.from === x.to || y.from === y.to ? x.from <= y.to && y.from <= x.to : x.from < y.to && y.from < x.to);
  const all = [...m]; for (const y of t) { if (m.some(x => alike(x, y))) continue; if (m.some(x => touch(x, y))) return null; all.push(y); }
  all.sort((x, y) => x.from - y.from || x.to - y.to);
  const out = []; let at = 0; for (const e of all) { out.push(...a.slice(at, e.from), ...e.put); at = e.to; } out.push(...a.slice(at));
  // Two paragraphs never run together, even when one was the last and had nothing after it.
  return { text: out.map((p, i) => (i === out.length - 1 || !p.text || p.gap ? p.text + p.gap : p.text.replace(/\n?$/, '\n\n'))).join(''), theirs: t.length };
}

const NOTE = /^ {0,3}\[\^([^\]]+)\]:/gm, USE = /\[\^([^\]]+)\](?!:)/g, tally = list => { const n = new Map(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return n; };
const notes = s => [...s.matchAll(NOTE)].map(x => x[1].toLowerCase()), long = s => paragraphs(s).map(p => p.text.trim()).filter(p => p.split(/\s+/).length > 3);

function combineText(base, mine, theirs) {
  if (mine === theirs || theirs === base) return { text: mine, theirs: 0 };
  const cut = text => { const zones = zonesOf(text); if (zones.some(z => z.problem)) return null;
    const parts = [], marks = []; let at = 0; for (const z of zones) if (z.marker) { parts.push(text.slice(at, z.start)); marks.push(text.slice(z.start, z.end)); at = z.end; } parts.push(text.slice(at)); return { parts, marks }; };
  const [b, m, t] = [base, mine, theirs].map(cut), line = x => x.marks.map(s => s.trim()); if (!b || !m || !t || !same(line(b), line(m)) || !same(line(b), line(t))) return null;
  let text = '', count = 0;
  for (let i = 0; i < b.parts.length; i++) {
    const p = combinePart(b.parts[i], m.parts[i], t.parts[i]); if (!p) return null;
    count += p.theirs; text += p.text; if (i < t.marks.length) { if (text && !text.endsWith('\n')) text += '\n'; text += t.marks[i]; }
  }
  // Moved by both to different places, it would be there twice. Two notes with one name, or a note gone that's still used, would mislead.
  const more = of => { const now = tally(of(text)), x = tally(of(mine)), y = tally(of(theirs)); return [...now].some(([k, n]) => n > Math.max(x.get(k) ?? 0, y.get(k) ?? 0)); }, has = new Set(notes(text));
  if (more(long) || more(notes) || [...text.matchAll(USE)].some(u => { const k = u[1].toLowerCase(); return !has.has(k) && [...notes(mine), ...notes(theirs)].includes(k); }) || readPassages(text).problem) return null;
  return { text, theirs: count };
}

/**
 * @param {string} base  What I started from.  @param {string} mine  @param {string} theirs  What was saved meanwhile.
 * @param {{ data?: boolean }} [o]  data: the whole file is fields.
 * @returns {{ text: string | null, clash: { fields: string[], text: boolean, unsure: boolean }, theirs: { fields: string[], places: number } }}
 *   `text` is null if anything clashes. `theirs` is what they changed, in how many places of the text.
 */
export function combine(base, mine, theirs, { data = false } = {}) {
  const crlf = /\r\n/.test(theirs), [b, m, t] = [base, mine, theirs].map(x => { const y = x.replace(/\r\n?/g, '\n'); return data ? { frontMatter: y, body: '' } : splitFrontMatter(y); });
  const fields = combineFields(b.frontMatter, m.frontMatter, t.frontMatter, data), body = combineText(b.body, m.body, t.body), sound = !fields.clash.length && !fields.unsure && body;
  const text = sound ? joinFrontMatter({ frontMatter: fields.text, body: body.text }) : null;
  return { text: text && crlf ? text.replace(/\n/g, '\r\n') : text, clash: { fields: fields.clash, text: !body, unsure: !!fields.unsure }, theirs: { fields: fields.theirs ?? [], places: body?.theirs ?? 0 } };
}

/**
 * Whether some of what turned `was` into `joined` isn't so in `now`: a paragraph that came in is gone or changed, one that went is back, or a
 * field has another value. Then it can't be said, without asking, that `now` still has the other side's changes.
 */
export function undone(was, joined, now, { data = false } = {}) {
  const [a, b, c] = [was, joined, now].map(x => { const y = x.replace(/\r\n?/g, '\n'); return data ? { frontMatter: y, body: '' } : splitFrontMatter(y); });
  const [x, y, z] = [a, b, c].map(p => tally(paragraphs(p.body).map(q => q.text.trim()).filter(Boolean))), n = (m, k) => m.get(k) ?? 0;
  if ([...new Set([...x.keys(), ...y.keys()])].some(k => (n(y, k) > n(x, k) && n(z, k) < n(y, k)) || (n(y, k) < n(x, k) && n(z, k) > n(y, k)))) return true;
  const [f, g, h] = [a, b, c].map(p => (data ? readYaml : readFrontMatter)(p.frontMatter).values);
  return [...new Set([...Object.keys(f), ...Object.keys(g)])].some(k => !same(f[k], g[k]) && !same(g[k], h[k]));
}
