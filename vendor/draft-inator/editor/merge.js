// draft.inator: merging and comparing versions of prose. Pure functions, no DOM: plain JavaScript that runs in the
// browser and in Node (test/merge.test.js). The design is docs/merging.md.
//
//   merge3(base, mine, theirs, options)  →  { text, conflicts, sources, clean, spacing, simplified }
//   resolve(result, choices)             →  the same, with the chosen conflicts settled
//   compare(a, b, options)               →  what changed from a to b, paragraph by paragraph, then word by word
//   revert(before, after, current, opts) →  undo one version's changes (merge3(after, current, before, opts))
//   checkAudience(base, mine, theirs, text, { zones }) → what a final text changes in who reads it (before Accept)
//
// A three-way merge of prose, not of lines: paragraphs are aligned first (so a reflowed or moved paragraph is still
// the same paragraph), then, inside a paragraph both sides changed, sentences and words. Markers ({cite …},
// {figure …}, {ref …}, {break …}, {table}…{/table}), maths ($…$, $$…$$), code, footnote marks and labels, links'
// addresses, and HTML tags are atoms: a merge takes one whole or the other, and never cuts one. Edits in different
// paragraphs or different sentences, and identical edits, merge on their own; anything else is a conflict a person
// decides (CLAUDE.md: nothing guessed silently). The merged text holds "mine" (the writer's own) at each conflict
// until it is decided, and `conflicts` says exactly where. With the host's `zones`, words never change audience (a
// part of the text for some readers only) without a person deciding: see audience() and checkAudience() below.
//
// Built on words.js (the tokenizer and bounded alignment shared with the Versions panel, adapted from the
// contamination writing desk) and on the editor's own finders: findMath (crossref.js), findTables (tables.js), and
// breaks.js's line.

import { findMath } from './crossref.js';
import { findTables } from './tables.js';
import { BREAK } from './breaks.js';
import { WORD, spaceless, countWords, isWord, similar, similarity, myers, budgetOf } from './words.js';

/** Bounds, so a merge never freezes the page; over them a paragraph is treated whole and `simplified` says so. */
export const MERGE_LIMITS = Object.freeze({ maxWork: 4_000_000, maxCharacters: 2_000_000 });

/** The kinds of conflict. */
export const CONFLICT_KINDS = Object.freeze({
  edit: 'Both changed the same sentence differently',
  'delete-edit': 'One side deleted a paragraph the other changed or moved',
  move: 'Both moved the same paragraph, to different places',
  insert: 'Both added or rearranged paragraphs at the same place',
  audience: 'Words would change who can read them (the host’s audience zones)'
});

// ---------- Paragraphs (units) ----------

const BLANK = /\n(?:[ \t\r]*\n)+/g;
const PARA_BREAK = /\n[ \t\r]*\n/;

// Fenced code, line by line: [start, end) ranges. An unclosed fence runs to the end.
function fencesIn(text) {
  const out = [];
  let at = 0, open = null, openAt = 0;
  for (const line of text.split('\n')) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) { if (f && f[1][0] === open[0] && f[1].length >= open.length && !line.slice(f[0].length).trim()) { out.push([openAt, at + line.length]); open = null; } }
    else if (f) { open = f[1]; openAt = at; }
    at += line.length + 1;
  }
  if (open) out.push([openAt, text.length]);
  return out;
}

function frontMatterEnd(text) {
  const m = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(text);
  return m ? m[0].length : 0;
}

/**
 * A text as paragraphs: `prefix` (blank lines before the first), units `{ content, sep, start, key, whole }` (`sep`,
 * the blank lines after it; null for the last), and `trailing` (the line ends after the last). Blank lines inside
 * fenced code, front matter, and a {table}…{/table} don't split; an indented paragraph (a list item's or footnote's
 * continuation) stays with the one before. prefix + each content + sep … + trailing is the text, exactly.
 */
export function splitUnits(text) {
  text = String(text ?? '');
  const prefix = /^(?:[ \t\r]*\n)*/.exec(text)[0];
  const trailing = text.length > prefix.length ? (/(?:\n[ \t\r]*)+$/.exec(text.slice(prefix.length)) || [''])[0] : '';
  const bodyEnd = text.length - trailing.length;
  const fm = frontMatterEnd(text);
  const guarded = [...fencesIn(text), ...findTables(text).map(t => [t.start, t.end]), ...(fm && !prefix ? [[0, fm]] : [])];
  const inside = a => guarded.some(([x, y]) => a >= x && a < y);
  const units = [];
  let at = prefix.length;
  if (bodyEnd > prefix.length) {
    for (const m of text.slice(0, bodyEnd).matchAll(BLANK)) {
      if (m.index < prefix.length) continue;
      if (inside(m.index)) continue;
      units.push({ start: at, content: text.slice(at, m.index), sep: m[0] });
      at = m.index + m[0].length;
    }
    units.push({ start: at, content: text.slice(at, bodyEnd), sep: null });
  }
  // An indented paragraph continues the one before (a list item's or a footnote's later paragraphs).
  const joined = [];
  for (const u of units) {
    const prev = joined[joined.length - 1];
    if (prev && /^(?:\t| {2,})\S/.test(u.content) && !BREAK.test(u.content.split('\n')[0])) { prev.content += prev.sep + u.content; prev.sep = u.sep; }
    else joined.push({ ...u });
  }
  for (const u of joined) {
    u.whole = !!(fm && !prefix && u.start === 0);
    u.key = u.whole ? 'W:' + u.content.normalize('NFC') : spaceless(u.content);
  }
  return { prefix, units: joined, trailing };
}

// ---------- Tokens, with atoms ----------

