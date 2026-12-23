/* cms.inator: finds words copied from a page in the text the page was made from, where there may be marks between them (*emphasis*, a link),
   and works out the smallest change that gives what a reader suggested, so links and emphasis around it stay. Runs anywhere. */
const ALIKE = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '‑': '-' };
// What's in the text and not seen on the page: a link's address, a footnote's mark, a line's bullet or heading, emphasis. Or a gap.
const UNSEEN = /\]\([^()\s]{0,2000}\)|\[\^[^\]\s]{1,60}\]|(?<=^|\n)[ \t]{0,8}(?:[-*+>]|#{1,6}|\d{1,3}[.)])[ \t]+|[*_`~^[\]\\]|\s+/gu;

/** The words as a reader sees them, one space between, and where each character came from. */
function seen(text) {
  let words = '', last = 0; const from = [];
  const add = (s, i) => { for (let k = 0; k < s.length; k++) { words += ALIKE[s[k]] ?? s[k]; from.push(i + k); } };
  for (const m of text.matchAll(UNSEEN)) {
    add(text.slice(last, m.index), last); last = m.index + m[0].length;
    if (/^\s+$/.test(m[0]) && words && !words.endsWith(' ')) add(' ', m.index);
  }
  add(text.slice(last), last);
  return { words, from };
}
const tokens = s => [...s.matchAll(/\S+/g)].map(m => ({ word: m[0], start: m.index, end: m.index + m[0].length })), letter = c => /[\p{L}\p{N}]/u.test(c ?? '');

/** Whether a suggestion's words are in a text, and the ones they were for aren't, unless they're part of the new ones. */
export function landed(text, quote, wanted) {
  const all = seen(text).words, has = s => { const w = seen(s).words.trim(); return !w || all.includes(w); };
  return has(wanted) && (seen(wanted).words.includes(seen(quote).words.trim()) || !has(quote));
}

/**
 * @returns {{ start: number, end: number, put: string } | { found: number, marked?: true }}  Replace `text.slice(start, end)` with `put`. Or, when it can't be
 *   told which words are meant, in how many places they are: 0, or more than one. `marked`: they're there once, but there's a link, emphasis, or a new paragraph among
 *   them, or the new words have braces, which this site's own markers are made of. Someone has to look at those.
 */
export function changeFor(text, quote, wanted) {
  const q = tokens(quote), w = tokens(wanted), all = seen(text), mine = seen(quote.trim()), needle = mine.words.trim(); if (!needle) return { found: 0 };
  const at = [];
  for (let i = all.words.indexOf(needle); i >= 0; i = all.words.indexOf(needle, i + 1)) if (!(letter(needle[0]) && letter(all.words[i - 1])) && !(letter(needle.at(-1)) && letter(all.words[i + needle.length]))) at.push(i);
  if (at.length !== 1) return { found: at.length };
  let p = 0, s = 0; while (p < q.length && p < w.length && q[p].word === w[p].word) p++;
  while (s < q.length - p && s < w.length - p && q.at(-1 - s).word === w.at(-1 - s).word) s++;
  if (p + s === q.length) { if (p) p--; else s--; }   // only new words: hang them on the one next to them
  // From the words that differ in the quote, to the same ones in the text.
  const lead = quote.length - quote.trimStart().length, first = mine.from.findIndex(i => i + lead >= q[p].start), end_ = q[q.length - s - 1].end; let final = mine.from.findLastIndex(i => i + lead < end_);
  while (final > first && mine.words[final] === ' ') final--;
  if (first < 0 || final < first) return { found: 0 };
  let start = all.from[at[0] + first], end = all.from[at[0] + final] + 1; const put = w.length - s > p ? wanted.slice(w[p].start, w[w.length - s - 1].end) : '';
  // Emphasis left around nothing goes with the words that were in it.
  if (!put) while (start && text[start - 1] === text[end] && /[*_`~]/.test(text[end])) { start--; end++; }
  const inside = text.slice(start, end).replace(/^[*_`~]+|[*_`~]+$/g, m => (put ? m : ''));
  if (/[{}]/.test(put) || /\n[ \t]*\n/.test(inside) || (inside.match(UNSEEN) ?? []).some(m => /\S/.test(m)) || (!put && text[start - 1] === '[' && text[end] === ']')) return { found: 1, marked: true };
  if (!put) { if (/[ \t]/.test(text[end] ?? '')) end++; else if (/[ \t]/.test(text[start - 1] ?? '') && (end === text.length || /[\s.,;:!?]/.test(text[end]))) start--; }
  return { start, end, put };
}
