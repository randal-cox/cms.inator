/* cms.inator: page, column, and section breaks, as draft.inator writes them: {break page}, {break section | columns:2}. They're for paper.
   On a screen a page has no pages and one column, so nothing shows there; the site's stylesheet does the rest when it's printed. */
import { findBreaks, knownKind } from '../../vendor/draft-inator/editor/breaks.js';

/** The text with each break replaced by what `put` gives for its HTML. A kind this doesn't know is left out: a newer editor may have written it. */
export function withBreaks(text, put) {
  let out = '', at = 0, columns = false;
  for (const b of findBreaks(text)) {
    const section = b.type === 'section', starts = section && b.columns > 1;
    out += text.slice(at, b.start) + (section && columns ? put('</div>') : '')
      + (knownKind(b.type) ? put(`<div class="break break-${section ? b.begins : b.type}" aria-hidden="true"></div>`) : '\n\n') + (starts ? put(`<div class="columns columns-${b.columns}">`) : '');
    at = b.end; if (section) columns = starts;
  }
  return out + text.slice(at) + (columns ? put('</div>') : '');
}

/** What the breaks do on paper. Not display:none there, since a box that isn't drawn can't break a page. */
export const PRINT_BREAKS = `.break { display: block; height: 0; visibility: hidden; } .break-page, .break-new-page { break-after: page; } .break-odd { break-after: right; } .break-even { break-after: left; } .break-column { break-after: column; }
  ${[2, 3, 4, 5, 6].map(n => `.columns-${n} { column-count: ${n}; }`).join(' ')} .columns { column-gap: 2rem; }`;
