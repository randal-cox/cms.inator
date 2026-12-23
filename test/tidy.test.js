// The trash, renaming with a redirect, and one change to several entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { blobSha } from '../src/server/github.js';
import { inTrash, standing } from '../src/site/build.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text, sha = null, more = {}) => json(await b.put('/cms/api/entry/' + p, { text, sha, ...more }));
    b.act = async (p, action, more = {}) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, ...more } }));
    b.several = async (name, action, slugs, more = {}) => b.post(`/cms/content/${name}`, new URLSearchParams([['action', action], ...Object.entries(more), ...await Promise.all(slugs.map(async s => ['pick', `${(await b.open(`${name}/${s}`)).sha} ${s}`]))]));
  }
  return { site, hub: site.hub, as, out: newBrowser(site) };
}
const FERRY = 'articles/night-ferry', PAGE = '/articles/night-ferry/';

test('the trash: off the site and out of the lists, but nothing is lost', async () => {
  const { hub, out, as: { cleo } } = await start('cleo'), before = await cleo.open(FERRY);
  const gone = await cleo.act(FERRY, 'trash');
  assert.deepEqual([gone.status, gone.trashed, gone.mayEdit, gone.onSite, gone.actions], [200, true, false, 'off', ['untrash']]);
  assert.equal((await out.get(PAGE)).status, 404);
  assert.ok(!(await cleo.get('/cms/content/articles')).text.includes('/cms/edit/articles/night-ferry'));
  assert.match((await cleo.get('/cms/content/articles?status=trash')).text, /\/cms\/edit\/articles\/night-ferry/);
  assert.ok(!JSON.parse((await cleo.get('/cms/api/site')).text).entries.articles.some(a => a.slug === 'night-ferry'), 'not offered as a choice');
  assert.match(hub.file('content/articles/night-ferry.md'), /^draft: true$/m, 'off the site for a host that doesn\'t know about the trash');
  assert.equal((await cleo.save(FERRY, before.text, gone.sha)).status, 409, 'not edited while it\'s there');
  const back = await cleo.act(FERRY, 'untrash');
  assert.deepEqual([back.trashed, back.onSite, back.mayEdit], [false, 'off', true], 'back, but not on the site until someone says so');
  await cleo.act(FERRY, 'republish');
  assert.equal((await out.get(PAGE)).status, 200);
  assert.equal((await cleo.open(FERRY)).text, before.text, 'exactly as it was');
});

test('only someone who may publish an entry can move it to the trash, and saving can\'t sneak it there', async () => {
  const { as: { colin, wren, cleo } } = await start('colin', 'wren', 'cleo');
  assert.equal((await wren.act(FERRY, 'trash')).status, 403);
  assert.equal((await colin.act('articles/the-names-of-mud', 'trash')).status, 409, 'his own, but he can\'t publish');
  const e = await cleo.open(FERRY);
  assert.equal((await cleo.save(FERRY, e.text.replace('---\n', '---\ntrashed: 2026-01-01\n'), e.sha)).status, 400);
});

test('a new address: the page moves, the old one sends readers on, and its history comes too', async () => {
  const { hub, out, as: { cleo } } = await start('cleo'), old = await cleo.open(FERRY + '/history');
  const r = await cleo.act(FERRY, 'rename', { to: 'the-night-boat' });
  assert.deepEqual([r.status, r.slug, r.address, r.draft], [200, 'the-night-boat', '/articles/the-night-boat/', false]);
  assert.match((await out.get('/articles/the-night-boat/')).text, /<h1>Night ferry/);
  const left = await out.get(PAGE);
  assert.equal(left.status, 200); assert.match(left.text, /http-equiv="refresh" content="0; url=\/articles\/the-night-boat\/"/);
  assert.ok(!(await out.get('/sitemap.xml')).text.includes('night-ferry'));
  assert.equal(hub.file('content/articles/night-ferry.md'), undefined); assert.ok(![...hub.branches.keys()].some(b => b.startsWith('cms/')));
  const now = await cleo.open('articles/the-night-boat/history');
  assert.equal(now.versions.length, old.versions.length + 1); assert.equal(now.versions[0].by, 'Cleo Marsh');
  assert.ok(!JSON.stringify(now).includes('content/articles'), 'file names stay behind');
  assert.match((await cleo.open(`articles/the-night-boat/version/${now.versions.at(-1).id}`)).text, /title: Night ferry/);
  // Bringing back a version from before the move keeps the redirect.
  const e = await cleo.open('articles/the-night-boat'), edited = await cleo.save('articles/the-night-boat', e.text + 'More.\n', e.sha);
  const saved = await cleo.save('articles/the-night-boat', undefined, edited.sha, { restore: now.versions.at(-1).id });
  assert.equal(saved.status, 200); assert.match((await cleo.open('articles/the-night-boat')).text, /formerly: .*night-ferry/);
});

