// draft.inator: Proofread view. The article as prose only, so Grammarly (or the browser's spelling check) can read it
// without taking citation markers, maths, references, links, and code for mistakes, and without touching them.
//
// The article is cut into blocks: paragraphs, headings, list items, quotes, and footnotes. Code, tables, figures,
// displayed maths on lines of their own, HTML blocks, rules, and front matter are left out. Inside a block, every piece
// of structure (a marker, maths, a reference, a footnote reference, inline code, a link's address, emphasis marks, an
// HTML tag) is "kept": shown as a short word it can't change ("(Bell 1992)", "(maths)") or, for marks, as nothing
// Grammarly reads. Everything else is prose, shown exactly as written (a line break inside a paragraph shows as a
// space).
//
// Each block keeps a map from what is shown back to the source, so a change edits only the prose characters it covers.
// Every character of a block is either prose (mapped one for one) or kept (put back exactly), so nothing changed means
// nothing written. If a kept piece goes missing, moves, or changes, that block is refused, never guessed at.
//
// The first half of this file is plain JavaScript with no browser APIs (tested on Node); openProofread() at the end is
// the view. Nothing is sent anywhere: Grammarly is the writer's own extension, reading the page as they do.

import { findMath } from './crossref.js';
import { splitFrontMatter } from './frontmatter.js';

const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const HEADING = /^[ \t]{0,3}(#{1,6})(?:[ \t]+|$)/;
const ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\][ \t]+)?/;
const QUOTE = /^(?:[ \t]{0,3}>[ \t]?)+/;
const NOTE = /^[ \t]{0,3}\[\^[^\]\s]+\]:[ \t]*/;
const RULE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const TABLE = /^[ \t]*\|/;
const SETEXT = /^[ \t]{0,3}=+[ \t]*$/;
const HTML_BLOCK = /^[ \t]{0,3}<(?:!--|\/?(?:address|article|aside|audio|blockquote|details|dialog|div|dl|figcaption|figure|footer|form|h[1-6]|header|hr|iframe|img|li|main|nav|ol|p|picture|pre|script|section|style|summary|table|tbody|td|th|thead|tr|ul|video)\b)/i;
const CONTINUE = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*/;   // what starts a paragraph's next line: indentation, quote marks

const BLANK = /\n[ \t]*(?:\n|$)/y;
// Where a {…} tag that starts at `at` ends (one past its closing brace), or -1. Braces nest; a blank line ends the search.
function tagEnd(text, at) {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
    else if (c === '\n') { BLANK.lastIndex = i; if (BLANK.test(text)) return -1; }
  }
  return -1;
}
// A line that is one {…} tag and nothing else: a figure, or where the endnotes go.
const isTagLine = line => { const t = line.trim(); return t[0] === '{' && tagEnd(t, 0) === t.length; };

/**
 * The blocks of prose in an article, each with its pieces: prose (shown as written) and kept (shown as a word).
 * @param {string} text  The article's Markdown (front matter, if any, is left out).
 * @param {{ chips?: Array<{ from: number, to: number, kind?: string, text?: string }> }} [options]
 *   chips: what the editor's Tidy view shows for each marker ("(Bell 1992)", "Eq. 2"), used as the kept words.
 * @returns {Array<Block>}
 *
 * A Block is { kind: 'paragraph'|'heading'|'item'|'note', level, quote, start, end, prose, kept }, where prose has one
 * more entry than kept and they alternate: prose[0], kept[0], prose[1], …, prose[n]. A prose piece is
 * { from, to, text, map } (map[i] is the source position of shown character i; map[text.length] === to). A kept piece
 * is { from, to, source, show, mark, what }: show is the word it reads as ('' for a mark, which Grammarly doesn't read).
 */