const BLOCK_LINE = new RegExp(String.raw`^ {0,3}(?:\{(?:figure|table)\b[^\n]*\}|\{\/table\})[ \t]*$|^` + BREAK.source.slice(1, -1) + '$', 'gm');
const NOTE_LABEL = /^ {0,3}\[\^[^\]\s]+\]:/gm;
const CODE_SPAN = /(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)/g;
const BRACE = /\{(?:[^{}\\]|\\.|\{(?:[^{}\\]|\\.)*\})*\}/g;
const NOTE_REF = /\[\^[^\]\s]+\]/g;
const LINK_DEST = /\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g;
const HTML = /<!--[\s\S]*?-->|<\/?[A-Za-z][^<>\n]*>/g;
const URL = /\bhttps?:\/\/[^\s<>()[\]{}]*[^\s<>()[\]{}.,;:!?'"’”]/g;
const TOKEN = new RegExp(WORD.source + '|\\s+|.', 'gsu');

/**
 * A paragraph's tokens: { text, key, at, kind } where kind is 'word', 'space', 'punct', 'atom' (never split), or
 * 'block' (an atom on lines of its own: a figure, a table, a break, displayed maths, fenced code, front matter).
 * Keys fold spacing, so a reflowed line still matches.
 */
export function tokenize(content, { whole = false } = {}) {
  content = String(content);
  if (whole) return content ? [{ text: content, key: 'B:' + content.normalize('NFC'), at: 0, kind: 'block' }] : [];
  const ranges = [];
  const free = (a, b) => !ranges.some(r => a < r.end && b > r.start);
  const add = (a, b, kind, exact) => { if (b > a && free(a, b)) ranges.push({ start: a, end: b, kind, exact }); };
  for (const [a, b] of fencesIn(content)) add(a, b, 'block', true);
  for (const t of findTables(content)) add(t.start, t.end, 'block', true);
  const code = [...content.matchAll(CODE_SPAN)].map(m => [m.index, m.index + m[0].length]);
  const inCode = at => code.some(([x, y]) => at >= x && at < y) || ranges.some(r => at >= r.start && at < r.end);
  const maths = findMath(content, inCode);
  for (const m of maths) if (m.display) add(m.start, m.end, 'block', true);
  for (const m of content.matchAll(BLOCK_LINE)) { const t = m[0].replace(/[ \t]+$/, ''); add(m.index, m.index + t.length, 'block', true); }
  for (const m of content.matchAll(NOTE_LABEL)) add(m.index, m.index + m[0].length, 'atom', true);
  for (const [a, b] of code) add(a, b, 'atom', true);
  for (const m of maths) if (!m.display) add(m.start, m.end, 'atom', false);
  for (const re of [BRACE, NOTE_REF, LINK_DEST, HTML, URL]) for (const m of content.matchAll(re)) add(m.index, m.index + m[0].length, 'atom', false);
  ranges.sort((x, y) => x.start - y.start);
  const out = [];
  const plain = (a, b) => {
    for (const m of content.slice(a, b).matchAll(TOKEN)) {
      const text = m[0];
      const kind = /^\s+$/u.test(text) ? 'space' : isWord(text) ? 'word' : 'punct';
      const key = kind === 'space' ? (PARA_BREAK.test(text) ? '¶' : ' ') : text.normalize('NFC');
      out.push({ text, key, at: a + m.index, kind });
    }
  };
  let at = 0;
  for (const r of ranges) {
    plain(at, r.start);
    const text = content.slice(r.start, r.end);
    out.push({ text, key: (r.kind === 'block' ? 'B:' : 'A:') + (r.exact ? text.normalize('NFC') : spaceless(text)), at: r.start, kind: r.kind });
    at = r.end;
  }
  plain(at, content.length);
  return out;
}

// ---------- Sentences ----------

const ABBREVIATIONS = new Set(['al', 'approx', 'ca', 'cf', 'ch', 'co', 'dr', 'ed', 'eds', 'eq', 'eqs', 'et', 'etc', 'fig', 'figs', 'inc', 'jr', 'ltd', 'mr', 'mrs', 'ms', 'no', 'nos', 'p', 'pp', 'prof', 'sec', 'sr', 'st', 'vol', 'vols', 'vs']);
const ENDS = new Set(['.', '!', '?', '…']);
const CLOSERS = new Set(['”', '’', '"', "'", ')', ']', '*', '_']);
const LINE_STARTS = new Set(['-', '*', '+', '>', '#', '|']);

/**
 * Which sentence each token is in (an array of sentence numbers), for a paragraph's tokens. A sentence ends at . ! ?
 * or … (after any closing quotes or brackets) before a space and a capital, a quote, or a bracket; not after a single
 * letter ("J. Smith", "e.g.") or a common abbreviation ("Fig.", "p.", "et al."). A new line starting a list item or a
 * quotation, and a block on lines of its own, start sentences too. The space after a sentence belongs to it. When in
 * doubt it doesn't split: a longer sentence only means more is shown to a person, never less.
 */
export function sentencesOf(tokens) {
  const n = tokens.length, starts = new Uint8Array(n + 1);
  for (let i = 0; i < n; i++) {
    const t = tokens[i];
    if (t.kind === 'block') { starts[i] = 1; starts[tokens[i + 1]?.kind === 'space' ? i + 2 : i + 1] = 1; continue; }
    if (t.kind !== 'space' || i === 0 || i === n - 1) continue;
    const next = tokens[i + 1];
    if (t.key === '¶') { starts[i + 1] = 1; continue; }
    if (t.text.includes('\n') && (LINE_STARTS.has(next.text) || (/^\d+$/.test(next.text) && ['.', ')'].includes(tokens[i + 2]?.text)))) { starts[i + 1] = 1; continue; }
    let p = i - 1;
    while (p > 0 && CLOSERS.has(tokens[p].text)) p--;
    if (!ENDS.has(tokens[p].text)) continue;
    if (tokens[p].text === '.' && p > 0) {
      const w = tokens[p - 1];
      if (w.kind === 'word' && (w.text.length === 1 || ABBREVIATIONS.has(w.text.toLowerCase()))) continue;
    }
    if (/^[\p{Lu}\p{Lt}\p{N}“"‘'(\[¿¡*_]/u.test(next.text) || next.kind === 'block') starts[i + 1] = 1;
  }
  const sent = new Int32Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) { if (i && starts[i]) s++; sent[i] = s; }
  return sent;
}

// ---------- Helpers ----------

const keysOf = tokens => tokens.map(t => t.key);
const textOf = tokens => tokens.map(t => t.text).join('');

function hunksOf(pairs, aLen, sLen) {
  const out = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [aLen, sLen]]) {
    if (pi > i || pj > j) out.push({ aStart: i, aEnd: pi, sStart: j, sEnd: pj });
    i = pi + 1; j = pj + 1;
  }
  return out;
}

function indexMap(pairs, n) {
  const m = new Int32Array(n).fill(-1);
  for (const [i, j] of pairs) m[i] = j;
  return m;
}

// Settle a three-way choice between strings that only a person could tell apart by spacing: the side that changed
// wins; when both changed it differently, mine is kept and counted (`spacing`), never hidden.
function pick3(b, m, t, ctx) {
  if (m === b) return t;
  if (t === b || m === t) return m;
  if (ctx) ctx.spacing++;
  return m;
}

// Sources: which side each stretch of the merged text came from (for the merge view, and later "who wrote what").
function sourceList() {
  const list = [];
  return {
    list,
    add(start, end, from) {
      if (end <= start) return;
      const last = list[list.length - 1];
      if (last && last.from === from && last.end === start && from !== 'conflict') last.end = end;
      else list.push({ start, end, from });
    }
  };
}

// ---------- One paragraph, three ways ----------

/**
 * Merge one paragraph's three versions. Returns { text, conflicts: [{ start, end, base, mine, theirs, both }],
 * sources: [{ start, end, from }] } with offsets in `text`.
 */
function mergeContent(b, m, t, ctx, whole = false) {
  const src = sourceList(), conflicts = [];
  if (m === b && t === b) { src.add(0, b.length, 'base'); return { text: b, conflicts, sources: src.list }; }
  const A = tokenize(b, { whole }), M = tokenize(m, { whole }), T = tokenize(t, { whole });
  const pm = myers(keysOf(A), keysOf(M), ctx.budget), pt = pm && myers(keysOf(A), keysOf(T), ctx.budget);
  if (!pm || !pt) {
    ctx.simplified = true;
    if (m === b || t === b || m === t) { const text = m === b ? t : m; src.add(0, text.length, m === b ? 'theirs' : t === b ? 'mine' : 'both'); return { text, conflicts, sources: src.list }; }
    src.add(0, m.length, 'conflict');
    return { text: m, conflicts: [{ start: 0, end: m.length, base: b, mine: m, theirs: t, both: joinBoth(m, t) }], sources: src.list };
  }
  const mi = indexMap(pm, A.length), ti = indexMap(pt, A.length);
  const sent = sentencesOf(A);
  const sentStart = [];
  sent.forEach((s, i) => { if (sentStart[s] === undefined) sentStart[s] = i; });
  const word = ctx.within === 'word';
  const hunks = [
    ...hunksOf(pm, A.length, M.length).map(h => ({ ...h, side: 'mine' })),
    ...hunksOf(pt, A.length, T.length).map(h => ({ ...h, side: 'theirs' }))
  ];
  for (const h of hunks) {
    if (word) { h.lo = h.aStart; h.hi = h.aEnd; continue; }
    h.lo = h.aStart < h.aEnd ? sent[h.aStart] : h.aStart > 0 ? sent[h.aStart - 1] : 0;
    h.hi = h.aStart < h.aEnd ? sent[h.aEnd - 1] : h.lo;
  }
  hunks.sort((x, y) => x.lo - y.lo || x.hi - y.hi);
  const clusters = [];
  for (const h of hunks) {
    const c = clusters[clusters.length - 1];
    if (c && h.lo <= c.hi) { c.hunks.push(h); c.hi = Math.max(c.hi, h.hi); }
    else clusters.push({ lo: h.lo, hi: h.hi, hunks: [h] });
  }
  for (const c of clusters) {
    if (word) { c.start = Math.min(...c.hunks.map(h => h.aStart)); c.end = Math.max(...c.hunks.map(h => h.aEnd)); }
    else { c.start = A.length ? sentStart[c.lo] : 0; c.end = c.hi + 1 < sentStart.length ? sentStart[c.hi + 1] : A.length; }
    c.hunks.sort((x, y) => x.aStart - y.aStart || x.aEnd - y.aEnd);
  }
  let text = '';
  const emit = (s, from) => { if (!s) return; src.add(text.length, text.length + s.length, from); text += s; };
  // Both re-broke the paragraph's lines (or otherwise respaced it), differently: the writer's spacing is kept for the
  // whole paragraph, counted once, never a mix of the two (Randal, question 4: "this is not a REAL change").
  let respacedM = false, respacedT = false, differ = false;
  for (let x = 0; x < A.length; x++) {
    if (A[x].kind !== 'space' || mi[x] < 0 || ti[x] < 0) continue;
    const a = A[x].text, ms = M[mi[x]].text, ts = T[ti[x]].text;
    if (ms !== a) respacedM = true;
    if (ts !== a) respacedT = true;
    if (ms !== ts) differ = true;
  }
  const mineSpacing = respacedM && respacedT && differ;
  if (mineSpacing) ctx.spacing++;
  const tok3 = i => (mineSpacing && A[i].kind === 'space' ? M[mi[i]].text : pick3(A[i].text, M[mi[i]].text, T[ti[i]].text, ctx));
  // A side's text over a cluster: its own tokens (own) or, for unchanged tokens, the three-way pick.
  const walk = (c, side, own) => {
    const S = side === 'mine' ? M : T, si = side === 'mine' ? mi : ti, parts = [];
    let x = c.start;
    for (const h of c.hunks.filter(h => h.side === side)) {
      for (; x < h.aStart; x++) parts.push([own ? S[si[x]].text : tok3(x), 'base']);
      parts.push([textOf(S.slice(h.sStart, h.sEnd)), side]);
      x = h.aEnd;
    }
    for (; x < c.end; x++) parts.push([own ? S[si[x]].text : tok3(x), 'base']);
    return parts;
  };
  let i = 0;
  for (const c of clusters) {
    for (; i < c.start; i++) emit(tok3(i), 'base');
    const sides = new Set(c.hunks.map(h => h.side));
    if (sides.size === 1) for (const [s, from] of walk(c, [...sides][0], false)) emit(s, from);
    else {
      const mp = walk(c, 'mine', true), tp = walk(c, 'theirs', true);
      const ms = mp.map(p => p[0]).join(''), ts = tp.map(p => p[0]).join('');
      if (keysOf(tokenize(ms, { whole })).join('\u0001') === keysOf(tokenize(ts, { whole })).join('\u0001')) {
        for (const [s, from] of mp) emit(s, from === 'base' ? 'base' : 'both');
      } else {
        const start = text.length;
        emit(ms, 'conflict');
        conflicts.push({ start, end: text.length, base: textOf(A.slice(c.start, c.end)), mine: ms, theirs: ts, both: joinBoth(ms, ts) });
      }
    }
    i = c.end;
  }
  for (; i < A.length; i++) emit(tok3(i), 'base');
  return { text, conflicts, sources: src.list };
}

