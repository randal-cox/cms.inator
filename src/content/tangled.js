/* cms.inator: text no reader could follow and no renderer should be given. Thousands of brackets or asterisks in one paragraph, or
   a quote in a quote in a quote, can stall a Markdown renderer for minutes or crash it, and then the whole site can't be built.
   Length alone is fine: a book is quick. Code doesn't count, as nothing in it is read as Markdown. */
import { prose } from './footnotes.js';

const DEEP = 30, INDENT = 120, BRACKETS = 300, MARKS = 1000, SPACES = 5000;
const START = /^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))[ \t]*)+/;
// Each paragraph, list item, table row, and note by itself.
const PIECES = /\n(?=[ \t>]*(?:\n|[-*+][ \t]|\d{1,9}[.)][ \t]|\||\[\^))/;

/** What's wrong, in words that follow "its text", or null. */
export function tangled(text) {
  // Whatever reads the text may look at a run of spaces or empty lines once for each one in it. This counts in code too.
  for (const m of text.matchAll(/\s+/g)) if (m[0].length > SPACES) return `has more than ${SPACES} spaces or empty lines in a row, after "${text.slice(Math.max(0, m.index - 40), m.index).trim()}"`;
  for (const piece of prose(text.replace(/\r\n?/g, '\n')).split(PIECES)) {
    const said = piece.trim().slice(0, 40), count = (marks, max) => { let n = 0; for (const c of piece) if (marks.includes(c) && ++n > max) return true; return false; };
    for (const line of piece.split('\n')) {
      const start = START.exec(line)?.[0]; if (!start) continue;
      if (start.match(/>|[-*+]|\d+[.)]/g).length > DEEP || /^[ \t]*/.exec(start)[0].length > INDENT) return `has too many quotes or lists inside each other, at "${said}"`;
    }
    if (count('[', BRACKETS)) return `has more than ${BRACKETS} square brackets in one paragraph, at "${said}"`;
    if (count('*_', MARKS)) return `has more than ${MARKS} asterisks or underscores in one paragraph, at "${said}"`;
  }
  return null;
}
