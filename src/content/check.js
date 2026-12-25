/* cms.inator: what a reader would trip on in an entry. Missing text, pictures nobody described, words left to fill in, and
   links that go nowhere. It only points things out: the writer decides. No file or network access here, and links to
   other sites aren't followed. */
import { CITE, readCite } from './cite.js';
import { wrongFields } from './fields.js';
import { FIGURE, readFigure } from './figure.js';
import { prose, readNotes, usesIn } from './footnotes.js';
import { outsideCode } from './markdown.js';
import { readPassages, textFor } from './passages.js';
import { REF, tableProblems } from './tables.js';

const LEFT = /\b(?:TODO|TKTK|TK|FIXME|XXX)\b|\blorem ipsum\b|\[citation needed\]/iu, SHOUTED = /^(?:tk|todo|xxx)$/i;
const decode = s => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[n]));
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m && decode(m[1]); };
const bare = html => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const called = src => { let s = src; try { s = decodeURI(src); } catch { /* as written */ } return s.replace(/^.*\//, '').replace(/(-\d+x\d+-[0-9a-f]{16})?\.[^.]*$/, '').replace(/[-_]+/g, ' ') || src; };

/** Words somebody meant to come back to, or null. "todo" and "tk" count only in capitals: they're words elsewhere. */
function leftToDo(text) {
  for (const m of text.matchAll(new RegExp(LEFT, 'giu'))) if (!SHOUTED.test(m[0]) || m[0] === m[0].toUpperCase()) return m[0];
  return null;
}

/**
 * @param {{ collection: object, entry: object, render?: (markdown: string) => string, place?: (href: string) => string | null,
 *   named?: (collection: string, slug: string) => { label: string, onSite: boolean, some?: boolean }, works?: { id: string }[] | null }} o
 *   `render`: the site's Markdown. Without it, only the text itself is checked. `place`: what's wrong with an address in a
 *   link, as "missing", "part", "restricted", or "cms"; or null. `named`: an entry a relation points at; `some`: it's there, but not for everyone.
 *   `works`: what the site can cite, if it has a list.
 * @returns {string[]}  Each in words, for the writer. Empty when there's nothing to say.
 */
export function findUnfinished({ collection, entry, render = null, place = () => null, named = null, works = null }) {
  const out = new Set(), say = m => out.add(m), { values, body } = entry;
  if (collection.kind !== 'data' && !body.trim()) say('There\'s no text yet.');
  wrongFields({ collection, entry }).forEach(say);
  // The text, and any field with Markdown in it, such as a bio.
  for (const text of [...(collection.kind !== 'data' ? [body] : []), ...longTexts(collection, values)]) read(text);
  function read(body) {
    // One shown as code is only an example.
    const figures = []; outsideCode(body, FIGURE, (_, inside) => { figures.push(readFigure(inside)); return ''; });
    // An alt that's there but empty says the picture is only for show.
    for (const f of figures) if (f.alt === undefined) say(`The picture "${called(f.src)}" has no description, for people who can't see it.`);
    if (works?.length) for (const m of body.matchAll(CITE)) if (!/^(?:endnote|evidence|credit|list|nocite|tags)\b/.test(m[1])) for (const c of readCite(m[1])) if (!works.some(w => w.id === c.id)) say(`The source "${c.cue || c.id}" isn't in the site's list of works.`);
    // It's shown here all the same, but cite.inator 0.6 and later takes one written like this for a mistake.
    for (const m of prose(body).matchAll(CITE)) if (!/^(?:endnote|evidence|credit|list|nocite|tags)\b/.test(m[1])) for (const c of readCite(m[1])) if (c.old) say(`The source "${c.cue || c.id}" is cited with "note:", which is now "cue:". Open that citation in the editor and save it, or change the word.`);
    // Each part for some readers has its own notes, and so does the text around them.
    const { parts, problem } = readPassages(body), others = parts.filter(p => p.groups), inside = new Set(others.flatMap(p => [...readNotes(p.text).notes.keys()]));
    for (const text of problem ? [body] : [textFor(body, () => false), ...others.map(p => p.text)]) {
      const { body: said, notes, used } = readNotes(text), around = !problem && !others.some(p => p.text === text), names = new Map();
      for (const n of [...usesIn(said), ...[...used.values()].flatMap(usesIn)]) if (!notes.has(n)) say(around && inside.has(n) ? `The footnote [^${n}] has its note in a part that's only for some readers. Put a note outside it too, or others see only [^${n}].` : `The footnote [^${n}] has no note. Add one on a line of its own: [^${n}]: …`);
      for (const [n, note] of notes) {
        if (!used.has(n)) say(`The note [^${n}] isn't used in the text, so readers won't see it.`);
        if (/\{figure\b/.test(note)) say(`The note [^${n}] has a picture in it, which won't be shown. Put the picture in the text.`);
        const id = n.replace(/[^\w-]/g, '-'); if (names.has(id)) say(`The notes [^${names.get(id)}] and [^${n}] would be mixed up. Name them with numbers, or letters from a to z.`); names.set(id, n);
      }
      for (const [, n] of prose(said).matchAll(/\[\^([^\][\n]{1,60})\]:/g)) say(`The note [^${n}] isn't read as one, so it's shown in the text. Start a line with it, and give it a name with no spaces.`);
      for (const [, n] of prose(text).matchAll(/^ {0,3}\[\^([^\]\s[]+)\]:.*\n(?! {4}|\t|[ \t]*(?:\n|$)| {0,3}(?:\[\^|[{`~]))/gm)) say(`The note [^${n}] goes on to another line, which is shown in the text instead. Start that line with four spaces.`);
    }
    for (const f of figures) if (/\[\^/.test(f.caption ?? '')) say(`The picture "${called(f.src)}" has a footnote in its caption, which won't work there. Put it in the text.`);
    // A mention has to work for each reader: what it points at may be in a part they don't get.
    for (const text of problem ? [body] : [textFor(body, () => false), textFor(body, () => true)]) tableProblems(text).forEach(say);
    const sample = /^What (?:everyone else reads|.{1,80} read) here\.$/m.exec(body); if (sample) say(`"${sample[0]}" is still in the text, from when that part was added.`);
    if (render) {
      const html = String(render(outsideCode(body, FIGURE, (_, inside) => `\n\n${readFigure(inside).caption ?? ''}\n\n`).replace(CITE, '').replace(REF, ''))).replace(/<(code|pre)\b[\s\S]*?<\/\1>/g, ' ');
      for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) if (!attr(tag, 'alt')?.trim()) say(`The picture "${called(attr(tag, 'src') ?? '')}" has no description, for people who can't see it.`);
      const left = leftToDo(bare(html)); if (left) say(`"${left}" is still in the text.`);
      const heads = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map(m => ({ level: Number(m[1]), text: bare(m[2]) }));
      if (heads.some(h => h.level === 1)) say(`The heading "${heads.find(h => h.level === 1).text}" is as big as the page's title. Start headings with ##.`);
      heads.reduce((was, h) => { if (h.level > was + 1 && was > 0) say(`The heading "${h.text}" skips a level. Use ${'#'.repeat(was + 1)} there.`); return h.level; }, 1);
      // A site's Markdown may show a link it won't accept as plain words, which nobody would notice.
      const plainly = s => { try { return decodeURI(s); } catch { return s; } }, went = [...html.matchAll(/<a\b[^>]*>/g)].map(([t]) => plainly(attr(t, 'href') ?? ''));
      for (const [, words, to] of body.replace(/(```|~~~)[\s\S]*?\1|`[^`\n]*`/g, ' ').matchAll(/(?<![\\!])\[([^[\]\n]+)\]\(\s*<?([^)\s>]*)[^)\n]*\)/g)) {
        if (!to) say(`The link "${words}" doesn't go anywhere yet.`);
        else if (!went.some(h => h.startsWith(plainly(to)))) say(`The link "${words}" is left out of the page, as "${to}" isn't a full address. Start it with https:// or /.`);
      }
      for (const [, tag, inner] of html.matchAll(/(<a\b[^>]*>)([\s\S]*?)<\/a>/g)) {
        const href = attr(tag, 'href') ?? '', words = bare(inner) || called(href);
        if (/^#fn(ref\d*)?:/.test(href)) continue;   // a footnote's own
        if (!href || href === '#') { say(`The link "${words}" doesn't go anywhere yet.`); continue; }
        const why = { missing: `goes to ${href}, which isn't on the site.`, part: `goes to a part of a page that isn't there: ${href}`, restricted: `goes to ${href}, which not everyone who reads this can open.`, cms: `goes to ${href}, which only people who work on the site can open.` }[place(href)];
        if (why) say(`The link "${words}" ${why}`);
      }
    }
  }
  if (named) for (const f of collection.fields) if (f.widget === 'relation' && (f.value_field ?? '{{slug}}') === '{{slug}}') for (const slug of [].concat(values[f.name] ?? []).map(String).filter(Boolean)) {
    const n = named(f.collection, slug); if (n && !n.onSite) say(n.some ? `${f.label}: "${n.label}" isn't for everyone, so not every reader will see it.` : `${f.label}: "${n.label}" isn't on the site, so readers won't see it.`);
  }
  return [...out];
}

/** What an entry's fields say in Markdown: the `markdown` widget, on fields other than the text itself. */
export const longTexts = (collection, values) => collection.fields.filter(f => f.widget === 'markdown' && f.name !== 'body').map(f => values[f.name]).filter(v => typeof v === 'string' && v.trim());

/**
 * Judges the addresses in one entry's links, from the built site. It knows only the site's own pages, so a file it can't
 * vouch for, and other sites, get no answer.
 * @param {{ files: Map<string, string>, groups: object, origin: string, address: string, mayRead: (path: string) => boolean }} o
 *   `address`: the entry's own. Whoever can read it has been through its gates. `mayRead`: whether the person asking may read a path; if not, they
 *   aren't told whether there's anything there.
 */
export const placesIn = ({ files, groups, origin, address, mayRead }) => href => {
  let to; try { to = new URL(href, origin + address); } catch { return 'missing'; }
  if (to.origin !== new URL(origin).origin) return null;
  let path = to.pathname, part = to.hash.slice(1); try { path = decodeURI(path); part = decodeURIComponent(part); } catch { /* as written */ }
  if (/^\/cms(\/|$)/.test(path)) return 'cms';
  if (/^\/(account|you)(\/|$)/.test(path)) return null;
  const gates = groups.gatesFor(path);
  if (gates.length) {
    const through = groups.expand(groups.gatesFor(address).map(g => g.id));
    if (!gates.every(g => through.includes(g.id) || g.gate === path)) return 'restricted';
    if (!mayRead(path)) return null;
  }
  const page = files.get(path) ?? files.get(path.replace(/\/?$/, '/index.html'));
  if (page === undefined) return /\.[a-z0-9]+$/i.test(path) ? null : 'missing';
  return part && part !== 'top' && !part.startsWith(':~:') && !page.includes(` id="${part.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`) ? 'part' : null;
};

/** What's found, by kind, for choosing entries from a list: [label, which of findUnfinished()'s sentences]. */
export const PROBLEMS = {
  any: ['Anything', /./], note: ['Footnotes', /^The (?:foot)?note \[\^/], picture: ['Pictures with no description', /^The picture /], link: ['Links that go nowhere, or shouldn\'t', /^The link /],
  field: ['Fields left empty, or that can\'t be used', / is empty, and has to be filled in\.$|which isn't one of its choices: |can't be read as a date/],
  left: ['Words left to fill in, or no text', / is still in the text\.$|^There's no text yet\.$/], heading: ['Headings', /^The heading /], related: ['Sources and related entries', /^The source |isn't on the site, so readers won't see it\.$|isn't for everyone, so not every reader will see it\.$/]
};