// "Both": mine, then theirs, with one space between sentences when mine doesn't end in one.
function joinBoth(m, t) {
  if (!m) return t;
  if (!t) return m;
  const trail = /\s+$/.exec(m)?.[0] || '';
  return trail ? m + t.replace(/\s+$/, '') + trail : m + ' ' + t;
}

// ---------- Aligning paragraphs ----------

/**
 * Pair the paragraphs of A with those of B: unchanged ones in order, then changed ones in the same place (sharing
 * enough words), then ones moved whole, then ones moved and changed (sharing most of their words). Returns
 * { aToB, bToA } (index or -1), or null when the budget ran out.
 */
export function alignUnits(A, B, budget = budgetOf(MERGE_LIMITS.maxWork)) {
  const pairs = myers(A.map(u => u.key), B.map(u => u.key), budget);
  if (!pairs) return null;
  const aToB = new Array(A.length).fill(-1), bToA = new Array(B.length).fill(-1);
  const pair = (i, j) => { aToB[i] = j; bToA[j] = i; };
  for (const [i, j] of pairs) pair(i, j);
  let pi = 0, pj = 0;
  for (const [i, j] of [...pairs, [A.length, B.length]]) {
    let d = pi;
    for (let jj = pj; jj < j; jj++) {
      let k = d;
      while (k < i && !(budget.take() && similar(A[k].content, B[jj].content))) k++;
      if (k < i) { pair(k, jj); d = k + 1; }
    }
    pi = i + 1; pj = j + 1;
  }
  const loose = new Map();
  A.forEach((u, i) => { if (aToB[i] < 0 && u.key) { if (!loose.has(u.key)) loose.set(u.key, []); loose.get(u.key).push(i); } });
  B.forEach((u, j) => { if (bToA[j] >= 0) return; const l = loose.get(u.key); if (l?.length) pair(l.shift(), j); });
  const restA = A.map((_, i) => i).filter(i => aToB[i] < 0), restB = B.map((_, j) => j).filter(j => bToA[j] < 0);
  if (restA.length && restB.length && restA.length * restB.length <= 40000) {
    for (const j of restB) {
      let best = -1, score = 0.6;
      for (const i of restA) {
        if (aToB[i] >= 0 || countWords(A[i].content) < 4) continue;
        if (!budget.take()) return { aToB, bToA };
        const s = similarity(A[i].content, B[j].content);
        if (s >= score) { score = s; best = i; }
      }
      if (best >= 0) pair(best, j);
    }
  }
  return { aToB, bToA };
}

// The paragraphs each side kept in base order (a longest common subsequence of base indices): base index → side index.
function stableOf(n, bToA, budget) {
  const pairs = myers(Array.from({ length: n }, (_, i) => '#' + i), bToA.map((i, j) => (i >= 0 ? '#' + i : 'n' + j)), budget);
  return pairs && new Map(pairs);
}

// ---------- Three ways ----------

/**
 * Merge two versions of a text that both came from `base`.
 *
 * @param {string} base    The version both started from.
 * @param {string} mine    This writer's text.
 * @param {string} theirs  The other version (a newer save, another tab's, or an older version being brought back).
 * @param {object} [options]
 * @param {'sentence' | 'word'} [options.within]  Inside a paragraph both changed, edits conflict when they touch the
 *   same sentence (default) or only when they touch the same words.
 * @param {number} [options.maxWork]  The work budget (MERGE_LIMITS.maxWork).
 * @param {(text: string) => Array<{ start: number, end: number, zone?: string, marker?: boolean, problem?: string }>}
 *   [options.zones]  The host's audience zones (docs/merging.md, section 3a): which stretches are for which readers,
 *   which lines are markers, and any marker structure it can't make sense of. Without it, nothing changes.
 * @returns {{ text: string, clean: boolean, conflicts: Array<{ id: string, kind: string, base: string, mine: string,
 *   theirs: string, regions: Array<{ start: number, end: number, text: { base, mine, theirs, both } }> }>,
 *   sources: Array<{ start: number, end: number, from: 'base' | 'mine' | 'theirs' | 'both' | 'conflict' }>,
 *   spacing: number, simplified: boolean }}
 *   `text` holds mine at every conflict; each region's `text` is what to put at [start, end) for each choice.
 */
