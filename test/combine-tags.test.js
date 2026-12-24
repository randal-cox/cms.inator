// Making two tags one: everything that used the first, its address, its own page, and who may do it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { alike, plainName } from '../src/content/alike.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null }));
    b.act = async (p, action, more = {}) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, ...more } }));
    b.put_ = async (p, text) => { assert.equal((await b.save(p, text)).status, 200, p); assert.equal((await b.act(p, 'publish')).status, 200, p); };
  }
  return { hub: site.hub, files: () => site.hub.commits.get(site.hub.branches.get('main')).files, as, out: newBrowser(site) };
}
const clean = hub => ![...hub.branches.keys()].some(b => b !== 'main') && !hub.pulls.some(p => p.state === 'open');
const naming = (files, tag) => Object.keys(files).filter(f => f.startsWith('content/articles/') && new RegExp(`^tags:.*\\b${tag}\\b`, 'm').test(files[f]));

test('two tags become one, in one commit, and readers follow', async () => {
  const { hub, files, out, as: { cleo, ada } } = await start('cleo', 'ada'), before = files(), using = naming(before, 'maps'), was = hub.commits.size;
  assert.ok(using.length >= 2); assert.ok(using.some(f => /^tags:.*\bharbours\b/m.test(before[f])) || naming(before, 'harbours').length);
  const r = await cleo.act('tags/maps', 'combine', { to: 'harbours' }); assert.equal(r.status, 200, r.error); assert.ok(r.trashed);
  const after = files(), changed = Object.keys({ ...before, ...after }).filter(f => before[f] !== after[f]);
  assert.deepEqual(changed.sort(), [...using, 'content/tags/maps.md', 'content/tags/harbours.md'].sort(), 'and nothing else');
  assert.equal(hub.commits.size, was + 2, 'the change, and its merge'); assert.ok(clean(hub));
  assert.deepEqual(naming(after, 'maps'), []);
  for (const f of using) { const [line] = /^tags:.*$/m.exec(after[f]); assert.equal(line.match(/\bharbours\b/g).length, 1, f + ': once, even if it had both'); assert.equal(after[f].replace(/^tags:.*$/m, ''), before[f].replace(/^tags:.*$/m, '')); }
  assert.match(after['content/tags/maps.md'], /^trashed: /m); assert.ok(after['content/tags/maps.md'].endsWith(before['content/tags/maps.md'].split(/^---$/m)[2]), 'its words are kept');
  assert.match((await out.get('/tags/maps/')).text, /url=\/tags\/harbours\//);
  assert.match((await ada.get('/cms/activity')).text, /combined <a[^>]*>[^<]*<\/a> \(into <strong>harbours<\/strong>\)/);
  // Its page back again: a tag nothing has, at its old address.
  assert.equal((await cleo.act('tags/maps', 'untrash')).status, 200); assert.equal((await cleo.act('tags/maps', 'republish')).status, 200);
  assert.ok(!(await out.get('/tags/maps/')).text.includes('url=/tags/harbours/'));
});

test('addresses it had before follow it into the other', async () => {
  const { files, out, as: { cleo } } = await start('cleo');
  await cleo.act('tags/maps', 'rename', { to: 'charts' }); assert.equal((await cleo.act('tags/charts', 'combine', { to: 'harbours' })).status, 200);
  for (const a of ['maps', 'charts']) assert.match((await out.get(`/tags/${a}/`)).text, /url=\/tags\/harbours\//, a);
  assert.ok(!/^formerly:/m.test(files()['content/tags/charts.md']));
  // And round again, into one that was once combined.
  assert.equal((await cleo.act('tags/harbours', 'combine', { to: 'tides' })).status, 200);
  for (const a of ['maps', 'charts', 'harbours']) assert.match((await out.get(`/tags/${a}/`)).text, /url=\/tags\/tides\//, a);
});

test('it\'s refused, with nothing changed, when it can\'t be done whole', async () => {
  const { files, hub, as: { cleo, wren, ada } } = await start('cleo', 'wren', 'ada'), no = async (who, from, to, status, re) => { const was = files(), r = await who.act(from, 'combine', { to }); assert.equal(r.status, status, r.error); assert.match(r.error, re); assert.deepEqual(files(), was); };
  await no(cleo, 'tags/maps', 'maps', 400, /same one/); await no(cleo, 'tags/maps', '', 400, /Choose/); await no(cleo, 'tags/maps', undefined, 400, /Choose/); await no(cleo, 'tags/maps', { a: 1 }, 400, /Choose/);
  await no(cleo, 'tags/maps', 'nowhere', 404, /no such tag/); await no(cleo, 'tags/maps', '../articles/night-ferry', 404, /./);
  await no(cleo, 'articles/night-ferry', 'reading-the-tide', 409, /can't be done now/); await no(wren, 'tags/maps', 'tides', 403, /can't change this/);
  // Different readers.
  const tides = (await cleo.open('tags/tides')).text; await cleo.put_('tags/tides', tides.replace('---\n', '---\nvisibility: members\n'));
  await no(cleo, 'tags/maps', 'tides', 409, /same readers/); await no(cleo, 'tags/tides', 'maps', 409, /same readers/);
  await cleo.act('tags/night', 'unpublish'); await no(cleo, 'tags/maps', 'night', 409, /isn't on the site/);
  // A draft of the one that stays, then of an article that uses the one that goes.
  await cleo.save('tags/harbours', (await cleo.open('tags/harbours')).text + '\nMore.\n'); await no(cleo, 'tags/maps', 'harbours', 409, /draft waiting/); await cleo.act('tags/harbours', 'discard');
  const slug = naming(files(), 'maps')[0].slice(17, -3); await cleo.save(`articles/${slug}`, (await cleo.open(`articles/${slug}`)).text + '\nMore.\n');
  await no(cleo, 'tags/maps', 'harbours', 409, /can't be combined|draft is waiting/); await cleo.act(`articles/${slug}`, 'discard');
  // Someone else got there first.
  const { sha } = await cleo.open('tags/maps'); await ada.put_('tags/maps', (await ada.open('tags/maps')).text + '\nNew.\n');
  assert.equal((await cleo.post('/cms/api/entry/tags/maps/act', null, { json: { action: 'combine', sha, to: 'harbours' } })).status, 409); assert.ok(naming(files(), 'maps').length); assert.ok(clean(hub));
});

test('the pages for it, and tags that look the same', async () => {
  const { files, as: { cleo, wren } } = await start('cleo', 'wren'), at = '/cms/combine/tags/maps';
  assert.ok(!(await cleo.get('/cms/content/tags')).text.includes('look like the same'));
  await cleo.put_('tags/map', '---\ntitle: "Map <b>"\n---\n\nOne two three.\n'); await cleo.put_('tags/map-s', '---\ntitle: map\n---\n');
  const list = (await cleo.get('/cms/content/tags')).text; assert.match(list, /look like the same/); assert.match(list, /href="\/cms\/combine\/tags\/map-s\?to=maps"/); assert.ok(!list.includes('/cms/combine/tags/maps?'), 'the one most used is kept');
  assert.ok(!(await wren.get('/cms/content/tags')).text.includes('/cms/combine/'));
  const page = (await cleo.get(at + '?to=map-s')).text; assert.match(page, /<option value="map-s" selected>map \(looks the same\)<\/option>/); assert.match(page, /Map &lt;b&gt;/); assert.ok(!page.includes('<option value="maps"')); assert.match(page, /entries use/);
  assert.equal((await wren.get(at)).status, 409); assert.equal((await cleo.get('/cms/combine/tags/nowhere')).status, 404);
  assert.match((await cleo.get('/cms/combine/tags/map')).text, /Nothing uses/);
  const sha = (await cleo.open('tags/maps')).sha, sent = async to => cleo.post(at, { sha, to });
  const bad = await sent(''); assert.equal(bad.status, 400); assert.match(bad.text, /Choose the tag/);
  const done = await sent('harbours'); assert.equal(done.status, 303); assert.match(done.headers.get('location'), /\/cms\/edit\/tags\/harbours$/); assert.deepEqual(naming(files(), 'maps'), []);
});

test('names that look alike', () => {
  for (const [a, b] of [['Boat', 'boats'], ['Night sky', 'night-sky'], ['Café', 'cafe'], ['Ferries', 'Ferry'], ['Marshes', 'Marsh'], ['Food & drink', 'food and drink']]) assert.equal(plainName(a), plainName(b), a);
  for (const [a, b] of [['Glass', 'Gla'], ['Bus', 'Bu'], ['Tide', 'Time'], ['Mass', 'Mas'], ['日本', '日']]) assert.notEqual(plainName(a), plainName(b), a);
  assert.deepEqual(alike(['Maps', '!!', 'Tides', 'map', '?'], x => x), [['Maps', 'map']]);
});
