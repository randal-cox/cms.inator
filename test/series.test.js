// A series: articles to read in order, by whoever may read them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEntry } from '../src/content/entries.js';
import { findLeaks } from '../src/content/leaks.js';
import { fieldsFor } from '../src/editor/entry.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { startDemo } from '../demo/start.js';
import { options } from '../demo/site/cms/host.js';
import { newBrowser, ORIGIN } from './browser.js';

const s = readSite('demo'), NOW = Date.UTC(2026, 11, 23);
const entry = (kind, slug, front, body = 'Text.') => { const collection = s.site.collection(kind); return { collection, slug, path: `content/${kind}/${slug}.md`, entry: readEntry(collection, `---\ntitle: The ${slug}\n${front}\n---\n${body}\n`) }; };
const build = entries => { const r = buildSite({ ...s, entries, render: options.render, now: NOW, origin: 'https://example.org' }); assert.deepEqual(r.problems.filter(p => !p.startsWith('The menu\'s "/series/"')), []); return r; };
const without = kind => s.entries.filter(e => e.collection.name !== kind);
const turns = page => [...page.matchAll(/<a rel="(prev|next)" href="([^"]+)"><span>([^<]*)/g)].map(m => m.slice(1).join(' '));

test('the demo\'s series: a page in order, the list, and the way from part to part', () => {
  const { files } = build(s.entries), page = files.get('/series/after-dark/index.html');
  assert.deepEqual([...page.matchAll(/<h3><a href="([^"]+)"/g)].map(m => m[1]), ['/articles/night-ferry/', '/articles/small-lights/', '/articles/the-lamp-room/']);
  const middle = files.get('/articles/small-lights/index.html'); assert.match(middle, /Part 2 of 3 in the series <a href="\/series\/after-dark\/">/);
  assert.deepEqual(turns(middle), ['prev /articles/night-ferry/ After dark, part 1', 'next /articles/the-lamp-room/ After dark, part 3']);
  assert.deepEqual(turns(files.get('/articles/the-lamp-room/index.html')), ['prev /articles/small-lights/ After dark, part 2'], 'nothing says there is more');
  for (const f of ['/index.html', '/series/index.html', '/sitemap.xml', '/search.json']) assert.match(files.get(f), /\/series\/after-dark\//, f);
});

test('a part for some readers is named and counted only for them', () => {
  const { files } = build(s.entries);
  for (const [p, t] of files) if (!s.groups.gatesFor(p).length) assert.ok(!/long-listen|long listen/i.test(t), p);
  const inside = files.get('/members/articles/the-long-listen/index.html'); assert.match(inside, /Part 4 of 4 in the series/); assert.deepEqual(turns(inside), ['prev /articles/the-lamp-room/ After dark, part 3']);
  assert.deepEqual(findLeaks({ ...s, media: s.site.media, files: [...files].map(([path, text]) => ({ path, text })), others: [] }), []);
});

test('a restricted or unlisted series isn\'t named by its public parts, and one group\'s series doesn\'t name another\'s', () => {
  const hidden = v => entry('series', 'hush', `parts: [night-ferry, the-long-listen, plans-for-the-spring-issue]\nvisibility: ${v}`);
  const { files } = build([...without('series'), hidden('members')]);
  for (const [p, t] of files) if (!s.groups.gatesFor(p).length) assert.ok(!/hush/.test(t), p);
  assert.ok(!files.has('/series/index.html')); assert.ok(!files.get('/index.html').includes('Series'));
  const page = files.get('/members/series/hush/index.html'); assert.match(page, /The long listen/); assert.match(page, /Night ferry/); assert.ok(!/spring/i.test(page));
  assert.match(files.get('/members/articles/the-long-listen/index.html'), /Part 2 of 2/); assert.ok(!files.get('/curators/articles/plans-for-the-spring-issue/index.html').includes('hush'));
  const un = build([...without('series'), hidden('unlisted')]).files; assert.ok(un.has('/series/hush/index.html')); for (const [p, t] of un) if (p !== '/series/hush/index.html') assert.ok(!/\/hush\//.test(t), p);
});

test('odd lists: a part twice, one that isn\'t there, one off the site, none, and an article in two series', () => {
  const { files } = build([...without('series'), entry('series', 'a', 'parts: [night-ferry, night-ferry, nowhere, ten-best-anchors, first-swim-of-the-year, small-lights]'), entry('series', 'b', 'parts: small-lights'), entry('series', 'c', 'order: 1'), entry('series', 'd', 'parts: [small-lights, night-ferry]')]);
  assert.match(files.get('/series/a/index.html'), /2 parts/); assert.match(files.get('/series/b/index.html'), /1 part</); assert.match(files.get('/series/c/index.html'), /0 parts/);
  const page = files.get('/articles/small-lights/index.html'); assert.match(page, /Part 2 of 2 in the series <a href="\/series\/a\/"/); assert.match(page, /Part 1 of 1 in the series <a href="\/series\/b\/"/);
  assert.deepEqual(turns(page), ['prev /articles/night-ferry/ The a, part 1', 'next /articles/night-ferry/ The d, part 2']);
  const none = build(without('series')).files; assert.ok(!none.has('/series/index.html')); assert.match(none.get('/articles/small-lights/index.html'), /Before this/);
});

test('in the CMS: parts can be put in order, a new address follows into the series, and only editors start one', async () => {
  const c = s.site.collection('series'); assert.equal(fieldsFor(c, { groups: [], people: 'people', entries: {} }).find(f => f.name === 'parts').ordered, true);
  const site = await startDemo({ origin: ORIGIN }), as = async who => { const b = newBrowser(site); await b.signIn(`${who}@example.org`); return b; };
  const cleo = await as('cleo'), colin = await as('colin');
  const start = b => b.put('/cms/api/entry/series/new-one', { text: '---\ntitle: New one\nparts: [night-ferry]\n---\nHello.\n', sha: null });
  assert.equal((await start(colin)).status, 403); assert.equal((await start(cleo)).status, 200);
  assert.match((await cleo.get('/cms/preview/series/new-one')).text, /1 part</);
  const { sha } = JSON.parse((await cleo.get('/cms/api/entry/articles/small-lights')).text), moved = await cleo.post('/cms/api/entry/articles/small-lights/act', null, { json: { action: 'rename', sha, to: 'two-lights' } });
  assert.equal(moved.status, 200, moved.text);
  const now = await newBrowser(site).get('/series/after-dark/'); assert.match(now.text, /\/articles\/two-lights\//); assert.match(now.text, /3 parts/);
});
