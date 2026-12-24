/* cms.inator's site kit: a whole public site, made from its entries. Give it what the site says and it gives back every
   page as text, so the same code runs in a build, in the simulator, and in tests. No file or network access.

   What's left out is left out here, before anything is written: entries taken off the site, ones dated to come, and
   restricted ones, which are written only behind their group's gate and never named outside it. */
import { html, trusted } from '../html.js';
import { addressOf, versionsOf } from '../content/access.js';
import { textFor } from '../content/passages.js';
import { visibilityOf } from '../content/entries.js';
import { cover } from './cover.js';
import { describer } from './described.js';
import { BUILT_IN, SERIES, menuItem } from '../content/menu.js';
import { CITE, createCite, citeThis } from '../content/cite.js';
import { FIGURE, readFigure } from '../content/figure.js';
import { withBreaks } from '../content/breaks.js';
import { REF, idOf, namesIn, tableWords, withTables } from '../content/tables.js';
import { readNotes, withNotes, wordsOf } from '../content/footnotes.js';
import { oldAddress } from '../content/old-address.js';
import { longTexts } from '../content/check.js';
import { tangled } from '../content/tangled.js';
import { pictureLinks, sizeIn } from '../content/pictures.js';
import { byWords, longDate, shortDate } from '../content/words.js';