export function merge3(base, mine, theirs, options = {}) {
  base = String(base ?? ''); mine = String(mine ?? ''); theirs = String(theirs ?? '');
  const ctx = { within: options.within === 'word' ? 'word' : 'sentence', budget: budgetOf(options.maxWork ?? MERGE_LIMITS.maxWork), spacing: 0, simplified: false };
  const B = splitUnits(base), M = splitUnits(mine), T = splitUnits(theirs);
  const tooBig = base.length + mine.length + theirs.length > MERGE_LIMITS.maxCharacters * 1.5;
  const alM = !tooBig && alignUnits(B.units, M.units, ctx.budget), alT = alM && alignUnits(B.units, T.units, ctx.budget);
  const stM = alT && stableOf(B.units.length, alM.bToA, ctx.budget), stT = stM && stableOf(B.units.length, alT.bToA, ctx.budget);
  if (!stT) return wholeText(base, mine, theirs);

  const changed = (k, side) => {
    const [al, S] = side === 'mine' ? [alM, M] : [alT, T];
    return S.units[al.aToB[k]].key !== B.units[k].key;
  };
  const items = [];
  const chunk = (Bm, Mj, Tk) => {
    if (!Bm.length && !Mj.length && !Tk.length) return;
    const inB = new Set(Bm);
    const listOf = (js, al) => js.map(j => (al.bToA[j] >= 0 ? al.bToA[j] : { j }));
    const LM = listOf(Mj, alM), LT = listOf(Tk, alT);
    const sig = (list, S) => list.map(x => (typeof x === 'number' ? '#' + x : 'n:' + S.units[x.j].key)).join('\u0001');
    if (sig(LM, M) === sig(LT, T)) {
      LM.forEach((x, n) => items.push(typeof x === 'number' ? { k: x, via: inB.has(x) ? 'both' : 'mine' } : { unit: M.units[x.j], tunit: T.units[LT[n].j], from: 'both' }));
      return;
    }
    const ins = list => list.filter(x => typeof x !== 'number' || !inB.has(x));
    const inOrder = list => { const ids = list.filter(x => typeof x === 'number'); return ids.every((x, i) => !i || x > ids[i - 1]); };
    let leader = null;
    if (!ins(LT).length && inOrder(LT)) leader = 'mine';
    else if (!ins(LM).length && inOrder(LM)) leader = 'theirs';
    if (!leader) { items.push({ conflict: 'insert', Bm, Mj, Tk }); return; }
    const other = leader === 'mine' ? 'theirs' : 'mine';
    const [L, O, SL, alL, alO] = leader === 'mine' ? [LM, LT, M, alM, alT] : [LT, LM, T, alT, alM];
    const inO = new Set(O.filter(x => typeof x === 'number')), inL = new Set(L.filter(x => typeof x === 'number'));
    const out = [];
    for (const x of L) {
      if (typeof x !== 'number') { out.push({ unit: SL.units[x.j], from: leader }); continue; }
      if (inB.has(x)) {
        if (inO.has(x)) out.push({ k: x, via: 'both' });
        else if (alO.aToB[x] >= 0) continue;                                   // the other side moved it: it goes there
        else if (changed(x, leader)) out.push({ deleted: x, keeper: leader });  // the other side deleted what this changed
        continue;                                                               // deleted, unchanged here: gone
      }
      if (alO.aToB[x] < 0) out.push({ deleted: x, keeper: leader, moved: true }); // moved here by one, deleted by the other
      else out.push({ k: x, via: leader });
    }
    for (const x of Bm) {
      if (inL.has(x) || !inO.has(x) || alL.aToB[x] >= 0 || !changed(x, other)) continue;
      let at = 0;
      out.forEach((o, n) => { const id = o.k ?? o.deleted; if (id !== undefined && id < x) at = n + 1; });
      out.splice(at, 0, { deleted: x, keeper: other });
    }
    items.push(...out);
  };
  let i = 0, j = 0, k = 0;
  for (let b = 0; b < B.units.length; b++) {
    if (!stM.has(b) || !stT.has(b)) continue;
    const jm = stM.get(b), kt = stT.get(b);
    chunk(range(i, b), range(j, jm), range(k, kt));
    items.push({ k: b, via: 'stable' });
    i = b + 1; j = jm + 1; k = kt + 1;
  }
  chunk(range(i, B.units.length), range(j, M.units.length), range(k, T.units.length));

  // A paragraph both sides moved, to different places, is placed twice: a conflict.
  const seen = new Map();
  items.forEach((it, n) => { if (it.k !== undefined) { if (!seen.has(it.k)) seen.set(it.k, []); seen.get(it.k).push(n); } });
  for (const [kk, at] of seen) {
    if (at.length < 2) continue;
    const group = { conflict: 'move', k: kk };
    for (const n of at) items[n] = { ...group, side: items[n].via === 'theirs' ? 'theirs' : 'mine', group };
  }
  // The same new paragraph added by both sides, in different places: one paragraph wanting two places, a conflict.
  const added = new Map();
  items.forEach((it, n) => { if (it.unit && it.from === 'mine' && it.unit.key) { if (!added.has(it.unit.key)) added.set(it.unit.key, []); added.get(it.unit.key).push(n); } });
  items.forEach((it, n) => {
    if (!it.unit || it.from !== 'theirs') return;
    const at = added.get(it.unit.key)?.shift();
    if (at === undefined) return;
    const group = { conflict: 'move', added: true, mine: items[at].unit.content, theirs: it.unit.content };
    items[at] = { ...group, side: 'mine', group };
    items[n] = { ...group, side: 'theirs', group };
  });
  const env = { B, M, T, alM, alT, ctx, base, mine, theirs };
  const result = assemble(items, env);
  if (typeof options.zones !== 'function') { delete result.spans; return result; }
  return audience(items, env, result, options.zones, { stM, stT, changed });
}

/**
 * Undo the changes one version made, keeping everything since (like `git revert`): bring back what `before` had
 * where `after` changed it, onto `current`. It is merge3(after, current, before), so `zones` applies here too.
 */
export function revert(before, after, current, options = {}) {
  return merge3(after, current, before, options);
}

// ---------- Audience zones (docs/merging.md, section 3a) ----------

// A text's zones as a table: for each character, 0 (no zone: everyone), -1 (a marker line: structure, not words), or
// a zone's number; and the host's `problem` entries (marker structure it can't make sense of).
function zoneTable(text, zonesOf) {
  const at = new Int32Array(text.length), names = [null], ids = new Map(), problems = [];
  let entries;
  try { entries = zonesOf(text); } catch (e) { entries = [{ start: 0, end: text.length, problem: 'unreadable: ' + (e?.message || e) }]; }
  for (const z of Array.isArray(entries) ? entries : []) {
    const a = Math.max(0, Math.min(text.length, z?.start | 0)), b = Math.max(a, Math.min(text.length, z?.end | 0));
    if (z?.problem) { problems.push({ start: a, end: b, problem: String(z.problem) }); continue; }
    let v;
    if (z?.marker) v = -1;
    else if (z?.zone == null || z.zone === '') continue;
    else { const key = String(z.zone); if (!ids.has(key)) { ids.set(key, names.length); names.push(key); } v = ids.get(key); }
    for (let i = a; i < b; i++) if (at[i] !== -1) at[i] = v;
  }
  return { text, at, names, problems };
}

// The zones a stretch's words are in, in order (runs folded): JSON, so it compares as a string. "[]" means no words
// at all (only spaces and marker lines); "[null]" means words everyone can read.
function zoneSig(table, start, end) {
  const runs = [];
  for (let i = start; i < end; i++) {
    const v = table.at[i];
    if (v === -1 || /\s/.test(table.text[i])) continue;
    const name = table.names[v];
    if (!runs.length || runs[runs.length - 1] !== name) runs.push(name);
  }
  return JSON.stringify(runs);
}

const zoneNames = sig => JSON.parse(sig);

/** Why checkAudience lists a stretch (its `why`), in words for the merge view. */
export const AUDIENCE_REASONS = Object.freeze({
  mine: 'Words “mine” wrote would reach other readers than the ones they were written for',
  theirs: 'Words “theirs” wrote would reach other readers than the ones they were written for',
  moved: 'Words would reach other readers than the ones both sides meant',
  both: 'Both sides changed who reads these words, differently',
  elsewhere: 'Words from another place, now with readers no side meant them for',
  unclear: 'A marker problem makes who reads this text unclear',
  problem: 'Marker structure is broken here',
  unchecked: 'Too long to check word by word: a person reads it'
});

const MARK = Symbol('marker line');
const AGAINST = Symbol('both changed it, differently');

// A text's words for the audience check: its paragraphs and their tokens other than spaces, with offsets in the text.
function wordsOf(text) {
  const split = splitUnits(text), toks = [], units = [], byKey = new Map();
  for (const u of split.units) {
    const from = toks.length;
    for (const t of tokenize(u.content, { whole: u.whole })) if (t.kind !== 'space') toks.push({ start: u.start + t.at, end: u.start + t.at + t.text.length, key: t.key });
    units.push([from, toks.length]);
  }
  toks.forEach((t, i) => { if (!byKey.has(t.key)) byKey.set(t.key, []); byKey.get(t.key).push(i); });
  return { split, toks, units, byKey };
}

