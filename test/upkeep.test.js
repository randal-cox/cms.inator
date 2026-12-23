// Changing an address other entries use, what the activity log says about content, and deleting unused pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startDemo } from '../demo/start.js';
import { createContent } from '../src/server/content.js';
import { createAppToken, createRepository } from '../src/server/github.js';
import { readSite } from '../tools/read-site.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text, more = {}) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null, ...more }));
    b.act = async (p, action, more = {}) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, ...more } }));
    b.log = async (q = '') => [...(await b.get('/cms/activity' + q)).text.matchAll(/<tr><td class="date">.*?<\/td><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/gs)].map(m => `${m[1]} ${m[2]}`.replace(/<[^>]*>/g, ''));
  }
  const files = () => site.hub.commits.get(site.hub.branches.get('main')).files;
  return { site, hub: site.hub, files, as, out: newBrowser(site) };
}
const FERRY = 'articles/night-ferry', clean = hub => ![...hub.branches.keys()].some(b => b !== 'main') && !hub.pulls.some(p => p.state === 'open');
const naming = (files, tag) => Object.keys(files).filter(f => f.startsWith('content/articles/') && new RegExp(`^tags:.*\\b${tag}\\b`, 'm').test(files[f]));

test('a tag\'s address changes along with everything that uses it, in one commit', async () => {
  const { hub, files, out, as: { cleo } } = await start('cleo'), before = files(), using = naming(before, 'maps'), was = hub.commits.size;
  assert.ok(using.length >= 2);
  assert.equal((await cleo.act('tags/maps', 'rename', { to: 'charts' })).slug, 'charts');
  const after = files(), changed = Object.keys({ ...before, ...after }).filter(f => before[f] !== after[f]);
  assert.deepEqual(changed.sort(), [...using, 'content/tags/maps.md', 'content/tags/charts.md'].sort(), 'and nothing else');
  assert.equal(hub.commits.size, was + 2, 'the change, and its merge'); assert.ok(clean(hub));
  assert.deepEqual(naming(after, 'maps'), []); assert.deepEqual(naming(after, 'charts'), using);
  for (const f of using) assert.equal(after[f], before[f].replace(/^tags:.*$/m, l => l.replace(/\bmaps\b/, 'charts')), 'only the tag, in ' + f);
  assert.match((await out.get('/tags/maps/')).text, /url=\/tags\/charts\//); assert.match((await out.get('/tags/charts/')).text, /class="/);
  // The articles' own histories go on past it, and the tag's goes back to its old name.
  const slug = using[0].slice(17, -3), h = await cleo.open(`articles/${slug}/history`);
  assert.deepEqual(h.versions.map(v => v.moved), [false, false]); assert.equal(h.versions[0].by, 'Cleo Marsh');
  assert.deepEqual((await cleo.open('tags/charts/history')).versions.map(v => v.moved), [true, false]);
});

test('the site as it is now decides, not as it was last built', async () => {
  const { site, hub, files, as: { cleo } } = await start('cleo');
  const at = 'content/articles/small-lights.md', old = Object.entries(files()).filter(([p]) => /^content\/(articles|tags)\//.test(p)).map(([p, text]) => { const [, collection, file] = p.split('/'); return { collection, slug: file.slice(0, -3), text }; });
  hub.push({ [at]: files()[at].replace(/^tags:.*$/m, 'tags: [maps]\nextra: kept') });
  const behind = createContent({ site: readSite('demo').site, groups: site.groups, repository: site.repository, index: async () => old, authorEmail: () => 'x@example.org' }), me = await cleo.whoami();
  await behind.act(me, 'tags', 'maps', { action: 'rename', to: 'charts', sha: (await cleo.open('tags/maps')).sha });
  assert.match(files()[at], /tags: \[charts\]\nextra: kept/);
});

test('an address can\'t change when something that uses it can\'t', async () => {
  const { hub, files, as: { ada, cleo, wren, colin } } = await start('ada', 'cleo', 'wren', 'colin'), { sha } = await cleo.open('tags/maps'), main = () => hub.branches.get('main'), before = main();
  const no = async re => { const r = await cleo.act('tags/maps', 'rename', { to: 'charts' }); assert.equal(r.status, 409); assert.match(r.error, re); };
  // Colin's draft of a new article uses it. So would one that takes the tag off something.
  await colin.save('articles/geese', '---\ntitle: Geese\nauthors: [colin]\ntags: [maps]\n---\nHello.\n'); await no(/draft is waiting.*"Geese"/);
  const page = (await cleo.get('/cms/rename/tags/maps')).text; assert.match(page, /Geese/); assert.ok(!page.includes('name="to"'));
  await colin.act('articles/geese', 'discard');
  const one = naming(files(), 'maps')[0].slice(8, -3), e = await cleo.open(one);
  await cleo.save(one, e.text.replace(/^tags:.*$/m, 'tags: [boats]')); await no(/draft is waiting/); await cleo.act(one, 'discard');
  // Someone only a writer of their own: they may not change the others.
  await ada.save('tags/maps', (await ada.open('tags/maps')).text.replace('---\n', '---\neditors: [wren]\n')); await ada.act('tags/maps', 'publish');
  const w = await wren.act('tags/maps', 'rename', { to: 'charts' }); assert.equal(w.status, 409); assert.match(w.error, /yours to change/);
  // Written in a way we can't rewrite safely.
  hub.push({ 'content/articles/odd.md': '---\ntitle: Odd\nauthors: [cleo]\ntags: &t [maps, !x y]\n---\n' }); await no(/can't be changed here/);
  assert.equal(files()['content/tags/charts.md'], undefined); assert.ok(sha); assert.notEqual(main(), before);
});

test('a draft its reader can\'t open isn\'t named', async () => {
  const { as: { ada, cleo } } = await start('ada', 'cleo');
  await ada.save('articles/hush', '---\ntitle: Hush now\nauthors: [ada]\ntags: [maps]\nvisibility: studio\n---\nText.\n');
  const r = await cleo.act('tags/maps', 'rename', { to: 'charts' });
  assert.equal(r.status, 409); assert.ok(!r.error.includes('Hush')); assert.match(r.error, /one you can't open/);
});

test('if it can\'t be merged, nothing is left behind', async () => {
  const { site, hub, files } = await start(), before = files(), real = hub.fetch;
  const fetch = (u, o) => (/\/merge$/.test(u) ? Promise.resolve(new Response('{"message":"no"}', { status: 405 })) : real(u, o));
  const repo = createRepository({ owner: 'example', repo: 'demo-site', fetch, token: createAppToken({ ...hub.app, fetch: real }) });
  const at = (await site.repository.listing()).find(f => f.path === 'content/tags/maps.md');
  await assert.rejects(repo.remove({ files: [{ path: at.path, sha: at.sha }], name: 'x', author: { name: 'A', email: 'a@example.org' }, message: 'Gone' }), { name: 'PublishRefused' });
  assert.equal(files(), before); assert.ok(clean(hub));
});

test('the activity log: who did what to the content, for those who run the site', async () => {
  const { site, as: { ada, colin, cleo } } = await start('ada', 'colin', 'cleo'), G = 'articles/geese';
  await colin.save(G, '---\ntitle: <i>Geese</i>\nauthors: [colin]\n---\nHello.\n'); await colin.save(G, '---\ntitle: <i>Geese</i>\nauthors: [colin]\n---\nHello again.\n');
  await colin.act(G, 'submit'); await cleo.act(G, 'publish'); await cleo.act(G, 'rename', { to: 'grey-geese' }); await cleo.act('articles/grey-geese', 'trash');
  const e = await cleo.open(FERRY); await cleo.post('/cms/content/articles', { action: 'tag', tag: 'maps', pick: `${e.sha} night-ferry` });
  const T = '&lt;i&gt;Geese&lt;/i&gt;';
  assert.deepEqual((await ada.log('?show=content')).slice(0, 7), ['Cleo Marsh tagged Night ferry (the tag maps)', `Cleo Marsh moved to the trash ${T}`, `Cleo Marsh changed the address of ${T} (it was geese)`, `Cleo Marsh published ${T}`, `Colin Reed asked for a review of ${T}`, `Colin Reed started a draft of ${T}`].concat((await ada.log('?show=content')).slice(6, 7)));
  assert.match((await ada.get('/cms/activity')).text, /href="\/cms\/edit\/articles\/grey-geese"/);
  assert.ok((await ada.log('?show=people')).every(l => !l.includes('Geese'))); assert.ok((await ada.log()).some(l => /the role/.test(l)));
  assert.equal((await cleo.get('/cms/activity')).status, 403);
  // Refused is not done, and not noted.
  const n = (await ada.log('?show=content')).length; await colin.act(FERRY, 'trash'); assert.equal((await ada.log('?show=content')).length, n);
  assert.match((await colin.get('/you/data.json')).text, /"what": ?"submit"/); assert.ok(!(await colin.get('/you/data.json')).text.includes('"trash"'));
  for (let i = 0; i < 101; i++) await site.db.prepare("INSERT INTO content_log (at, actor, action, collection, slug, detail) VALUES (1, 'gone', 'publish', 'articles', 'old', '')").bind().run();
  const first = (await ada.get('/cms/activity?show=content')).text; assert.match(first, /page=2">Older/);
  assert.equal((await ada.log('?show=content')).length, 100); assert.equal((await ada.log('?show=content&page=2')).length, n + 1);
  assert.match((await ada.log('?show=content&page=2')).at(-1), /Someone since removed published old/);
  for (const q of ['?page=-1', '?page=x', '?show=__proto__']) assert.equal((await ada.get('/cms/activity' + q)).status, 200);
});

const DIR = 'demo/static/uploads/', JPG = fs.readFileSync(DIR + fs.readdirSync(DIR).find(f => f.endsWith('.jpg')));
const A = 'spare-one-1600x1000-0123456789abcdef.jpg', B = 'spare-two-1600x1000-0123456789abcde0.jpg', UP = 'static/uploads/';

test('pictures nothing uses can be deleted, and only those', async () => {
  const { hub, files, as: { ada, cleo, wren } } = await start('ada', 'cleo', 'wren'), del = (who, picks, more = { sure: '1' }, o) => who.post('/cms/media?show=unused', new URLSearchParams([...picks.map(p => ['pick', p]), ...Object.entries(more)]), o);
  hub.push({ [UP + A]: JPG, [UP + B]: JPG });
  assert.match((await cleo.get('/cms/media?show=unused')).text, new RegExp(`name="pick" value="${A}"`)); assert.ok(!(await cleo.get('/cms/media')).text.includes('name="pick"')); assert.ok(!(await wren.get('/cms/media?show=unused')).text.includes('name="pick"'));
  const used = Object.keys(files()).find(f => f.startsWith(UP) && f !== UP + A && f !== UP + B && Object.values(files()).some(t => typeof t === 'string' && t.includes(f.slice(6)))).slice(UP.length);
  assert.equal((await del(cleo, [A], {})).status, 400); assert.equal((await del(cleo, [])).status, 400);
  assert.equal((await del(wren, [A])).status, 403);
  assert.equal((await del(cleo, [A], { sure: '1' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  for (const bad of [used, '../../content/tags/maps.md', 'nope.jpg']) assert.equal((await del(cleo, [A, bad])).status, 409, bad);
  // Waiting in a draft counts as used.
  await cleo.save('articles/new', `---\ntitle: New\nauthors: [cleo]\nimage: /uploads/${B}\n---\n`); assert.equal((await del(cleo, [A, B])).status, 409);
  assert.ok(files()[UP + A] && files()[UP + B], 'all of them, or none');
  const r = await del(cleo, [A]); assert.equal(r.status, 200); assert.match(r.text, /One picture deleted/);
  assert.equal(files()[UP + A], undefined); assert.ok(files()[UP + B]); assert.ok(files()[UP + used]);
  assert.ok(![...hub.branches.keys()].some(b => b.startsWith('cms-inator/'))); assert.equal((await ada.log('?show=content'))[0], `Cleo Marsh deleted the picture ${A}`);
});

test('used by something published since the last build: not deleted', async () => {
  const { site, hub, files, as: { cleo } } = await start('cleo');
  hub.push({ [UP + A]: JPG, 'content/articles/just-now.md': `---\ntitle: Now\nauthors: [cleo]\nimage: /uploads/${A}\n---\n` });
  const behind = createContent({ site: readSite('demo').site, groups: site.groups, repository: site.repository, index: async () => [], authorEmail: () => 'x@example.org' });
  await assert.rejects(behind.removePictures(await cleo.whoami(), [A]), { status: 409 }); assert.ok(files()[UP + A]);
});

test('bringing back an old version brings back its deleted picture', async () => {
  const { hub, files, out, as: { cleo } } = await start('cleo'); hub.push({ [UP + A]: JPG });
  const first = (await cleo.open(FERRY)).text; await cleo.save(FERRY, first.replace('---\n', `---\nimage: /uploads/${A}\n`).replace(/\nimage: (?!.*spare-one).*/, '')); await cleo.act(FERRY, 'publish');
  const with_ = (await cleo.open(FERRY + '/history')).versions[0].id;
  await cleo.save(FERRY, first); await cleo.act(FERRY, 'publish');
  assert.equal((await cleo.post('/cms/media', { pick: A, sure: '1' })).status, 200); assert.equal(files()[UP + A], undefined);
  assert.equal((await cleo.save(FERRY, undefined, { restore: with_ })).status, 200); assert.equal((await cleo.act(FERRY, 'publish')).status, 200);
  assert.ok(Buffer.from(files()[UP + A]).equals(JPG)); assert.equal((await out.get('/uploads/' + A)).status, 200);
});
