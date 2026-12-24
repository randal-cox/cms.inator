/* cms.inator (from draft.inator): YAML front matter (and YAML entry files) edited without disturbing anything else.

   A page's front matter is written by people and by other tools. When the Details panel changes a field, only that
   field's lines change: every other byte, including comments, key order, quoting, list style, and line endings, stays as
   it was, and a write with no real change gives back the identical text. So this does not parse the YAML into a
   tree and print it again. It finds each top-level key's lines, reads the values it understands, and rewrites only the
   keys that changed, in the style they were written in.

   Understood (and editable): plain, 'single' and "double" quoted scalars; numbers, true/false, null; flow lists
   [a, "b"] and block lists (- a) of scalars; | literal text. Anything else (nested maps, lists of maps, > folded
   text, anchors, tags, multi-line flow) is kept exactly and reported as not editable. Plain browser JavaScript;
   also runs in Node. */

const KEY = /^([A-Za-z_][\w.-]*)[ \t]*:(?=[ \t]|\r?\n|$)(.*)$/;

// Split into lines that keep their own line endings, so joining them gives the text back exactly.
const lines = text => (text === '' ? [] : text.match(/[^\n]*\n|[^\n]+$/g));
const eol = text => (/\r\n/.test(text) ? '\r\n' : '\n');
const stripEnd = l => l.replace(/\r?\n$/, '');

/**
 * Where the comment on a line starts: at " #" outside quotes. A quote mark only opens a quoted value where a value can start; inside one, as in
 * Ada's, it's a letter like any other. `depth`: how many [ or { are open already, for a list that runs over several lines.
 * @returns {[string, string, number]}  What's before the comment, the comment, and how many are open at the end.
 */
export function splitComment(s, depth = 0) {
  let q = null, start = true, closed = false;   // start: a value can start here. closed: a quoted one has just ended
  for (let i = 0; i < s.length; i++) {
    const c = s[i], gap = /[ \t]/.test(s[i + 1] ?? ' ');
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) { if (q === "'" && s[i + 1] === "'") i++; else { q = null; closed = true; } } continue; }
    if (c === '#' && (i === 0 || /[ \t]/.test(s[i - 1]))) return [s.slice(0, i).trimEnd(), s.slice(i), depth];
    if (c === ' ' || c === '\t') continue;
    if (start && (c === '"' || c === "'")) { q = c; start = false; continue; }
    if ((start || depth) && (c === '[' || c === '{')) { depth++; start = true; }
    else if (depth && (c === ']' || c === '}')) { depth--; start = false; }
    else start = (depth && c === ',') || (c === ':' && (gap || (depth && closed))) || (start && c === '-' && gap);
    closed = false;
  }
  return [s.trimEnd(), '', depth];
}