// Each word of A, matched to a word of B (or -1): paragraphs aligned as the merge aligns them (moves found), then
// words inside each pair. A word left over (a paragraph moved and rewritten) is matched by spelling only when it is
// the one such word on each side, so nothing is guessed between look-alikes. null when the budget ran out.
function mapWords(A, B, budget) {
  const al = alignUnits(A.split.units, B.split.units, budget);
  if (!al) return null;
  const map = new Int32Array(A.toks.length).fill(-1), taken = new Uint8Array(B.toks.length);
  for (let i = 0; i < A.units.length; i++) {
    const j = al.aToB[i];
    if (j < 0) continue;
    const [a0, a1] = A.units[i], [b0, b1] = B.units[j];
    const pairs = myers(A.toks.slice(a0, a1).map(t => t.key), B.toks.slice(b0, b1).map(t => t.key), budget);
    if (!pairs) return null;
    for (const [x, y] of pairs) { map[a0 + x] = b0 + y; taken[b0 + y] = 1; }
  }
  const loose = new Map();
  const note = (key, side, i) => { let e = loose.get(key); if (!e) loose.set(key, (e = [[], []])); e[side].push(i); };
  A.toks.forEach((t, i) => { if (map[i] < 0) note(t.key, 0, i); });
  B.toks.forEach((t, j) => { if (!taken[j]) note(t.key, 1, j); });
  for (const [a, b] of loose.values()) if (a.length === 1 && b.length === 1) map[a[0]] = b[0];
  return map;
}

const zoneAt = (table, tok) => { const v = table.at[tok.start]; return v === -1 ? MARK : table.names[v]; };
const shownZone = z => (z === MARK ? false : z);

// What can be worked out once for base, mine, and theirs: their words, zones, and which words each side wrote.
function prepareAudience(texts, zonesOf, maxWork) {
  const budget = budgetOf(maxWork);
  const w = texts.map(wordsOf), z = texts.map(t => zoneTable(t, zonesOf));
  const toBase = [null, mapWords(w[1], w[0], budget), mapWords(w[2], w[0], budget)];
  // And back: each base word's word in mine and in theirs (or -1).
  const fromBase = toBase.map(map => {
    if (!map) return null;
    const back = new Int32Array(w[0].toks.length).fill(-1);
    map.forEach((b, i) => { if (b >= 0 && back[b] < 0) back[b] = i; });
    return back;
  });
  return { w, z, toBase, fromBase, zonesOf, maxWork, simplified: !toBase[1] || !toBase[2] };
}

// The check itself, on any text (see checkAudience).
function checkPrepared(prep, text, zX = zoneTable(text, prep.zonesOf)) {
  const { w, z, toBase, fromBase } = prep;
  const X = wordsOf(text), budget = budgetOf(prep.maxWork);
  const maps = prep.simplified ? [] : w.map(S => mapWords(X, S, budget));
  const problems = { base: z[0].problems, mine: z[1].problems, theirs: z[2].problems, text: zX.problems };
  const unclear = Object.keys(problems).filter(k => problems[k].length);
  const out = { ok: true, changes: [], unclear, problems, simplified: prep.simplified || maps.some(m => !m) };
  if (out.simplified) {
    // Nothing is assumed: the text goes to a person whole.
    if (text.trim()) out.changes.push({ start: 0, end: text.length, text, why: 'unchecked', zones: {} });
    out.ok = !out.changes.length;
    return out;
  }
  const flags = [];
  X.toks.forEach((tok, x) => {
    const zr = zoneAt(zX, tok);
    if (zr === MARK) return;   // marker lines are structure; broken structure is a `problem`
    let [b, m, t] = maps.map(mp => mp[x]);
    let bm = m >= 0 ? toBase[1][m] : -1, bt = t >= 0 ? toBase[2][t] : -1;
    const bi = b >= 0 ? b : bm >= 0 ? bm : bt;
    // Every copy is checked against what each side did with these words, not only the copy the alignment matched: a
    // copy left in base's place while one side moved the words elsewhere is found through base (cms.inator's third
    // review: P both in its old public place and where mine moved it, for members, passed).
    if (bi >= 0) {
      if (m < 0 && fromBase[1][bi] >= 0) { m = fromBase[1][bi]; bm = bi; }
      if (t < 0 && fromBase[2][bi] >= 0) { t = fromBase[2][bi]; bt = bi; }
    }
    const zones = {};
    if (bi >= 0) zones.base = zoneAt(z[0], w[0].toks[bi]);
    if (m >= 0) zones.mine = zoneAt(z[1], w[1].toks[m]);
    if (t >= 0) zones.theirs = zoneAt(z[2], w[2].toks[t]);
    zones.text = zr;
    const wrote = { mine: m >= 0 && bm < 0, theirs: t >= 0 && bt < 0 };
    let why = null;
    if (bi < 0 && m < 0 && t < 0) {
      // Found in no version where it stands: the person's own words (written where they are), unless the same words
      // stand elsewhere in a version, and no copy of them was meant for these readers (a side's own words in that
      // side's zone; base's in the zone the sides agree on).
      let any = false;
      const meant = new Set();
      (w[0].byKey.get(tok.key) || []).forEach(i => {
        any = true;
        const zb = zoneAt(z[0], w[0].toks[i]), mi = fromBase[1][i], ti = fromBase[2][i];
        const zm = mi >= 0 ? zoneAt(z[1], w[1].toks[mi]) : undefined, zt = ti >= 0 ? zoneAt(z[2], w[2].toks[ti]) : undefined;
        meant.add(zm !== undefined && zt !== undefined ? (zm === zt ? zm : zm === zb ? zt : zt === zb ? zm : AGAINST) : zm !== undefined ? zm : zt !== undefined ? zt : zb);
      });
      [1, 2].forEach(s => (w[s].byKey.get(tok.key) || []).forEach(i => { any = true; if (toBase[s][i] < 0) meant.add(zoneAt(z[s], w[s].toks[i])); }));
      if (any && !meant.has(zr)) why = 'elsewhere';
    } else if (wrote.mine && zr !== zones.mine) why = 'mine';
    else if (wrote.theirs && zr !== zones.theirs) why = 'theirs';
    else if (!wrote.mine && !wrote.theirs) {
      const { base: zb, mine: zm, theirs: zt } = zones;
      const expected = m >= 0 && t >= 0 ? (zm === zt ? zm : zm === zb ? zt : zt === zb ? zm : AGAINST) : m >= 0 ? zm : t >= 0 ? zt : zb;
      if (expected === AGAINST) why = 'both';
      else if (zr !== expected) why = 'moved';
    }
    if (!why && unclear.length && (wrote.mine || wrote.theirs || new Set(Object.values(zones)).size > 1)) why = 'unclear';
    if (why) flags.push({ x, why, zones });
  });
  let last = null;
  for (const f of flags) {
    const tok = X.toks[f.x], zones = Object.fromEntries(Object.entries(f.zones).map(([k, v]) => [k, shownZone(v)]));
    const sig = f.why + JSON.stringify(zones);
    if (last && last.x === f.x - 1 && last.sig === sig) { last.change.end = tok.end; last.x = f.x; continue; }
    const change = { start: tok.start, end: tok.end, why: f.why, zones };
    out.changes.push(change);
    last = { x: f.x, sig, change };
  }
  // Marker structure broken in the text that none of the three versions had as much of.
  const count = (list, name) => list.filter(p => p.problem === name).length;
  for (const p of zX.problems) {
    if (count(zX.problems, p.problem) > Math.max(...z.map(t => count(t.problems, p.problem)))) out.changes.push({ start: p.start, end: p.end, why: 'problem', problem: p.problem, zones: {} });
  }
  out.changes.sort((x, y) => x.start - y.start || x.end - y.end);
  for (const c of out.changes) c.text = text.slice(c.start, c.end);
  out.ok = !out.changes.length;
  return out;
}

