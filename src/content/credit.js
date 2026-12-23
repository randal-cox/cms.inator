/* cms.inator: whose saves an entry's words came in with. This says who saved them, which isn't always who composed them.
   Reads only; no file or network access; runs anywhere. */
import { compareText } from './compare.js';

/**
 * @param {string[]} texts  Every version's text, oldest first.
 * @returns {Array<Array<{ text: string, from: number }>>}  The last version's paragraphs, each in runs; `from` is the
 *   version its words first came in. A paragraph that's moved, or comes back later, keeps where it first came from.
 */
export function creditText(texts) {
  let now = []; const known = new Map();
  texts.forEach((text, from) => {
    const was = now, before = was.map(p => p.map(r => r.text).join('')).join('\n\n'); now = []; let i = 0;
    for (const part of compareText(before, text)) {
      if (part.kind === 'removed') { i++; continue; }
      if (part.kind === 'same') { now.push(was[i++]); continue; }
      const whole = part.kind === 'added' ? part.text : part.words.filter(w => w.kind !== 'removed').map(w => w.text).join('');
      if (part.kind === 'added') now.push(known.get(whole) ?? [{ text: whole, from }]);
      else { const old = was[i++]; now.push(known.get(whole) ?? carry(old, part.words, from)); }
    }
    for (const p of now) { const t = p.map(r => r.text).join(''); if (!known.has(t)) known.set(t, p); }
  });
  return now;
}

/** One changed paragraph: the words it kept stay with whoever brought them, and the new ones are `from`'s. */
function carry(old, words, from) {
  const out = [], left = old.map(r => ({ ...r }));
  const add = (text, f) => { const last = out.at(-1); if (!text) return; if (last?.from === f) last.text += text; else out.push({ text, from: f }); };
  for (const w of words) {
    if (w.kind === 'added') { add(w.text, from); continue; }
    for (let n = w.text.length; n > 0;) {
      const r = left[0], piece = r.text.slice(0, n); n -= piece.length; r.text = r.text.slice(piece.length);
      if (!r.text) left.shift();
      if (w.kind === 'same') add(piece, r.from);
    }
  }
  return out;
}
