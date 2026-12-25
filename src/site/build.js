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
import { kindOf, listsOf, menuItem } from '../content/menu.js';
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
import { overAt, readDate } from '../content/dates.js';
import { inTrash, standing, unclearDate } from '../content/standing.js';
import { closeCode, cut, definitionsIn, minutesFor, outsideCode, plainWords } from '../content/markdown.js';
import { decode } from '../import/html.js';
export { inTrash, standing };

const said = longDate;
// The names of tables and pictures come from the text alone: one in code is only shown.
const uncoded = md => outsideCode(md, FIGURE, all => all, () => '');
/** Markdown as plain words; with `most`, up to about that many characters, ending at a whole word. `cited`: the words for a citation. */
const plain = (md, cited = () => '') => { const names = namesIn([uncoded(md)]); return plainWords(tableWords(wordsOf(md)), (mark, kind) => (kind === 'cite' ? cited(mark) : kind === 'ref' ? names.get(/^\{ref (.*)\}$/.exec(mark)?.[1]) ?? mark : '')); };
const brief = (md, most) => cut(plain(md), most);
const MARKERS = new RegExp(`${CITE.source}|${REF.source}`, 'g');
const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
// An accent goes, and its letter stays: "creme-brulee".
const slugOf = s => s.replace(/<[^>]*>|&[^;]+;/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** A word followed by a number no text has it with, to hold a place while the text is rendered. */
const unused = (word, md) => { const taken = new Set([...md.matchAll(new RegExp(`${word}(\\d+)`, 'g'))].map(m => Number(m[1]))); let n = 0; while (taken.has(n)) n++; return `${word}${n}x`; };
/** A piece of rendered HTML as words for an attribute. */
const spoken = s => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').replace(/"/g, '&quot;').trim();
/** Ids the page and its script use themselves. */
const PAGE_IDS = ['main', 'account', 'its-sources', 'search', 'q', 'found', 'results', 'suggest-title', 'suggest-quote', 'suggest-text', 'suggest-why'];
/** Characters XML has no way to hold, even escaped. One of them, and no reader opens the file. */
const forXml = s => String(s).replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, ' ');
/** HTML with its addresses in full, as from the page at `base`. `skip`: the ones to leave. */
const inFull = (s, base, names = 'src|href', skip = /^$/) => s.replace(new RegExp(`(\\s(?:${names})=")([^"]*)"`, 'g'), (all, before, to) => { const url = skip.test(to) ? null : URL.parse(decode(to), base); return url ? `${before}${html`${url.href}`}"` : all; });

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
 *   `problems` are reasons not to publish what was made. `notes` are only for someone to know: something was left out, and the rest is sound.
 * @returns {{ files: Map<string, string>, copies: Map<string, string>, problems: string[], notes: string[], alone: (address: string) => object | null }}  `files`: by address, such as
 *   "/articles/x/index.html". `copies`: pictures to copy, by address, from their files. Only ones a page uses are
 *   there, and one a restricted page uses is behind the same gate as the page. `unnamed`: people left out of `entries` because
 *   their page is restricted, so that no byline names them.
 */
