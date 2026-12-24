/* cms.inator: entries from a WordPress export (Tools → Export → All content: one XML file). What's in it that readers never saw stays out: emails, login
   names, passwords, comments, and, unless they're asked for, drafts and private posts. No file or network access here; runs anywhere. */
import { decode, htmlToMarkdown, wordsIn } from './html.js';
import { readDate } from '../content/dates.js';
import { slugFrom } from '../editor/entry.js';

const XML = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }, plain = s => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, x, d, n) => (n ? XML[n] ?? all : decode(all)));
/** The XML's tree: { name, attrs, kids, text }. Throws if it isn't whole. It knows no DTDs, so nothing in one can grow or fetch anything. */
export function readXml(xml) {
  const root = { name: '', attrs: {}, kids: [], text: '' }, open = [root], TAG = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y, bad = () => { throw new Error('That isn\'t a whole WordPress export. Export it again, and give the file as it comes.'); }; let at = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < xml.length) {
    const lt = xml.indexOf('<', at), here = open.at(-1); here.text += plain(xml.slice(at, lt < 0 ? xml.length : lt)); if (lt < 0) break;
    const skip = (start, end) => { if (!xml.startsWith(start, lt)) return false; const e = xml.indexOf(end, lt + start.length); if (e < 0) bad(); at = e + end.length; return xml.slice(lt + start.length, e); };
    const cdata = skip('<![CDATA[', ']]>'); if (cdata !== false) { here.text += cdata; continue; }
    if (skip('<!--', '-->') !== false || skip('<?', '?>') !== false) continue;
    TAG.lastIndex = lt; const m = TAG.exec(xml); if (!m) bad(); at = TAG.lastIndex;
    if (m[1]) { if (open.length < 2 || here.name !== m[2]) bad(); open.pop(); continue; }
    const node = { name: m[2], attrs: Object.fromEntries([...m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(a => [a[1], plain(a[2] ?? a[3])])), kids: [], text: '' }; here.kids.push(node);
    if (!m[4]) { if (open.length > 50) bad(); open.push(node); }
  }
  if (open.length > 1) bad();
  return root;
}