/**
 * What would change audience in a final text, compared with what each side meant (docs/merging.md, section 3a): for
 * any text made from a merge, after any mix of choices and the person's own edits. The merge view runs it before
 * Accept, and a host before saving a merged text: Accept stays off until it passes, or until the person has confirmed
 * each change it lists.
 *
 * A word one side wrote must keep the zone it had in that side's text; a word from base must be in the zone the two
 * sides agree on (the one a side changed it to, where only one did); a word both sides moved to different zones is
 * listed whatever its zone; and the person's own words (in no version) are theirs to place. A `problem` the host
 * reports in any of the four texts makes the audience unclear: then every word a side wrote or changed is listed.
 *
 * @param {string} base  @param {string} mine  @param {string} theirs  @param {string} text  The final text.
 * @param {{ zones: Function, maxWork?: number }} options  The same `zones` as merge3's.
 * @returns {{ ok: boolean, changes: Array<{ start: number, end: number, text: string, why: string, problem?: string,
 *   zones: { base?, mine?, theirs?, text? } }>, unclear: string[], problems: object, simplified: boolean }}
 *   Each change's `zones` gives its zone in each text that has those words (null: everyone; false: a marker line);
 *   `why` is a key of AUDIENCE_REASONS; `unclear` names the texts with a `problem`.
 */
export function checkAudience(base, mine, theirs, text, { zones, maxWork = MERGE_LIMITS.maxWork } = {}) {
  text = String(text ?? '');
  if (typeof zones !== 'function') return { ok: true, changes: [], unclear: [], problems: {}, simplified: false };
  const prep = prepareAudience([String(base ?? ''), String(mine ?? ''), String(theirs ?? '')], zones, maxWork);
  return checkPrepared(prep, text);
}

// Words never change audience without a person deciding. After an ordinary merge, each paragraph the merge placed on
// its own is checked: its zones in the merged text against its zones in base, mine, and theirs; and the text as held
// (mine at every conflict) is checked word by word (checkAudience). A paragraph that fails either becomes an
// `audience` conflict, the text is assembled again with it marked, and the check runs again on the new held text,
// until nothing new is flagged: a held choice (a marker line kept as mine) can change who reads paragraphs outside
// the conflict. Flags only grow, so this ends. A `problem` the host reports in any of base, mine, theirs, or the held
// text makes the audience unclear: then every paragraph either side wrote, changed, or moved is a conflict. Last,
// marker structure broken in the merged text, and not already broken in one of the three versions, is a conflict too.
function audience(items, env, first, zonesOf, { stM, stT, changed }) {
  const { B, M, T, alM, alT } = env;
  const prep = prepareAudience([env.base, env.mine, env.theirs], zonesOf, MERGE_LIMITS.maxWork);
  const [zB, zM, zT] = prep.z;
  const sigU = (table, u) => zoneSig(table, u.start, u.start + u.content.length);
  // One paragraph: its zones in each text, and whether the paragraph rules ask (strict: any change asks).
  const judge = (it, span, zR, strict) => {
    const zr = zoneSig(zR, span[0], span[1]);
    if (it.unit) {
      const sides = it.from === 'both' ? [['mine', zM, it.unit], ['theirs', zT, it.tunit]] : [[it.from, it.from === 'mine' ? zM : zT, it.unit]];
      const had = sides.map(([, z, u]) => sigU(z, u));
      const zones = { base: null, mine: it.from === 'theirs' ? null : zoneNames(had[0]), theirs: it.from === 'mine' ? null : zoneNames(had[had.length - 1]), merged: zoneNames(zr) };
      return { zones, asks: strict || had.some(h => h !== zr) };
    }
    const k = it.k;
    const zb = sigU(zB, B.units[k]), zm = sigU(zM, M.units[alM.aToB[k]]), zt = sigU(zT, T.units[alT.aToB[k]]);
    const zones = { base: zoneNames(zb), mine: zoneNames(zm), theirs: zoneNames(zt), merged: zoneNames(zr) };
    const wrote = { mine: changed(k, 'mine'), theirs: changed(k, 'theirs') };
    const moved = { mine: !stM.has(k), theirs: !stT.has(k) };
    const rezoned = { mine: zm !== zb, theirs: zt !== zb };
    if (strict) return { zones, asks: wrote.mine || wrote.theirs || moved.mine || moved.theirs || rezoned.mine || rezoned.theirs || zr !== zb };
    if (zb === '[]' && zm === '[]' && zt === '[]' && zr === '[]') return { zones, asks: false };   // marker lines only: structure, checked below
    const expected = zm === zt ? zm : zm === zb ? zt : zt === zb ? zm : null;
    const asks =
      (wrote.mine && zr !== zm) || (wrote.theirs && zr !== zt) ||
      (rezoned.mine && rezoned.theirs && zm !== zt) ||
      (rezoned.mine && (wrote.theirs || moved.theirs)) || (rezoned.theirs && (wrote.mine || moved.mine)) ||
      zr !== expected;
    return { zones, asks };
  };
  const overlaps = (a, s, e) => a.start < e && a.end > s;
  const flagged = new Map();
  let result = first, strays = [], unclear = [];
  for (let round = 0; ; round++) {
    const zR = zoneTable(result.text, zonesOf);
    const check = checkPrepared(prep, result.text, zR);
    unclear = check.unclear.map(n => (n === 'text' ? 'merged' : n));
    const strict = unclear.length > 0 || check.simplified;
    let grew = false;
    const flag = (idx, zones) => { flagged.set(idx, { zones, ...(unclear.length && { unclear }) }); grew = true; };
    items.forEach((it, idx) => {
      const span = result.spans[idx];
      if (!span || flagged.has(idx)) return;
      const j = judge(it, span, zR, strict);
      if (j.asks) flag(idx, j.zones);
    });
    strays = [];
    for (const ch of check.changes) {
      if (ch.why === 'problem') continue;   // broken structure: below
      const hit = [];
      result.spans.forEach((s, idx) => { if (s && overlaps({ start: s[0], end: s[1] }, ch.start, ch.end)) hit.push(idx); });
      for (const idx of hit) if (!flagged.has(idx)) flag(idx, judge(items[idx], result.spans[idx], zR, true).zones);
      if (!hit.length && !result.conflicts.some(c => c.regions.some(r => overlaps(r, ch.start, ch.end)))) strays.push(ch);
    }
    if (!grew) break;
    result = assemble(items, { ...env, audience: flagged });
    if (round > items.length) { strays = []; break; }   // never reached: each round flags at least one more paragraph
  }
  delete result.spans;
  // Marker structure: problems in the merged text that none of the three versions had as many of.
  const zF = zoneTable(result.text, zonesOf);
  const count = (z, name) => z.problems.filter(p => p.problem === name).length;
  const added = [];
  const whole = (s, extra) => ({ id: '', kind: 'audience', ...extra, base: s, mine: s, theirs: s });
  for (const p of zF.problems) {
    if (count(zF, p.problem) <= Math.max(count(zB, p.problem), count(zM, p.problem), count(zT, p.problem))) continue;
    const over = result.conflicts.find(c => c.regions.some(r => p.start < r.end && p.end > r.start) || c.regions.some(r => r.start === r.end && r.start > p.start && r.start < p.end));
    if (over) { (over.problems ||= []).push(p.problem); continue; }
    const s = result.text.slice(p.start, p.end);
    added.push({ ...whole(s, { problem: p.problem }), regions: [{ start: p.start, end: p.end, text: { base: s, mine: s, theirs: s, both: s } }] });
  }
  // Words the word-by-word check lists that lie in no paragraph the merge placed (not expected): a person decides.
  for (const ch of strays) {
    const list = z => (z === undefined ? [] : [z]);
    const zones = { base: list(ch.zones.base), mine: list(ch.zones.mine), theirs: list(ch.zones.theirs), merged: list(ch.zones.text) };
    added.push({ ...whole(ch.text, { why: ch.why, zones, ...(unclear.length && { unclear }) }), regions: [{ start: ch.start, end: ch.end, text: { base: ch.text, mine: ch.text, theirs: ch.text, both: ch.text } }] });
  }
  if (added.length) {
    result.conflicts = [...result.conflicts, ...added].sort((x, y) => x.regions[0].start - y.regions[0].start);
    result.conflicts.forEach((c, n) => { c.id = 'c' + (n + 1); });
    result.clean = false;
  }
  return result;
}

const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, n) => a + n);
const seps = S => S.units.map(u => u.sep);
const unitsText = units => units.map((u, n) => u.content + (n < units.length - 1 ? sepOf(u.sep) : '')).join('');
const sepOf = s => (s && PARA_BREAK.test(s) ? s : '\n\n');

