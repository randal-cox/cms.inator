/* cms.inator: what's in a piece of Markdown besides its words: marks in braces, links, pictures, and code. For summaries, search, and the
   leak check, which need the words a reader sees. Everything here takes time in step with the text's length, however unfinished its
   marks are. No file or network access here; runs anywhere. */
import { codeFinder, fenceMarks, fenceOpen, fenceRanges, codeRanges } from '../../vendor/draft-inator/editor/code.js';
import { parseTableOptions } from '../../vendor/draft-inator/editor/tables.js';
import { decode } from '../import/html.js';
import { readCite } from './cite.js';
import { readFigure } from './figure.js';

/** Marks that mean something here or in draft.inator. Any other word in braces is only words, and shown. */
const KNOWN = /^\{\s*\/?\s*(figure|table|cite|refs?|break|only|access|otherwise|end only|list|equations)(?![\w-])/;

/** The text with each match of a pattern replaced, but for those in code, which stay as written, or are what `within` makes of them. */
export function outsideCode(text, pattern, make, within = all => all) {
  let inCode = null;
  return text.replace(pattern, (...m) => { const at = m.findLast(x => typeof x === 'number'); inCode ??= codeFinder(text); return (inCode(at) ? within : make)(...m); });
}

/** The text with a code block it leaves open closed, so that nothing put after it is taken for code. One in a list or a quotation ends with that. */
export function closeCode(text) {
  const lines = text.split('\n'), marks = fenceMarks(lines); if (!['open', 'code'].includes(marks.at(-1))) return text;
  const f = fenceOpen(lines[marks.lastIndexOf('open')]); return f.depth || f.width ? text : `${text}${text.endsWith('\n') ? '' : '\n'}${f.char.repeat(f.length)}\n`;
}

/** Each mark: { start, end, name, text }, in order. One inside another belongs to it. */
export function marksIn(text) {
  const out = [], open = [], table = /\{table\b[^\n]*\}(?=[ \t]*(?:\n|$))/y; let skip = 0;
  for (const m of text.matchAll(/\\[^\n]|\n[ \t]*(?=\n)|[{}]/g)) {
    if (m.index < skip) continue;
    if (m[0][0] === '\n') { open.length = 0; continue; }
    if (m[0] === '{') {
      // A title in a table's first line may have a brace by itself.
      table.lastIndex = m.index; const line = (m.index === 0 || text[m.index - 1] === '\n') && table.exec(text);
      if (line) { out.push({ start: m.index, end: skip = table.lastIndex, name: 'table', text: line[0] }); open.length = 0; } else open.push(m.index);
    } else if (m[0] === '}' && open.length) {
      const start = open.pop(), end = m.index + 1, name = KNOWN.exec(text.slice(start, start + 40))?.[1]; if (!name) continue;
      while (out.length && out.at(-1).start > start) out.pop();
      out.push({ start, end, name, text: text.slice(start, end) });
    }
  }
  return out;
}
export function withMarks(text, make) { let out = '', at = 0; for (const m of marksIn(text)) { out += text.slice(at, m.start) + make(m); at = m.end; } return out + text.slice(at); }

const labelOf = s => s.replace(/\s+/g, ' ').trim().toLowerCase(), DEFINED = /^ {0,3}\[(?!\^)((?:[^[\]\\\n]|\\.)+)\]:[ \t]*(?:\n[ \t]*)?(?:<[^<>\n]*>|[^\s<]\S*)(?:(?:[ \t]+|[ \t]*\n[ \t]*)(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\((?:[^()\\\n]|\\.)*\)))?[ \t]*$/gm;
/** Where the text says what its reference links go to ("[tides]: https://…"): { label, start, end, text }[]. */
export function definitionsIn(text) {
  const inCode = codeFinder(text), out = [];
  for (const m of text.matchAll(DEFINED)) {
    // In the middle of a paragraph it's only words.
    const before = text.slice(text.lastIndexOf('\n', m.index - 2) + 1, Math.max(0, m.index - 1));
    if (!inCode(m.index) && labelOf(m[1]) && (!before.trim() || /^ {0,3}#/.test(before) || out.at(-1)?.end === m.index - 1)) out.push({ label: labelOf(m[1]), start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return out;
}

const TO = /\(\s*(?:<[^<>\n]*>|[^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)(?:\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?\s*\)/y, REF = /\[((?:[^[\]\\]|\\.)*)\]/y;
/** The text with its links as their words alone. `picture(alt)`: what to put for a picture. `title(words)` is told of each title. */
function unlink(text, { picture = () => '', title = () => {} } = {}) {
  const defs = new Map(), found = definitionsIn(text); let bare = '', from = 0;
  for (const d of found) { bare += text.slice(from, d.start); from = d.end; defs.set(d.label, true); const t = /["'(]((?:[^\\]|\\.)*)["')][ \t]*$/.exec(d.text.replace(/^[^\]]*\]:\s*(?:<[^>]*>|\S+)/, '')); if (t) title(t[1]); }
  text = bare + text.slice(from);
  const out = [], open = [], next = /\\[^\n]|\n[ \t]*(?=\n)|!?\[|\]/g; let at = 0;
  for (let m; (m = next.exec(text));) {
    const c = m[0]; if (c[0] === '\n') { open.length = 0; continue; } if (c[0] === '\\') continue;
    if (c !== ']') { out.push(text.slice(at, m.index), c); open.push(out.length - 1); at = next.lastIndex; continue; }
    if (!open.length) continue;
    const i = open.pop(); out.push(text.slice(at, m.index)); at = m.index;
    const after = next.lastIndex; TO.lastIndex = REF.lastIndex = after; let end = 0; const to = TO.exec(text);
    if (to) { end = TO.lastIndex; if (to[1]) title(to[1].slice(1, -1)); }
    else if (defs.size && out.length - i < 200) { const r = REF.exec(text), words = r?.[1].trim() ? r[1] : out.slice(i + 1).join(''); if (defs.has(labelOf(words))) end = r ? REF.lastIndex : after; }
    if (!end) continue;
    const image = out[i] === '![', inside = image ? out.slice(i + 1).join('') : ''; if (image) { out.length = i; out.push(picture(inside)); } else out[i] = '';
    at = next.lastIndex = end;
  }
  return out.join('') + text.slice(at);
}

/** Takes tags out of HTML. A "<" that never ends stays, and is looked at once. */
export const untag = (s, tag = /<[^>]*>/g, make = ' ') => { const end = s.lastIndexOf('>') + 1; return s.slice(0, end).replace(tag, make) + s.slice(end); };

// Letters that stand for themselves, whatever they'd mean in Markdown, are kept as numbers between two marks no text here has.
const OURS = /[\uE003-\uE005]/g, kept = s => s.replace(/[!-/:-@[-`{-~]/g, c => `\uE003${c.charCodeAt(0)}\uE004`), back = s => s.replace(/\uE003(\d+)\uE004/g, (_, n) => String.fromCharCode(n));
function keepCode(text) {
  const fences = new Set(fenceRanges(text).map(([a]) => a)); let out = '', at = 0;
  for (const [a, z] of codeRanges(text)) {
    const code = text.slice(a, z), ticks = /^(`+|~+)/.exec(code)[0].length;
    out += text.slice(at, a) + (fences.has(a) ? '\n' + kept(code.replace(/^[^\n]*\n?/, '').replace(/(?:^|\n)[ \t>]*(?:`{3,}|~{3,})[ \t]*$/, '')) + '\n' : kept(code.slice(ticks, -ticks))); at = z;
  }
  return out + text.slice(at);
}
const letters = s => s.replace(/\\\n/g, ' ').replace(/\\([!-/:-@[-`{-~])/g, (_, c) => kept(c)).replace(/<((?:https?:\/\/|mailto:)[^\s<>]*|[\w.+-]+@[\w.-]+)>/gi, (_, a) => kept(a)).replace(/&(?:#x?[0-9a-f]{1,7}|[a-z][a-z0-9]{1,30});/gi, m => kept(decode(m)));

/** Markdown as the words a reader sees, on one line. `show(mark)`: the words for a mark in braces, such as a citation. Pictures and tables' own lines have none. */
export function plainWords(md, show = () => '') {
  const s = withMarks(keepCode(md.replace(OURS, '')), m => kept(show(back(m.text), m.name) ?? ''));
  return back(unlink(letters(s)).replace(/^[ \t]*(?:([-*_])[ \t]*)(?:\1[ \t]*){2,}$|^[ \t]*=+[ \t]*$/gm, '').replace(/^[ \t]*(?:(?:#{1,6}|[-*+]|\d+[.)])[ \t]+|>[ \t]?)+/gm, ' ')
    .replace(/`+|~~+/g, '').replace(/\*+/g, (m, i, all) => (/^\s?$/.test(all[i - 1] ?? '') && /^\s?$/.test(all[i + m.length] ?? '') ? m : '')).replace(/_+/g, (m, i, all) => (/[\p{L}\p{N}]/u.test(all[i - 1] ?? '') && /[\p{L}\p{N}]/u.test(all[i + m.length] ?? '') ? m : ''))).replace(/\s+/g, ' ').trim();
}

const whole = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** At most this many characters of a text, ending at a whole word, with "…" if there was more. Where words have no spaces between them, at a whole character. */
export function cut(text, most) {
  const some = [...text.slice(0, 2 * most + 2)]; if (some.length <= most) return text;
  const head = some.slice(0, most).join(''), ends = /\s/.test(some[most]), words = ends ? head : head.replace(/\s+\S*$/, '');
  if ((ends || words !== head) && [...words].length > most / 2) return words.replace(/[\s,;:]+$/, '') + '…';
  let out = '', n = 0; for (const { segment } of whole.segment(some.join(''))) { n += [...segment].length; if (n > most) break; out += segment; }
  return (out || head).trimEnd() + '…';
}

const NO_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu;
/** Minutes to read a text: 220 words in each, or 500 characters of Chinese or Japanese. */
export const minutesFor = text => Math.max(1, Math.round((text.match(NO_SPACES)?.length ?? 0) / 500 + text.replace(NO_SPACES, ' ').split(/\s+/).filter(Boolean).length / 220));

/** Where a citation or a mention goes in what saidIn gives. Its words on the page aren't known here. */
export const GAP = '\uE005';
/**
 * The words of a Markdown text for the leak check: { text, exact }[]. First the text itself, then what's said in its marks, pictures, and links, each by
 * itself, since each can turn up alone. `exact`: words written for this text only, so even a few of them count. A credit or a citation may be anyone's.
 * A licence isn't looked for: it's the same words everywhere.
 */
export function saidIn(md, exact = true) {
  const out = [{ text: '', exact }], also = (t, exact) => { if (t?.trim()) out.push(...saidIn(t, exact)); };
  const s = withMarks(keepCode(md.replace(OURS, '')), m => {
    const raw = back(m.text);
    if (m.name === 'figure') { const f = readFigure(raw.replace(/^\{\s*figure\s*/, '').slice(0, -1)); also(f.alt, true); also(f.caption, true); also(f.credit, false); also(f.source, false); return ' '; }
    if (m.name === 'table') { const t = parseTableOptions(raw); also(t?.title, true); also(t?.caption, true); return ' '; }
    if (m.name === 'cite') for (const c of readCite(raw.replace(/^\{\s*cite\s*/, '').slice(0, -1))) for (const k of ['prefix', 'cue', 'locator']) also(c[k], false);
    return m.name === 'cite' || m.name === 'ref' ? ` ${GAP} ` : ' ';
  });
  const titles = [], bare = unlink(letters(s), { picture: alt => { titles.push(alt); return ' '; }, title: t => titles.push(t) });
  for (const t of titles) also(back(t), true);
  out[0].text = back(untag(bare, /<\/?[a-z!][^<>]*>/gi));
  return out;
}
