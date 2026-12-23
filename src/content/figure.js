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
export const figuresIn = text => [...text.matchAll(FIGURE)].map(m => readFigure(m[1]));
