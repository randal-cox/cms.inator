// draft.inator: how one text is numbered, found and counted in one place. Pure (no window, no document, no browser or
// Node APIs), so the editor's preview, Tidy view's chips, the Cross-reference dialog, cms.inator's server (Node or a
// Cloudflare Worker), and a site's build all number a text the same way, from the text alone:
//
//   numberDocument(body, settings)  →  { numbers, labels, equations, figures, tables, unlabelled, refs, … }
//
// It finds code (which is text: nothing in it counts), displayed equations, labelled figures, wrapped tables, and
// section headings itself, by the rules in docs/data-contract.md ("Numbering rules a host must follow"). A server that
// shows different passages to different readers cuts the text for each group first, then numbers what's left.
import { findMath, numberLabels, refText } from './crossref.js';
import { findTables, numberTables, TABLE_LABEL } from './tables.js';
import { DEFAULTS, asSettings, documentNames, sectionStarts } from './document.js';
import { codeFinder } from './code.js';

/** Code in Markdown, by CommonMark's rules (code.js): fenced blocks (``` and ~~~, of any length, closed or running to
 * the end) and `code spans`. Nothing inside code is a block, maths, or a heading. */
export { codeRanges, codeFinder } from './code.js';

/** Code in Markdown as one pattern: kept for hosts that imported it, but it knows only ``` fences that close and
 * single-backtick spans. Use codeRanges or codeFinder, which follow CommonMark. */