export function proseBlocks(text, { chips = [] } = {}) {
  const offset = splitFrontMatter(text).frontMatter.length;
  const code = [...text.matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g)].map(m => [m.index, m.index + m[0].length]);
  const inCode = at => code.some(([x, y]) => at >= x && at < y);
  const maths = findMath(text, inCode);
  const lines = [];
  for (let at = offset; at <= text.length;) {
    let end = text.indexOf('\n', at); if (end < 0) end = text.length;
    lines.push({ start: at, end, text: text.slice(at, end) });
    at = end + 1;
  }
  const blocks = [];
  let cur = null, fence = null, skipTo = -1, html = false, inList = false;
  const close = () => { if (cur && cur.end > cur.start) blocks.push(cur); cur = null; };
  const trimEnd = (line, from) => { let e = line.end; while (e > from && /[ \t\r]/.test(text[e - 1])) e--; return e; };
  for (const line of lines) {
    if (line.start < skipTo) continue;
    const L = line.text;
    if (fence) { const f = FENCE.exec(L.replace(QUOTE, '')); if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !L.replace(QUOTE, '').trim().slice(f[1].length)) fence = null; continue; }
    if (!L.trim()) { close(); html = false; continue; }
    if (html) continue;
    const q = QUOTE.exec(L), qlen = q ? q[0].length : 0, rest = L.slice(qlen);
    if (!rest.trim()) { close(); continue; }   // a quote's blank line
    const f = FENCE.exec(rest);
    if (f) { close(); fence = f[1]; continue; }
    if (q && cur && !cur.quote) close();   // a quote starts a new block
    const lead = rest.length - rest.trimStart().length, first = line.start + qlen + lead;
    const display = rest.trimStart().startsWith('$$') && maths.find(m => m.display && m.start === first);
    if (display) { close(); const after = text.indexOf('\n', display.end); skipTo = after < 0 ? text.length + 1 : after + 1; continue; }
    if (TABLE.test(rest) || RULE.test(rest) || SETEXT.test(rest) || isTagLine(rest)) { close(); continue; }
    if (HTML_BLOCK.test(rest)) { close(); html = true; continue; }
    if (!cur && !inList && !q && /^( {4}|\t)/.test(rest)) continue;   // indented code
    const h = HEADING.exec(rest);
    if (h) {
      close(); inList = false;
      const start = line.start + qlen + h[0].length;
      let end = trimEnd(line, start);
      const tail = /(?:[ \t]*\{#[^}\n]*\})?(?:[ \t]+#+)?[ \t]*$/.exec(text.slice(start, end));
      if (tail) end -= tail[0].length;
      if (end > start) blocks.push({ kind: 'heading', level: h[1].length, quote: !!q, start, end, lines: [] });
      continue;
    }
    const it = ITEM.exec(rest), nt = !it && NOTE.exec(rest);
    if (it || nt) {
      close(); if (it) inList = true;
      const start = line.start + qlen + (it || nt)[0].length;
      cur = { kind: it ? 'item' : 'note', level: 0, quote: !!q, start, end: trimEnd(line, start), lines: [] };
      continue;
    }
    if (cur) { cur.lines.push(line); cur.end = trimEnd(line, line.start); continue; }
    if (!lead) inList = false;
    cur = { kind: 'paragraph', level: 0, quote: !!q, start: first, end: trimEnd(line, first), lines: [] };
  }
  close();
  const out = [];
  for (const b of blocks) {
    const built = buildBlock(text, b, chips, maths);
    if (built && built.prose.some(p => /[\p{L}\p{N}]/u.test(p.text))) out.push(built);
  }
  return out;
}