const day = v => { const t = Date.parse(String(v ?? '')); return Number.isNaN(t) ? null : t; };
const said = longDate;
const plain = md => md.replace(FIGURE, '').replace(/^[ \t]*(?:([-*_])[ \t]*)(?:\1[ \t]*){2,}$/gm, '').replace(/\s*\{[a-z][^}]*\}/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[ \t]*(?:(?:#{1,6}|[-*+]|\d+[.)])[ \t]+|>[ \t]?)+/gm, ' ').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
/** Markdown as plain words; with `most`, up to about that many characters, ending at a whole word. */
const brief = (md, most = Infinity) => { const t = plain(tableWords(wordsOf(md)).replace(CITE, '').replace(REF, (all, l) => namesIn([md]).get(l) ?? all)); return t.length <= most ? t : t.slice(0, most).replace(/\s+\S*$/, '') + '…'; };
const MARKERS = new RegExp(`${CITE.source}|${REF.source}`, 'g');
const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const slugOf = s => s.replace(/<[^>]*>|&[^;]+;/g, '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** Is this entry in the trash? It's still in its place, marked with the day, and never on the site. */
export const inTrash = entry => entry.values.trashed != null || entry.unreadable.includes('trashed');

/** Is this entry on the site at this time? 'published', 'scheduled', or 'off'. */
export function standing(entry, now) {
  // Held back in any way of writing it: `draft: yes`, `Draft: true`. Only `draft: false`, or no draft at all, lets it out.
  const dates = entry.dates ?? 'published', says = k => ![dates, 'draft', 'trashed'].includes(k) && ['draft', dates.toLowerCase(), 'trashed'].includes(k.toLowerCase());
  if (inTrash(entry) || (entry.values.draft != null && String(entry.values.draft) !== 'false') || entry.unreadable.some(k => ['draft', dates].includes(k) || says(k)) || Object.keys(entry.values).some(says)) return 'off';
  const v = entry.values[dates], at = day(v);
  if (v != null && v !== '' && at === null) return 'off';   // a date we can't read might be one to come
  return at !== null && at > now ? 'scheduled' : 'published';
}

/** A map whose values are made when they're first asked for. */
class Lazy extends Map {
  get(key) { const v = super.get(key); if (typeof v !== 'function') return v; const made = v(); this.set(key, made); return made; }
}

/**
 * @param {{ site: object, groups: object, entries: { collection, slug, entry }[], render: (markdown: string) => string, now: number, origin: string, works?: object[], cite?: Function, pictures?: string[] }} o
 *   `render` must escape raw HTML in the Markdown.
 *   `works`: what the site can cite. `cite`: how it shows a citation, if not as createCite does (content/cite.js).
 *   `pictures`: the files in the site's picture folder, to notice one that's missing.
 *   `preview`: { collection, slug, back, pictureAt, versions } to see one entry as if it were on the site today. Its page then says
 *   it's a preview, and links to `back`; pictureAt(address) says where to get a picture the site doesn't have yet.
 *   `lazy`: make each page only when it's asked for, for someone who wants one of them. `copies` and `problems` are then incomplete.
 * @returns {{ files: Map<string, string>, copies: Map<string, string>, problems: string[], alone: (address: string) => object | null }}  `files`: by address, such as
 *   "/articles/x/index.html". `copies`: pictures to copy, by address, from their files. Only ones a page uses are
 *   there, and one a restricted page uses is behind the same gate as the page. `unnamed`: people left out of `entries` because
 *   their page is restricted, so that no byline names them.
 */
export function buildSite({ site, groups, entries, render, now, origin, works = [], cite = null, pictures = null, preview = null, lazy = false, unnamed = [] }) {
  const files = lazy ? new Lazy() : new Map(), copies = new Map(), problems = [], { media } = site, citing = cite ?? createCite(works);
  /** Where a page can show a picture of the site's own. */
  function shown(written, gate) {
    let src = written; try { src = decodeURI(written); } catch { /* not an address */ }   // Markdown writes é as %C3%A9; the file has é
    if (!media || [written, src].every(s => s.replace(pictureLinks(media.address), '') !== '')) return written;
    const early = preview?.pictureAt(src); if (early) return early;
    const from = media.folder + src.slice(media.address.length), to = gate ? gate.gate + src.slice(1) : src;
    if (pictures && !pictures.includes(from)) problems.push(`${from} is used, but isn't there.`);
    copies.set(to, from);
    return encodeURI(to);
  }
  // A page is made when it's put here, or, if `lazy`, when it's first asked for.
  // Two that differ only by capitals are one file on a Mac or on Windows, and there the last would replace the first unseen.
  const spelt = new Map(), put = (path, make) => { const as = path.toLowerCase(), other = spelt.get(as); if (other) problems.push(other === path ? `Two pages want the address ${path}.` : `Two pages want addresses that differ only by capitals: ${other} and ${path}.`); else { spelt.set(as, path); const page = () => String(make()); files.set(path, lazy ? page : page()); } };
  const settings = entries.find(e => e.collection.name === 'settings' && e.slug === 'site')?.entry.values ?? {}, name = settings.title ?? site.repository.repo;

  const on = [];
  for (const e of entries) {
    const wanted = preview?.collection === e.collection.name && preview.slug === e.slug;
    if (!e.collection.address || (standing(e.entry, now) !== 'published' && !wanted)) continue;
    const { versions, problem } = versionsOf(groups, e.collection, e.slug, e.entry), v = visibilityOf(e.entry), x = e.entry.values;
    // A bio with Markdown in it (the `markdown` widget) is the text of its person's page.
    const long = longTexts(e.collection, x), bio = !e.entry.body && long.includes(x.bio) ? x.bio.replace(/[\uE000-\uE002]/g, '') : null, knot = [e.entry.body, ...long].map(t => tangled(t ?? '')).find(Boolean);
    const wrong = problem ?? (knot ? `its text ${knot}` : null);
    if (wrong) { problems.push(`${e.collection.name}/${e.slug}: ${wrong}.`); continue; }
    // What goes in lists comes from the version with the least in it, since a list may have more readers than the page.
    const words = sees => { const names = namesIn([textFor(e.entry.body, sees)]); return plain(tableWords(wordsOf(textFor(e.entry.body, sees, (_, t) => wordsOf(t)))).trim().replace(CITE, m => citing(m).text).replace(REF, (all, l) => names.get(l) ?? all)); }, least = versions.length ? words(versions[0].sees) : '';
    for (const { address, gate, sees } of versions) {
    const fuller = address === versions[0].address ? null : versions[0].address;
    // Each part for some readers only is set off by a pair of marks, for prose() to turn into a box. None of the text can have them.
    const body = textFor(e.entry.body.replace(/[\uE000-\uE002]/g, ''), sees, (list, t) => `\n\uE000${list.join(' ')}\uE002\n\n${t}\n\n\uE001\n`).trim() || (bio ?? ''), text = bio === null ? words(sees) : brief(bio);
    // The entry's own fields first, so none of them can stand in for what's decided here (an entry with `listed: true`).
    // A whole address may be from another site, where anyone could see it, so it's only for what anyone can open: beside a private area it would tell of a page in it.
    const olds = [].concat(e.entry.unreadable.includes('formerly') ? [] : x.formerly ?? []).map(String), whole = gate ? [] : olds.map(s => oldAddress(s, { groups, media })).filter(Boolean).slice(0, 50);
    const was = olds.filter(s => site.pathOf(e.collection, s)).map(s => address.replace(e.collection.address.replaceAll('{slug}', e.slug).slice(1), e.collection.address.replaceAll('{slug}', s).slice(1))).concat(whole.map(o => o.address));
    on.push({ ...x, was, kind: e.collection.name, slug: e.slug, address, fuller, listed: v.kind === 'public' && !fuller, gate, title: String(x.title ?? x.name ?? e.slug), at: day(x.published), body, text,
      excerpt: x.excerpt ?? x.summary ?? (bio === null ? x.bio : brief(bio, 240)) ?? least.slice(0, 180), minutes: Math.max(1, Math.round(text.split(' ').length / 220)), authors: [].concat(x.authors ?? []).map(String), tags: [].concat(x.tags ?? []).map(String), order: x.order ?? 999 });
    }
  }
  const all = (kind, listed = true) => on.filter(e => e.kind === kind && (!listed || e.listed));
  const newest = (a, b) => (b.at ?? 0) - (a.at ?? 0) || byWords(a.title, b.title), ordered = (a, b) => a.order - b.order || byWords(a.title, b.title);
  const articles = all('articles').sort(newest), people = all('people').sort((a, b) => byWords(a.title, b.title));
  const tags = all('tags').map(t => ({ ...t, articles: articles.filter(a => a.tags.includes(t.slug)) })).sort(ordered), pages = all('pages').sort(ordered);
  // A series is an ordered list of articles. A part someone may not read isn't named or counted, except behind the gate it's behind itself.
  const partsOf = (s, gate) => [...new Set([].concat(s.parts ?? []).map(String))].map(slug => articles.find(a => a.slug === slug) ?? (gate && on.find(e => e.kind === 'articles' && e.slug === slug && !e.fuller && e.gate?.id === gate.id))).filter(Boolean);
  const series = all('series').sort(ordered), everything = [...articles, ...tags, ...series, ...people, ...pages], written = everything.filter(e => e.kind !== 'people' || e.body);
  const seriesWith = a => on.filter(s => s.kind === 'series' && (s.listed || (a.gate && !s.fuller && s.gate?.id === a.gate.id))).sort(ordered).map(s => ({ s, parts: partsOf(s, a.gate) })).filter(({ parts }) => parts.some(p => p.slug === a.slug));
  const personOf = id => people.find(p => p.slug === id), tagOf = id => tags.find(t => t.slug === id), menu = [];
  // The menu from the settings; without one, the lists and any page that asks to be in it. It names only what everyone may see.
  const places = new Map([...BUILT_IN, ...(series.length ? [SERIES] : []), ['/', 'Front page'], ...groups.list.filter(g => g.gate).map(g => [g.gate, g.label]), ...everything.map(e => [e.address, e.title.replace(` ${name}`, '')])]);
  const moved = new Map(everything.flatMap(e => e.was.map(a => [a, e.address])));
  if (written.some(e => e.body.match(CITE))) places.set('/sources/', 'Sources');
  for (const text of Array.isArray(settings.menu) ? settings.menu : [...BUILT_IN.slice(0, 3).map(([to]) => to), ...pages.filter(p => p.menu === true).map(p => p.address)]) {
    const item = menuItem(text), here = item?.to.startsWith('/');
    if (item && !places.has(item.to)) item.to = moved.get(item.to) ?? item.to;
    if (!item || (here && !places.has(item.to))) problems.push(`The menu's "${text}" isn't a page everyone can see, so it's left out.`);
    else menu.push([item.to, item.label ?? places.get(item.to)]);
  }

  // Every text, rendered once; and what the ones everyone can find cite, with where.
  const texts = lazy ? new Lazy() : new Map(), cited = new Map();
  for (const e of on.filter(e => ['articles', 'pages', 'tags', 'series', 'people'].includes(e.kind))) { const text = () => prose(e.body, e.gate); texts.set(e.address, lazy ? text : text()); }
  for (const e of written.filter(e => e.body.match(CITE))) for (const w of texts.get(e.address).works) { if (!cited.has(w.id)) cited.set(w.id, { ...w, by: [] }); cited.get(w.id).by.push(e); }
  const inOrder = list => [...list].sort((a, b) => byWords(a.sort, b.sort)), sources = ({ works }) => works.length > 0 && html`<section class="sources" aria-labelledby="its-sources"><h2 id="its-sources">Sources</h2><ul>${inOrder(works).map(w => html`<li id="${w.anchor}"><span class="ref">${trusted(w.html)}</span></li>`)}</ul>${cited.size > 0 && html`<p><a href="/sources/">Everything we cite</a></p>`}</section>`;

  const about = describer({ origin, name, tagline: settings.tagline });
  // `says`: what it tells search engines, on a page they may list.
  const layout = ({ title, description, address, active, body, wide = false, index = true, image = null, entry = null, says = null }) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title ? `${title} · ${name}` : `${name}: ${settings.tagline ?? ''}`}</title>
${description && html`<meta name="description" content="${description}">`}${(!index || preview) && html`<meta name="robots" content="noindex">`}
<meta property="og:site_name" content="${name}"><meta property="og:title" content="${title ?? name}">${description && html`<meta property="og:description" content="${description}">`}<meta property="og:type" content="${entry?.kind === 'articles' ? 'article' : 'website'}">${image && html`<meta property="og:image" content="${new URL(image, origin)}">${!/\.svg$/.test(image) && html`<meta name="twitter:card" content="summary_large_image">`}`}${index && !preview && html`<meta property="og:url" content="${origin + address}">${entry?.kind === 'articles' && entry.at !== null && html`<meta property="article:published_time" content="${new Date(entry.at).toISOString().slice(0, 10)}">`}${says?.()}`}
<link rel="canonical" href="${origin + address}"><link rel="alternate" type="application/atom+xml" title="${name}" href="/feed.xml"><link rel="stylesheet" href="/theme/theme.css"><script src="/theme/look.js"></script>${!preview && html`<script type="module" src="/theme/site.js"></script>`}</head>
<body${!preview && index && html` data-keep`}${!preview && entry && html` data-edit="${entry.kind}/${entry.slug}"`}${!preview && entry?.kind === 'articles' && entry.listed && html` data-save="${entry.title}"`}><a class="skip" href="#main">Skip to the text</a>
${preview && html`<p class="preview" role="note"><strong>Preview.</strong> Only people working on this can see it. ${preview.versions?.length > 1 && html`<span>As read by ${preview.versions.map((v, i) => html`${i > 0 && ', '}<a href="${v.href}"${v.now && html` aria-current="true"`}>${v.label}</a>`)}.</span> `}<a href="${preview.back}">Back to the editor</a></p>
`}<header class="top"><a class="name" href="/">${name}</a><nav aria-label="Main">${menu.map(([to, label]) => html`<a href="${to}"${active === to && html` aria-current="page"`}>${label}</a>`)}</nav>
${!preview && html`<div class="tools"><a href="/search/">Search</a><a id="account" href="/account/sign-in">Sign in</a></div>`}</header>
<main id="main"${wide && html` class="wide"`}>${body}</main>
<footer><p><strong>${name}</strong> ${settings.tagline}</p><p>${settings.footer}</p><p>${pages.map(p => html`<a href="${p.address}">${p.title}</a> `)}${cited.size > 0 && html`<a href="/sources/">Sources</a> `}<a href="/feed.xml">Feed</a> <a href="/you/appearance/">Appearance</a></p></footer></body></html>`;

  // Someone whose page isn't for everyone isn't named where everyone can see.
  const quiet = new Set([...unnamed, ...entries.filter(e => e.collection.name === 'people' && visibilityOf(e.entry).kind !== 'public').map(e => e.slug)]), credits = a => a.authors.filter(id => personOf(id) || !quiet.has(id));
  const picture = a => (typeof a.image === 'string' && /^(\/(?!\/)|https:\/\/)/.test(a.image) ? shown(a.image, a.gate) : `${a.address}cover.svg`);
  const chips = (a, max = 9) => { const mine = a.tags.map(tagOf).filter(Boolean).slice(0, max); return mine.length > 0 && html`<ul class="chips" aria-label="Tags">${mine.map(t => html`<li><a href="${t.address}">${t.title}</a></li>`)}</ul>`; };
  const byline = a => html`<p class="by">${credits(a).length > 0 && html`By ${credits(a).map((id, i, all) => { const p = personOf(id); return html`${i > 0 && (i === all.length - 1 ? ' and ' : ', ')}${p ? html`<a href="${p.address}">${p.title}</a>` : id}`; })} · `}${a.at !== null && html`<time datetime="${new Date(a.at).toISOString().slice(0, 10)}">${said(a.at)}</time> · `}${a.minutes} min</p>`;
  const card = (a, level = 'h3') => html`<li class="card"><a class="pic" href="${a.address}" tabindex="-1" aria-hidden="true"><img src="${picture(a)}" alt="" loading="lazy"></a>${chips(a, 2)}<${trusted(level)}><a href="${a.address}">${a.title}</a></${trusted(level)}><p>${a.excerpt}</p>${byline(a)}</li>`;
  const cards = (list, level) => html`<ul class="cards">${list.map(a => card(a, level))}</ul>`;

  /** One citation, or one mention of a table or picture, as { html, text, works }. A mention of nothing stays as written. */
  function pointing(m, names) { const label = /^\{ref (.*)\}$/.exec(m)?.[1]; if (!label) return citing(m); const text = names.get(label); return { html: String(text ? html`<a class="ref-to" href="#${idOf(label)}">${text}</a>` : html`${m}`), text: text ?? m, works: [] }; }
  /** Markdown to HTML, with its citations and mentions. `cites` gathers the works, by id. In code a marker stays as written, and in an attribute it's only words. */
  function withCites(md, cites, names) {
    const found = [], mark = 'cite' + [...Array(99).keys()].find(n => !md.includes(`cite${n}x`)) + 'x', token = new RegExp(`${mark}(\\d+)x`, 'g');
    const out = String(render(md.replace(MARKERS, m => `${mark}${found.push(m) - 1}x`)));
    const as = (s, how) => s.replace(token, (_, n) => how(found[n]));
    return as(out.replace(/<code\b[\s\S]*?<\/code>|<[^>]*>/g, m => as(m, x => String(html`${m.startsWith('<code') ? x : pointing(x, names).text}`))), x => { const c = pointing(x, names); for (const w of c.works) cites.set(w.id, w); return c.html; });
  }

  /** One line of Markdown, such as a caption. */
  function line(md, cites, names) { return trusted(withCites(md, cites, names).trim().replace(/^<p>([\s\S]*)<\/p>$/, '$1')); }

  /** Rendered text, with an id on each second-level heading, and the list of them. */
  function figure(f, gate, cites, names) {
    const src = shown(f.src, gate), size = sizeIn(f.src), web = /^https?:\/\//.test(f.source ?? ''), about = [f.credit, f.licence].filter(Boolean).join(', ');
    if (!/^(\/(?!\/)|https:\/\/)/.test(src)) return '';
    const caption = f.caption && line(f.caption, cites, names), name = f.label && names.get(f.label);
    return String(html`<figure class="${['figure', f.align && `align-${f.align}`, f.width && `width-${f.width}`, f.wrap && 'wrap'].filter(Boolean).join(' ')}"${f.label && html` id="${f.label.replace(':', '-')}"`}><img src="${src}" alt="${f.alt ?? ''}"${size && html` width="${size.width}" height="${size.height}"`} loading="lazy">${(caption || about || f.source || name) && html`<figcaption>${name && html`<strong>${name}.</strong> `}${caption} ${(about || f.source) && html`<small>${about}${f.source && html`${about && '. '}${web ? html`<a href="${f.source}">Source</a>` : f.source}`}</small>`}</figcaption>`}</figure>`);
  }

  function prose(text, gate = null) {
    const heads = [], used = new Set(['its-sources']), cites = new Map(), count = { tables: 0, seen: new Set() }, names = namesIn(text.split(/\uE000[^\uE002]*\uE002|\uE001/));
    // Each part for some readers is rendered by itself, so nothing around it, such as a list or a code block left open, can swallow where it ends.
    // Its footnotes too: each part has only its own notes, under names no other part has. The text around them shares its notes.
    const parts = text.split(/(\uE000[^\uE001]*\uE001)/).filter(part => part.trim()), { notes } = readNotes(text.replace(/\uE000[^\uE001]*\uE001/g, '\n'));
    const noted = (md, i, from = notes) => (parts.length < 2 ? one(md) : one(withNotes(md, from)).replace(/( id="| href="#)(fn(?:ref\d*)?:)/g, `$1$2${i + 1}-`));
    const out = parts.map((part, i) => {
      const own = /^\uE000([^\uE002]*)\uE002([\s\S]*)\uE001$/.exec(part); if (!own) return noted(part, i);
      return String(html`<div class="only"><p class="badge">Only for ${own[1].split(' ').map(g => groups.get(g).label).join(' and ')}</p>${trusted(noted(own[2].trim(), i, readNotes(own[2]).notes))}</div>`);
    }).join('\n');
    return { body: trusted(out), heads, works: [...cites.values()] };
    function one(md) {
      const figures = [], mark = 'figure' + [...Array(9).keys()].find(n => !md.includes(`figure${n}x`)) + 'x';
      const put = piece => `\n\n${mark}${figures.push(piece) - 1}\n\n`, frame = {
        open: t => put(String(html`<figure class="${['table', t.style && `style-${t.style}`].filter(Boolean).join(' ')}"${t.id && html` id="${t.id}"`}>${(t.name || t.title) && html`<figcaption>${t.name && html`<strong>${t.name}.</strong> `}${t.title && line(t.title, cites, names)}</figcaption>`}`)),
        close: t => put(String(html`${t.caption && html`<p class="under">${line(t.caption, cites, names)}</p>`}</figure>`)) };
      return withCites(withBreaks(withTables(md, count, frame), put).replace(FIGURE, (_, inside) => `\n\n${mark}${figures.push(figure(readFigure(inside), gate, cites, names)) - 1}\n\n`), cites, names).replace(new RegExp(`<p>${mark}(\\d+)</p>`, 'g'), (_, n) => figures[n])
        .replace(/(<img\b[^>]*?\bsrc=")([^"]+)"/g, (all, before, src) => `${before}${shown(src, gate)}"`).replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner) => { let id = slugOf(inner) || 'part'; while (used.has(id)) id += '-2'; used.add(id); heads.push({ id, inner }); return `<h2 id="${id}">${inner}</h2>`; });
    }
  }

  /** How to cite this article, for one everyone can find. */
  const howToCite = a => { const c = citeThis({ title: a.title, authors: credits(a).map(id => personOf(id)?.title ?? id), site: name, at: a.at, address: origin + a.address, slug: a.slug }); return html`<details class="cite-this"><summary>Cite this article</summary><p class="ref">${c.text}</p><pre tabindex="0" aria-label="BibTeX">${c.bibtex}</pre></details>`; };

  function article(a) {
    if (picture(a) === `${a.address}cover.svg`) put(`${a.address}cover.svg`, () => cover(a.slug, a.tags.includes('maps') ? 'map' : a.tags.includes('night') || a.tags.includes('lighthouses') ? 'night' : undefined));
    put(`${a.address}index.html`, () => articlePage(a));
  }
  function articlePage(a) {
    const mine = texts.get(a.address), { body, heads } = mine, near = a.fuller && !a.fuller.startsWith(a.gate.gate) && articles.some(b => b.address === a.fuller) ? articles.filter(b => b.address !== a.fuller) : a.gate ? on.filter(b => b.kind === 'articles' && b.gate?.id === a.gate.id && b !== a) : articles.filter(b => b !== a);
    const related = near.map(b => [b.tags.filter(t => a.tags.includes(t)).length, b]).filter(([n]) => n).sort((x, y) => y[0] - x[0] || newest(x[1], y[1])).slice(0, 3).map(([, b]) => b), i = articles.indexOf(a), within = seriesWith(a);
    const turn = (before, after, label, [was, next]) => html`<nav class="turn" aria-label="${label}">${[[before, 'prev', was], [after, 'next', next]].map(([b, rel, words]) => (b ? html`<a rel="${rel}" href="${b.address}"><span>${words}</span>${b.title}</a>` : html`<span></span>`))}</nav>`;
    return layout({ title: a.title, description: a.excerpt, address: a.address, active: '/articles/', index: a.listed, image: a.listed ? picture(a) : null, entry: a, wide: true, says: () => about.article({ ...a, image: picture(a), authors: credits(a).map(id => ({ name: personOf(id)?.title ?? id, address: personOf(id)?.address })), tags: a.tags.map(tagOf).filter(Boolean).map(t => t.title),
      series: within.map(({ s, parts }) => ({ title: s.title, address: s.address, part: parts.findIndex(p => p.slug === a.slug) + 1 })) }), body: html`<article>
<header class="head">${a.gate && html`<p class="badge">${a.fuller ? 'With more for' : 'Only for'} ${a.gate.label}</p>`}${chips(a)}<h1>${a.title}</h1>${a.subtitle && html`<p class="sub">${a.subtitle}</p>`}${byline(a)}${within.map(({ s, parts }) => html`<p class="by">Part ${parts.findIndex(p => p.slug === a.slug) + 1} of ${parts.length} in the series <a href="${s.address}">${s.title}</a></p>`)}</header>
<img class="cover" src="${picture(a)}" alt="">
<div class="cols">${heads.length > 2 ? html`<nav class="toc" aria-label="In this article"><p>In this article</p><ol>${heads.map(h => html`<li><a href="#${h.id}">${trusted(h.inner.replace(/<[^>]*>/g, ''))}</a></li>`)}</ol></nav>` : html`<div></div>`}<div class="prose">${body}${sources(mine)}${a.listed && howToCite(a)}</div></div></article>
<div class="after">${a.authors.map(personOf).filter(Boolean).map(p => html`<aside class="author"><p><a href="${p.address}"><strong>${p.title}</strong></a>, ${p.role}</p><p>${p.excerpt}</p></aside>`)}
${within.some(({ parts }) => parts.length > 1) ? within.filter(({ parts }) => parts.length > 1).map(({ s, parts }) => { const n = parts.findIndex(p => p.slug === a.slug); return turn(parts[n - 1], parts[n + 1], `The series ${s.title}`, [`${s.title}, part ${n}`, `${s.title}, part ${n + 2}`]); }) : i >= 0 && turn(articles[i + 1], articles[i - 1], 'More articles', ['Before this', 'After this'])}</div>
${related.length > 0 && html`<section class="related"><h2>You might like</h2>${cards(related)}</section>`}` });
  }

  on.filter(e => e.kind === 'articles').forEach(article);
  for (const p of on.filter(e => e.kind === 'pages')) put(`${p.address}index.html`, () => layout({ title: p.title, description: p.excerpt, address: p.address, active: p.address, index: p.listed, entry: p, body: html`<h1>${p.title}</h1><div class="prose">${texts.get(p.address).body}${sources(texts.get(p.address))}</div>` }));

  const seriesList = level => html`<ul class="taglist">${series.map(s => html`<li><${trusted(level)}><a href="${s.address}">${s.title}</a></${trusted(level)}><p>${s.excerpt}</p><p class="by">${many(partsOf(s).length, 'part')}</p></li>`)}</ul>`;
  const [lead, ...rest] = [...articles].sort((a, b) => (b.featured === true) - (a.featured === true) || newest(a, b)), recent = rest.sort(newest);
  put('/index.html', () => layout({ description: settings.description, address: '/', wide: true, says: about.front, image: lead ? picture(lead) : null, body: html`<h1 class="tagline">${settings.tagline ?? name}</h1>
${lead ? html`<section class="lead"><a href="${lead.address}" tabindex="-1" aria-hidden="true"><img src="${picture(lead)}" alt=""></a><div>${chips(lead, 3)}<h2><a href="${lead.address}">${lead.title}</a></h2>${lead.subtitle && html`<p class="sub">${lead.subtitle}</p>`}<p>${lead.excerpt}</p>${byline(lead)}</div></section>` : html`<p>Nothing is published yet.</p>`}
${recent.length > 0 && html`<section><h2>Latest</h2>${cards(recent)}</section>`}
${series.length > 0 && html`<section><h2>Series</h2>${seriesList('h3')}</section>`}
${tags.some(t => t.articles.length) && html`<section class="topics"><h2>Browse by tag</h2><ul class="tagcloud">${tags.filter(t => t.articles.length).map(t => html`<li><a href="${t.address}"><strong>${t.title}</strong> <span>${t.articles.length}</span></a></li>`)}</ul></section>`}` }));

  const years = Map.groupBy(articles, a => (a.at === null ? 'Undated' : new Date(a.at).getUTCFullYear()));
  put('/articles/index.html', () => layout({ title: 'Articles', description: `Everything published in ${name}.`, address: '/articles/', active: '/articles/', body: html`<h1>Articles</h1><p class="sub">${many(articles.length, 'article')}, newest first.</p>
${[...years].map(([y, list]) => html`<h2>${y}</h2><ul class="rows">${list.map(a => html`<li>${a.at !== null && html`<time datetime="${new Date(a.at).toISOString().slice(0, 10)}">${shortDate(a.at)}</time>`}<div><a href="${a.address}">${a.title}</a><p>${a.excerpt}</p></div></li>`)}</ul>`)}` }));

  put('/tags/index.html', () => layout({ title: 'Tags', description: `What ${name} writes about.`, address: '/tags/', active: '/tags/', wide: true, body: html`<h1>Tags</h1><p class="sub">What we write about, and how much.</p>
<ul class="taglist">${tags.map(t => html`<li><h2><a href="${t.address}">${t.title}</a></h2><p>${t.excerpt}</p><p class="by">${many(t.articles.length, 'article')}</p></li>`)}</ul>` }));
  const apart = kind => on.filter(e => e.kind === kind && !e.listed);   // restricted and unlisted ones have pages too, named nowhere else
  for (const t of [...tags, ...apart('tags').map(t => ({ ...t, articles: articles.filter(a => a.tags.includes(t.slug)) }))]) {
    const beside = tags.filter(x => x !== t).map(x => [x.articles.filter(a => t.articles.includes(a)).length, x]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 5), writers = people.filter(p => t.articles.some(a => a.authors.includes(p.slug)));
    put(`${t.address}index.html`, () => layout({ title: t.title, description: t.excerpt, address: t.address, active: '/tags/', index: t.listed, wide: true, entry: t, body: html`<div class="about"><p class="badge">Tag</p><h1>${t.title}</h1><p class="sub">${t.summary}</p><div class="prose">${texts.get(t.address).body}${sources(texts.get(t.address))}</div>
${beside.length > 0 && html`<p class="by">Often with ${beside.map(([, x], i) => html`${i > 0 && ', '}<a href="${x.address}">${x.title}</a>`)}.</p>`}${writers.length > 0 && html`<p class="by">Written by ${writers.map((p, i) => html`${i > 0 && ', '}<a href="${p.address}">${p.title}</a>`)}. <a href="${t.address}feed.xml">Feed</a></p>`}</div>
<section><h2>${many(t.articles.length, 'article')}</h2>${t.articles.length > 0 && cards(t.articles)}</section>` }));
    put(`${t.address}feed.xml`, () => feed(`${name}: ${t.title}`, t.address, t.articles));
  }

  for (const s of on.filter(e => e.kind === 'series')) {
    const parts = partsOf(s, s.gate);
    put(`${s.address}index.html`, () => layout({ title: s.title, description: s.excerpt, address: s.address, active: SERIES[0], index: s.listed, wide: true, entry: s, body: html`<div class="about"><p class="badge">Series${s.gate && ` for ${s.gate.label}`}</p><h1>${s.title}</h1><p class="sub">${s.summary}</p><div class="prose">${texts.get(s.address).body}${sources(texts.get(s.address))}</div></div>
<section><h2>${many(parts.length, 'part')}</h2>${parts.length > 0 && html`<ol class="parts">${parts.map(a => html`<li><a class="pic" href="${a.address}" tabindex="-1" aria-hidden="true"><img src="${picture(a)}" alt="" loading="lazy"></a><div><h3><a href="${a.address}">${a.title}</a></h3><p>${a.excerpt}</p>${byline(a)}</div></li>`)}</ol>`}</section>` }));
  }
  if (series.length) put('/series/index.html', () => layout({ title: 'Series', description: `Articles from ${name} to read in order.`, address: SERIES[0], active: SERIES[0], wide: true, body: html`<h1>Series</h1><p class="sub">Articles to read in order.</p>${seriesList('h2')}` }));

  put('/people/index.html', () => layout({ title: 'People', description: `Who writes ${name}.`, address: '/people/', active: '/people/', body: html`<h1>People</h1><ul class="rows">${people.map(p => html`<li><div><a href="${p.address}">${p.title}</a> <span class="by">${p.role}</span><p>${p.excerpt}</p></div></li>`)}</ul>` }));
  for (const p of [...people, ...apart('people')]) { const mine = articles.filter(a => a.authors.includes(p.slug)); put(`${p.address}index.html`, () => layout({ title: p.title, description: p.excerpt, address: p.address, active: '/people/', index: p.listed, wide: true, entry: p, says: () => about.person(p), body: html`<div class="about"><p class="badge">${p.role ?? 'Writer'}</p><h1>${p.title}</h1>${p.body ? html`<div class="prose">${texts.get(p.address).body}${sources(texts.get(p.address))}</div>` : html`<p class="sub">${p.excerpt}</p>`}</div><section><h2>${many(mine.length, 'article')}</h2>${mine.length > 0 && cards(mine)}</section>` })); }

  // A gate's own front page: what's behind it. It's behind the gate too, so it may name them.
  for (const g of groups.list.filter(g => g.gate)) {
    const behind = on.filter(e => e.gate?.id === g.id).sort(newest), inside = behind.filter(e => !e.fuller), fuller = behind.filter(e => e.fuller);
    // For the site's script, which offers the fuller version to people who can read it. It's behind the gate as well.
    put(`${g.gate}fuller.json`, () => JSON.stringify({ label: g.label, pages: Object.fromEntries(fuller.map(e => [e.fuller, e.address])) }));
    for (const e of behind) if (e.kind !== 'articles' && picture(e) === `${e.address}cover.svg`) put(`${e.address}cover.svg`, () => cover(e.slug));
    put(`${g.gate}index.html`, () => layout({ title: g.label, address: g.gate, index: false, wide: true, body: html`<div class="about"><p class="badge">Private area</p><h1>${g.label}</h1><p class="sub">${g.description}</p></div>${inside.length > 0 && cards(inside, 'h2')}${fuller.length > 0 && html`<section><h2>With more for you</h2><p>Others read these without the parts that are for ${g.label}.</p>${cards(fuller)}</section>`}${!behind.length && html`<p>Nothing here yet.</p>`}` }));
  }

  if (cited.size) put('/sources/index.html', () => layout({ title: 'Sources', description: `The works ${name} cites, and where.`, address: '/sources/', active: '/sources/', body: html`<h1>Sources</h1><p class="sub">${many(cited.size, 'work')} we cite, and where.</p>
<ul class="rows">${inOrder(cited.values()).map(w => html`<li id="${w.anchor}"><div><span class="ref">${trusted(w.html)}</span><p>In ${w.by.map((e, i) => html`${i > 0 && ', '}<a href="${e.address}#${w.anchor}">${e.title}</a>`)}</p></div></li>`)}</ul>` }));

  put('/search/index.html', () => layout({ title: 'Search', address: '/search/', index: false, body: html`<h1>Search</h1><form id="search" role="search" action="/search/"><label for="q">Words to look for</label><input id="q" name="q" type="search" autocomplete="off"></form><p id="found" role="status"></p><ul class="rows" id="results"></ul><noscript><p>Search needs JavaScript. The <a href="/articles/">list of articles</a> doesn't.</p></noscript>` }));
  put('/search.json', () => JSON.stringify(everything.map(e => ({ url: e.address, kind: e.kind, title: e.title, excerpt: e.excerpt, with: [...credits(e).map(a => personOf(a)?.title ?? a), ...e.tags.map(t => tagOf(t)?.title).filter(Boolean)].join(' '), text: e.text }))));

  function feed(title, address, list) {
    const when = t => new Date(t ?? 0).toISOString();
    return html`${trusted('<?xml version="1.0" encoding="utf-8"?>')}
<feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title><id>${origin + address}</id><link href="${origin + address}"/><link rel="self" href="${origin + address}feed.xml"/><updated>${when(list[0]?.at)}</updated>
${list.slice(0, 20).map(a => html`<entry><title>${a.title}</title><id>${origin + a.address}</id><link href="${origin + a.address}"/><updated>${when(a.at)}</updated>${credits(a).map(id => html`<author><name>${personOf(id)?.title ?? id}</name></author>`)}<summary>${a.excerpt}</summary><content type="html">${String(texts.get(a.address).body).replace(/<a class="cite"[^>]*>([\s\S]*?)<\/a>/g, '$1').replace(/(\b(?:src|href)=")\//g, `$1${origin}/`)}</content></entry>
`)}</feed>`;
  }
  put('/feed.xml', () => feed(name, '/', articles));
  put('/sitemap.xml', () => html`${trusted('<?xml version="1.0" encoding="utf-8"?>')}
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/articles/', '/tags/', '/people/', ...(series.length ? [SERIES[0]] : []), ...(cited.size ? ['/sources/'] : []), ...everything.map(e => e.address)].map(a => html`<url><loc>${origin + a}</loc></url>`)}</urlset>`);
  put('/robots.txt', () => `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
  put('/404.html', () => layout({ title: 'Page not found', address: '/404.html', index: false, body: html`<h1>Nothing at this address</h1><p class="sub">It may have moved, or never been here.</p><p>Try the <a href="/articles/">list of articles</a>, or <a href="/search/">search</a>.</p>` }));
  // Where entries used to be: a page that sends readers on, unless something else has that address now. It's behind the
  // same gate as the entry, so an old address doesn't tell anyone that a restricted page exists.
  // Some disks take /About/ and /about/ for one folder, and none can have a file and a folder with one name.
  const same = p => p.normalize('NFC').toLowerCase(), names = new Set(), folders = new Set(), note = p => { names.add(same(p)); const parts = same(p).split('/'); for (let i = 2; i < parts.length; i++) folders.add(parts.slice(0, i).join('/')); };
  for (const p of [...files.keys(), ...copies.keys()]) note(p);
  const free = p => { const s = same(p), parts = s.split('/'); return !names.has(s) && !folders.has(s) && !parts.some((_, i) => i > 1 && i < parts.length && names.has(parts.slice(0, i).join('/'))); };
  for (const e of on) for (const a of e.was) { const at = a.endsWith('/') ? `${a}index.html` : a; if (free(at)) { note(at); put(at, () => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Moved</title><meta http-equiv="refresh" content="0; url=${e.address}"><meta name="robots" content="noindex"><link rel="canonical" href="${origin + e.address}"></head>
<body><p>This page has moved to <a href="${e.address}">a new address</a>.</p></body></html>`); } }
  /** One entry's page without the site around it, to put in a file: { title, subtitle, by, body }. Its links lead back to the site. */
  const alone = address => {
    const e = on.find(x => x.address === address), text = e && texts.get(address); if (!text) return null;
    const src = typeof e.image === 'string' && picture(e), whole = String(html`${src && html`<p><img src="${src}" alt=""></p>`}${text.body}${sources(text)}`);
    return { title: e.title, subtitle: e.subtitle, by: credits(e).map(id => personOf(id)?.title ?? id).join(', '), body: trusted(whole.replace(/ href="\/(?!\/)/g, ` href="${origin}/`)) };
  };
  return { files, copies, problems: [...new Set(problems)], alone };
}
