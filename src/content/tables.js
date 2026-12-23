/* cms.inator: tables with a title, a caption, or a number, and mentions of them, as draft.inator writes them:
     {table label:tab:tides | title:"High water" | caption:"Metres above datum."}  …a Markdown table…  {/table}
     See {ref tab:tides}.
   Files hold labels, never numbers. The numbers come from the order things are in, in the text each reader gets. */
import { findTables, isNumbered, parseTableOptions, TABLE_LABEL, TABLE_STYLES } from '../../vendor/draft-inator/editor/tables.js';
import { FIGURE, readFigure } from './figure.js';

export const REF = /\{ref ([a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*)\}/g;
const NAMES = { fig: 'Figure', tab: 'Table' };
/** A label as a page's id. */
export const idOf = label => label.replace(':', '-');
const wrapped = text => findTables(text).filter(t => t.options);

/** What each label is called, such as "tab:tides" → "Table 1", through all the pieces of one reader's text, in order. */
export function namesIn(pieces) {
  const names = new Map(); let tables = 0, figures = 0;
  const name = (label, words) => { if (!names.has(label)) names.set(label, words); };
  for (const text of pieces) {
    for (const t of wrapped(text)) if (isNumbered(t)) { tables++; if (TABLE_LABEL.test(t.options.label)) name(t.options.label, `${NAMES.tab} ${tables}`); }
    for (const [, inside] of text.matchAll(FIGURE)) { const { label } = readFigure(inside); if (label?.startsWith('fig:') && !names.has(label)) name(label, `${NAMES.fig} ${++figures}`); }
  }
  return names;
}

/**
 * The text with each wrapped table's opening and closing lines replaced by what `open` and `close` give; the table itself stays Markdown.
 * `count` goes on from one piece of a text to the next: { tables: 0, seen: new Set() }.
 */
export function withTables(text, count, { open, close }) {
  let out = '', at = 0;
  for (const t of wrapped(text)) {
    const o = t.options, number = isNumbered(t) ? ++count.tables : null, first = TABLE_LABEL.test(o.label) && !count.seen.has(o.label);
    if (first) count.seen.add(o.label);
    out += `${text.slice(at, t.start)}\n\n${open({ title: o.title, name: number && `${NAMES.tab} ${number}`, id: first ? idOf(o.label) : null, style: TABLE_STYLES.includes(o.style) ? o.style : '' })}\n\n${text.slice(t.inner.start, t.inner.end)}\n\n${close({ caption: o.caption })}\n\n`;
    at = t.end;
  }
  return out + text.slice(at);
}

/** For lists, search, and counting words: a table's title and caption stay, and its lines, bars, and rules go. */
export function tableWords(text) {
  let out = '', at = 0;
  for (const t of findTables(text)) {
    out += `${text.slice(at, t.start)}\n\n${[t.options?.title, ...[t.table.header, ...t.table.rows].map(r => r.filter(Boolean).join(' ')), t.options?.caption].filter(Boolean).join('\n')}\n\n`;
    at = t.end;
  }
  return out + text.slice(at);
}

/** What's wrong with a text's tables and mentions, in words, for the writer. */
export function tableProblems(text) {
  const out = [], bare = text.replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1.*$|`[^`\n]*`/gm, m => m.replace(/[^\n]/g, ' ')), names = namesIn([bare]), whole = wrapped(bare), inside = i => whole.some(t => i >= t.start && i < t.end);
  for (const m of bare.matchAll(/^[ \t]*(\{table(?:[ \t].*)?\}|\{\/table\})[ \t]*$/gm)) if ((m[1] === '{/table}' || parseTableOptions(m[1])) && !inside(m.index)) { out.push('A table\'s first or last line ({table …} or {/table}) isn\'t around a whole table, so it\'s shown in the text.'); break; }
  const labels = whole.map(t => t.options.label).concat([...bare.matchAll(FIGURE)].map(m => readFigure(m[1]).label)).filter(Boolean);
  for (const l of new Set(labels.filter((l, i) => labels.indexOf(l) !== i))) out.push(`The label "${l}" is used twice. A mention of it goes to the first.`);
  for (const l of new Set([...bare.matchAll(REF)].map(m => m[1]))) if (!names.has(l)) out.push(`"{ref ${l}}" points at a table or picture that isn't there, so it's shown as written.`);
  return out;
}
