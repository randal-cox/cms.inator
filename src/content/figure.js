/* cms.inator: reads the figures in an entry's text. The writing is draft.inator's Figure block's:
     {figure /uploads/mask.jpg | alt:"A carved mask" | caption:"Mask, 1910" | credit:"Ann Cox" | align:right | width:half}
   This reads it the same way, on the server and in a build, where the block itself can't run. A test holds the two together. */

const ALLOWED = { align: ['left', 'right', 'centre', 'wide', 'full'], width: ['third', 'half', 'two-thirds', 'full'], wrap: ['yes', 'no'] };
const PLAIN = ['alt', 'caption', 'credit', 'licence', 'source'], LABEL = /^[a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*$/;

/** One figure on a line of its own. Braces may nest two deep: a citation or maths in a caption. */
export const FIGURE = /^\{figure ((?:[^{}\\\n]|\\.|\{(?:[^{}\\\n]|\\.|\{(?:[^{}\\\n]|\\.)*\})*\})*)\}$/gm;

function braceEnd(s, i) {
  for (let j = i, depth = 0; j < s.length; j++) {
    if (s[j] === '\\') j++; else if (s[j] === '\n') return -1; else if (s[j] === '{') depth++; else if (s[j] === '}' && --depth === 0) return j + 1;
  }
  return -1;
}
function mathEnd(s, i) {
  if (s[i + 1] === '$' || !s[i + 1] || /\s/.test(s[i + 1])) return -1;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') j++; else if (s[j] === '\n') return -1; else if (s[j] === '$' && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || '')) return j + 1;
  }
  return -1;
}
// The pieces of a value: { raw } is kept whole (a marker, or maths), { esc } is an escaped character, { ch } is one character.
function* pieces(s) {
  for (let i = 0; i < s.length;) {
    const e = s[i] === '{' ? braceEnd(s, i) : s[i] === '$' ? mathEnd(s, i) : -1;
    if (e > 0) { yield { raw: s.slice(i, e) }; i = e; } else if (s[i] === '\\' && i + 1 < s.length) { yield { esc: s.slice(i, i + 2) }; i += 2; } else yield { ch: s[i++] };
  }
}
function split(s) {
  const out = ['']; let quoted = false;
  for (const p of pieces(s)) {
    if (p.ch === '"') quoted = !quoted;
    if (p.ch === '|' && !quoted) out.push(''); else out[out.length - 1] += p.raw ?? p.esc ?? p.ch;
  }
  return out.map(x => x.trim());
}
function unquote(v) {
  v = v.trim(); if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  let out = ''; for (const p of pieces(v)) out += p.raw ?? (p.esc ? p.esc[1] : p.ch);
  return out;
}

/** A figure's settings, from what's between "{figure " and "}": { src, alt, caption, credit, licence, source, align, width, wrap, label }. */
export function readFigure(body) {
  const [src, ...rest] = split(body), out = { src: unquote(src) };
  for (const part of rest) {
    const m = /^([a-z-]+):([\s\S]*)$/.exec(part); if (!m || Object.hasOwn(out, m[1])) continue;
    const value = unquote(m[2]);
    if (PLAIN.includes(m[1]) || (Object.hasOwn(ALLOWED, m[1]) && ALLOWED[m[1]].includes(value)) || (m[1] === 'label' && LABEL.test(value))) out[m[1]] = m[1] === 'wrap' ? value === 'yes' : value;
  }
  return out;
}
/** A value as a figure's line holds it. A marker or maths in it stays as it is. A brace by itself is escaped, or the line would no longer be a figure. */
const quoted = v => { let out = ''; for (const p of pieces(v)) out += p.raw ?? (p.esc ?? p.ch).replace(/["\\{}]/g, '\\$&'); return `"${out}"`; };

/** What's said about a picture that holds wherever it's shown. A caption doesn't: it's about the picture's place in one text. */
export const LASTING = ['alt', 'credit', 'licence', 'source'];
/** Which of `words` ({ alt, credit, … }) some figure of `src` in this text says nothing about. An empty one was left empty on purpose. */
export const lacking = (text, src, words) => LASTING.filter(k => words?.[k] && figuresIn(text).some(f => f.src === src && f[k] === undefined));
/**
 * The text, with every figure of `src` saying `words`, whatever it said before: { text, changes: [{ in, was, now }], left, shown }. Other settings, other
 * figures, and any in `skip` ([[from, to]], such as code) stay as they are. Words that wouldn't read back the same are counted in `left`, and the figures of it in `shown`.
 */
export function sayOf(text, src, words, skip = []) {
  const changes = []; let left = 0, shown = 0;
  const out = text.replace(FIGURE, (line, inside, at) => {
    if (skip.some(([a, z]) => at < z && at + line.length > a) || readFigure(inside).src !== src) return line;
    shown++; const was = readFigure(inside), parts = split(inside), mine = [];
    for (const k of LASTING) if (words[k] && was[k] !== words[k]) {
      const i = parts.findIndex((p, n) => n && p.startsWith(`${k}:`)), said = `${k}:${quoted(words[k])}`;
      if (i > 0) parts[i] = said; else parts.push(said);
      mine.push({ in: k, was: was[k] ?? '', now: words[k] });
    }
    if (!mine.length) return line;
    const next = `{figure ${parts.join(' | ')}}`, all = figuresIn(next), meant = { ...was, ...Object.fromEntries(mine.map(c => [c.in, c.now])) }, same = f => JSON.stringify(Object.entries(f).sort());
    if (all.length !== 1 || same(all[0]) !== same(meant)) { left++; return line; }
    changes.push(...mine); return next;
  });
  return { text: out, changes, left, shown };
}
/** The text, with what each figure of `src` doesn't say added from `words`. Nothing that's there changes. */
export function withWords(text, src, words) {
  return text.replace(FIGURE, (line, inside) => {
    let now = line; const f = readFigure(inside); if (f.src !== src) return line;
    for (const k of LASTING) if (words[k] && f[k] === undefined) {
      const next = `${now.slice(0, -1).trimEnd()} | ${k}:${quoted(words[k])}}`, all = figuresIn(next);
      if (all.length === 1 && all[0][k] === words[k]) now = next;   // words that wouldn't read back the same are left for a person
    }
    return now;
  });
}
export const figuresIn = text => [...text.matchAll(FIGURE)].map(m => readFigure(m[1]));
