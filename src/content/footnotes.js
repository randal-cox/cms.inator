/* cms.inator: footnotes, "[^1]" in the text and "[^1]: The note." on a line of its own. draft.inator's own reading of them is used,
   so the editor's preview and the site agree. This adds what parts for some readers need: a note is shown only with the text that uses it. */
import { liftFootnotes } from '../../vendor/draft-inator/editor/markdown-extras.js';

const USE = /\[\^([^\]\s]+)\]/g, prose = text => text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm, ' ').replace(/(`+)[^`][\s\S]*?\1/g, ' ');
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
