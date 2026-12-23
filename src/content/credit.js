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

/**
 * Who accepted each piece of a text, by what was decided about exact revisions of it. A piece was accepted by a decision
 * if it's in the text that was decided on, and had come in by then. An approval that was then sent back doesn't count.
 * @param {{ from: number, text: string }[][]} paragraphs  As creditText gives them.
 * @param {{ decisions: { action, by, at, revision }[], bodies: string[], revisions: string[], times: number[] }} o
 *   The last three are the versions, oldest first: each one's text, its file's blob, and when it was saved.
 * @returns {{ decisions: { action, by, at }[], paragraphs }}  Each piece has `accepted`: the first approval and the first
 *   publishing it was part of, as places in `decisions`. None means there's no record, not that nobody did.
 */
export function acceptText(paragraphs, { decisions, bodies, revisions, times }) {
  const stood = decisions.filter((d, i) => d.action !== 'return' && !(d.action === 'approve' && decisions.slice(i + 1).find(x => x.revision === d.revision)?.action === 'return'));
  // The same text can come round again. It's the latest one saved by the time of the decision.
  const of = stood.map(d => { const same = revisions.flatMap((r, i) => (r === d.revision ? [i] : [])); return same.filter(i => times[i] <= d.at + 60_000).at(-1) ?? same[0] ?? -1; });
  const first = (piece, action) => stood.findIndex((d, n) => d.action === action && of[n] >= piece.from && bodies[of[n]].includes(piece.text.trim()));
  return { decisions: stood.map(({ action, by, at }) => ({ action, by, at })), paragraphs: paragraphs.map(p => p.map(x => ({ ...x, accepted: ['approve', 'publish'].map(a => first(x, a)).filter(n => n >= 0) }))) };
}