// The kept pieces of one block, then its prose between them. Returns null if a kept piece runs outside the block.
function buildBlock(text, b, chips, maths) {
  const { start, end } = b, s = text.slice(start, end);
  const taken = new Uint8Array(s.length), kept = [];
  const free = (a, z) => { for (let i = a; i < z; i++) if (taken[i]) return false; return a < z; };
  const keep = (a, z, show, what, mark = false) => {   // positions within s
    if (!free(a, z)) return false;
    for (let i = a; i < z; i++) taken[i] = 1;
    kept.push({ from: start + a, to: start + z, source: s.slice(a, z), show: mark ? '' : show, mark, what });
    return true;
  };
  let outside = false;
  for (const c of chips) {
    if (c.to <= start || c.from >= end) continue;
    if (c.from < start || c.to > end) { outside = true; break; }
    const what = c.kind || 'marker';
    const show = c.text ? String(c.text) : what === 'display' ? '(equation)' : what === 'math' ? mathWord(text.slice(c.from, c.to)) : '(…)';
    keep(c.from - start, c.to - start, show, what === 'display' ? 'math' : what);
  }
  for (const m of maths) {
    if (m.end <= start || m.start >= end) continue;
    if (m.start < start || m.end > end) { outside = true; break; }
    keep(m.start - start, m.end - start, m.kind === 'ref' ? '(reference)' : m.display ? '(equation)' : mathWord(text.slice(m.start, m.end)), m.kind === 'ref' ? 'ref' : 'math');
  }
  if (outside) return null;
  const masked = () => s.replace(/[\s\S]/g, (ch, i) => (taken[i] ? '\u0000' : ch));
  const each = (re, fn) => { for (const m of masked().matchAll(re)) fn(m); };
  each(/`[^`\n]+`/g, m => keep(m.index, m.index + m[0].length, m[0].length <= 32 ? m[0].slice(1, -1) : '(code)', 'code'));
  // {…} tags (citations and figures when the editor didn't name them, {#id} attributes, and the like).
  for (let i = s.indexOf('{'); i >= 0; i = s.indexOf('{', i + 1)) {
    if (taken[i]) continue;
    const z = tagEnd(s, i);
    if (z < 0) continue;
    const t = s.slice(i, z);
    if (/^\{\s*cite[\s|}]/.test(t)) keep(i, z, '(citation)', 'citation');
    else if (/^\{\s*ref[\s|}]/.test(t)) keep(i, z, '(reference)', 'ref');
    else if (/^\{\s*figure[\s|}]/.test(t)) keep(i, z, '(figure)', 'figure');
    else keep(i, z, '', 'tag', true);
  }
  each(/<!--[\s\S]*?-->/g, m => keep(m.index, m.index + m[0].length, '', 'html', true));
  each(/!\[[^\]\n]*\]\([^)\n]*\)/g, m => keep(m.index, m.index + m[0].length, '(image)', 'image'));
  each(/\[\^[^\]\s]+\]/g, m => keep(m.index, m.index + m[0].length, '', 'footnote', true));
  // A link: its words stay prose; "[" and "](address)" are marks.
  each(/\[([^[\]\n]*)\](\((?:[^()\s]|\([^()\s]*\))*(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)|\[[^\]\n]*\])/g, m => {
    const a = m.index, b = a + 1 + m[1].length;
    if (free(a, a + 1) && free(b, a + m[0].length)) { keep(a, a + 1, '', 'link', true); keep(b, a + m[0].length, '', 'link', true); }
  });
  each(/<https?:[^>\s]+>|https?:\/\/[^\s<>()\u0000]*[^\s<>().,;:!?'"\u0000]/g, m => keep(m.index, m.index + m[0].length, m[0].replace(/^<|>$/g, ''), 'url'));
  each(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>\n]*)?\/?>/g, m => keep(m.index, m.index + m[0].length, '', 'html', true));
  each(/\\[!-/:-@[-`{-~]/g, m => keep(m.index, m.index + 2, m[0][1], 'escape'));
  each(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, m => keep(m.index, m.index + m[0].length, m[0], 'entity'));
  // Emphasis: the marks only (**, *, _, ~~, ^, ~); the words between stay prose.
  const pairs = [/(\*\*|__)(?=\S)[^\n]*?\S\1/g, /~~(?=\S)[^\n]*?\S~~/g, /(?<![\w*])\*(?=[^\s*])[^*\n]*?[^\s*]\*(?![\w*])/g,
    /(?<![\p{L}\p{N}_])_(?=[^\s_])[^_\n]*?[^\s_]_(?![\p{L}\p{N}_])/gu, /\^(?=\S)[^\s^]+\^/g, /(?<!~)~(?=[^\s~])[^\s~]+~(?!~)/g];
  for (const re of pairs) {
    each(re, m => {
      const n = m[0].startsWith('**') || m[0].startsWith('__') || m[0].startsWith('~~') ? 2 : 1, a = m.index, z = a + m[0].length;
      if (free(a, a + n) && free(z - n, z)) { keep(a, a + n, '', 'emphasis', true); keep(z - n, z, '', 'emphasis', true); }
    });
  }
  kept.sort((x, y) => x.from - y.from);
  // Line breaks inside the block (with the next line's indentation or quote marks) show as one space.
  const joints = [];
  for (const line of b.lines) {
    let a = line.start - 1; while (a > start && /[ \t\r]/.test(text[a - 1])) a--;
    const z = line.start + CONTINUE.exec(line.text)[0].length;
    if (!taken[a - start]) joints.push([a, z]);
  }
  const prose = [];
  let at = start;
  for (const k of [...kept, { from: end }]) {
    let shown = '';
    const map = [];
    for (let i = at; i < k.from;) {
      const j = joints.find(([x]) => x === i);
      if (j) { map.push(i); shown += ' '; i = j[1]; continue; }
      map.push(i); shown += text[i]; i++;
    }
    map.push(k.from);
    prose.push({ from: at, to: k.from, text: shown, map });
    at = k.to;
  }
  return { kind: b.kind, level: b.level, quote: b.quote, start, end, prose, kept };
}

