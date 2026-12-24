/* cms.inator: what changed between two versions of an entry, for a person to read. Fields are compared as fields;
   text is lined up paragraph by paragraph, then word by word inside a paragraph that changed. Reads only; no file or
   network access; runs anywhere. */

const LIMIT = 4_000_000;   // the most pairs to weigh in one go; beyond it, say "all of this became all of that"

/** The longest run of things two lists share, in order: [[i, j], …]. Null if the lists are too long to weigh. */
function shared(a, b, same = (x, y) => x === y) {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && same(a[start], b[start])) start++;
  while (endA > start && endB > start && same(a[endA - 1], b[endB - 1])) { endA--; endB--; }
  const n = endA - start, m = endB - start, out = [];
  if (n * m > LIMIT) return null;
  for (let i = 0; i < start; i++) out.push([i, i]);
  const best = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = same(a[start + i], b[start + j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same(a[start + i], b[start + j])) out.push([start + i++, start + j++]);
    else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++;
  }
  for (let i = 0; i < a.length - endA; i++) out.push([endA + i, endB + i]);
  return out;
}

const wordsOf = s => s.match(/\s+|[\p{L}\p{N}\p{M}_'’]+|[^\s\p{L}\p{N}]/gu) ?? [];

/** Word by word: [{ kind: 'same' | 'removed' | 'added', text }]. Joining all but the added gives `before`, exactly. */
export function compareWords(before, after) {
  const a = wordsOf(before), b = wordsOf(after), out = [];
  const add = (kind, text) => { if (!text) return; const last = out.at(-1); if (last?.kind === kind) last.text += text; else out.push({ kind, text }); };
  let i = 0, j = 0;
  for (const [x, y] of [...(shared(a, b) ?? []), [a.length, b.length]]) {
    add('removed', a.slice(i, x).join('')); add('added', b.slice(j, y).join('')); add('same', a[x]);
    i = x + 1; j = y + 1;
  }
  return wholeLines(out);
}

/**
 * A new line of a list can be marked in several places that come to the same thing, since the lines around it begin alike: from the middle
 * of one line to the middle of the next, say. Where one of them is the line itself, that's the one a person would mark.
 */
function wholeLines(parts) {
  for (let k = 1; k < parts.length; k++) {
    const run = parts[k], before = parts[k - 1], next = parts[k + 1];
    if (run.kind === 'same' || before.kind !== 'same' || !run.text.includes('\n') || (next && next.kind !== 'same')) continue;
    let by = 0; while (by < run.text.length && by < before.text.length && run.text.at(-1 - by) === before.text.at(-1 - by)) by++;
    // The furthest it can move back is `by`. Stop where what's before it ends a line, or there's nothing before it.
    let to = 0; while (to <= by && !((k === 1 && before.text.length === to) || before.text.at(-1 - to) === '\n')) to++;
    if (!to || to > by) continue;
    const moved = run.text.slice(-to); run.text = moved + run.text.slice(0, -to); before.text = before.text.slice(0, -to);
    if (next) next.text = moved + next.text; else parts.push({ kind: 'same', text: moved });
  }
  return parts.filter(p => p.text);
}

/** How alike two paragraphs are, from 0 to 1: the share of their words they have in common. */
function alike(a, b) {
  const count = new Map(), A = a.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], B = b.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!A.length || !B.length) return 0;
  for (const w of A) count.set(w, (count.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of B) if (count.get(w) > 0) { common++; count.set(w, count.get(w) - 1); }
  return 2 * common / (A.length + B.length);
}

/**
 * Two texts, lined up. `by: 'paragraph'` ignores how many blank lines lie between; `by: 'line'` shows everything.
 * @returns {Array<{ kind: 'same' | 'removed' | 'added', text } | { kind: 'changed', words }>}
 */
export function compareText(before, after, { by = 'paragraph' } = {}) {
  const parts = t => { const s = t.replace(/\r\n/g, '\n'); return by === 'line' ? (s === '' ? [] : s.replace(/\n$/, '').split('\n')) : s.split(/\n[ \t]*\n/).map(p => p.replace(/^\n+|\s+$/g, '')).filter(Boolean); };
  const a = parts(before), b = parts(after), out = [];
  let i = 0, j = 0;
  for (const [x, y] of [...(shared(a, b) ?? []), [a.length, b.length]]) {
    // Between two paragraphs that didn't change: pair up those that read alike, in order.
    const A = a.slice(i, x), B = b.slice(j, y), scores = A.length * B.length <= 10_000 ? A.map(p => B.map(q => alike(p, q) >= 0.4)) : null;
    let m = 0, n = 0;
    for (const [p, q] of [...(scores ? shared([...A.keys()], [...B.keys()], (p, q) => scores[p][q]) : []), [A.length, B.length]]) {
      while (m < p) out.push({ kind: 'removed', text: A[m++] });
      while (n < q) out.push({ kind: 'added', text: B[n++] });
      if (p < A.length) out.push({ kind: 'changed', words: compareWords(A[p], B[q]) });
      m = p + 1; n = q + 1;
    }
    if (x < a.length) out.push({ kind: 'same', text: a[x] });
    i = x + 1; j = y + 1;
  }
  return out;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The fields that differ. `before` and `after` are what readFrontMatter or readYaml give.
 * @returns {{ changes: Array<{ name, before, after }>, unread: string[] }}  `unread`: fields too complex to compare.
 */
export function compareFields(before, after) {
  const names = [...new Set([...before.order, ...after.order])], hard = n => (before.order.includes(n) && !before.editable[n]) || (after.order.includes(n) && !after.editable[n]);
  return { changes: names.filter(n => !hard(n) && !same(before.values[n], after.values[n])).map(name => ({ name, before: before.values[name], after: after.values[name] })), unread: names.filter(hard) };
}