// The budget ran out aligning paragraphs: the whole text, three ways.
function wholeText(base, mine, theirs) {
  const result = { text: '', clean: true, conflicts: [], sources: [], spacing: 0, simplified: true };
  if (mine === base || theirs === base || mine === theirs) {
    result.text = mine === base ? theirs : mine;
    result.sources = result.text ? [{ start: 0, end: result.text.length, from: mine === base ? (theirs === base ? 'base' : 'theirs') : theirs === base ? 'mine' : 'both' }] : [];
    return result;
  }
  result.text = mine;
  result.clean = false;
  result.sources = [{ start: 0, end: mine.length, from: 'conflict' }];
  result.conflicts = [{ id: 'c1', kind: 'edit', base, mine, theirs, regions: [{ start: 0, end: mine.length, text: { base, mine, theirs, both: joinBoth(mine, theirs) } }] }];
  return result;
}

function assemble(items, { B, M, T, alM, alT, ctx, audience }) {
  const bSeps = seps(B), mSeps = seps(M), tSeps = seps(T);
  const sideUnit = (k, side) => (side === 'mine' ? M.units[alM.aToB[k]] : T.units[alT.aToB[k]]);
  const sideSep = (k, side) => { const al = side === 'mine' ? alM : alT; const j = al.aToB[k]; return j < 0 ? null : (side === 'mine' ? mSeps : tSeps)[j]; };
  const sep3 = k => { const b = bSeps[k], m = sideSep(k, 'mine') ?? b, t = sideSep(k, 'theirs') ?? b; return pick3(b, m, t, ctx); };
  // Pieces: { content, sep, sources, inner } for text, or { conflict, raw: { base, mine, theirs }, sep } for a
  // paragraph-level conflict (one region each).
  const pieces = [];
  const moves = new Map();
  let n = 0;
  const newId = () => 'c' + ++n;
  items.forEach((it, idx) => {
    const flag = audience?.get(idx);
    if (it.unit) {
      if (flag) {
        const m = it.from === 'theirs' ? '' : it.unit.content, t = it.from === 'mine' ? '' : (it.tunit ?? it.unit).content;
        pieces.push({ conflict: { id: newId(), kind: 'audience', zones: flag.zones, ...(flag.unclear && { unclear: flag.unclear }) }, raw: { base: '', mine: m, theirs: t, both: it.from === 'both' ? m : null }, sep: null });
        return;
      }
      pieces.push({ content: it.unit.content, sep: it.unit.sep, sources: [{ start: 0, end: it.unit.content.length, from: it.from }], inner: [], item: idx });
      return;
    }
    if (it.k !== undefined && !it.conflict) {
      const u = B.units[it.k];
      const r = mergeContent(u.content, sideUnit(it.k, 'mine').content, sideUnit(it.k, 'theirs').content, ctx, u.whole);
      if (flag) {
        pieces.push({ conflict: { id: newId(), kind: 'audience', zones: flag.zones, ...(flag.unclear && { unclear: flag.unclear }) }, raw: { base: u.content, mine: sideUnit(it.k, 'mine').content, theirs: sideUnit(it.k, 'theirs').content, both: r.conflicts.length ? null : r.text }, sep: null });
        return;
      }
      pieces.push({ content: r.text, sep: sep3(it.k), sources: r.sources, inner: r.conflicts, item: idx });
      return;
    }
    if (it.deleted !== undefined) {
      const kept = sideUnit(it.deleted, it.keeper).content;
      pieces.push({ conflict: { id: newId(), kind: 'delete-edit', moved: !!it.moved, deletedBy: it.keeper === 'mine' ? 'theirs' : 'mine' }, raw: { base: B.units[it.deleted].content, mine: it.keeper === 'mine' ? kept : '', theirs: it.keeper === 'theirs' ? kept : '' }, sep: null });
      return;
    }
    if (it.conflict === 'move') {
      let c = moves.get(it.group);
      if (!c && it.added) {
        c = { conflict: { id: newId(), kind: 'move', added: true }, base: '', mine: it.mine, theirs: it.theirs };
        moves.set(it.group, c);
      }
      if (!c) {
        const u = B.units[it.k], m = sideUnit(it.k, 'mine').content, t = sideUnit(it.k, 'theirs').content;
        const r = mergeContent(u.content, m, t, ctx, u.whole);
        c = { conflict: { id: newId(), kind: 'move' }, base: u.content, mine: r.conflicts.length ? m : r.text, theirs: r.conflicts.length ? t : r.text };
        moves.set(it.group, c);
      }
      pieces.push({ conflict: c.conflict, raw: { base: c.base, mine: it.side === 'mine' ? c.mine : '', theirs: it.side === 'theirs' ? c.theirs : '' }, sep: null });
      return;
    }
    if (it.conflict === 'insert') {
      pieces.push({ conflict: { id: newId(), kind: 'insert' }, raw: { base: unitsText(it.Bm.map(x => B.units[x])), mine: unitsText(it.Mj.map(x => M.units[x])), theirs: unitsText(it.Tk.map(x => T.units[x])) }, sep: null });
    }
  });
  // Writing it out. A paragraph-level conflict's region carries the separator that joins it to the text before it
  // (or, at the very start, the one after it), so any choice leaves the paragraphs apart. Where no text stands before
  // or after (conflicts side by side, from the start to the end), what comes before a region depends on the choices
  // made before it: such a region carries `join`, the separator to put before it when anything stands before it, and
  // resolve() works it out again for each answer (cms.inator's third review: "A{only members}G" on one line).
  const prefix = pick3(B.prefix, M.prefix, T.prefix, ctx), trailing = pick3(B.trailing, M.trailing, T.trailing, ctx);
  let text = prefix, pendingSep = null, started = false;
  const src = sourceList(), conflicts = new Map(), spans = [];
  const region = (c, raw) => {
    let entry = conflicts.get(c.id);
    if (!entry) { entry = { ...c, base: '', mine: '', theirs: '', regions: [] }; conflicts.set(c.id, entry); }
    for (const s of ['base', 'mine', 'theirs']) entry[s] ||= raw[s];
    return entry;
  };
  pieces.forEach((p, idx) => {
    const later = pieces.slice(idx + 1).some(q => !q.conflict);
    if (!p.conflict) {
      if (started) { src.add(text.length, text.length + pendingSep.length, 'base'); text += pendingSep; }
      const at = text.length;
      text += p.content;
      if (p.item !== undefined) spans[p.item] = [at, text.length];
      for (const s of p.sources) src.add(at + s.start, at + s.end, s.from);
      for (const c of p.inner) {
        const id = newId();
        conflicts.set(id, { id, kind: 'edit', base: c.base, mine: c.mine, theirs: c.theirs, regions: [{ start: at + c.start, end: at + c.end, text: { base: c.base, mine: c.mine, theirs: c.theirs, both: c.both } }] });
      }
      started = true;
      pendingSep = sepOf(p.sep);
      return;
    }
    const alone = !started && !later;
    const before = started ? pendingSep : alone && /\S/.test(text) ? '\n\n' : '', after = !started && later ? '\n\n' : '';
    const place = s => (s ? before + s + after : '');
    const raw = p.raw, both = raw.both ?? [raw.mine, raw.theirs].filter(Boolean).join('\n\n');
    const entry = region(p.conflict, raw);
    const start = text.length;
    const shown = place(raw.mine);
    text += shown;
    src.add(start, text.length, 'conflict');
    const baseText = p.conflict.kind === 'move' ? shown : place(raw.base);
    entry.regions.push({ start, end: text.length, text: { base: baseText, mine: shown, theirs: place(raw.theirs), both: place(both) }, before, after, ...(alone && { join: '\n\n' }) });
  });
  src.add(text.length, text.length + trailing.length, 'base');
  text += trailing;
  const list = [...conflicts.values()].sort((x, y) => x.regions[0].start - y.regions[0].start);
  list.forEach((c, n) => { c.id = 'c' + (n + 1); });
  return { text, clean: !list.length, conflicts: list, sources: src.list, spacing: ctx.spacing, simplified: ctx.simplified, spans };
}

/**
 * Settle conflicts. `choices` maps a conflict's id to 'mine', 'theirs', 'base', 'both', or { text } (the person's own
 * wording, put in the conflict's first region). Conflicts not named stay as they are, with their ranges moved to fit.
 * @returns {{ text: string, clean: boolean, conflicts: Array, sources: Array, settled: Array<{ id, start, end }> }}
 *   (sources: stretches the person chose are marked 'chosen'; settled: where each answered region now stands)
 */