export function buildSite({ site, groups, entries, render, now, origin, works = [], cite = null, pictures = null, preview = null, lazy = false, unnamed = [] }) {
  const files = lazy ? new Lazy() : new Map(), copies = new Map(), problems = [], notes = [], { media } = site, citing = cite ?? createCite(works);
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

  // What each collection's pages are like, and where the lists are: { articles: [address, name], … }.
  const kinds = new Map(site.collections.map(c => [c, kindOf(c, site.collections)])), lists = listsOf(site.collections), home = Object.fromEntries(lists.map(([to, label, kind]) => [kind, [to, label]]));
  const oneOf = (kind, usual) => ([...kinds].find(([, k]) => k === kind)?.[0].one ?? usual).toLowerCase(), oneArticle = oneOf('articles', 'article');

  const on = [];
  for (const e of entries) {
    const wanted = preview?.collection === e.collection.name && preview.slug === e.slug;
    const unclear = e.collection.address && unclearDate(e.entry); if (unclear) notes.push(`${e.collection.name}/${e.slug}: ${unclear}.`);
    if (!e.collection.address || (standing(e.entry, now) !== 'published' && !wanted)) continue;
    const { versions, problem } = versionsOf(groups, e.collection, e.slug, e.entry), v = visibilityOf(e.entry), x = e.entry.values;
    // A bio with Markdown in it (the `markdown` widget) is the text of its person's page.
    const long = longTexts(e.collection, x), bio = !e.entry.body && long.includes(x.bio) ? x.bio.replace(/[\uE000-\uE002]/g, '') : null, knot = [e.entry.body, ...long].map(t => tangled(t ?? '')).find(Boolean);
    const wrong = problem ?? (knot ? `its text ${knot}` : null);
    if (wrong) { problems.push(`${e.collection.name}/${e.slug}: ${wrong}.`); continue; }
    // What goes in lists comes from the version with the least in it, since a list may have more readers than the page.
    const words = sees => plain(textFor(e.entry.body, sees, (_, t) => wordsOf(t)), m => citing(m).text), least = versions.length ? words(versions[0].sees) : '';
    for (const { address, gate, sees } of versions) {
    const fuller = address === versions[0].address ? null : versions[0].address;
    // Each part for some readers only is set off by a pair of marks, for prose() to turn into a box. None of the text can have them.
    const body = textFor(e.entry.body.replace(/[\uE000-\uE002]/g, ''), sees, (list, t) => `\n\uE000${list.join(' ')}\uE002\n\n${t}\n\n\uE001\n`).trim() || (bio ?? ''), text = bio === null ? words(sees) : plain(bio);
    // The entry's own fields first, so none of them can stand in for what's decided here (an entry with `listed: true`).
    // A whole address may be from another site, where anyone could see it, so it's only for what anyone can open: beside a private area it would tell of a page in it.
    const olds = [].concat(e.entry.unreadable.includes('formerly') ? [] : x.formerly ?? []).map(String), whole = gate ? [] : olds.map(s => oldAddress(s, { groups, media })).filter(Boolean).slice(0, 50);
    const was = olds.filter(s => site.pathOf(e.collection, s)).map(s => address.replace(e.collection.address.replaceAll('{slug}', e.slug).slice(1), e.collection.address.replaceAll('{slug}', s).slice(1))).concat(whole.map(o => o.address));
    on.push({ ...x, was, kind: kinds.get(e.collection) ?? e.collection.name, of: e.collection, slug: e.slug, address, fuller, listed: v.kind === 'public' && !fuller, unlisted: v.kind === 'unlisted', gate, title: String(x.title ?? x.name ?? e.slug), at: readDate(x[e.collection.dates ?? 'published']), body, text,
      excerpt: x.excerpt ?? x.summary ?? (bio === null ? x.bio : brief(bio, 240)) ?? cut(least, 180), minutes: minutesFor(text), authors: [].concat(x.authors ?? []).map(String), tags: [].concat(x[e.collection.tagged ?? 'tags'] ?? []).map(String), order: x.order ?? 999, shown: x, on: e.collection.event ? readDate(x[e.collection.event]) : null });
    }
  }
  const all = (kind, listed = true) => on.filter(e => e.kind === kind && (!listed || e.listed));
  const newest = (a, b) => (b.at ?? 0) - (a.at ?? 0) || byWords(a.title, b.title), ordered = (a, b) => a.order - b.order || byWords(a.title, b.title);
  // Events: the ones to come, soonest first, then those with no day yet, then the past, latest first.
  const isPast = e => e.on !== null && overAt(e.on) <= now, soonest = (a, b) => isPast(a) - isPast(b) || (isPast(a) ? b.on - a.on : (a.on ?? Infinity) === (b.on ?? Infinity) ? 0 : (a.on ?? Infinity) - (b.on ?? Infinity));
  const articles = all('articles').sort(newest), people = all('people').sort((a, b) => byWords(a.title, b.title));
  const tags = all('tags').map(t => ({ ...t, articles: articles.filter(a => a.tags.includes(t.slug)) })).sort(ordered), pages = all('pages').sort(ordered);
  // A series is an ordered list of articles. A part someone may not read isn't named or counted, except behind the gate it's behind itself.
  const bySlug = new Map(articles.map(a => [a.slug, a])), within = new Map(on.filter(e => e.kind === 'articles' && e.gate && !e.fuller).map(e => [`${e.gate.id}/${e.slug}`, e])), known = new Map();
  const partsOf = (s, gate) => { const k = `${s.address} ${gate?.id ?? ''}`; if (!known.has(k)) known.set(k, [...new Set([].concat(s.parts ?? []).map(String))].map(slug => bySlug.get(slug) ?? (gate && within.get(`${gate.id}/${slug}`))).filter(Boolean)); return known.get(k); };
  const series = all('series').sort(ordered), 
    // Kinds of the site's own: those with a date newest first, and the rest in their order.
    own = site.collections.filter(c => c.address && kinds.get(c).startsWith('+')).map(c => ({ of: c, to: home[kinds.get(c)]?.[0] ?? null, list: all(kinds.get(c)).sort((a, b) => (c.event ? soonest(a, b) : newest({ at: a.at, title: '' }, { at: b.at, title: '' })) || ordered(a, b)) })),
    everything = [...articles, ...tags, ...series, ...people, ...pages, ...own.flatMap(o => o.list)], written = everything.filter(e => e.kind !== 'people' || e.body);
  // For each gate, and for no gate, the series each article is in.
  const every = on.filter(e => e.kind === 'series').sort(ordered), found = new Map(), seriesWith = a => {
    const k = a.gate?.id ?? ''; if (!found.has(k)) { const of = new Map(); found.set(k, of); for (const s of every) if (s.listed || (a.gate && !s.fuller && s.gate?.id === k)) { const parts = partsOf(s, a.gate); for (const p of parts) { if (!of.has(p.slug)) of.set(p.slug, []); of.get(p.slug).push({ s, parts }); } } }
    return found.get(k).get(a.slug) ?? []; };
  const persons = new Map(people.map(p => [p.slug, p])), topics = new Map(tags.map(t => [t.slug, t])), personOf = id => persons.get(id), tagOf = id => topics.get(id), menu = [];
  // "About Low Water" is "About" in Low Water's own menu. Only where one whole word is left, so "The Kelp Fund" and "Friends of Kelp" stay.
  const short = title => { const left = title.endsWith(` ${name}`) ? title.slice(0, -name.length - 1) : ''; return /^\p{L}{4,}$/u.test(left) ? left : title; };
  // The menu from the settings; without one, the lists and any page that asks to be in it. It names only what everyone may see.
  const places = new Map([...lists.filter(([to, , kind]) => (kind === 'series' ? series.length : !kind.startsWith('+') || own.some(o => o.to === to && o.list.length))), ['/', 'Front page'], ...groups.list.filter(g => g.gate).map(g => [g.gate, g.label]), ...everything.map(e => [e.address, short(e.title)])]);
  const moved = new Map(everything.flatMap(e => e.was.map(a => [a, e.address])));
  if (written.some(e => e.body.match(CITE))) places.set('/sources/', 'Sources');
  for (const text of Array.isArray(settings.menu) ? settings.menu : [...lists.slice(0, 3).map(([to]) => to), ...own.filter(o => o.to && o.list.length).map(o => o.to), ...pages.filter(p => p.menu === true).map(p => p.address)]) {
    const item = menuItem(text), here = item?.to.startsWith('/');
    if (item && !places.has(item.to)) item.to = moved.get(item.to) ?? item.to;
    if (!item || (here && !places.has(item.to))) notes.push(lists.some(([to]) => to === item?.to) ? `The menu's "${text}" has nothing in it that everyone can see yet, so it's left out.` : `The menu's "${text}" isn't a page everyone can see, so it's left out.`);
    else menu.push([item.to, item.label ?? places.get(item.to)]);
  }

  // Every text, rendered once; and what the ones everyone can find cite, with where.
  const texts = lazy ? new Lazy() : new Map(), cited = new Map();
  for (const e of on) { const text = () => prose(e.body, e.gate); texts.set(e.address, lazy ? text : text()); }
  for (const e of written.filter(e => e.body.match(CITE))) for (const w of texts.get(e.address).works) { if (!cited.has(w.id)) cited.set(w.id, { ...w, by: [] }); cited.get(w.id).by.push(e); }
  const inOrder = list => [...list].sort((a, b) => byWords(a.sort, b.sort)), sources = ({ works }) => works.length > 0 && html`<section class="sources" aria-labelledby="its-sources"><h2 id="its-sources">Sources</h2><ul>${inOrder(works).map(w => html`<li id="${w.anchor}"><span class="ref">${trusted(w.html)}</span></li>`)}</ul>${cited.size > 0 && html`<p><a href="/sources/">Everything we cite</a></p>`}</section>`;

  const about = describer({ origin, name, tagline: settings.tagline, lists: home });
  // `says`: what it tells search engines, on a page they may list.
  const flow = (e, more) => html`<div dir="auto"><div class="prose">${texts.get(e.address).body}${sources(texts.get(e.address))}${more}</div></div>`;
  const layout = ({ title, description, address, active, body, wide = false, index = true, image = null, entry = null, says = null }) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title ? `${title} · ${name}` : `${name}: ${settings.tagline ?? ''}`}</title>