const ESCAPES = { 0: '\0', a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', N: '\u0085', _: '\u00a0', L: '\u2028', P: '\u2029' };
export function readScalar(s) {
  s = s.trim();
  if (s.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(s);
    if (!m) return null;
    return { kind: 'double', value: m[1].replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (x, e) =>
      e[0] === 'u' || e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) : ESCAPES[e] ?? e) };
  }
  if (s.startsWith("'")) {
    const m = /^'((?:[^']|'')*)'$/.exec(s);
    return m ? { kind: 'single', value: m[1].replace(/''/g, "'") } : null;
  }
  if (/^[&*!%@`|>]/.test(s) || /^[[{]/.test(s)) return null;
  if (s === '' || s === '~' || /^null$/i.test(s)) return { kind: 'plain', value: null };
  if (/^(true|false)$/i.test(s)) return { kind: 'plain', value: /^true$/i.test(s) };
  if (/^[-+]?(\d+|\d*\.\d+)([eE][-+]?\d+)?$/.test(s) && !/^[-+]?0\d/.test(s)) return { kind: 'plain', value: Number(s) };
  return { kind: 'plain', value: s };
}

// Flow list on one line, of scalars only: [a, "b, c", 'd']. Gives { values, raw }, each item as a value and as it's written.
function readFlowList(s) {
  s = s.trim();
  if (!s.startsWith('[') || !s.endsWith(']')) return null;
  const inner = s.slice(1, -1).trim();
  if (!inner) return { values: [], raw: [] };
  const items = [];
  let cur = '', q = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) { cur += c; if ((c === '\\' && q === '"') || (c === q && q === "'" && inner[i + 1] === "'")) cur += inner[++i] ?? ''; else if (c === q) q = null; continue; }
    if ((c === '"' || c === "'") && !cur.trim()) { q = c; cur += c; continue; }
    if (c === '[' || c === ']' || c === '{' || c === '}') return null;
    if (c === ',') { items.push(cur); cur = ''; continue; }
    cur += c;
  }
  items.push(cur);
  const out = [];
  for (const it of items) { const v = readScalar(it); if (!v || (v.kind === 'plain' && it.trim() === '')) return null; out.push(v.value); }
  return { values: out, raw: items.map(x => x.trim()) };
}

/** The top-level structure of a YAML document: key entries, and everything else, as line ranges. */
function segment(text) {
  const ls = lines(text), segs = [];
  let i = 0;
  while (i < ls.length) {
    const m = KEY.exec(stripEnd(ls[i]));
    if (!m) { segs.push({ type: 'other', start: i, end: i + 1 }); i++; continue; }
    let j = i + 1;
    // The key's value continues on following lines that are indented, or are "- " items at column 0 (compact
    // block lists), or are blank lines followed by more of the same.
    while (j < ls.length) {
      const l = stripEnd(ls[j]);
      if (/^[ \t]+\S/.test(l) || /^-([ \t]|$)/.test(l)) { j++; continue; }
      // Blank lines and comments don't end a value: what matters is the next line that says something.
      const block = /^[|>]/.test(m[2].trim());
      if (l.trim() === '' || (!block && l.startsWith('#'))) {
        let k = j; while (k < ls.length && (stripEnd(ls[k]).trim() === '' || (!block && ls[k].startsWith('#')))) k++;
        if (k < ls.length && (/^[ \t]+\S/.test(stripEnd(ls[k])) || (!block && /^-([ \t]|$)/.test(stripEnd(ls[k]))))) { j = k; continue; }
      }
      break;
    }
    segs.push({ type: 'key', key: m[1], start: i, end: j });
    i = j;
  }
  return { ls, segs };
}

function readEntry(ls, seg) {
  const first = stripEnd(ls[seg.start]), m = KEY.exec(first);
  const [head, comment] = splitComment(m[2]);
  const rest = ls.slice(seg.start + 1, seg.end).map(stripEnd);
  const base = { key: seg.key, comment, separator: first.slice(0, first.length - m[2].length) + (m[2].match(/^[ \t]*/)[0]) };
  if (head.trim() === '' && rest.length) {
    const items = rest.filter(l => l.trim() !== '');
    if (items.every(l => /^[ \t]*-[ \t]+\S/.test(l) || /^[ \t]*-$/.test(l))) {
      const values = [];
      for (const l of items) {
        const [body] = splitComment(l.replace(/^[ \t]*-[ \t]*/, ''));
        const v = readScalar(body);
        if (!v || body.startsWith('-') || KEY.test(body) || /^[[{]/.test(body)) return { ...base, kind: 'complex' };
        values.push(v.value);
      }
      return { ...base, kind: 'block-list', value: values, itemPrefix: (items.find(l => /-[ \t]+\S/.test(l)) ?? items[0].trimEnd() + ' ').match(/^[ \t]*-[ \t]+/)[0], raw: items };
    }
    return { ...base, kind: 'complex' };
  }
  const h = head.trim();
  if (/^\|[-+]?$/.test(h)) {
    const body = rest.slice();
    while (body.length && body[body.length - 1].trim() === '') body.pop();
    const indent = (body.find(l => l.trim()) || '  ').match(/^[ \t]*/)[0] || '  ';
    const text = body.map(l => (l.startsWith(indent) ? l.slice(indent.length) : l.trim())).join('\n');
    return { ...base, kind: 'text', value: h === '|-' ? text : text + '\n', chomp: h, indent };
  }
  if (rest.length) return { ...base, kind: 'complex' };
  if (h.startsWith('[')) { const v = readFlowList(h); return v ? { ...base, kind: 'flow-list', value: v.values, raw: v.raw } : { ...base, kind: 'complex' }; }
  const v = readScalar(h);
  return v ? { ...base, kind: v.kind, value: v.value } : { ...base, kind: 'complex' };
}

/**
 * Read a YAML document (an entry file, or the inside of a front matter block).
 * @returns {{ values: Object<string, any>, editable: Object<string, boolean>, order: string[], stray: string | null }}
 *   `editable[key]` is false for values kept as written but not understood (nested maps and the like).
 *   `stray` is the first line that belongs to no key we can read, such as `"title": x`. What it says isn't in `values`, so
 *   nothing that depends on a field being absent can be trusted.
 */
export function readYaml(text) {
  const { ls, segs } = segment(text), values = Object.create(null), editable = Object.create(null), order = [];   // a field may be called constructor
  for (const seg of segs) if (seg.type === 'key') {
    const e = readEntry(ls, seg);
    order.push(e.key);
    editable[e.key] = e.kind !== 'complex';
    if (e.kind !== 'complex') values[e.key] = e.value;
  }
  const stray = segs.find(s => s.type === 'other' && !/^[ \t]*(#.*)?$|^(---|\.\.\.)[ \t]*$/.test(stripEnd(ls[s.start])));
  return { values, editable, order, stray: stray ? stripEnd(ls[stray.start]).trim() : null };
}

// ---------- Writing ----------

// What a plain value would be read as instead of text, here or by another YAML reader (1.1 and 1.2): so text like it is quoted.
const RESERVED = /^(true|false|null|~|yes|no|on|off|y|n|=|<<)$/i;
const NUMBERISH = /^[-+]?\.?\d[\d_,.:]*(e[-+]?\d+)?$|^[-+]?0[xob]|^[-+]?\.(inf|nan)$/i;
const DATE = /^\d{4}-\d\d?-\d\d?([Tt \t].*)?$/;
// Can't be seen, or can't be in a YAML file as it is, or ends a line for some readers: written as an escape.
const HIDDEN = /[\p{Cc}\p{Cs}\u2028\u2029\ufeff\ufffe\uffff]/u, SHORT = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '"': '\\"', '\\': '\\\\' };
function plainOk(s, flow) {
  return s !== '' && s === s.trim() && !RESERVED.test(s) && !NUMBERISH.test(s) && !/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) &&
    !/: |:$| #/.test(s) && !HIDDEN.test(s) && !(flow && /[,[\]{}:?]/.test(s));
}
const dq = s => '"' + s.replace(new RegExp(`["\\\\]|${HIDDEN.source}`, 'gu'), c => SHORT[c] ?? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"';
const sq = s => "'" + s.replace(/'/g, "''") + "'";
/** `date`: this is where a date goes, so text that's a date is left plain, as dates are. Anywhere else, such as in a list of tags, it's quoted. */
function scalar(v, { style = 'plain', flow = false, date = false } = {}) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  v = String(v);
  if (style === 'double') return dq(v);
  if (style === 'single' && !HIDDEN.test(v)) return sq(v);
  return plainOk(v, flow) && (date || !DATE.test(v)) ? v : dq(v);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A list's items, written. One that was there already stays as it was written, quotes, comment, and all, wherever it's moved to: it's known by its
 * value. `write(value, was)` writes a new one; `was` is the one it replaced, or null. 1.10 and "1.1" count as the same, unless that is the change.
 */
function writeItems(old, value, write) {
  const was = old?.value ?? [], left = new Set(was.keys()), as = value.map(() => -1), alike = (a, b) => typeof a !== 'object' && String(a) === String(b);
  const find = eq => value.forEach((v, i) => { if (as[i] >= 0) return; const n = left.has(i) && eq(was[i], v) ? i : [...left].find(k => eq(was[k], v)); if (n !== undefined) { as[i] = n; left.delete(n); } });
  find(same); if (was.length !== value.length || !value.every((v, i) => alike(was[i], v))) find(alike);
  return value.map((v, i) => (as[i] >= 0 ? old.raw[as[i]] : write(v, was.length === value.length && left.has(i) ? old.raw[i] : null)));
}
const styleOf = raw => readScalar(raw)?.kind ?? 'plain';

function writeEntry(old, key, value, nl) {
  const sep = old ? old.separator.replace(/:$/, ': ') : `${key}: `;   // `key:` with nothing after it has no space yet
  const comment = old?.comment ? ' ' + old.comment : '';
  const kind = old?.kind;
  if (Array.isArray(value)) {
    if (value.length && (kind === 'block-list' || (!kind && value.join(', ').length > 60))) {
      const fresh = (v, was) => {
        const [, prefix, rest] = /^([ \t]*-[ \t]+)(.*)$/.exec(was ?? '') ?? [null, old?.itemPrefix ?? '  - ', ''], [body, note] = splitComment(rest);
        return prefix + scalar(v, { style: styleOf(body) }) + (note && ' ' + note);
      };
      return [sep.trimEnd() + comment + nl, ...writeItems(old, value, fresh).map(l => l + nl)];
    }
    return [sep + '[' + writeItems(kind === 'flow-list' ? old : null, value, (v, was) => scalar(v, { style: was === null ? 'plain' : styleOf(was), flow: true })).join(', ') + ']' + comment + nl];
  }
  // Literal text can't start with a space, end in blank lines, or hold what can't be seen, and come back the same. Quoted text can.
  const literal = typeof value === 'string' && !/^\s|\n\s+$|\n[ \t]*[^\S \t\n]/.test(value) && !HIDDEN.test(value.replace(/[\n\t]/g, ''));
  if (literal && value !== '' && (kind === 'text' || /\n/.test(value))) {
    const indent = old?.indent ?? '  ';
    const keep = /\n$/.test(value), body = keep ? value.slice(0, -1) : value;
    return [sep + (keep ? '|' : '|-') + comment + nl, ...body.split('\n').map(l => (l ? indent + l : '') + nl)];
  }
  const style = kind === 'double' || kind === 'single' ? kind : 'plain';
  return [sep + scalar(value, { style, date: old?.value == null || DATE.test(old.value) }) + comment + nl];
}

/**
 * Apply changes to a YAML document, touching only the changed keys' lines.
 * @param {string} text
 * @param {Object<string, any>} changes  New values; `undefined` removes the key. A value equal to the current one is
 *   no change. New keys go at the end.
 * @returns {string}
 * @throws if a change targets a value that isn't editable (kept as written).
 */
export function writeYaml(text, changes) {
  const { ls, segs } = segment(text), nl = eol(text);
  const out = [], done = new Set();
  for (const seg of segs) {
    const chunk = ls.slice(seg.start, seg.end);
    if (seg.type !== 'key' || !Object.hasOwn(changes, seg.key)) { out.push(...chunk); continue; }
    const old = readEntry(ls, seg), next = changes[seg.key];
    done.add(seg.key);
    if (old.kind === 'complex') {
      if (next === undefined) continue;
      throw new Error(`"${seg.key}" is written in a form the editor keeps as is; change it in the file itself.`);
    }
    if (next === undefined) continue;
    if (same(old.value, next)) { out.push(...chunk); continue; }
    // A block value's trailing blank lines belong to the layout, not the value: keep them.
    const trailing = []; for (let k = chunk.length - 1; k > 0 && stripEnd(chunk[k]).trim() === ''; k--) trailing.unshift(chunk[k]);
    const written = writeEntry(old, seg.key, next, nl);
    if (!/\n$/.test(chunk[chunk.length - 1]) && !trailing.length) written[written.length - 1] = stripEnd(written[written.length - 1]);
    out.push(...written, ...trailing);
  }
  const added = Object.keys(changes).filter(k => !done.has(k) && changes[k] !== undefined);
  if (added.length) {
    if (out.length && !/\n$/.test(out[out.length - 1])) out[out.length - 1] += nl;
    for (const k of added) out.push(...writeEntry(null, k, changes[k], nl));
  }
  return out.join('');
}

// ---------- Front matter blocks ----------

const FM = /^(﻿?---[ \t]*\r?\n)([\s\S]*?)((?:---|\.\.\.)[ \t]*(?:\r?\n|$))$/;

/** Read a front matter block as splitFrontMatter() gives it ('' for none). */
export function readFrontMatter(frontMatter) {
  const m = FM.exec(frontMatter);
  return readYaml(m ? m[2] : '');
}

/** Apply changes to a front matter block, keeping its delimiters; '' with changes becomes a new block. */
export function writeFrontMatter(frontMatter, changes) {
  const m = FM.exec(frontMatter);
  if (m) return m[1] + writeYaml(m[2], changes) + m[3];
  const inner = writeYaml('', changes);
  return inner ? `---\n${inner}---\n` : frontMatter;
}
