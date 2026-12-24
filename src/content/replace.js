/* cms.inator: find some words in an entry, and put others in their place. Only in what's plainly prose: its title and other written fields, and
   its text outside code, maths, links' addresses, HTML, and anything in braces, such as a figure, a citation, or a mark for some readers only. Words found in
   those are counted, and left for a person. No file or network access; runs anywhere. */
import { codeRanges } from '../../vendor/draft-inator/editor/code.js';

const NOT_WORDS = new Set(['visibility', 'draft', 'trashed', 'formerly', 'body']), EDGE = '[\\p{L}\\p{N}\\p{M}_]';
/** The fields people write words in. */
export const wordFields = collection => collection.fields.filter(f => ['string', 'text', 'markdown'].includes(f.widget) && !NOT_WORDS.has(f.name));

/** What's wrong with these words, or null. What's put in is plain words, so that it can't become a link, a mark, or anything else but itself. */
export function wrongWords({ find, put }) {
  if (typeof find !== 'string' || find.trim().length < 2) return 'Type at least two letters to find.';
  if (typeof put !== 'string' || !put.trim()) return 'Type what to put instead. To take words out, change each entry by hand.';
  if (find.length > 200 || put.length > 200) return 'Keep each under 200 letters.';
  if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(find + put)) return 'Use plain words, on one line.';
  if (/[{}[\]<>|`*_~^$\\]/.test(put)) return 'Put plain words in, without { } [ ] < > | ` * _ ~ ^ $ or \\. Those mean something in a text.';
  return find.trim() === put.trim() ? 'Those are the same.' : null;
}

const APART = [/\$\$[^$]{1,5000}\$\$|\$(?!\s)[^$\n]{1,1000}\$/g, /\]\((?:[^()\n]|\([^()\n]{0,300}\)){0,2000}\)/g, /\]\[[^\]\n]{0,200}\]/g, /\[\^[^\]\s]{1,200}\]/g, /^ {0,3}\[(?!\^)[^\]\n]{1,200}\]:.*/gm,
  /\b(?:https?:\/\/|www\.|mailto:)\S+/gi, /[^\s@]{1,100}@[^\s@]{1,200}/g, /<\/?[a-z!][^<>]{0,2000}>/gi, /&#?[a-z0-9]{1,30};/gi];
/** Where a text's code is: [[from, to]]. A file with Windows line endings has the same code as one without. */
export const codeIn = text => codeRanges(text.replace(/\r/g, ' '));
/** Which letters of a text aren't prose: 1 for each. */
function apart(text) {
  const out = new Uint8Array(text.length); for (const [a, z] of codeIn(text)) out.fill(1, a, z);
  for (const re of APART) for (const m of text.matchAll(re)) out.fill(1, m.index, m.index + m[0].length);
  // Every pair of braces, however they're nested and whatever stray one comes before.
  const open = [], pairs = new Int32Array(text.length + 1); for (let i = 0; i < text.length; i++) {
    const c = text[i]; if (c === '{') open.push(i); else if (c === '}' && open.length) { pairs[open.pop()]++; pairs[i + 1]--; }
    else if (c === '\n' && /^[ \t]*\n/.test(text.slice(i + 1, i + 200))) open.length = 0;
  }
  for (let i = 0, deep = 0; i < text.length; i++) if ((deep += pairs[i]) > 0) out[i] = 1;
  return out;
}

/** What finds the words. A straight apostrophe finds a curly one, and a space one that holds words together. */
function finder({ find, part = false, any = false }) {
  const words = find.trim().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/['’]/g, "['’]").replace(/ +/g, '[ \\u00a0]+');
  return new RegExp(part ? words : `(?<!${EDGE})${words}(?!${EDGE})`, any ? 'giu' : 'gu');
}

/**
 * @param {string} text  @param {{ find: string, put: string, part?: boolean, any?: boolean }} o  part: also inside longer words. any: whatever the capitals.
 * @returns {{ text: string, changes: Array<{ before: string, was: string, now: string, after: string }>, left: number }}  `left`: found where it isn't prose.
 */
export function replaceIn(text, o) {
  const no = apart(text), put = o.put.trim(), starts = /^(?:[-+#=:]|\d+[.)])/.test(put), changes = []; let out = '', at = 0, left = 0;
  for (const m of text.matchAll(finder(o))) {
    const from = m.index, to = from + m[0].length, line = text.lastIndexOf('\n', from - 1) + 1, stop = text.indexOf('\n', to), end = stop < 0 ? text.length : stop;
    // At the start of a line, a dash or a number would begin a list.
    if (no.subarray(from, to).includes(1) || (starts && /^[ \t>]*$/.test(text.slice(Math.max(line, from - 200), from)))) { left++; continue; }
    if (m[0] === put) continue;
    const a = Math.max(line, from - 45), z = Math.min(end, to + 45), tidy = s => s.replace(/\s+/g, ' ');
    changes.push({ before: (a > line ? '…' : '') + tidy(text.slice(a, from)), was: m[0], now: put, after: tidy(text.slice(to, z)) + (z < end ? '…' : '') });
    out += text.slice(at, from) + put; at = to;
  }
  return { text: out + text.slice(at), changes, left };
}

/** The same through an entry: { fields: the ones that change, body, changes: [{ in: the field's label, or '' for the text, … }], left }. */
export function replaceInEntry(collection, { values, body }, o) {
  const fields = {}, changes = []; let left = 0;
  for (const f of wordFields(collection)) { const v = values[f.name]; if (typeof v !== 'string') continue; const r = replaceIn(v, o); left += r.left; if (r.changes.length) { fields[f.name] = r.text; changes.push(...r.changes.map(c => ({ in: f.label ?? f.name, ...c }))); } }
  const r = collection.kind === 'data' ? null : replaceIn(body ?? '', o); if (r) { left += r.left; changes.push(...r.changes.map(c => ({ in: '', ...c }))); }
  return { fields, body: r?.text ?? body, changes, left };
}
