// Old addresses lead to the new ones, and can't get in the way of the site, or tell of anything private.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { oldAddress } from '../src/content/old-address.js';
import { readEntry } from '../src/content/entries.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { options } from '../demo/site/cms/host.js';
import { newBrowser, ORIGIN } from './browser.js';

const s = readSite('demo'), of = s.site.collection('articles'), ask = { groups: s.groups, media: s.site.media };
const build = (...list) => buildSite({ ...s, entries: [...s.entries, ...list.map(([slug, front, body = 'Words.']) => ({ collection: of, slug, path: slug, entry: readEntry(of, `---\ntitle: ${slug}\npublished: 2026-12-01\n${front}\n---\n${body}`) }))], render: options.render, now: Date.UTC(2026, 11, 24), origin: 'https://example.org' });

test('which addresses can be kept', () => {
  for (const [a, b, f] of [['/2024/05/x/', '/2024/05/x/'], ['/2024/05/x', '/2024/05/x/'], ['/old/x.html', '/old/x.html', '/old/x.html'], ['/%D0%BC%D0%B8%D1%80/', '/мир/'], ['/a%20b/', null], ['/Blog/It\'s/', "/Blog/It's/"]]) assert.deepEqual(oldAddress(a, ask), b && { address: b, file: f ?? `${b}index.html` }, a);
  for (const a of ['', '/', '//evil.example/', 'x', 'https://x.example/', '/../x/', '/a/../b/', '/%2e%2e/x/', '/a//b/', '/a?b/', '/a%3Fb/', '/a#b', '/a\\b/', '/.git/', '/_headers', '/robots.txt', '/feed.xml', '/x.js', '/a.b/c/', '/x.html/', '/cms/', '/CMS/x/', '/account/', '/theme/site/', '/api/x/', '/you/', '/search/', '/uploads/x/', '/Uploads/x/', '/members/x/', '/members', '/Members/x/', '/%6dembers/x/', '/a"b/', '/a<b>/', '/a;b/', '/a\u200b/', '/' + 'x'.repeat(201) + '/', '/a'.repeat(13), 7, null, ['/x/']]) assert.equal(oldAddress(a, ask), null, String(a));
});

test('an old address sends readers on, and a page that\'s there now stays', () => {
  const { files, problems } = build(['odd', 'formerly: [/2024/05/odd/, /old/odd.html, older, /about/, /About/, /tags/tides/, /index.html, /404.html, "/x/\\"><script>/"]'], ['two', 'formerly: [/2024/05/odd/, /old/, /2024/05/ODD/, /old/odd.html/, /2024/]']); assert.deepEqual(problems, []);
  for (const f of ['/2024/05/odd/index.html', '/old/odd.html', '/articles/older/index.html']) { assert.match(files.get(f), /http-equiv="refresh" content="0; url=\/articles\/odd\/"/, f); assert.match(files.get(f), /canonical" href="https:\/\/example\.org\/articles\/odd\/"/); assert.match(files.get(f), /noindex/); }
  const plain = build().files; for (const f of ['/about/index.html', '/tags/tides/index.html', '/404.html']) assert.equal(files.get(f), plain.get(f), f); assert.ok(!/Moved/.test(files.get('/index.html'))); assert.ok(!files.has('/About/index.html') && !files.has('/2024/05/ODD/index.html')); assert.match(files.get('/old/index.html'), /articles\/two/);
  const all = [...files.keys()].map(f => f.toLowerCase()); assert.equal(new Set(all).size, all.length); for (const f of all) for (const g of all) assert.ok(!g.startsWith(f + '/'), `${f} is a file and a folder`); assert.ok(![...files.keys()].some(f => /script|"/.test(f)));
});

test('a private entry\'s old address says nothing, and one with more for some leads everyone to what they may read', () => {
  const shut = build(['odd', 'visibility: members\nformerly: [/2024/05/odd/, older]']), text = [...shut.files].filter(([p]) => !s.groups.gatesFor(p).length); assert.ok(!text.some(([p, t]) => /2024|older/.test(p) || /articles\/odd/.test(t)));
  assert.ok(shut.files.has('/members/articles/older/index.html'));
  const part = build(['odd', 'formerly: [/2024/05/odd/]', 'Open.\n\n{only members}\nMore.\n{end only}']); assert.match(part.files.get('/2024/05/odd/index.html'), /url=\/articles\/odd\/"/); assert.ok(![...part.files].some(([p, t]) => !s.groups.gatesFor(p).length && /members\/articles\/odd/.test(t)));
  for (const front of ['draft: true\n', 'trashed: 2026-12-01\n']) assert.ok(!build(['odd', `${front}formerly: [/2024/05/odd/]`]).files.has('/2024/05/odd/index.html')); assert.ok(!build(['odd', 'formerly: [/2024/05/odd/]\npublished: 2030-01-01']).files.has('/2024/05/odd/index.html'));
});

test('it works on a running site, and lasts when the article moves again', async () => {
  const site = await startDemo({ origin: ORIGIN }), b = newBrowser(site), at = '/cms/api/entry/articles/reading-the-tide'; await b.signIn('cleo@example.org');
  const seen = JSON.parse((await b.get(at)).text), saved = JSON.parse((await b.put(at, { text: seen.text.replace('---\n', '---\nformerly: [/2019/tide/]\n'), sha: seen.sha })).text); assert.ok(saved.sha, saved.error);
  assert.equal((await b.post(`${at}/act`, null, { json: { action: 'publish', sha: saved.sha } })).status, 200); const out = newBrowser(site); assert.match((await out.get('/2019/tide/')).text, /url=\/articles\/reading-the-tide\//);
  const now = JSON.parse((await b.get(at)).text), moved = await b.post('/cms/rename/articles/reading-the-tide', { to: 'the-tide', sha: now.sha }); assert.ok(moved.status < 400, moved.text);
  for (const a of ['/2019/tide/', '/articles/reading-the-tide/']) assert.match((await out.get(a)).text, /url=\/articles\/the-tide\//, a);
});