// Inline maths reads as itself when it's a short plain name ($n$), else as "(maths)".
function mathWord(src) {
  const tex = src.replace(/^\$+|\$+$/g, '').trim();
  return /^[A-Za-z0-9]{1,3}$/.test(tex) ? tex : '(maths)';
}

const norm = s => s.replace(/\u00a0/g, ' ');
const tokens = s => s.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\s+|[^\s\p{L}\p{N}]/gu) || [];

// The changed stretches between two strings, by words: [{ a0, a1, b0, b1 }] in characters.
function diff(a, b) {
  const A = tokens(a), B = tokens(b), eq = (x, y) => norm(x) === norm(y);
  let p = 0; while (p < A.length && p < B.length && eq(A[p], B[p])) p++;
  let q = 0; while (q < A.length - p && q < B.length - p && eq(A[A.length - 1 - q], B[B.length - 1 - q])) q++;
  const As = A.slice(p, A.length - q), Bs = B.slice(p, B.length - q);
  const ops = [];   // [i, j] pairs of tokens that match, in the middle stretch
  if (As.length && Bs.length && As.length * Bs.length <= 4e6) {
    const n = As.length, m = Bs.length, L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = eq(As[i], Bs[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (eq(As[i], Bs[j])) { ops.push([i, j]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
  }
  const posA = [0], posB = [0];
  for (const t of A) posA.push(posA[posA.length - 1] + t.length);
  for (const t of B) posB.push(posB[posB.length - 1] + t.length);
  const hunks = [];
  let i = 0, j = 0;
  for (const [x, y] of [...ops, [As.length, Bs.length]]) {
    if (x > i || y > j) hunks.push({ a0: posA[p + i], a1: posA[p + x], b0: posB[p + j], b1: posB[p + y] });
    i = x + 1; j = y + 1;
  }
  return hunks;
}

/**
 * What a block now holds, as read back from its editable box, checked and turned into source edits.
 * @param {Block} block
 * @param {{ gaps: string[], kept: Array<{ i: number, text: string }> }} got  The prose between kept pieces, in order,
 *   and each kept piece found (its index and the text it shows).
 * @returns {{ edits: Array<{ start: number, end: number, text: string }> } | { damaged: string }}
 */
export function blockEdits(block, got) {
  const K = block.kept.length;
  if (got.kept.length !== K || got.gaps.length !== K + 1) return { damaged: got.kept.length < K ? 'A grey word was removed.' : 'A grey word was copied or added.' };
  for (let k = 0; k < K; k++) {
    if (got.kept[k].i !== k) return { damaged: 'The grey words are out of order.' };
    if (got.kept[k].text !== block.kept[k].show) return { damaged: 'A grey word was changed.' };
  }
  const edits = [];
  block.prose.forEach((p, k) => {
    const now = norm(got.gaps[k].replace(/[\u200b\ufeff]/g, ''));
    if (now === norm(p.text)) return;
    for (const h of diff(p.text, now)) edits.push({ start: p.map[h.a0], end: p.map[h.a1], text: now.slice(h.b0, h.b1) });
  });
  return { edits };
}

/** The edits applied to the text (edits may come in any order; they must not overlap). */
export function applyEdits(text, edits) {
  let out = text;
  for (const e of [...edits].sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** All the edits as one replacement ({ start, end, text }), for a single undoable step; null when there are none. */
export function oneReplacement(text, edits) {
  if (!edits.length) return null;
  const start = Math.min(...edits.map(e => e.start)), end = Math.max(...edits.map(e => e.end));
  const shifted = edits.map(e => ({ ...e, start: e.start - start, end: e.end - start }));
  return { start, end, text: applyEdits(text.slice(start, end), shifted) };
}

/** What a block shows, unedited, in the shape blockEdits reads (for tests, and to check a box against). */
export function shownAs(block) {
  return { gaps: block.prose.map(p => p.text), kept: block.kept.map((k, i) => ({ i, text: k.show })) };
}

// ---------- The view (browser only) ----------

const KIND_NAMES = { heading: 'Heading', item: 'List item', note: 'Footnote', paragraph: 'Paragraph' };

/**
 * Open the Proofread view inside the editor. Leaving with Done (or Escape) writes every changed block back as one
 * replacement, through the editor's own replace(), so Undo takes the whole session back in one step.
 * @param {{ root: HTMLElement, el: Function, text: string, at?: number, chips?: object[], getText: () => string,
 *   replace: (start: number, end: number, text: string) => void, announce: (msg: string) => void, focus: () => void }} o
 */
export function openProofread(o) {
  const { root, el } = o, text = o.text;
  const blocks = proseBlocks(text, { chips: o.chips || [] });
  const done = el('button', { type: 'button', class: 'di-primary', text: 'Done (Esc)' });
  const cancel = el('button', { type: 'button', class: 'di-quiet', text: 'Discard changes' });
  const summary = el('p', { class: 'di-pf-summary', role: 'status' });
  const body = el('div', { class: 'di-pf-body' });
  const view = el('section', { class: 'di-proofread', 'aria-labelledby': 'di-pf-title' }, [
    el('div', { class: 'di-pf-head' }, [
      el('div', { class: 'di-pf-intro' }, [
        el('h2', { id: 'di-pf-title', text: 'Proofread: just the prose' }),
        el('p', { class: 'di-pf-help', text: 'Paragraphs, headings, and list items, for Grammarly or the browser\'s spelling check. Grey words stand for citations, maths, references, and code: they can\'t be changed. Nothing is sent anywhere; Done writes your changes into the article, as one step Undo can take back.' })
      ]),
      el('div', { class: 'di-pf-actions' }, [cancel, done])
    ]),
    summary, body
  ]);
  const boxes = blocks.map((b, n) => {
    const label = KIND_NAMES[b.kind] + (b.kind === 'heading' ? ' ' + b.level : '') + (b.quote ? ', quoted' : '');
    const edit = el('div', { class: 'di-pf-text', contenteditable: 'true', role: 'textbox', spellcheck: 'true', 'aria-label': `${label} ${n + 1} of ${blocks.length}` });
    const restore = el('button', { type: 'button', class: 'di-quiet', text: 'Restore this paragraph' });
    const why = el('span');
    const warn = el('p', { class: 'di-pf-damaged', hidden: true }, [why, document.createTextNode(' It won\'t be written back as it is. '), restore]);
    const wrap = el('div', { class: `di-pf-block di-pf-${b.kind}${b.quote ? ' di-pf-quote' : ''}` }, [edit, warn]);
    body.append(wrap);
    const box = { block: b, edit, warn, why, wrap, damaged: null };
    fill(box);
    restore.addEventListener('click', () => { fill(box); check(box); edit.focus(); o.announce('Restored as it was.'); });
    edit.addEventListener('input', () => check(box));
    edit.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); const next = boxes[n + 1]; if (next) next.edit.focus(); }
    });
    // Pasting brings plain words only, on one line; dropping (which could move a grey word) is off.
    edit.addEventListener('paste', e => {
      e.preventDefault();
      const t = (e.clipboardData?.getData('text/plain') || '').replace(/\s*\n\s*/g, ' ');
      if (!document.execCommand('insertText', false, t)) edit.append(t);
    });
    edit.addEventListener('drop', e => e.preventDefault());
    return box;
  });
  if (!blocks.length) body.append(el('p', { class: 'di-pf-empty', text: 'No prose here to proofread.' }));

  function fill(box) {
    const b = box.block;
    box.edit.textContent = '';
    b.prose.forEach((p, k) => {
      if (p.text) box.edit.append(document.createTextNode(p.text));
      const kp = b.kept[k];
      if (!kp) return;
      const src = kp.source.length > 200 ? kp.source.slice(0, 200) + '…' : kp.source;
      box.edit.append(el('span', { class: `di-pf-keep di-pf-${kp.mark ? 'mark' : 'word'} di-pf-${kp.what}`, contenteditable: 'false', 'data-ph': String(k), title: src,
        ...(kp.mark ? { 'aria-hidden': 'true', 'data-show': kp.what === 'footnote' ? kp.source.slice(2, -1) : kp.what === 'link' && kp.source[0] === ']' ? '↗' : '' } : { text: kp.show }) }));
    });
  }
  function read(box) {
    const got = { gaps: [''], kept: [] };
    const walk = node => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) got.gaps[got.gaps.length - 1] += c.nodeValue;
        else if (c.nodeType === 1 && c.hasAttribute('data-ph')) { got.kept.push({ i: Number(c.getAttribute('data-ph')), text: c.textContent }); got.gaps.push(''); }
        else if (c.nodeType === 1 && c.nodeName !== 'BR') walk(c);
      }
    };
    walk(box.edit);
    return blockEdits(box.block, got);
  }
  function check(box) {
    const r = read(box);
    box.damaged = r.damaged || null;
    box.warn.hidden = !box.damaged;
    box.why.textContent = box.damaged || '';
    box.wrap.classList.toggle('di-pf-needs-look', !!box.damaged);
    if (box.damaged) box.edit.setAttribute('aria-invalid', 'true'); else box.edit.removeAttribute('aria-invalid');
    return r;
  }
  let warned = false;
  function close() {
    root.classList.remove('di-proofreading');
    view.remove();
  }
  function finish() {
    const results = boxes.map(check), damaged = boxes.filter(b => b.damaged);
    if (damaged.length && !warned) {
      warned = true;
      summary.textContent = `${damaged.length} ${damaged.length === 1 ? 'paragraph needs' : 'paragraphs need'} a look: a grey word was disturbed. Restore ${damaged.length === 1 ? 'it' : 'them'}, or press Done again to leave ${damaged.length === 1 ? 'it' : 'them'} as ${damaged.length === 1 ? 'it was' : 'they were'} and write the rest.`;
      o.announce(summary.textContent);
      damaged[0].edit.focus();
      return;
    }
    if (o.getText() !== text) {
      summary.textContent = 'The article changed while you were proofreading, so nothing was written. Discard, and open Proofread again.';
      o.announce(summary.textContent);
      return;
    }
    const edits = results.flatMap(r => r.edits || []);
    const changedBlocks = results.filter(r => r.edits && r.edits.length).length;
    close();
    const r = oneReplacement(text, edits);
    if (r) o.replace(r.start, r.end, r.text); else o.focus();
    o.announce(r ? `Proofreading written back: ${changedBlocks} ${changedBlocks === 1 ? 'paragraph' : 'paragraphs'} changed${damaged.length ? `, ${damaged.length} left as ${damaged.length === 1 ? 'it was' : 'they were'}` : ''}. Undo takes it back.` : 'Left Proofread: nothing changed.');
  }
  function discard() {
    const any = boxes.some(b => { const r = read(b); return r.damaged || r.edits.length; });
    if (any && !window.confirm('Leave Proofread without your changes?')) return;
    close(); o.focus(); o.announce('Left Proofread without changes.');
  }
  // Escape, anywhere in the view, leaves and writes back (unless something there, such as Grammarly's card, used it).
  function onKey(e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault(); e.stopPropagation(); finish();
  }
  done.addEventListener('click', finish);
  cancel.addEventListener('click', discard);
  view.addEventListener('keydown', onKey);
  root.classList.add('di-proofreading');
  root.append(view);
  // Start at the paragraph the cursor was in.
  const here = boxes.find(b => o.at != null && o.at <= b.block.end) || boxes[0];
  if (here) { here.edit.focus(); here.wrap.scrollIntoView?.({ block: 'center' }); } else done.focus();
  o.announce(`Proofread: ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} of prose. Escape or Done writes your changes back.`);
  return { close, finish };
}
