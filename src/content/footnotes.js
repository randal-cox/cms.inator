/* cms.inator: footnotes, "[^1]" in the text and "[^1]: The note." on a line of its own. draft.inator's own reading of them is used,
   so the editor's preview and the site agree. A note belongs to the part of the text it's written in: passages.js refuses a private part that uses one from outside. */
import { fenceRanges } from '../../vendor/draft-inator/editor/code.js';
import { liftFootnotes } from '../../vendor/draft-inator/editor/markdown-extras.js';

const USE = /\[\^([^\]\s[]+)\]/g;
/** Without its code spans: from a run of backticks to the next run just as long, in one paragraph. A backslash before a run makes its first
    backtick plain. The same rule as draft.inator's codeRanges(), which a test holds it to, but in one go, so no text can make it slow. */
function noSpans(text) {
  return text.split(/(\n[ \t]*\n)/).map(part => {
    const runs = [...part.matchAll(/(\\*)(`+)/g)].map(m => ({ at: m.index + m[1].length, long: m[2].length, plain: m[1].length % 2 })), next = new Map(), ends = []; let out = '', at = 0;
    for (let i = runs.length - 1; i >= 0; i--) { ends[i] = next.get(runs[i].long - runs[i].plain); next.set(runs[i].long, i); }
    for (let i = 0; i < runs.length; i++) if (ends[i] !== undefined) { out += part.slice(at, runs[i].at + runs[i].plain) + ' '; i = ends[i]; at = runs[i].at + runs[i].long; }
    return out + part.slice(at);
  }).join('');
}
/** A text without its code, blocks and spans, by the editor's own rules. Nothing in code is a note, a source, or a mark. */
export function prose(text) {
  let out = '', at = 0; for (const [from, to] of fenceRanges(text)) { out += noSpans(text.slice(at, from)) + ' '; at = to; }
  return out + noSpans(text.slice(at));
}
export const usesIn = text => [...new Set([...prose(text).matchAll(USE)].map(m => m[1]))];

/** A text without its notes, and the ones it uses, straight away or through another note: { body, used: Map, notes: Map }. */
export function readNotes(text, from = null) {
  const { body, notes: own } = liftFootnotes(text), notes = from ?? own, used = new Map(), todo = usesIn(body);
  for (const label of todo) if (notes.has(label) && !used.has(label)) { used.set(label, notes.get(label)); todo.push(...usesIn(notes.get(label))); }
  return { body, used, notes };
}
/** The text as words to search or quote: the notes it uses at the end, and any it doesn't left out, as they are on the page. */
export function wordsOf(text) {
  const { body, used } = readNotes(text); if (!used.size && !/[\^~]/.test(body)) return body;
  return [body, ...used.values()].join('\n\n').replace(USE, (all, label) => (used.has(label) ? '' : all)).replace(/\^((?:\\.|[^\s^\\])+)\^|(?<!~)~((?:\\.|[^\s~\\])+)~(?!~)/g, (_, a, b) => (a ?? b).replace(/\\ /g, ' '));
}
/** The same text with only the notes it uses, wherever in `all` they're written. */
export function withNotes(text, notes) {
  const { body, used } = readNotes(text, notes);
  return used.size ? `${body.trimEnd()}\n\n${[...used].map(([label, note]) => `[^${label}]: ${note.replace(/\n(?=[^\n])/g, '\n    ')}`).join('\n\n')}\n` : body;
}
