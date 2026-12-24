/* cms.inator: citations on public pages. The writing is draft.inator's Cite block's:
     {cite marsh-1987-tides | cue:"Marsh 1987" | locator:12 | prefix:"see also" | form:narrative; quill-2004-harbours}
   (`cue:` was `note:` before cite.inator 0.6, and that's still read.) This shows it plainly, with a list of sources. cite.inator does it properly, in a site's own citation style: a site
   that has it gives its own `cite` instead of this one, with the same answer. */
import { html } from '../html.js';
import { longDate } from './words.js';

/** One marker. The same test as the Cite block's, but this also finds the directives (endnote, list…), to leave them out. */
//   Spaces are taken a whole run at a time: the block's own pattern tries every way to share a run out, and a few thousand take it minutes.
export const CITE = /\{\s*cite\s+(?=\S)((?:[^{}\\\s]|\\.|\s+(?=[^\s}]))*)\s*\}/g;
const DIRECTIVE = /^(?:(?:endnote|evidence|credit)(?=[\s|]|$)|(?:list|nocite|tags)\s)/;

/** The works one marker cites: { id, cue, locator, prefix, form }[], with `old: true` where it says `note:` for `cue:`. What's between "{cite " and "}" goes in. */
export function readCite(inside) {
  // Quoted and escaped pieces are set aside first, so what's in them can't be taken for a separator.
  const kept = [], back = s => s.replace(/\u0001(\d+)\u0001/g, (_, n) => kept[n]);
  const bare = inside.replace(/\u0001/g, '').replace(/"((?:[^"\\]|\\.)*)"|\\([\s\S])/g, (_, quoted, one) => `\u0001${kept.push(quoted === undefined ? one : quoted.replace(/\\([\s\S])/g, '$1')) - 1}\u0001`);
  return bare.split(';').map(s => s.trim()).filter(Boolean).map(item => {
    const [id, ...rest] = item.split(/\s*\|\s*|\s+(?=[a-z][a-z-]*:)/), out = { id: back(id).trim().replace(/^local:/, ''), cue: '', locator: '', prefix: '', form: '' }; let cued = false;
    for (const part of rest) {
      const m = /^(cue|note|locator|prefix|form):([\s\S]*)$/.exec(part); if (!m || (m[1] === 'note' && cued && (out.old = true))) continue;   // with both, cue: wins
      cued ||= m[1] === 'cue'; if (m[1] === 'note') out.old = true; out[m[1] === 'note' ? 'cue' : m[1]] = back(m[2]).trim();
    }
    return out;
  });
}

/** How to cite one of the site's own articles: { text, bibtex }. Names stay as they're written, since which part is the family name isn't ours to guess. */
export function citeThis({ title, authors, site, at, address, slug }) {
  const said = at === null ? '' : longDate(at), by = authors.length > 2 ? `${authors.slice(0, -1).join(', ')}, and ${authors.at(-1)}` : authors.join(' and ');
  const tex = s => String(s).replace(/[\\{}&%$#_~^]/g, c => ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }[c] ?? '\\' + c)).replace(/\s+/g, ' ');
  const fields = [['author', authors.map(a => `{${tex(a)}}`).join(' and ')], ['title', `{${tex(title)}}`], ['journal', tex(site)], ['year', at === null ? '' : new Date(at).getUTCFullYear()], ['date', at === null ? '' : new Date(at).toISOString().slice(0, 10)], ['url', address]].filter(([, v]) => v !== '');
  return { text: `${by ? `${by}. ` : ''}“${title}${/[.?!…]$/.test(title) ? '' : '.'}” ${site}${said && `, ${said}`}. ${address}`, bibtex: `@article{${slug},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}` };
}

const anchor = id => 'source-' + id.replace(/[^\p{L}\p{N}]+/gu, '-');
const page = l => (/^\d+$/.test(l) ? `p. ${l}` : /^\d+\s*[-–]\s*\d+$/.test(l) ? `pp. ${l.replace(/\s*[-–]\s*/, '–')}` : l);

/**
 * @param {{ id: string, note: string, title?: string, reference?: string, url?: string }[]} works  What the site can cite.
 *   `reference` is the whole line for the list of sources; `url`, an https address where a reader can find it.
 * @returns {(marker: string) => { html: string, text: string, works: { id, anchor, sort, html }[] }}  `html` and `text`: what goes in the
 *   sentence, as a link to the list and as words alone. `works`: what goes in the list. Everything in `html` is escaped.
 */
export function createCite(works = []) {
  const known = new Map(works.map(w => [w.id, w]));
  return marker => {
    const inside = marker.replace(/^\{\s*cite\s+|\s*\}$/g, '');
    if (DIRECTIVE.test(inside)) return { html: '', text: '', works: [] };
    const items = readCite(inside).map(i => {
      const w = known.get(i.id), note = w?.note || i.cue || i.id, [, who, when] = /^(.*\S)\s+(\S*\d{4}\S*|n\.d\.|forthcoming)$/.exec(note) ?? [null, note, ''];
      return { ...i, who, when, at: anchor(i.id), work: { id: i.id, anchor: anchor(i.id), sort: (w?.reference ?? note).toLowerCase(), html: String(html`${w?.reference ?? (w?.title ? `${note}. ${w.title}.` : note)}${/^https:\/\//.test(w?.url ?? '') && html` <a href="${w.url}">Find it</a>`}`) } };
    });
    // One pair of brackets around a run of them; a work named in the sentence stands on its own.
    const out = [], link = (i, words) => [html`<a class="cite" href="#${i.at}">${words}</a>`, words], say = (...parts) => out.push(...parts.map(p => (Array.isArray(p) ? p : [p, p])));
    let open = false; const close = () => { if (open) say(')'); open = false; };
    items.forEach((i, n) => {
      const where = page(i.locator), pre = i.prefix ? i.prefix + ' ' : '', list = (...x) => x.filter(Boolean).join(', ');
      if (i.form === 'narrative' || i.form === 'author-only') {
        close(); if (n) say('; ');
        const rest = i.form === 'narrative' ? list(i.when, where) : where;
        say(pre, link(i, i.who)); if (rest) say(` (${rest})`);
      } else {
        if (n) say('; '); if (!open) say('('); open = true;
        say(pre, link(i, i.form === 'suppress-author' ? i.when || i.who : i.form === 'suppress-year' ? i.who : [i.who, i.when].filter(Boolean).join(' ')), where ? `, ${where}` : '');
      }
    });
    close();
    return { html: String(html`${out.map(([h]) => h)}`), text: out.map(([, t]) => t).join(''), works: items.map(i => i.work) };
  };
}