export function resolve(result, choices = {}) {
  const pick = id => (choices instanceof Map ? choices.get(id) : choices[id]);
  const regions = [];
  for (const c of result.conflicts) c.regions.forEach((r, n) => regions.push({ c, r, n }));
  regions.sort((x, y) => x.r.start - y.r.start);
  let text = '', at = 0, shift = 0;
  const moved = new Map(), changes = [];
  for (let { c, r, n } of regions) {
    const choice = pick(c.id);
    text += result.text.slice(at, r.start);
    if (r.join !== undefined) {
      // Conflicts side by side with no text round them: the separator before this one is there only if something
      // stands before it, as answered so far.
      const before = /\S/.test(text) ? r.join : '', core = s => (s && s.startsWith(r.before ?? '') ? s.slice((r.before ?? '').length) : s || '');
      r = { ...r, before, text: Object.fromEntries(Object.entries(r.text).map(([k, s]) => [k, core(s) ? before + core(s) : ''])) };
    }
    let put = r.text.mine;
    if (choice && typeof choice === 'object') put = n === 0 && choice.text ? (r.before ?? '') + choice.text + (r.after ?? '') : '';
    else if (choice) put = r.text[choice] ?? r.text.mine;
    const start = r.start + shift;
    text += put;
    changes.push({ id: c.id, from: r.start, to: r.end, delta: put.length - (r.end - r.start), start, end: start + put.length, chosen: !!choice });
    if (!choice) { if (!moved.has(c.id)) moved.set(c.id, { ...c, regions: [] }); moved.get(c.id).regions.push({ ...r, start, end: start + put.length }); }
    shift += put.length - (r.end - r.start);
    at = r.end;
  }
  text += result.text.slice(at);
  // Sources, shifted past each settled region; a settled region is 'chosen'.
  const sources = sourceList();
  const map = pos => { let d = 0; for (const ch of changes) if (ch.to <= pos) d += ch.delta; return pos + d; };
  for (const s of result.sources || []) {
    const inside = changes.find(ch => s.start >= ch.from && s.end <= ch.to && ch.to > ch.from);
    if (inside) continue;
    sources.add(map(s.start), map(s.end), s.from);
  }
  for (const ch of changes) if (ch.end > ch.start) sources.add(ch.start, ch.end, ch.chosen ? 'chosen' : 'conflict');
  sources.list.sort((x, y) => x.start - y.start);
  const conflicts = [...moved.values()];
  // Where each settled conflict's answer now stands (one entry per region), for the merge view: a change checkAudience
  // lists inside an answered `audience` conflict is confirmed by that answer when its readers were shown.
  const settled = changes.filter(ch => ch.chosen).map(ch => ({ id: ch.id, start: ch.start, end: ch.end }));
  return { ...result, text, clean: !conflicts.length, conflicts, sources: sources.list, settled };
}

// ---------- Two ways: comparing any two versions ----------

/**
 * What changed from `a` to `b`, on the merge engine's paragraphs, atoms, and alignment. Blocks in the order of `b`
 * (removed paragraphs where they stood), each with its ranges in `a` and `b` ([start, end)):
 * - { type: 'same', a, b, spacing? }, { type: 'changed', a, b, parts }, { type: 'del', a }, { type: 'ins', b },
 *   { type: 'moved', a, b, parts? } (in `b` here), and { type: 'moved-from', a } (where it was in `a`).
 * Parts: { type: 'same' | 'del' | 'ins', text, a?, b? }; a changed marker is one part, never a cut one.
 * @returns {{ blocks, added: number, removed: number, changed: number, identical: boolean, simplified: boolean }}
 */
export function compare(a, b, { maxWork = MERGE_LIMITS.maxWork } = {}) {
  a = String(a ?? ''); b = String(b ?? '');
  const result = { blocks: [], added: 0, removed: 0, changed: 0, identical: a === b, simplified: false };
  const A = splitUnits(a), Bs = splitUnits(b);
  const span = u => [u.start, u.start + u.content.length];
  if (result.identical) { result.blocks = Bs.units.map(u => ({ type: 'same', a: span(u), b: span(u) })); return result; }
  const budget = budgetOf(maxWork);
  let al = alignUnits(A.units, Bs.units, budget);
  if (!al) { result.simplified = true; al = { aToB: A.units.map(() => -1), bToA: Bs.units.map(() => -1) }; }
  const stable = stableOf(A.units.length, al.bToA, budget) || new Map();
  const inPlace = new Set([...stable.keys()]);
  const parts = (x, y) => wordParts(x, y, budget, result);
  const blocks = result.blocks;
  const words = (u, sign) => { const c = countWords(u.content); if (sign > 0) result.added += c; else result.removed += c; };
  let i = 0;
  const flushTo = end => {
    for (; i < end; i++) {
      const u = A.units[i];
      if (inPlace.has(i)) continue;
      if (al.aToB[i] >= 0) blocks.push({ type: 'moved-from', a: span(u), text: u.content });
      else { blocks.push({ type: 'del', a: span(u), text: u.content }); words(u, -1); }
    }
  };
  Bs.units.forEach((u, j) => {
    const k = al.bToA[j];
    if (k < 0) { blocks.push({ type: 'ins', b: span(u), text: u.content }); words(u, 1); return; }
    const v = A.units[k];
    if (inPlace.has(k)) {
      flushTo(k);
      i = Math.max(i, k + 1);
      if (v.content === u.content) blocks.push({ type: 'same', a: span(v), b: span(u) });
      else if (v.key === u.key) blocks.push({ type: 'same', a: span(v), b: span(u), spacing: true });
      else blocks.push({ type: 'changed', a: span(v), b: span(u), parts: offsetParts(parts(v.content, u.content), v.start, u.start) });
      return;
    }
    const block = { type: 'moved', a: span(v), b: span(u), text: u.content };
    if (v.key !== u.key) block.parts = offsetParts(parts(v.content, u.content), v.start, u.start);
    else if (v.content !== u.content) block.spacing = true;
    blocks.push(block);
  });
  flushTo(A.units.length);
  result.changed = blocks.filter(x => x.type !== 'same').length;
  return result;
}

function wordParts(x, y, budget, result) {
  const X = tokenize(x), Y = tokenize(y);
  const pairs = myers(keysOf(X), keysOf(Y), budget);
  if (!pairs) {
    result.simplified = true;
    result.removed += countWords(x); result.added += countWords(y);
    return [{ type: 'del', text: x, a: [0, x.length] }, { type: 'ins', text: y, b: [0, y.length] }];
  }
  const out = [];
  const push = (type, tokens, which) => {
    if (!tokens.length) return;
    const text = textOf(tokens), s = tokens[0].at, e = s + text.length;
    const last = out[out.length - 1];
    if (last && last.type === type) { last.text += text; last[which][1] = e; return; }
    out.push({ type, text, [which]: [s, e] });
  };
  let i = 0, j = 0;
  const gap = (pi, pj) => {
    const del = X.slice(i, pi), ins = Y.slice(j, pj);
    result.removed += del.filter(t => t.kind === 'word').length; result.added += ins.filter(t => t.kind === 'word').length;
    push('del', del, 'a');
    push('ins', ins, 'b');
  };
  for (const [pi, pj] of pairs) {
    gap(pi, pj);
    const xt = X[pi], yt = Y[pj];
    const last = out[out.length - 1];
    if (last && last.type === 'same') { last.text += yt.text; last.a[1] = xt.at + xt.text.length; last.b[1] = yt.at + yt.text.length; }
    else out.push({ type: 'same', text: yt.text, a: [xt.at, xt.at + xt.text.length], b: [yt.at, yt.at + yt.text.length] });
    i = pi + 1; j = pj + 1;
  }
  gap(X.length, Y.length);
  return out;
}

function offsetParts(parts, aAt, bAt) {
  return parts.map(p => ({ ...p, ...(p.a && { a: [p.a[0] + aAt, p.a[1] + aAt] }), ...(p.b && { b: [p.b[0] + bAt, p.b[1] + bAt] }) }));
}
