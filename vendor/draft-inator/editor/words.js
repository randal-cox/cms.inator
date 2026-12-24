// draft.inator: words and alignment, shared by the Versions panel's comparison (versions.js) and the merge engine
// (merge.js). Plain JavaScript with no browser or Node APIs.
//
// Adapted from the contamination writing desk (docs/handoffs/contamination/word-comparison.mjs on branch
// handoff/contamination; MIT, Randal Cox): the word tokenizer, NFC keys, and bounded Myers alignment (generalised
// here to any keys, and to return matched index pairs).

// From word-comparison.mjs: Unicode words, internal apostrophes and hyphens, and numbers kept whole (so 12.5 → 13.5
// isn't shown as keeping the "5").
export const WORD = /[+\-−]?\p{N}+(?:[.,]\p{N}+)*(?:[eE][+\-−]?\p{N}+)?(?![\p{L}\p{M}\p{N}])|[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’‐‑-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
export const wordsOf = text => (String(text).match(WORD) || []).map(w => w.normalize('NFC'));
/** How many words. */
export const countWords = text => wordsOf(text).length;
/** A text with its spacing folded (NFC, runs of white space as one space, trimmed): the key two texts match on. */
export const spaceless = text => String(text).normalize('NFC').replace(/\s+/gu, ' ').trim();
/** Whether a token is exactly one word. */
export const isWord = t => { WORD.lastIndex = 0; const m = WORD.exec(t); return !!m && m[0] === t; };

/**
 * Words added and removed from `before` to `after`, counted as a multiset (quick, for the list and the timing rules;
 * the panel's comparison is exact). `spacing`: the texts differ only in spacing.
 */
export function wordDelta(before = '', after = '') {
  const count = new Map();
  for (const w of wordsOf(before)) count.set(w, (count.get(w) || 0) + 1);
  let added = 0;
  for (const w of wordsOf(after)) { const c = count.get(w) || 0; if (c) count.set(w, c - 1); else added++; }
  let removed = 0;
  for (const c of count.values()) removed += c;
  return { added, removed, spacing: before !== after && !added && !removed && spaceless(before) === spaceless(after) };
}

/** How much of two texts' wording is shared, from 0 to 1 (words kept over the longer's count). */
export function similarity(x, y) {
  const d = wordDelta(x, y), n = Math.max(countWords(x), countWords(y), 1);
  return (n - Math.max(d.added, d.removed)) / n;
}
/** Similar enough to be one paragraph changed rather than one removed and another added. */
export const similar = (x, y) => similarity(x, y) >= 0.34;

/** A work budget: `take()` is false once `max` steps are spent. */
export function budgetOf(max) {
  let work = 0;
  return { take: () => (work++ < max), get spent() { return work; } };
}

/**
 * Myers' alignment of two key sequences, bounded; from word-comparison.mjs's align and backtrack (generalised to any
 * keys). Returns matched index pairs [i, j] in order, or null when the budget ran out.
 * @param {Array} a
 * @param {Array} b
 * @param {{ take: () => boolean }} budget
 */
export function myers(a, b, budget) {
  const pairs = [];
  let first = 0, aEnd = a.length, bEnd = b.length;
  while (first < aEnd && first < bEnd && a[first] === b[first]) { if (!budget.take()) return null; pairs.push([first, first]); first++; }
  const tail = [];
  while (aEnd > first && bEnd > first && a[aEnd - 1] === b[bEnd - 1]) { if (!budget.take()) return null; tail.push([--aEnd, --bEnd]); }
  const A = a.slice(first, aEnd), B = b.slice(first, bEnd);
  if (A.length && B.length) {
    const trace = [];
    let previous = null, done = false;
    for (let d = 0; d <= A.length + B.length && !done; d++) {
      const frontier = new Int32Array(2 * d + 1);
      for (let k = -d; k <= d; k += 2) {
        if (!budget.take()) return null;
        let x;
        if (!d) x = 0;
        else if (k === -d || (k !== d && previous[k - 1 + d - 1] < previous[k + 1 + d - 1])) x = previous[k + 1 + d - 1];
        else x = previous[k - 1 + d - 1] + 1;
        let y = x - k;
        while (x < A.length && y < B.length && A[x] === B[y]) { if (!budget.take()) return null; x++; y++; }
        frontier[k + d] = x;
        if (x >= A.length && y >= B.length) { done = true; break; }
      }
      trace.push(frontier);
      previous = frontier;
    }
    const mid = [];
    let x = A.length, y = B.length;
    for (let d = trace.length - 1; d > 0; d--) {
      const prev = trace[d - 1], k = x - y;
      const pk = k === -d || (k !== d && prev[k - 1 + d - 1] < prev[k + 1 + d - 1]) ? k + 1 : k - 1;
      const px = prev[pk + d - 1], py = px - pk;
      while (x > px && y > py) mid.push([first + --x, first + --y]);
      x = px; y = py;
    }
    while (x > 0 && y > 0) mid.push([first + --x, first + --y]);
    pairs.push(...mid.reverse());
  }
  pairs.push(...tail.reverse());
  return pairs;
}
