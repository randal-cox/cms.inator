// What public pages tell search engines: right, safe with any words, and never more than the page itself shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEntry } from '../src/content/entries.js';
import { buildSite } from '../src/site/build.js';
import { findLeaks } from '../src/content/leaks.js';
import { readSite } from '../tools/read-site.js';
import { options } from '../demo/site/cms/host.js';

const s = readSite('demo'), of = s.site.collection('articles'), O = 'https://example.org';
const build = (front = null, body = 'Words.', more = {}) => buildSite({ ...s, entries: [...s.entries, ...(front === null ? [] : [{ collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\n${front}\n---\n${body}`) }])], render: options.render, now: Date.UTC(2026, 11, 23), origin: O, ...more });
const RE = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, said = page => [...page.matchAll(RE)].map(m => JSON.parse(m[1])), graph = page => said(page)[0]['@graph'], kind = (page, k) => graph(page).find(x => x['@type'] === k);
const pages = files => [...files].filter(([p]) => p.endsWith('.html')), unescape = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

test('an article says what it is, by whom, when, and where it belongs', () => {
  const { files } = build(); let withAuthor = 0, inSeries = 0;
  for (const [p, t] of pages(files).filter(([p]) => /^\/articles\/[^/]+\/index/.test(p) && !s.groups.gatesFor(p).length && !p.includes('press-notes'))) {
    const a = kind(t, 'Article'), url = O + p.replace('index.html', ''); assert.equal(said(t).length, 1, p); assert.equal(a.url, url); assert.ok(t.includes(`<link rel="canonical" href="${url}">`)); assert.equal(a.headline, unescape(/<h1>([^<]*)<\/h1>/.exec(t)[1]));
    assert.equal(a.datePublished, /<p class="by">[\s\S]*?datetime="([^"]+)"/.exec(t)[1]); assert.match(a.image[0], /^https:\/\//); assert.equal(graph(t).at(-1).itemListElement.at(-1).item, url); if (a.author) withAuthor++; if (a.isPartOf.length > 1) inSeries++;
    for (const w of a.author ?? []) { assert.ok(t.includes(w.name)); if (w.url) assert.ok(files.has(w.url.slice(O.length) + 'index.html'), w.url); }
  }
  assert.ok(withAuthor > 10 && inSeries > 1, `${withAuthor} ${inSeries}`);
  assert.match(kind(files.get('/index.html'), 'WebSite').potentialAction.target.urlTemplate, /^https:\/\/example\.org\/search\/\?q=\{words\}$/);
  const person = [...files.keys()].find(p => /^\/people\/[^/]+\/index/.test(p) && !s.groups.gatesFor(p).length); assert.equal(kind(files.get(person), 'ProfilePage').mainEntity['@type'], 'Person');
});

test('only pages anyone can find have it: not a restricted one, a preview, or one that isn\'t to be listed', () => {
  const { files } = build(); for (const [p, t] of pages(files)) if (s.groups.gatesFor(p).length || t.includes('content="noindex"')) assert.equal(said(t).length, 0, p);
  const shown = build('title: Odd\npublished: 2026-12-01', 'Words.', { preview: { collection: 'articles', slug: 'odd', back: '/', pictureAt: () => null } }).files; for (const [p, t] of pages(shown)) assert.equal(said(t).length, 0, p);
});

test('nothing for some readers only gets in: words, a person, a series, or a tag', () => {
  const { files } = build('title: Odd\npublished: 2026-12-01\nauthors: [hidden-person]\ntags: [hidden-tag]', 'Open words.\n\n{only members}\nZanzibarish.\n{end only}', { unnamed: ['hidden-person'] }), t = files.get('/articles/odd/index.html'), a = kind(t, 'Article');
  assert.equal(a.author, undefined); assert.equal(a.keywords, undefined); assert.ok(!/Zanzibarish|hidden-/.test(t)); assert.equal(said(files.get('/members/articles/odd/index.html')).length, 0); assert.match(files.get('/members/articles/odd/index.html'), /Zanzibarish/);
  const hidden = s.entries.filter(e => /^(?!public)/.test(e.entry.values.visibility ?? 'public')).map(e => String(e.entry.values.title ?? e.entry.values.name)); assert.ok(hidden.length > 1);
  for (const [p, page] of pages(files)) for (const h of hidden) assert.ok(!said(page).some(x => JSON.stringify(x).includes(JSON.stringify(h).slice(1, -1))), `${p}: ${h}`);
});

test('no title or excerpt can end the script or start another', () => {
  for (const nasty of ['</script><script>alert(1)</script>', '<!-- <script>', 'a "b" \\ c', 'ends in \\', '\\"\\\\"<', '{{x}} & é $& \'']) {
    const t = build(`title: ${JSON.stringify(nasty)}\nexcerpt: ${JSON.stringify(nasty)}\npublished: 2026-12-01`).files.get('/articles/odd/index.html'); assert.equal(kind(t, 'Article').headline, nasty); assert.equal(kind(t, 'Article').description, nasty); assert.ok(!t.includes('alert(1)</script>')); assert.equal((t.match(/<script/g) ?? []).length, 3, nasty);
  }
  for (const front of ['title: 12\npublished: soon', 'title: Odd\nexcerpt: [a, b]\nauthors: 5\ntags: x', 'title: Odd\nimage: 7']) assert.ok(kind(build(front + (front.includes('published') ? '' : '\npublished: 2026-12-01')).files.get('/articles/odd/index.html') ?? build().files.get('/articles/reading-the-tide/index.html'), 'Article').headline);
});

test('the leak check reads it too', () => {
  const { files, copies } = build(), of = extra => findLeaks({ ...s, media: s.site.media, others: [...copies.keys()], files: [...files].map(([path, text]) => ({ path, text: path === '/index.html' ? text.replace('"@type":"WebSite"', `$&${extra}`) : text })) });
  const words = s.entries.find(e => e.slug === 'the-long-listen').entry.body.split('\n\n').find(p => /^[A-Z]/.test(p) && p.length > 80); assert.deepEqual(of(''), []); assert.match(of(`,"x":${JSON.stringify(words)}`).join(), /index\.html.*the-long-listen/);
});