const tidy = s => String(s ?? '').replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim(), title = s => tidy(wordsIn(String(s ?? ''))), isDate = s => /^(?!0000)\d{4}-/.test(s) && readDate(s.slice(0, 10)) !== null;
/** An address without what doesn't matter for telling two apart. */
const bare = u => u.trim().replace(/^https?:/i, '').replace(/^\/\/(www\.)?/i, '//').replace(/#.*$/, '').replace(/\/(?=\?|$)/, '').toLowerCase();

/** Each stretch from `[name …]` to `[/name]`, or `[name …]` alone, given to `make(attrs, inside)`. */
function shortcode(text, name, make, closed) {
  let out = '', at = 0; const low = text.toLowerCase();
  for (;;) {
    const a = low.indexOf('[' + name, at); if (a < 0) break;
    const b = text.indexOf(']', a), next = text[a + name.length + 1]; if (b < 0) break;
    if (!/[\s\]]/.test(next)) { out += text.slice(at, a + 1); at = a + 1; continue; }
    const z = closed ? low.indexOf(`[/${name}]`, b) : b; if (z < 0) break;
    const attrs = Object.fromEntries([...text.slice(a, Math.min(b, a + 2000)).matchAll(/([a-z_]+)=(?:"([^"]*)"|'([^']*)'|([^\s\]"']+))/gi)].map(m => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]]));
    out += text.slice(at, a) + make(attrs, closed ? text.slice(b + 1, z) : ''); at = closed ? z + name.length + 3 : b + 1;
  }
  return out + text.slice(at);
}

/**
 * What's in an export, as it was: { site, posts, tags, people, left }. Posts that weren't public have `off`: why. Nothing private is kept
 * from here on but that: no login, email, password, or comment.
 */
export function readExport(xml) {
  const channel = readXml(xml).kids.find(k => k.name === 'rss')?.kids.find(k => k.name === 'channel'); if (!channel?.kids.some(k => k.name === 'wp:wxr_version')) throw new Error('That isn\'t a WordPress export. In WordPress, it\'s Tools, Export, All content.');
  const get = (n, name) => n.kids.find(k => k.name === name)?.text ?? '', all = (n, name) => n.kids.filter(k => k.name === name), left = new Map(), leave = what => left.set(what, (left.get(what) ?? 0) + 1);
  const logins = new Map(), terms = new Map(), people = [];
  for (const a of all(channel, 'wp:author')) {
    const login = get(a, 'wp:author_login'), shown = tidy(get(a, 'wp:author_display_name')), full = tidy(`${get(a, 'wp:author_first_name')} ${get(a, 'wp:author_last_name')}`);
    // A login name is half of a way in, and WordPress shows it as the author's name until someone changes that.
    const name = [shown, full].find(n => n && n.toLowerCase() !== login.toLowerCase() && !n.includes('@')) ?? null; logins.set(login, people.length); people.push({ name });
  }
  const term = (kind, slug, name, about) => { slug = decodeURIComponentSafe(slug); const k = `${kind}/${slug}`; if (!terms.has(k)) terms.set(k, { slug, name: title(name) || slug, about: title(about) }); return k; };
  for (const c of all(channel, 'wp:category')) term('category', get(c, 'wp:category_nicename'), get(c, 'wp:cat_name'), get(c, 'wp:category_description'));
  for (const c of all(channel, 'wp:tag')) term('post_tag', get(c, 'wp:tag_slug'), get(c, 'wp:tag_name'), get(c, 'wp:tag_description'));
  const posts = [], files = new Map();
  for (const item of all(channel, 'item')) {
    const type = get(item, 'wp:post_type'), status = get(item, 'wp:status'), id = get(item, 'wp:post_id'), meta = Object.fromEntries(all(item, 'wp:postmeta').map(m => [get(m, 'wp:meta_key'), get(m, 'wp:meta_value')]));
    if (type === 'attachment') { files.set(id, { url: get(item, 'wp:attachment_url').trim(), alt: tidy(meta._wp_attachment_image_alt), caption: title(get(item, 'excerpt:encoded')) }); continue; }
    if (type !== 'post' && type !== 'page') { if (!['revision', 'nav_menu_item', 'custom_css', 'customize_changeset', 'oembed_cache', 'wp_global_styles', 'wp_navigation'].includes(type)) leave(`"${tidy(type).slice(0, 40)}"`); continue; }
    if (['trash', 'auto-draft', 'inherit'].includes(status)) { if (status === 'trash') leave('in the trash'); continue; }
    const comments = all(item, 'wp:comment').length; if (comments) left.set('comments', (left.get('comments') ?? 0) + comments);
    // Anything but these two is off. A status nobody knows is too, and one to come with no day it comes: without its date, it would be public at once.
    const date = get(item, 'wp:post_date').trim(), off = get(item, 'wp:post_password') ? 'behind a password' : status === 'publish' || (status === 'future' && isDate(date)) ? null : status === 'future' ? 'scheduled with no date' : status === 'private' ? 'private' : 'a draft';
    posts.push({ id, type, off, title: title(get(item, 'title')), link: get(item, 'link').trim(), slug: decodeURIComponentSafe(get(item, 'wp:post_name')), date: isDate(date) ? date.slice(0, 10) : null, sticky: get(item, 'wp:is_sticky') === '1', html: get(item, 'content:encoded'), excerpt: title(get(item, 'excerpt:encoded')),
      author: logins.get(get(item, 'dc:creator')) ?? null, cover: meta._thumbnail_id ?? null, terms: [...new Set(all(item, 'category').filter(c => ['category', 'post_tag'].includes(c.attrs.domain) && c.attrs.nicename !== 'uncategorized').map(c => term(c.attrs.domain, c.attrs.nicename ?? '', c.text, '')))] });
  }
  return { site: { title: title(get(channel, 'title')), url: (get(channel, 'wp:base_blog_url') || get(channel, 'link')).trim() }, posts, terms, people, files, left };
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

/** The pictures its entries use that are the old site's own, by address, each with the names it might have in a copy of the uploads folder, best first. */
export function uploadOf(src, url) {
  const to = URL.parse(decode(src), url), from = URL.parse(url); if (!to || !from || to.host.replace(/^www\./, '') !== from.host.replace(/^www\./, '')) return null;
  const m = /\/wp-content\/uploads\/(.+\.[a-z0-9]{2,5})$/i.exec(decodeURIComponentSafe(to.pathname)); if (!m) return null;
  return [m[1].replace(/-\d{1,5}x\d{1,5}(?=\.[a-z0-9]+$)/i, ''), m[1]].filter((n, i, all) => all.indexOf(n) === i);
}

/**
 * Plan the entries. `taken(kind, slug)`: whether the site has one already, or can't have one called that. `people`, `tags`: the site's own, { slug, name }. `pictures`:
 * where each of the old site's pictures is now, by its address, as Map. `drafts`: bring what wasn't public too, off the site.
 * `old(path)`: an old address as the site can keep it, or null.
 * @returns {{ entries: Array<{ kind, slug, values, body, from, notes }>, there: string[], off: Map<string, number>, used: Set<string>, moved: Array<[string, string]>, notes: string[] }}
 */
export function planImport(from, { taken, people = [], tags = [], addressOf, pictures = new Map(), drafts = false, old = () => null }) {
  const entries = [], off = new Map(), there = [], moved = [], used = new Set(), notes = [], names = new Map(), url = from.site.url;
  const slugFor = (kind, ...wanted) => { const base = wanted.map(w => slugFrom(String(w ?? ''))).find(Boolean) ?? kind; for (let n = 1; ; n++) { const s = n > 1 ? `${base}-${n}` : base; if (!names.has(`${kind}/${s}`)) { names.set(`${kind}/${s}`, true); return s; } } };
  const chosen = []; for (const p of from.posts) { if (p.off && !drafts) { off.set(p.off, (off.get(p.off) ?? 0) + 1); continue; } const kind = p.type === 'page' ? 'pages' : 'articles', slug = slugFor(kind, p.slug, p.title, `${p.type}-${p.id}`); chosen.push({ p, kind, slug }); }
  const now = new Map(); for (const { p, kind, slug } of chosen) if (!p.off) for (const l of [p.link, `${url}/?p=${p.id}`, `${url}/?page_id=${p.id}`]) if (l) now.set(bare(l), addressOf(kind, slug));
  // The same name is taken for the same byline or tag, and said. Anything less is a new one.
  const keep = (link, now_) => { const u = URL.parse(link), at = u && u.host === URL.parse(url)?.host && !u.search ? old(u.pathname) : null; return at && at !== now_ ? at : null; }, base = url.replace(/\/+$/, '');
  const persons = new Map(), topics = new Map(), same = (list, name) => list.find(x => tidy(x.name).toLowerCase() === name.toLowerCase());
  const person = i => { if (i === null) return null; if (!persons.has(i)) { const { name } = from.people[i], had = name && same(people, name); if (had) { notes.push(`${name} is already in the site's people, so their articles go to that byline.`); persons.set(i, had.slug); } else {
    const n = name ?? `Author ${i + 1}`; if (!name) notes.push(`"${n}" stands for someone whose WordPress name was their login or email. Change it in the site's people.`); let slug; do slug = slugFor('people', n); while (taken('people', slug)); persons.set(i, slug); entries.push({ kind: 'people', slug, values: { name: n }, body: '', from: n, notes: [] }); } } return persons.get(i); };
  const topic = k => { const t = from.terms.get(k), key = t.name.toLowerCase(); if (!topics.has(key)) { const had = same(tags, t.name); if (had) topics.set(key, had.slug); else { let slug; do slug = slugFor('tags', t.slug, t.name); while (taken('tags', slug)); topics.set(key, slug); entries.push({ kind: 'tags', slug, values: { title: t.name, summary: t.about || undefined }, body: '', from: t.name, notes: [] }); } }
    // Two of one name, a category and a tag, had an address each. The export doesn't say what those began with, so these are the ones WordPress uses unless it's told otherwise.
    const e = entries.find(x => x.kind === 'tags' && x.slug === topics.get(key)), o = e && keep(`${base}/${k.startsWith('category/') ? 'category' : 'tag'}/${t.slug}/`, addressOf('tags', e.slug)); if (o && !e.values.formerly?.includes(o)) e.values.formerly = [...e.values.formerly ?? [], o];
    return topics.get(key); };
  for (const { p, kind, slug } of chosen) {
    if (taken(kind, slug)) { there.push(`${kind}/${slug}`); continue; }
    const mine = new Set(), picture = (src, attrs = {}) => { const names_ = uploadOf(src, url), id = /\bwp-image-(\d+)\b/.exec(attrs.class ?? '')?.[1], alt = from.files.get(id)?.alt; if (names_) used.add(src); const at = pictures.get(src); if (names_ && !at) mine.add('a picture that still comes from the old site'); const full = URL.parse(src, url); return full && { src: at ?? full.href, alt }; };
    const link = h => { const full = URL.parse(h, p.link || url); if (h.startsWith('#') || !full) return h; const to = now.get(bare(full.href)); if (to) return to + full.hash; if (full.host === URL.parse(url)?.host) mine.add('a link to a page of the old site that isn\'t coming along'); return full.href; };
    let html = p.html; const blocks = html.includes('<!-- wp:'); if (/<!-- wp:block\s/.test(html)) mine.add('a reused block, whose words aren\'t in the post, so they\'re missing here');
    html = shortcode(html, 'caption', (a, inside) => { const e = inside.search(/<\/a>|<img[^>]*>(?![\s\S]{0,20}<\/a>)/i), cut = e < 0 ? 0 : inside.indexOf('>', e) + 1; return `<figure>${inside.slice(0, cut)}<figcaption>${inside.slice(cut) || a.caption || ''}</figcaption></figure>`; }, true);
    html = shortcode(html, 'embed', (a, inside) => `<figure>${inside}</figure>`, true);
    html = shortcode(html, 'gallery', a => (a.ids ?? '').split(',').map(id => from.files.get(id.trim())).filter(Boolean).map(f => `<figure><img src="${f.url.replace(/"/g, '%22')}" alt="${f.alt.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"><figcaption>${f.caption.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</figcaption></figure>`).join(''), false);
    const codes = new Map(); for (const m of html.matchAll(/\[(\/?)([a-z][a-z0-9_-]{2,40})(\s+[a-z_-]+=[^\]\n]{0,500})?\]/gi)) codes.set(m[2], codes.get(m[2]) || !!(m[1] || m[3]));
    for (const [name, sure] of codes) if (sure) mine.add(`a plugin's [${name}], left as it was typed`);
    const { text, notes: said } = htmlToMarkdown(html, { paragraphs: !blocks, link, picture }), cover = from.files.get(p.cover)?.url, image = cover && picture(cover)?.src;
    if (!p.title) mine.add('no title');
    entries.push({ kind, slug, from: p.title || p.link, body: text, notes: [...said, ...mine], values: { title: p.title || `Untitled ${p.id}`, excerpt: p.excerpt || undefined, published: p.date ?? undefined, ...(kind === 'articles' && { authors: [person(p.author)].filter(Boolean), tags: p.terms.length ? [...new Set(p.terms.map(topic))] : undefined, featured: p.sticky || undefined }), image: image || undefined, draft: p.off ? true : undefined, formerly: !p.off && keep(p.link, addressOf(kind, slug)) ? [keep(p.link, addressOf(kind, slug))] : undefined } });
    if (!p.off && p.link) moved.push([p.link, addressOf(kind, slug)]);
  }
  return { entries, there, off, used, moved, notes };
}