export const CODE = /```[\s\S]*?```|`[^`\n]*`/g;

/** The Figure block's tag, a line of its own (the same pattern as src/blocks/figure.js; a test keeps them equal). */
export const FIGURE_PATTERN = /^\{figure ((?:[^{}\\\n]|\\.|\{(?:[^{}\\\n]|\\.|\{(?:[^{}\\\n]|\\.)*\})*\})*)\}$/m;

/**
 * The Cite block's tag for a keyword (the same pattern as src/blocks/citation.js; a test keeps them equal). Each run of
 * spaces is taken whole (the spaces after the keyword, then each run inside, which must be followed by more of the
 * marker), so it runs in linear time: the older pattern let three quantifiers share one run of spaces, and "{cite "
 * with thousands of spaces and no closing brace took seconds. It matches exactly what the older one did, groups and
 * all (test/patterns.test.js).
 */
export function citePattern(keyword = 'cite') {
  const kw = /^[a-z][a-z-]*$/.test(keyword || '') ? keyword : 'cite';
  return new RegExp('\\{\\s*' + kw + '\\s+(?=\\S)(?!endnote(?:[\\s|}])|(?:list|nocite|tags)\\s|(?:evidence|credit)(?:[\\s|}]))((?:[^{}\\\\\\s]|\\\\.|\\s+(?=[^\\s}]))*)\\s*\\}');
}

const LABEL_VALUE = /^[a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*$/;

// A figure tag's options, read as the Figure block reads them (citation.inator's marker notation): inside balanced
// {…} and $…$ maths nothing is an escape, and quotes and pipes don't end anything; elsewhere a backslash escapes.
function braceEnd(s, i) {
  for (let j = i, depth = 0; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '\n') return -1;
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return -1;
}
function mathEnd(s, i) {
  if (s[i + 1] === '$' || !s[i + 1] || /\s/.test(s[i + 1])) return -1;
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '\n') return -1;
    if (c === '$' && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || '')) return j + 1;
  }
  return -1;
}
function walk(s, each) {
  for (let i = 0; i < s.length;) {
    const c = s[i], e = c === '{' ? braceEnd(s, i) : c === '$' ? mathEnd(s, i) : -1;
    if (e > 0) { each({ raw: s.slice(i, e) }); i = e; }
    else if (c === '\\' && i + 1 < s.length) { each({ esc: s.slice(i, i + 2) }); i += 2; }
    else { each({ ch: c }); i++; }
  }
}
function splitOptions(s) {
  const out = [];
  let cur = '', q = false;
  walk(s, t => {
    if (t.raw || t.esc) { cur += t.raw || t.esc; return; }
    if (t.ch === '"') q = !q;
    if (t.ch === '|' && !q) { out.push(cur); cur = ''; return; }
    cur += t.ch;
  });
  out.push(cur);
  return out.map(x => x.trim());
}
function unquote(v) {
  v = v.trim();
  if (v.length > 1 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
  let out = '';
  walk(v, t => { out += t.raw || (t.esc ? t.esc[1] : t.ch); });
  return out;
}

/**
 * A figure's label, from its tag's body (what comes after "{figure "), as the Figure block reads it: the first
 * `label:` option whose value is a label (`fig:depth`), quoted or not; null when it has none.
 */
export function figureLabel(body) {
  for (const b of splitOptions(String(body ?? '')).slice(1)) {
    const m = /^([a-z-]+):([\s\S]*)$/.exec(b);
    if (!m || m[1] !== 'label') continue;
    const v = unquote(m[2]);
    if (LABEL_VALUE.test(v)) return v;
  }
  return null;
}

/**
 * Every number in one text, as the preview draws them. Pure: give it the body (without front matter) and the
 * document's settings (resolveDocument's result, or a partial object, resolved against the defaults).
 *
 * @param {string} body  The article's Markdown, after any passages a reader can't see have been taken out.
 * @param {object} [settings]  The document's settings. Default: the built-in settings (today's behaviour).
 * @param {object} [options]
 * @param {RegExp|null} [options.figure]  The Figure block's tag (default FIGURE_PATTERN; null: figures aren't blocks).
 * @param {RegExp|null} [options.cite]  The Cite block's tag (default citePattern('cite'); null: citations aren't
 *   blocks). Maths inside a figure's or a citation's tag is part of it, not a numbered equation.
 * @param {object} [options.names]  How references read, by kind ({ eq, fig, tab } functions of a number); default
 *   the settings' words (documentNames).
 * @returns {{
 *   numbers: Map<string, number|string>,
 *   labels: Record<string, { kind: string, number: number|string, words: string }>,
 *   byStart: Map<number, number|string>,
 *   equations: Array<{ start: number, end: number, label: string|null, number: number|string }>,
 *   figures: Array<{ start: number, end: number, label: string, number: number|string }>,
 *   tables: Array<{ start: number, end: number, label: string|null, number: number }>,
 *   unlabelled: Array<{ start: number, number: number|string }>,
 *   refs: Array<{ start: number, end: number, label: string, words: string|null }>,
 *   diagnostics: object[], settings: object }}
 *   `numbers` (label → number) is what refText takes; `labels` the same as plain data, with how each reads;
 *   `equations`, `figures`, and `tables` each numbered thing in order (an equation numbered only because every
 *   equation is, in `unlabelled` too, by where it starts); `refs` every {ref …} and how it reads (null: no such label).
 */
export function numberDocument(body, settings = DEFAULTS, { figure = FIGURE_PATTERN, cite = citePattern(), names } = {}) {
  const text = String(body ?? '');
  const s = asSettings(settings);
  const inCode = codeFinder(text);
  // Figure and citation tags, outside code; a citation in a figure's caption belongs to the figure.
  const figs = figure ? [...text.matchAll(new RegExp(figure.source, 'gm'))].filter(m => !inCode(m.index))
    .map(m => ({ start: m.index, end: m.index + m[0].length, label: figureLabel(m[1]) })) : [];
  const cites = cite ? [...text.matchAll(new RegExp(cite.source, 'g'))].filter(m => !inCode(m.index))
    .map(m => ({ start: m.index, end: m.index + m[0].length })) : [];
  // Wrapped tables ({table …} … {/table}): their opening and closing lines frame the table.
  const wrapped = findTables(text).filter(t => t.options && !inCode(t.start));
  const frames = wrapped.flatMap(t => [{ start: t.start, end: text.indexOf('\n', t.start) }, { start: text.lastIndexOf('\n', t.end - 1) + 1, end: t.end }]);
  const inFrame = (a, z) => frames.some(f => a >= f.start && z <= f.end);
  const blocks = [...figs, ...cites.filter(c => !figs.some(f => c.start >= f.start && c.end <= f.end) && !inFrame(c.start, c.end))];
  const inBlock = (a, z) => blocks.some(b => a < b.end && z > b.start);
  const maths = findMath(text, inCode).filter(m => !inBlock(m.start, m.end) && !inFrame(m.start, m.end));
  const displayed = maths.filter(m => m.kind === 'math' && m.display);
  const sections = s.numbering.equation_style === 'by_section' ? sectionStarts(text, s.numbering.section_level, inCode) : [];
  const { numbers, byStart: counted, diagnostics } = numberLabels([
    ...displayed,
    ...figs.filter(f => f.label).map(f => ({ start: f.start, label: f.label })),
    ...wrapped.filter(t => TABLE_LABEL.test(t.options.label)).map(t => ({ start: t.start, label: t.options.label }))], s, { sections });
  // Tables are numbered on their own: every table with a title or a label (a label only lets {ref tab:…} find it).
  const tableNumbers = numberTables(wrapped);
  for (const [label, n] of tableNumbers.byLabel) numbers.set(label, n);
  const said = { ...documentNames(s), ...(names || {}) };
  const words = label => refText(label, numbers, said);
  const equations = displayed.map(m => ({ start: m.start, end: m.end, label: m.label, number: m.label ? numbers.get(m.label) : counted.get(m.start) }))
    .filter(e => e.number !== undefined);
  const figures = figs.filter(f => f.label && numbers.has(f.label)).map(f => ({ ...f, number: numbers.get(f.label) }));
  const tables = wrapped.filter(t => tableNumbers.byStart.has(t.start)).map(t => ({ start: t.start, end: t.end,
    label: TABLE_LABEL.test(t.options.label || '') ? t.options.label : null, number: tableNumbers.byStart.get(t.start) }));
  const byStart = new Map([...equations, ...figures, ...tables].sort((a, b) => a.start - b.start).map(x => [x.start, x.number]));
  const labels = {};
  for (const [label, n] of numbers) labels[label] = { kind: label.split(':')[0], number: n, words: words(label) };
  return { numbers, labels, byStart, equations, figures, tables,
    unlabelled: equations.filter(e => !e.label).map(e => ({ start: e.start, number: e.number })),
    refs: maths.filter(m => m.kind === 'ref').map(m => ({ start: m.start, end: m.end, label: m.label, words: words(m.label) })),
    diagnostics, settings: s };
}