test('moved twice, and home again', async () => {
  const { out, as: { cleo } } = await start('cleo');
  await cleo.act(FERRY, 'rename', { to: 'b' }); await cleo.act('articles/b', 'rename', { to: 'c' });
  for (const a of [PAGE, '/articles/b/']) assert.match((await out.get(a)).text, /url=\/articles\/c\//);
  assert.equal((await cleo.act('articles/c', 'rename', { to: 'night-ferry' })).status, 200);
  assert.match((await out.get(PAGE)).text, /<h1>Night ferry/);
  assert.match((await out.get('/articles/c/')).text, /url=\/articles\/night-ferry\//);
  assert.equal((await cleo.open(FERRY + '/history')).versions.length, 4);
});

test('addresses that can\'t be had, and entries that can\'t move', async () => {
  const { as: { ada, cleo, wren } } = await start('ada', 'cleo', 'wren');
  for (const to of ['', 'Two Words', '../x', 'a--b', '-a', undefined, 'night-ferry']) assert.equal((await cleo.act(FERRY, 'rename', { to })).status, 400, String(to));
  assert.equal((await cleo.act(FERRY, 'rename', { to: 'reading-the-tide' })).status, 409);
  for (const to of ['you', 'cms', 'articles', 'members', 'search']) assert.equal((await ada.act('pages/about', 'rename', { to })).status, 400, to);
  const used = await cleo.act('tags/maps', 'rename', { to: 'charts' });
  assert.equal(used.status, 409); assert.match(used.error, /other entries use this/);
  assert.equal((await ada.act('people/tomas', 'rename', { to: 'tom' })).status, 409);
  assert.equal((await wren.act(FERRY, 'rename', { to: 'mine-now' })).status, 403);
  const e = await cleo.open(FERRY); await cleo.save(FERRY, e.text + 'More.\n', e.sha);
  assert.equal((await cleo.act(FERRY, 'rename', { to: 'elsewhere' })).status, 409, 'not with a draft waiting');
});

test('a move that can\'t be finished leaves nothing behind', async () => {
  const { site, hub, as: { cleo } } = await start('cleo'), before = hub.file('content/articles/night-ferry.md'), at = { collection: 'articles', slug: 'night-ferry', path: 'content/articles/night-ferry.md' };
  const move = o => site.repository.move({ ...at, to: 'content/articles/x.md', text: 'x', sha: null, author: { name: 'A', email: 'a@example.org' }, message: 'Move', ...o });
  await assert.rejects(move({ sha: 'stale' }));
  await assert.rejects(move({ sha: await blobSha(before), to: 'content/articles/small-lights.md' }));
  assert.equal(hub.file('content/articles/night-ferry.md'), before); assert.equal(hub.file('content/articles/x.md'), undefined);
  assert.ok(![...hub.branches.keys()].some(b => b.startsWith('cms/'))); assert.ok(!hub.pulls.some(p => p.state === 'open'));
  const e = await cleo.open(FERRY); await cleo.save(FERRY, e.text + 'Waiting.\n', e.sha);
  await assert.rejects(move({ sha: await blobSha(before) }));
  assert.match((await cleo.open(FERRY)).text, /Waiting/, 'and never takes a waiting draft with it');
});

test('a restricted entry\'s old address is behind the gate too', async () => {
  const { out, as: { cleo } } = await start('cleo');
  assert.equal((await cleo.act('articles/the-long-listen', 'rename', { to: 'listening' })).status, 200);
  assert.match((await cleo.get('/members/articles/the-long-listen/')).text, /url=\/members\/articles\/listening\//);
  assert.match((await out.get('/members/articles/the-long-listen/')).to, /sign-in/);
  assert.equal((await out.get('/articles/the-long-listen/')).status, 404);
});

test('the menu follows a page that moved', async () => {
  const { out, as: { ada } } = await start('ada');
  assert.equal((await ada.act('pages/about', 'rename', { to: 'who-we-are' })).status, 200);
  assert.match((await out.get('/')).text.match(/<nav[\s\S]*?<\/nav>/)[0], /href="\/who-we-are\/"/);
});

test('the page for changing an address: checks, then moves', async () => {
  const { as: { cleo, wren } } = await start('cleo', 'wren'), at = '/cms/rename/articles/night-ferry', { sha } = await cleo.open(FERRY);
  assert.match((await cleo.get(at)).text, /value="night-ferry"/);
  assert.equal((await wren.get(at)).status, 409);
  assert.equal((await cleo.post(at, { sha, to: 'x' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  const bad = await cleo.post(at, { sha, to: '"><b>' });
  assert.equal(bad.status, 400); assert.ok(!bad.text.includes('"><b>'));
  assert.equal((await cleo.post(at, { sha, to: 'the-night-boat' })).to, '/cms/edit/articles/the-night-boat');
});

test('one change to several entries, each asked about on its own', async () => {
  const { out, as: { cleo, colin, wren } } = await start('cleo', 'colin', 'wren');
  const e = await cleo.open('articles/small-lights'); await cleo.save('articles/small-lights', e.text + 'Unseen words.\n', e.sha);
  const r = await cleo.several('articles', 'tag', ['night-ferry', 'reading-the-tide', 'small-lights'], { tag: 'maps' });
  assert.match(r.text, /Night ferry/); assert.match(r.text, /it has a draft waiting/);
  assert.match((await out.get('/tags/maps/')).text, /\/articles\/night-ferry\//);
  assert.ok(!(await out.get('/articles/small-lights/')).text.includes('Unseen words'), 'a draft is never published this way');
  await cleo.several('articles', 'untag', ['night-ferry'], { tag: 'maps' });
  assert.ok(!(await out.get('/tags/maps/')).text.includes('/articles/night-ferry/"'));
  assert.match((await cleo.several('articles', 'trash', ['night-ferry', 'reading-the-tide'])).text, /2 done/);
  assert.equal((await out.get(PAGE)).status, 404);
  assert.match((await wren.several('articles', 'unpublish', ['the-lamp-room'])).text, /you can&#39;t publish|you can't publish/);
  assert.equal((await out.get('/articles/the-lamp-room/')).status, 200);
  assert.ok(!(await colin.get('/cms/content/articles')).text.includes('id="several"'), 'not offered to a contributor');
  const mud = 'the-names-of-mud', text = (await colin.open(`articles/${mud}`)).text;
  assert.match((await colin.several('articles', 'tag', [mud], { tag: 'boats' })).text, /publish changes to it/, 'not even his own: it would go straight on the site');
  assert.equal((await colin.open(`articles/${mud}`)).text, text);
});

test('several at once: out of date, too many, nothing ticked, or from another site', async () => {
  const { hub, out, as: { cleo } } = await start('cleo'), { sha } = await cleo.open(FERRY), P = '/cms/content/articles';
  hub.push({ 'content/articles/night-ferry.md': hub.file('content/articles/night-ferry.md') + 'Newer.\n' });
  assert.match((await cleo.post(P, { action: 'trash', pick: `${sha} night-ferry` })).text, /someone changed it/);
  assert.match((await cleo.post(P, { action: 'tag', tag: 'maps', pick: `${sha} night-ferry` })).text, /someone changed it/);
  assert.equal((await out.get(PAGE)).status, 200);
  assert.equal((await cleo.post(P, { action: 'trash' })).status, 400);
  assert.equal((await cleo.post(P, { action: 'publish', pick: `${sha} night-ferry` })).status, 400);
  assert.equal((await cleo.post(P, new URLSearchParams([['action', 'trash'], ...Array(21).fill(['pick', 'x y'])]))).status, 400);
  assert.equal((await cleo.post(P, { action: 'trash', pick: `${sha} night-ferry` }, { headers: { origin: 'https://evil.example' } })).status, 403);
  const all = (await cleo.get(P + '?all=1')).text;
  assert.match(all, /Tick none/); assert.ok(all.match(/ checked>/g).length <= 20);
  const listed = /value="([0-9a-f]{40}) night-ferry"/.exec((await cleo.get(P)).text)[1];
  assert.equal(listed, (await cleo.open(FERRY)).sha, 'the list says which version it shows');
});

test('marked as in the trash is enough to keep an entry off the site', () => {
  const entry = { values: { trashed: '2026-01-01' }, unreadable: [] };
  assert.ok(inTrash(entry)); assert.equal(standing(entry, Date.now()), 'off');
  assert.equal(standing({ values: {}, unreadable: ['trashed'] }, Date.now()), 'off', 'nor if the mark can\'t be read');
});

test('a new entry can take an old address, and the redirect gives way', async t => {
  const { out, as: { cleo } } = await start('cleo'), said = t.mock.method(console, 'error', () => {});
  await cleo.act(FERRY, 'rename', { to: 'the-night-boat' });
  await cleo.save(FERRY, '---\ntitle: Another ferry\nauthors: [cleo]\n---\nNew.\n'); await cleo.act(FERRY, 'publish');
  assert.match((await out.get(PAGE)).text, /<h1>Another ferry/);
  assert.equal(said.mock.callCount(), 0, 'and it isn\'t reported as a mistake');
});