${description && html`<meta name="description" content="${description}">`}${(!index || preview) && html`<meta name="robots" content="noindex">`}
<meta property="og:site_name" content="${name}"><meta property="og:title" content="${title ?? name}">${description && html`<meta property="og:description" content="${description}">`}<meta property="og:type" content="${entry?.kind === 'articles' ? 'article' : 'website'}">${image && html`<meta property="og:image" content="${new URL(image, origin)}">${!/\.svg$/.test(image) && html`<meta name="twitter:card" content="summary_large_image">`}`}${index && !preview && html`<meta property="og:url" content="${origin + address}">${entry?.kind === 'articles' && entry.at !== null && html`<meta property="article:published_time" content="${new Date(entry.at).toISOString().slice(0, 10)}">`}${says?.()}`}
<link rel="canonical" href="${origin + address}"><link rel="alternate" type="application/atom+xml" title="${name}" href="/feed.xml"><link rel="stylesheet" href="/theme/theme.css">${site.style && html`<link rel="stylesheet" href="${site.style}">`}<script src="/theme/look.js"></script>${!preview && html`<script type="module" src="/theme/site.js"></script>`}</head>
<body${!preview && index && html` data-keep`}${!preview && entry && html` data-edit="${entry.of.name}/${entry.slug}"`}${!preview && entry?.kind === 'articles' && entry.listed && html` data-save="${entry.title}"`}><a class="skip" href="#main">Skip to the text</a>
${preview && html`<p class="preview" role="note"><strong>Preview.</strong> Only people working on this can see it. ${preview.versions?.length > 1 && html`<span>As read by ${preview.versions.map((v, i) => html`${i > 0 && ', '}<a href="${v.href}"${v.now && html` aria-current="true"`}>${v.label}</a>`)}.</span> `}<a href="${preview.back}">Back to the editor</a></p>
`}<header class="top"><a class="name" href="/">${name}</a><nav aria-label="Main">${menu.map(([to, label]) => html`<a href="${to}"${active === to && html` aria-current="page"`}>${label}</a>`)}</nav>
${!preview && html`<div class="tools"><a href="/search/">Search</a><a id="account" href="/account/sign-in">Sign in</a></div>`}</header>
<main id="main"${wide && html` class="wide"`}>${body}</main>
<footer><p><strong>${name}</strong> ${settings.tagline}</p><p>${settings.footer}</p><p>${pages.map(p => html`<a href="${p.address}">${p.title}</a> `)}${cited.size > 0 && html`<a href="/sources/">Sources</a> `}<a href="/feed.xml">Feed</a> <a href="/you/appearance/">Appearance</a></p></footer></body></html>`;

  // Someone whose page isn't for everyone isn't named where everyone can see.
  // Nor is anyone who has no page now: taken off the site, or gone. What's left of them is only an id. A name written out in full is a name.
  const quiet = new Set([...unnamed, ...entries.filter(e => e.collection.name === 'people').map(e => e.slug)]), isId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/, credits = a => a.authors.filter(id => personOf(id) || !(quiet.has(id) || (site.people && isId.test(id))));
  const picture = a => (typeof a.image === 'string' && /^(\/(?!\/)|https:\/\/)/.test(a.image) ? shown(a.image, a.gate) : `${a.address}cover.svg`);
  const chips = (a, max = 9) => { const mine = a.tags.map(tagOf).filter(Boolean).slice(0, max); return mine.length > 0 && html`<ul class="chips" aria-label="Tags">${mine.map(t => html`<li><a href="${t.address}">${t.title}</a></li>`)}</ul>`; };
  const byline = a => html`<p class="by">${credits(a).length > 0 && html`By ${credits(a).map((id, i, all) => { const p = personOf(id); return html`${i > 0 && (i === all.length - 1 ? ' and ' : ', ')}${p ? html`<a href="${p.address}">${p.title}</a>` : id}`; })} · `}${a.at !== null && html`<time datetime="${new Date(a.at).toISOString().slice(0, 10)}">${said(a.at)}</time> · `}${a.minutes} min</p>`;
  const card = (a, level = 'h3') => html`<li class="card"><a class="pic" href="${a.address}" tabindex="-1" aria-hidden="true"><img src="${picture(a)}" alt="" loading="lazy"></a>${chips(a, 2)}<${trusted(level)}><a href="${a.address}" dir="auto">${a.title}</a></${trusted(level)}><p dir="auto">${a.excerpt}</p>${byline(a)}</li>`;
  const cards = (list, level) => html`<ul class="cards">${list.map(a => card(a, level))}</ul>`;

  /** One citation, or one mention of a table or picture, as { html, text, works }. A mention of nothing stays as written. */
  function pointing(m, names) { const label = /^\{ref (.*)\}$/.exec(m)?.[1]; if (!label) return citing(m); const text = names.get(label); return { html: String(text ? html`<a class="ref-to" href="#${idOf(label)}">${text}</a>` : html`${m}`), text: text ?? m, works: [] }; }
  /** Markdown to HTML, with its citations and mentions. `cites` gathers the works, by id. In code a marker stays as written, and in an attribute or a link it's only words. */
  function withCites(md, cites, names) {
    const found = [], mark = unused('cite', md), token = new RegExp(`${mark}(\\d+)x`, 'g');
    const out = String(render(md.replace(MARKERS, m => `${mark}${found.push(m) - 1}x`)));
    // Taking out a link's address can leave letters that look like a token. There's nothing for them to stand for.
    const as = (s, how) => s.replace(token, (all, n) => (found[n] === undefined ? all : how(found[n])));
    const cited = x => { const c = pointing(x, names); for (const w of c.works) cites.set(w.id, w); return c; }, inTag = m => as(m, x => String(html`${m.startsWith('<code') ? x : pointing(x, names).text}`));
    const inLink = m => as(m.replace(/<code\b[\s\S]*?<\/code>|<[^>]*>/g, inTag), x => String(html`${cited(x).text}`));
    return as(out.replace(/<code\b[\s\S]*?<\/code>|<a\s[^>]*>[\s\S]*?<\/a>|<[^>]*>/g, m => (/^<a\s[^>]*>./s.test(m) ? inLink(m) : inTag(m))), x => cited(x).html);
  }

  /** One line of Markdown, such as a caption. It's put after a word, so that nothing in it can start a list, a heading, or a quotation. */
  function line(md, cites, names) { const word = unused('line', md), out = withCites(`${word} ${md.replace(/\s+/g, ' ').trim()}`, cites, names).trim(); return trusted(out.replace(/^<p>([\s\S]*)<\/p>$/, '$1').replace(new RegExp(`^${word} ?`), '')); }

  /** Rendered text, with an id on each second-level heading, and the list of them. */
  function figure(f, gate, cites, names) {
    const src = shown(f.src, gate), size = sizeIn(f.src), web = /^https?:\/\//.test(f.source ?? ''), about = [f.credit, f.licence].filter(Boolean).join(', ');
    if (!/^(\/(?!\/)|https:\/\/)/.test(src)) return '';
    const caption = f.caption && line(f.caption, cites, names), name = f.label && names.get(f.label);
    return String(html`<figure class="${['figure', f.align && `align-${f.align}`, f.width && `width-${f.width}`, f.wrap && 'wrap'].filter(Boolean).join(' ')}"${f.label && html` id="${f.label.replace(':', '-')}"`}><img src="${src}" alt="${f.alt ?? ''}"${size && html` width="${size.width}" height="${size.height}"`} loading="lazy">${(caption || about || f.source || name) && html`<figcaption>${name && html`<strong>${name}.</strong> `}${caption} ${(about || f.source) && html`<small>${about}${f.source && html`${about && '. '}${web ? html`<a href="${f.source}">Source</a>` : f.source}`}</small>`}</figcaption>`}</figure>`);
  }

  function prose(text, gate = null) {
    const heads = [], used = new Set(PAGE_IDS), cites = new Map(), count = { tables: 0, seen: new Set() }, names = namesIn(text.split(/\uE000[^\uE002]*\uE002|\uE001/).map(uncoded));
    for (const label of names.keys()) used.add(idOf(label));
    // Each part for some readers is rendered by itself, so nothing around it, such as a list or a code block left open, can swallow where it ends.
    // Its footnotes too: each part has only its own notes, under names no other part has. The text around them shares its notes.
    const parts = text.split(/(\uE000[^\uE001]*\uE001)/).filter(part => part.trim()), open = text.replace(/\uE000[^\uE001]*\uE001/g, '\n'), { notes } = readNotes(open);
    // Where its reference links go, too, since each part is by itself: what the text around the parts says, in every part. What a part says is only for that part.
    const goes = parts.length < 2 ? '' : definitionsIn(open).map(d => `\n\n${d.text.trim()}`).join('');
    const noted = (md, i, from = notes) => (parts.length < 2 ? one(md) : one(withNotes(closeCode(md), from) + goes).replace(/( id="| href="#)(fn(?:ref\d*)?:)/g, `$1$2${i + 1}-`));
    const out = parts.map((part, i) => {
      const own = /^\uE000([^\uE002]*)\uE002([\s\S]*)\uE001$/.exec(part); if (!own) return noted(part, i);
      return String(html`<div class="only"><p class="badge">Only for ${own[1].split(' ').map(g => groups.get(g).label).join(' and ')}</p>${trusted(noted(own[2].trim(), i, readNotes(own[2]).notes))}</div>`);
    }).join('\n');
    return { body: trusted(out), heads, works: [...cites.values()] };
    function one(md) {
      // Each piece of HTML has its place held by a word in a paragraph of its own. `opens` and `closes` are for ones that come in pairs.
      const pieces = [], mark = unused('figure', md), hold = piece => `\n\n${mark}${pieces.push(piece) - 1}\n\n`, put = s => { const a = /^<(div|figure)\b/.exec(s)?.[1], z = /<\/(div|figure)>$/.exec(s)?.[1]; return hold({ html: s, opens: z ? null : a, closes: a ? null : z }); };
      const frame = {
        open: t => put(String(html`<figure class="${['table', t.style && `style-${t.style}`].filter(Boolean).join(' ')}"${t.id && html` id="${t.id}"`}>${(t.name || t.title) && html`<figcaption>${t.name && html`<strong>${t.name}.</strong> `}${t.title && line(t.title, cites, names)}</figcaption>`}`)),
        close: t => put(String(html`${t.caption && html`<p class="under">${line(t.caption, cites, names)}</p>`}</figure>`)) };
      const out = withCites(outsideCode(withBreaks(withTables(closeCode(md), count, frame), put), FIGURE, (_, inside) => hold({ html: figure(readFigure(inside), gate, cites, names) })), cites, names), open = [];
      // Something in the text can still swallow one of a pair, so the other is judged by what's really open.
      return (out.replace(new RegExp(`<p>${mark}(\\d+)</p>`, 'g'), (_, n) => {
        const p = pieces[n]; if (!p) return ''; if (p.opens) { open.push(p.opens); return p.html; }
        if (!p.closes) return p.html; if (open.at(-1) !== p.closes) return p.html.replace(/<\/\w+>$/, '');
        open.pop(); return p.html;
      }) + open.reverse().map(t => `</${t}>`).join('')).replace(new RegExp(`${mark}\\d+`, 'g'), '')
        .replace(/(<img\b[^>]*?\bsrc=")([^"]+)"/g, (all, before, src) => `${before}${shown(src, gate)}"`).replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner) => { let id = slugOf(inner) || 'part'; while (used.has(id)) id += '-2'; used.add(id); heads.push({ id, inner }); return `<h2 id="${id}">${inner}</h2>`; })
        // What's wider than a phone scrolls by itself, and with the keyboard too.
        .replace(/<pre>/g, '<pre tabindex="0" role="group" aria-label="Code">').replace(/(<figure class="table[^>]*>(?:<figcaption>([\s\S]*?)<\/figcaption>)?\s*)?<table>([\s\S]*?)<\/table>/g, (_, before = '', title, inner) => `${before}<div class="scroll" tabindex="0" role="region" aria-label="${spoken(title ?? `Table: ${(/<thead>([\s\S]*?)<\/thead>/.exec(inner)?.[1] ?? '').replace(/<\/th>\s*(?=<th)/g, ', ')}`)}"><table>${inner}</table></div>`);
    }
  }

  /** How to cite this article, for one everyone can find. */
  const howToCite = a => { const c = citeThis({ title: a.title, authors: credits(a).map(id => personOf(id)?.title ?? id), site: name, at: a.at, address: origin + a.address, slug: a.slug }); return html`<details class="cite-this"><summary>Cite this ${oneArticle}</summary><p class="ref">${c.text}</p><pre tabindex="0" aria-label="BibTeX">${c.bibtex}</pre></details>`; };

  /** Entries of a kind of the site's own, in a list: with their pictures, if they have any. */
  const pictured = e => typeof e.image === 'string' && /^(\/(?!\/)|https:\/\/)/.test(e.image);
  const rows = (list, level = 'h2') => (list.some(pictured) ? html`<ul class="cards">${list.map(e => html`<li class="card">${pictured(e) && html`<a class="pic" href="${e.address}" tabindex="-1" aria-hidden="true"><img src="${picture(e)}" alt="" loading="lazy"></a>`}<${trusted(level)}><a href="${e.address}" dir="auto">${e.title}</a></${trusted(level)}>${inShort(e)}<p dir="auto">${e.excerpt}</p></li>`)}</ul>`
    : html`<ul class="rows">${list.map(e => html`<li>${e.at !== null && !e.of.event && html`<time datetime="${new Date(e.at).toISOString().slice(0, 10)}">${shortDate(e.at)}</time>`}<div><a href="${e.address}" dir="auto">${e.title}</a>${inShort(e)}<p dir="auto">${e.excerpt}</p></div></li>`)}</ul>`);
  /** The line under its title in a list: an event's day, and what `show` names that's a word or a choice. */
  const inShort = e => { const said_ = factsOf(e, f => f.name === e.of.event || ['string', 'select', undefined].includes(f.widget)).map(([, v]) => v); return said_.length > 0 && html`<p class="by">${said_.map((v, i) => html`${i > 0 && ' · '}${v}`)}</p>`; };
  const also = which => own.map(o => [o.of.label, o.list.filter(which)]).filter(([, list]) => list.length).map(([label, list]) => html`<section><h2>${label}</h2>${rows(list, 'h3')}</section>`);

  /** The fields cms.yml says to show for this kind, as [label, value]. An entry the readers of this page can't open isn't named. */
  function factsOf(e, which = () => true) {
    const said_ = (f, v) => {
      if (f.widget === 'relation') { const t = on.find(t => t.of.name === f.collection && t.slug === String(v) && (t.listed || (e.gate && t.gate?.id === e.gate.id && !t.fuller && !t.unlisted))); return t && html`<a href="${t.address}">${t.title}</a>`; }
      if (v === true || v === false) return v ? 'Yes' : 'No';
      if (['date', 'datetime'].includes(f.widget)) { const at = readDate(v); return at === null ? null : said(at); }
      if (v === null || typeof v === 'object' || v === '') return null;
      return String((f.options ?? []).find(o => o?.value === v)?.label ?? (f.widget === 'markdown' ? plain(String(v)) : v));
    };
    return [...new Set([e.of.event, ...(e.of.show ?? [])])].map(n => e.of.fields.find(f => f.name === n)).filter(f => f && which(f)).map(f => [f.label ?? f.name, [].concat(e.shown[f.name] ?? []).map(v => said_(f, v)).filter(Boolean)]).filter(([, vs]) => vs.length)
      .map(([label, vs]) => [label, vs.map((v, i) => html`${i > 0 && ', '}${v}`)]);
  }

  function article(a) {
    if (picture(a) === `${a.address}cover.svg`) put(`${a.address}cover.svg`, () => cover(a.slug, a.tags.includes('maps') ? 'map' : a.tags.includes('night') || a.tags.includes('lighthouses') ? 'night' : undefined));
    put(`${a.address}index.html`, () => articlePage(a));
  }
  function articlePage(a) {
    const { heads } = texts.get(a.address), near = a.fuller && !a.fuller.startsWith(a.gate.gate) && articles.some(b => b.address === a.fuller) ? articles.filter(b => b.address !== a.fuller) : a.gate ? on.filter(b => b.kind === 'articles' && b.gate?.id === a.gate.id && !b.unlisted && b !== a) : articles.filter(b => b !== a);
    const related = near.map(b => [b.tags.filter(t => a.tags.includes(t)).length, b]).filter(([n]) => n).sort((x, y) => y[0] - x[0] || newest(x[1], y[1])).slice(0, 3).map(([, b]) => b), i = articles.indexOf(a), within = seriesWith(a);
    const turn = (before, after, label, [was, next]) => html`<nav class="turn" aria-label="${label}">${[[before, 'prev', was], [after, 'next', next]].map(([b, rel, words]) => (b ? html`<a rel="${rel}" href="${b.address}"><span>${words}</span><bdi>${b.title}</bdi></a>` : html`<span></span>`))}</nav>`;
    return layout({ title: a.title, description: a.excerpt, address: a.address, active: home.articles[0], index: a.listed, image: a.listed ? picture(a) : null, entry: a, wide: true, says: () => about.article({ ...a, image: picture(a), authors: credits(a).map(id => ({ name: personOf(id)?.title ?? id, address: personOf(id)?.address })), tags: a.tags.map(tagOf).filter(Boolean).map(t => t.title),
      series: within.map(({ s, parts }) => ({ title: s.title, address: s.address, part: parts.findIndex(p => p.slug === a.slug) + 1 })) }), body: html`<article>
<header class="head">${a.gate && html`<p class="badge">${a.fuller ? 'With more for' : 'Only for'} ${a.gate.label}</p>`}${chips(a)}<hgroup dir="auto"><h1>${a.title}</h1>${a.subtitle && html`<p class="sub">${a.subtitle}</p>`}</hgroup>${byline(a)}${within.map(({ s, parts }) => html`<p class="by">Part ${parts.findIndex(p => p.slug === a.slug) + 1} of ${parts.length} in the series <a href="${s.address}">${s.title}</a></p>`)}</header>
<img class="cover" src="${picture(a)}" alt="">
<div class="cols">${heads.length > 2 ? html`<nav class="toc" aria-label="In this ${oneArticle}"><p>In this ${oneArticle}</p><ol>${heads.map(h => html`<li><a href="#${h.id}" dir="auto">${trusted(h.inner.replace(/<[^>]*>/g, ''))}</a></li>`)}</ol></nav>` : html`<div></div>`}${flow(a, a.listed && howToCite(a))}</div></article>
<div class="after">${a.authors.map(personOf).filter(Boolean).map(p => html`<aside class="author"><p><a href="${p.address}" dir="auto"><strong>${p.title}</strong></a>${p.role && `, ${p.role}`}</p>${p.excerpt && html`<p dir="auto">${p.excerpt}</p>`}</aside>`)}
${within.some(({ parts }) => parts.length > 1) ? within.filter(({ parts }) => parts.length > 1).map(({ s, parts }) => { const n = parts.findIndex(p => p.slug === a.slug); return turn(parts[n - 1], parts[n + 1], `The series ${s.title}`, [`${s.title}, part ${n}`, `${s.title}, part ${n + 2}`]); }) : i >= 0 && turn(articles[i + 1], articles[i - 1], `More ${oneArticle}s`, ['Before this', 'After this'])}</div>
${related.length > 0 && html`<section class="related"><h2>You might like</h2>${cards(related)}</section>`}` });
  }

  on.filter(e => e.kind === 'articles').forEach(article);
  for (const p of on.filter(e => e.kind === 'pages')) put(`${p.address}index.html`, () => layout({ title: p.title, description: p.excerpt, address: p.address, active: p.address, index: p.listed, entry: p, body: html`<hgroup dir="auto"><h1>${p.title}</h1></hgroup>${flow(p)}` }));

  const seriesList = level => html`<ul class="taglist">${series.map(s => html`<li><${trusted(level)}><a href="${s.address}" dir="auto">${s.title}</a></${trusted(level)}><p dir="auto">${s.excerpt}</p><p class="by">${many(partsOf(s).length, 'part')}</p></li>`)}</ul>`;
  const [lead, ...rest] = [...articles].sort((a, b) => (b.featured === true) - (a.featured === true) || newest(a, b)), recent = rest.sort(newest), soon = own.filter(o => o.of.event).flatMap(o => o.list).filter(e => e.on !== null && !isPast(e)).sort(soonest).slice(0, 3);
  put('/index.html', () => layout({ description: settings.description, address: '/', wide: true, says: about.front, image: lead ? picture(lead) : null, body: html`<h1 class="tagline">${settings.tagline ?? name}</h1>
${lead ? html`<section class="lead"><a href="${lead.address}" tabindex="-1" aria-hidden="true"><img src="${picture(lead)}" alt=""></a><div>${chips(lead, 3)}<h2><a href="${lead.address}" dir="auto">${lead.title}</a></h2>${lead.subtitle && html`<p class="sub" dir="auto">${lead.subtitle}</p>`}<p dir="auto">${lead.excerpt}</p>${byline(lead)}</div></section>` : html`<p>Nothing is published yet.</p>`}
${soon.length > 0 && html`<section><h2>Coming up</h2>${rows(soon, 'h3')}</section>`}
${recent.length > 0 && html`<section><h2>Latest</h2>${cards(recent)}</section>`}
${series.length > 0 && html`<section><h2>Series</h2>${seriesList('h3')}</section>`}
${tags.some(t => t.articles.length) && html`<section class="topics"><h2>Browse by tag</h2><ul class="tagcloud">${tags.filter(t => t.articles.length).map(t => html`<li><a href="${t.address}"><strong>${t.title}</strong> <span>${t.articles.length}</span></a></li>`)}</ul></section>`}` }));

  const years = Map.groupBy(articles, a => (a.at === null ? 'Undated' : new Date(a.at).getUTCFullYear()));
  put(`${home.articles[0]}index.html`, () => layout({ title: home.articles[1], description: `Everything published in ${name}.`, address: home.articles[0], active: home.articles[0], body: html`<h1>${home.articles[1]}</h1><p class="sub">${many(articles.length, oneArticle)}, newest first.</p>
${[...years].map(([y, list]) => html`<h2>${y}</h2><ul class="rows">${list.map(a => html`<li>${a.at !== null && html`<time datetime="${new Date(a.at).toISOString().slice(0, 10)}">${shortDate(a.at)}</time>`}<div><a href="${a.address}" dir="auto">${a.title}</a><p dir="auto">${a.excerpt}</p></div></li>`)}</ul>`)}` }));

  put(`${home.tags[0]}index.html`, () => layout({ title: home.tags[1], description: `What ${name} writes about.`, address: home.tags[0], active: home.tags[0], wide: true, body: html`<h1>${home.tags[1]}</h1><p class="sub">What we write about, and how much.</p>
<ul class="taglist">${tags.map(t => html`<li><h2><a href="${t.address}" dir="auto">${t.title}</a></h2><p dir="auto">${t.excerpt}</p><p class="by">${many(t.articles.length, oneArticle)}</p></li>`)}</ul>` }));
  const apart = kind => on.filter(e => e.kind === kind && !e.listed);   // restricted and unlisted ones have pages too, named nowhere else
  for (const t of [...tags, ...apart('tags').map(t => ({ ...t, articles: articles.filter(a => a.tags.includes(t.slug)) }))]) {
    const beside = tags.filter(x => x !== t).map(x => [x.articles.filter(a => t.articles.includes(a)).length, x]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 5), writers = people.filter(p => t.articles.some(a => a.authors.includes(p.slug)));
    put(`${t.address}index.html`, () => layout({ title: t.title, description: t.excerpt, address: t.address, active: home.tags[0], index: t.listed, wide: true, entry: t, body: html`<div class="about"><p class="badge">${t.of.one}</p><hgroup dir="auto"><h1>${t.title}</h1>${t.summary && html`<p class="sub">${t.summary}</p>`}</hgroup>${flow(t)}
${beside.length > 0 && html`<p class="by">Often with ${beside.map(([, x], i) => html`${i > 0 && ', '}<a href="${x.address}">${x.title}</a>`)}.</p>`}${writers.length > 0 && html`<p class="by">Written by ${writers.map((p, i) => html`${i > 0 && ', '}<a href="${p.address}">${p.title}</a>`)}. <a href="${t.address}feed.xml">Feed</a></p>`}</div>
<section><h2>${many(t.articles.length, oneArticle)}</h2>${t.articles.length > 0 && cards(t.articles)}</section>${also(e => e.tags.includes(t.slug))}` }));
    put(`${t.address}feed.xml`, () => feed(`${name}: ${t.title}`, t.address, t.articles));
  }

  for (const s of on.filter(e => e.kind === 'series')) {
    const parts = partsOf(s, s.gate);
    put(`${s.address}index.html`, () => layout({ title: s.title, description: s.excerpt, address: s.address, active: home.series[0], index: s.listed, wide: true, entry: s, body: html`<div class="about"><p class="badge">Series${s.gate && ` for ${s.gate.label}`}</p><hgroup dir="auto"><h1>${s.title}</h1>${s.summary && html`<p class="sub">${s.summary}</p>`}</hgroup>${flow(s)}</div>
<section><h2>${many(parts.length, 'part')}</h2>${parts.length > 0 && html`<ol class="parts">${parts.map(a => html`<li><a class="pic" href="${a.address}" tabindex="-1" aria-hidden="true"><img src="${picture(a)}" alt="" loading="lazy"></a><div><h3><a href="${a.address}" dir="auto">${a.title}</a></h3><p dir="auto">${a.excerpt}</p>${byline(a)}</div></li>`)}</ol>`}</section>` }));
  }
  if (series.length) put(`${home.series[0]}index.html`, () => layout({ title: home.series[1], description: `Articles from ${name} to read in order.`, address: home.series[0], active: home.series[0], wide: true, body: html`<h1>${home.series[1]}</h1><p class="sub">Articles to read in order.</p>${seriesList('h2')}` }));

  put(`${home.people[0]}index.html`, () => layout({ title: home.people[1], description: `Who writes ${name}.`, address: home.people[0], active: home.people[0], body: html`<h1>${home.people[1]}</h1><ul class="rows">${people.map(p => html`<li><div><a href="${p.address}" dir="auto">${p.title}</a> <span class="by">${p.role}</span><p dir="auto">${p.excerpt}</p></div></li>`)}</ul>` }));
  for (const p of [...people, ...apart('people')]) { const mine = articles.filter(a => a.authors.includes(p.slug)), others = also(e => e.authors.includes(p.slug) || (e.of.show ?? []).some(n => e.of.fields.some(f => f.name === n && f.widget === 'relation' && f.collection === p.of.name) && [].concat(e.shown[n] ?? []).map(String).includes(p.slug))); put(`${p.address}index.html`, () => layout({ title: p.title, description: p.excerpt, address: p.address, active: home.people[0], index: p.listed, wide: true, entry: p, says: () => about.person(p), body: html`<div class="about"><p class="badge">${p.role ?? 'Writer'}</p><hgroup dir="auto"><h1>${p.title}</h1></hgroup>${p.body ? flow(p) : html`<p class="sub" dir="auto">${p.excerpt}</p>`}</div>${(mine.length > 0 || !others.length) && html`<section><h2>${many(mine.length, oneArticle)}</h2>${mine.length > 0 && cards(mine)}</section>`}${others}` })); }

  // A kind of the site's own: a page for each entry, with the fields cms.yml says to show, and a list of the ones everyone can see.
  for (const { of, to, list } of own) {
    for (const e of on.filter(e => e.of === of)) put(`${e.address}index.html`, () => { const facts = factsOf(e), src = pictured(e) && picture(e); return layout({ title: e.title, description: e.excerpt, address: e.address, active: to, index: e.listed, image: e.listed && src ? src : null, entry: e, body: html`<div class="entry">
<p class="badge">${e.gate ? `${e.fuller ? 'With more for' : 'Only for'} ${e.gate.label}` : to && list.length ? html`<a href="${to}">${of.label}</a>` : of.one}</p><hgroup dir="auto"><h1>${e.title}</h1>${typeof e.subtitle === 'string' && html`<p class="sub">${e.subtitle}</p>`}</hgroup>${chips(e)}
${src && html`<img class="own" src="${src}" alt="">`}${facts.length > 0 && html`<dl class="facts">${facts.map(([label, v]) => html`<div><dt>${label}</dt><dd dir="auto">${v}</dd></div>`)}</dl>`}${flow(e)}</div>` }); });
    if (to && list.length) put(`${to}index.html`, () => layout({ title: of.label, description: `${of.label} in ${name}.`, address: to, active: to, wide: list.some(pictured), body: html`<h1>${of.label}</h1>${of.event ? [['Coming up', list.filter(e => !isPast(e))], ['Past', list.filter(isPast)]].filter(([, l]) => l.length).map(([t, l]) => html`<section><h2>${t}</h2>${rows(l, 'h3')}</section>`) : rows(list)}` }));
  }

  // A gate's own front page: what's behind it. It's behind the gate too, so it may name them.
  for (const g of groups.list.filter(g => g.gate)) {
    const behind = on.filter(e => e.gate?.id === g.id).sort(newest), inside = behind.filter(e => !e.fuller), fuller = behind.filter(e => e.fuller), named = fuller.filter(e => !e.unlisted);   // one that's in no list isn't in this one
    // For the site's script, which offers the fuller version to people who can read it. It's behind the gate as well.
    put(`${g.gate}fuller.json`, () => JSON.stringify({ label: g.label, pages: Object.fromEntries(fuller.map(e => [e.fuller, e.address])) }));
    for (const e of behind) if (e.kind !== 'articles' && picture(e) === `${e.address}cover.svg`) put(`${e.address}cover.svg`, () => cover(e.slug));
    put(`${g.gate}index.html`, () => layout({ title: g.label, address: g.gate, index: false, wide: true, body: html`<div class="about"><p class="badge">Private area</p><h1>${g.label}</h1><p class="sub">${g.description}</p></div>${inside.length > 0 && cards(inside, 'h2')}${named.length > 0 && html`<section><h2>With more for you</h2><p>Others read these without the parts that are for ${g.label}.</p>${cards(named)}</section>`}${!inside.length && !named.length && html`<p>Nothing here yet.</p>`}` }));
  }

  if (cited.size) put('/sources/index.html', () => layout({ title: 'Sources', description: `The works ${name} cites, and where.`, address: '/sources/', active: '/sources/', body: html`<h1>Sources</h1><p class="sub">${many(cited.size, 'work')} we cite, and where.</p>
<ul class="rows">${inOrder(cited.values()).map(w => html`<li id="${w.anchor}"><div><span class="ref">${trusted(w.html)}</span><p>In ${w.by.map((e, i) => html`${i > 0 && ', '}<a href="${e.address}#${w.anchor}">${e.title}</a>`)}</p></div></li>`)}</ul>` }));

  put('/search/index.html', () => layout({ title: 'Search', address: '/search/', index: false, body: html`<h1>Search</h1><form id="search" role="search" action="/search/"><label for="q">Words to look for</label><input id="q" name="q" type="search" autocomplete="off"></form><p id="found" role="status"></p><ul class="rows" id="results"></ul><noscript><p>Search needs JavaScript. The <a href="${home.articles[0]}">list of ${oneArticle}s</a> doesn't.</p></noscript>` }));
  put('/search.json', () => JSON.stringify(everything.map(e => ({ url: e.address, kind: e.kind, ...((e.kind.startsWith('+') || e.kind === 'articles') && { of: e.of.one }), title: e.title, excerpt: e.excerpt, with: [...credits(e).map(a => personOf(a)?.title ?? a), ...e.tags.map(t => tagOf(t)?.title).filter(Boolean)].join(' '), text: e.text }))));

  function feed(title, address, list) {
    const when = t => new Date(t).toISOString(), dated = list.filter(a => a.at !== null).slice(0, 20);   // each entry must say when it's from, and a made-up day would be wrong
    return forXml(html`${trusted('<?xml version="1.0" encoding="utf-8"?>')}
<feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title><id>${origin + address}</id><link href="${origin + address}"/><link rel="self" href="${origin + address}feed.xml"/><updated>${when(dated[0]?.at ?? now)}</updated><author><name>${name}</name></author>
${dated.map(a => html`<entry><title>${a.title}</title><id>${origin + a.address}</id><link href="${origin + a.address}"/><updated>${when(a.at)}</updated>${credits(a).map(id => html`<author><name>${personOf(id)?.title ?? id}</name></author>`)}<summary>${a.excerpt}</summary><content type="html">${inFull(String(texts.get(a.address).body).replace(/<a class="cite"[^>]*>([\s\S]*?)<\/a>/g, '$1'), origin + a.address)}</content></entry>
`)}</feed>`);
  }
  put('/feed.xml', () => feed(name, '/', articles));
  put('/sitemap.xml', () => forXml(html`${trusted('<?xml version="1.0" encoding="utf-8"?>')}
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', home.articles[0], home.tags[0], home.people[0], ...(series.length ? [home.series[0]] : []), ...own.filter(o => o.to && o.list.length).map(o => o.to), ...(cited.size ? ['/sources/'] : []), ...everything.map(e => e.address)].map(a => html`<url><loc>${origin + a}</loc></url>`)}</urlset>`));
  put('/robots.txt', () => `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
  put('/404.html', () => layout({ title: 'Page not found', address: '/404.html', index: false, body: html`<h1>Nothing at this address</h1><p class="sub">It may have moved, or never been here.</p><p>Try the <a href="${home.articles[0]}">list of ${oneArticle}s</a>, or <a href="/search/">search</a>.</p>` }));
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
    return { title: e.title, subtitle: e.subtitle, by: credits(e).map(id => personOf(id)?.title ?? id).join(', '), body: trusted(inFull(whole, origin + address, 'href', /^#/)) };
  };
  return { files, copies, problems: [...new Set(problems)], notes: [...new Set(notes)], alone };
}
