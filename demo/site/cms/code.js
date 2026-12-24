// draft.inator: where code is in Markdown, by CommonMark's rules, so nothing inside code is taken for a block, maths,
// a heading, a break, a table, or a footnote. Pure (no window, no document, no browser or Node APIs).
//
// Fenced code (CommonMark 0.31, "Fenced code blocks"): a line of three or more backticks or tildes, indented up to three
// spaces, opens a fence; a backtick fence's info string can't hold a backtick. The fence closes at a line of the same
// character, at least as long, indented up to three spaces, with nothing after it but spaces and tabs. A fence never
// closed runs to the end of the text. A fence in a block quote or a list item ("> ```", "- ```") ends, too, where its
// quote or item does. Code spans: a run of backticks, closed by the next run of exactly as many in the same paragraph;
// a backslash before a run's first backtick makes that backtick plain text. Indented code (four spaces) is not found.

const QUOTE = /^ {0,3}>[ \t]?/;
const ITEM = /^ {0,3}(?:[-+*]|\d{1,9}[.)])( {1,4})(?=\S)/;
const OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CLOSE = /^( *)(`{3,}|~{3,})[ \t]*$/;

/** Take a line's block-quote markers off: [how many, the rest]. */
function unquote(line) {
  let depth = 0, rest = line, m;
  while ((m = QUOTE.exec(rest))) { depth++; rest = rest.slice(m[0].length); }
  return [depth, rest];
}

/**
 * A line that opens a fence, or null: { char, length, depth (block quotes), width (a list item's content indent),
 * at (where the fence's own characters start in the line) }.
 */
export function fenceOpen(line) {
  const [depth, afterQuotes] = unquote(line);
  let rest = afterQuotes, width = 0, m;
  while ((m = ITEM.exec(rest))) { width += m[0].length; rest = rest.slice(m[0].length); }
  const f = OPEN.exec(rest);
  if (!f || (f[2][0] === '`' && f[3].includes('`'))) return null;
  return { char: f[2][0], length: f[2].length, depth, width, at: line.length - rest.length + f[1].length };
}

/** What a line inside an open fence does to it: 'close' (it's the closing fence), 'end' (its quote or list item ended
 * before this line, so the fence did too), or null (it's code). */
export function fenceLine(line, fence) {
  const [depth, rest] = unquote(line);
  if (depth < fence.depth) return 'end';
  const indent = rest.length - rest.trimStart().length;
  if (fence.width && rest.trim() && indent < fence.width) return 'end';
  const c = CLOSE.exec(rest);
  return c && c[2][0] === fence.char && c[2].length >= fence.length && c[1].length <= fence.width + 3 ? 'close' : null;
}

/**
 * Each line's part in fenced code: 'open', 'code', 'close', or null (not in a fence).
 * @param {string[]} lines
 * @returns {Array<'open'|'code'|'close'|null>}
 */
export function fenceMarks(lines) {
  const out = [];
  let fence = null;
  for (const line of lines) {
    if (fence) {
      const f = fenceLine(line, fence);
      if (f === 'close') { out.push('close'); fence = null; continue; }
      if (f === null) { out.push('code'); continue; }
      fence = null;   // 'end': this line is outside, and may open a fence of its own
    }
    const o = fenceOpen(line);
    if (o) { fence = o; out.push('open'); } else out.push(null);
  }
  return out;
}

/** Fenced code in a text: [start, end) pairs, from the fence's first backtick or tilde to the end of its last line. */
export function fenceRanges(text) {
  const lines = String(text ?? '').split('\n'), marks = fenceMarks(lines), out = [];
  let at = 0, cur = null;
  lines.forEach((line, i) => {
    if (marks[i] === 'open') { cur = [at + fenceOpen(line).at, at + line.length]; out.push(cur); }
    else if (marks[i] === 'code' || marks[i] === 'close') cur[1] = at + line.length;
    else cur = null;
    at += line.length + 1;
  });
  return out;
}

const backslashesBefore = (s, i) => { let n = 0; while (i - n - 1 >= 0 && s[i - n - 1] === '\\') n++; return n; };

/** Code spans in a piece of text with no fenced code in it: [start, end) pairs, `offset` added. */
function spansIn(s, offset, out) {
  for (const para of s.split(/(\n[ \t]*\n)/)) {
    const runs = [...para.matchAll(/`+/g)].map(m => [m.index, m[0].length]);
    for (let i = 0; i < runs.length; i++) {
      let [at, n] = runs[i];
      if (backslashesBefore(para, at) % 2) { at++; n--; }
      if (!n) continue;
      let j = i + 1;
      while (j < runs.length && runs[j][1] !== n) j++;
      if (j < runs.length) { out.push([offset + at, offset + runs[j][0] + n]); i = j; }
    }
    offset += para.length;
  }
}

/** Where code is in a text (fenced blocks and code spans): [start, end) pairs, in order. */
export function codeRanges(text) {
  const s = String(text ?? ''), out = [];
  let at = 0;
  for (const [a, z] of fenceRanges(s)) {
    // The text before a fence, up to the start of the fence's line (a list marker before it is not a code span).
    spansIn(s.slice(at, a), at, out);
    out.push([a, z]);
    at = z;
  }
  spansIn(s.slice(at), at, out);
  return out;
}

/** A test for "is this position inside code?" over one text. */
export function codeFinder(text) {
  const code = codeRanges(text);
  return pos => {
    let lo = 0, hi = code.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pos < code[mid][0]) hi = mid - 1;
      else if (pos >= code[mid][1]) lo = mid + 1;
      else return true;
    }
    return false;
  };
}
