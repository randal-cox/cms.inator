// A writer's own versions: kept on the server before they save, and never anyone else's to see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';
import { ownVersions } from '../src/editor/own-versions.js';
import { createKept, KEEP, ROOM, tidyKept } from '../src/server/kept.js';
import { simulateD1 } from '../src/sim/d1.js';

const DAY = 864e5, AT = '/cms/api/entry/articles/night-ferry/kept', J = r => JSON.parse(r.text), SECRET = 'The unsaved words about Quillfeather.';
const signedIn = async (site, who) => { const b = newBrowser(site); await b.signIn(`${who}@example.org`); return b; };
const send = (b, body, path = AT, headers) => b.post(path, undefined, { form: undefined, json: body, ...(headers && { headers }) });
const store = () => { const db = simulateD1(), clock = { now: Date.UTC(2026, 11, 23, 12) }; for (const id of ['p', 'o']) db.prepare('INSERT INTO people (id, name, created_at) VALUES (?, ?, 0)').bind(id, id).run(); return { db, clock, kept: createKept({ db, now: () => clock.now }) }; }, fog = { collection: 'articles', slug: 'fog' };

test('only the writer sees a version: not another editor, not an admin, not a stranger', async () => {
  const site = await startDemo({ origin: ORIGIN }), cleo = await signedIn(site, 'cleo'), ada = await signedIn(site, 'ada'), out = newBrowser(site);
  const made = await send(cleo, { text: SECRET, kind: 'auto', reason: 'pause', key: 'k1' }); assert.equal(made.status, 200, made.text); const { id } = J(made).version; assert.ok(!made.text.includes('Quillfeather'));
  assert.deepEqual(J(await cleo.get(AT)).items.map(v => [v.id, v.kind, v.words]), [[id, 'auto', 5]]); assert.equal(J(await cleo.get(`${AT}/${id}`)).text, SECRET); assert.equal(J(await cleo.get(`${AT}/${id}`)).front, undefined);
  assert.deepEqual(J(await ada.get(AT)).items, []); for (const r of [await ada.get(`${AT}/${id}`), await send(ada, { name: 'mine' }, `${AT}/${id}`), await send(ada, { remove: true }, `${AT}/${id}`)]) { assert.equal(r.status, 404); assert.ok(!r.text.includes('Quillfeather')); }
  for (const p of [AT, `${AT}/${id}`]) assert.equal((await out.get(p)).status, 401); assert.equal((await send(out, { text: 'x' })).status, 401);
  // Nor by asking for it as another entry's, or anywhere else in the CMS.
  assert.equal((await cleo.get(`/cms/api/entry/articles/fog/kept/${id}`)).status, 404);
  for (const p of ['/cms/', '/cms/activity', '/cms/api/site', '/cms/api/entry/articles/night-ferry', '/cms/api/entry/articles/night-ferry/history']) assert.ok(!(await ada.get(p)).text.includes('Quillfeather'), p);
  assert.ok(![...site.hub.commits.values()].some(c => Object.values(c.files).some(f => String(f).includes('Quillfeather'))), 'never in the repository');
  assert.equal((await send(cleo, { text: 'x' }, AT, { origin: 'https://elsewhere.example' })).status, 403); assert.equal((await cleo.put(AT, { text: 'x' })).status, 405);
});

test('whoever may not change the entry now can\'t keep or open versions of it, even their own', async () => {
  const site = await startDemo({ origin: ORIGIN }), wren = await signedIn(site, 'wren'), mia = await signedIn(site, 'mia'); assert.equal((await send(mia, { text: 'x' })).status, 404);
  const theirs = '/cms/api/entry/articles/a-recipe-for-rough-weather/kept'; assert.ok([403, 404].includes((await send(wren, { text: 'x' }, theirs)).status), 'someone else\'s article');
  const { id } = J(await send(await signedIn(site, 'cleo'), { text: SECRET })).version, cleo = site.db.prepare('SELECT p.id FROM people p JOIN methods m ON m.person_id = p.id WHERE m.subject = ?').bind('cleo@example.org'); const { id: person } = await cleo.first();
  const again = await signedIn(site, 'cleo'); await site.db.prepare('DELETE FROM grants WHERE person_id = ?').bind(person).run();
  for (const p of [AT, `${AT}/${id}`]) { const r = await again.get(p); assert.ok([403, 404].includes(r.status)); assert.ok(!r.text.includes('Quillfeather')); }
});

test('a version with a part for a group its writer isn\'t in stays closed to them, and so does one there\'s no telling', async () => {
  const site = await startDemo({ origin: ORIGIN }), cleo = await signedIn(site, 'cleo'); const { id: person } = await site.db.prepare('SELECT person_id AS id FROM methods WHERE subject = ?').bind('cleo@example.org').first(), at = { collection: 'articles', slug: 'night-ferry' }, kept = createKept({ db: site.db });
  for (const [text, front, status] of [['Plain words.', 'title: N\n', 200], [`{only studio}\n${SECRET}\n{end only}\n`, 'title: N\n', 403], [`{only studio}\n${SECRET}\n`, 'title: N\n', 403], [SECRET, 'title: N\nvisibility: [studio]\n', 403]]) {
    const { version } = await kept.add(person, at, { text, kind: 'restored' }, front), r = await cleo.get(`${AT}/${version.id}`); assert.equal(r.status, status, text + r.text); if (status !== 200) assert.ok(!r.text.includes('Quillfeather'));
  }
});

test('a repeat is kept once, the same text makes no second one, and saving marks the one there', async () => {
  const { kept, clock } = store(), add = o => kept.add('p', fog, o, '');
  const a = await add({ text: 'One', key: 'k' }), b = await add({ text: 'One, changed', key: 'k' }); assert.equal(b.version.id, a.version.id); assert.equal(b.unchanged, true);
  clock.now += 1000; assert.equal((await add({ text: 'One' })).version.id, a.version.id); const saved = await add({ text: 'One', kind: 'saved', name: '  Sent   out ' }); assert.deepEqual([saved.version.id, saved.version.kind, saved.version.name], [a.version.id, 'saved', 'Sent out']);
  const both = await Promise.all([add({ text: 'Two', key: 'x' }), add({ text: 'Two', key: 'x' })]); assert.equal(new Set(both.map(r => r.version.id)).size, 1);
  // One that was held up takes its place in time, by this server's clock, and someone's other window is pointed out.
  clock.now += 60_000; const late = await add({ text: 'Zero', age: 120_000, at: '2030-01-01T00:00:00Z' }); assert.deepEqual((await kept.list('p', fog)).items.map(v => v.words && v.id).at(-1), late.version.id);
  const newer = await add({ text: 'Three', base: a.version.id }); assert.equal(newer.newer.id, both[0].version.id);
  const page = await kept.list('p', fog, { limit: 2 }); assert.equal(page.more, true); assert.equal((await kept.list('p', fog, { before: page.items[1].id })).items.length, 2); assert.deepEqual((await kept.list('o', fog)).items, []);
});

test('old ones go by themselves, and a name keeps one', async () => {
  const { kept, clock, db } = store(), add = (text, o) => kept.add('p', fog, { text, sitting: text, ...o }, ''); await add('auto'); clock.now += 1; await add('saved', { kind: 'saved' }); clock.now += 1; await add('named', { kind: 'saved', name: 'Keep' });
  const left = async () => (await kept.list('p', fog)).items.map(v => v.sitting).join(); clock.now += KEEP.auto * DAY; await tidyKept(db, clock.now); assert.equal(await left(), 'named,saved'); clock.now += (KEEP.other - KEEP.auto) * DAY; await tidyKept(db, clock.now); assert.equal(await left(), 'named');
  // Within a day all are kept; after that, the last of each stretch of work.
  for (let i = 0; i < 4; i++) { clock.now += 1000; await kept.add('p', fog, { text: `draft ${i}`, sitting: 's' }, ''); } assert.equal((await kept.list('p', fog)).items.length, 5); clock.now += 2 * DAY; await add('today'); assert.equal((await kept.list('p', fog)).items.length, 3);
});

test('there\'s a limit to the room, and it says so without dropping what was named', async () => {
  const { kept, clock, db } = store(); const noise = n => Array.from({ length: n }, () => Math.random().toString(36).slice(2)).join(' ');
  const { version } = await kept.add('p', fog, { text: 'Mine', kind: 'saved', name: 'Mine' }, ''); await db.prepare('UPDATE kept_versions SET bytes = ?').bind(ROOM.entry).run(); clock.now += 1;
  await assert.rejects(kept.add('p', fog, { text: noise(10) }, ''), e => e.code === 'full' && e.status === 413); assert.equal((await kept.list('p', fog)).items[0].id, version.id);
  await kept.add('o', fog, { text: 'Another person has their own room' }, '');
  await assert.rejects(kept.rename('p', fog, version.id, 'x'.repeat(ROOM.name + 1)), /under/); await assert.rejects(kept.add('p', fog, { text: 5 }, ''), /Send the text/);
  const site = await startDemo({ origin: ORIGIN }), r = await send(await signedIn(site, 'cleo'), { text: 'x'.repeat(1024 * 1024 + 1) }); assert.equal(r.status, 413); assert.equal(J(r).code, 'full');
});

test('they can be named and deleted for good, all at once too, and go with the account', async () => {
  const site = await startDemo({ origin: ORIGIN }), cleo = await signedIn(site, 'cleo'), wren = await signedIn(site, 'wren'), rows = async () => (await site.db.prepare('SELECT count(*) AS n FROM kept_versions').first()).n;
  const make = async text => J(await send(cleo, { text })).version.id, one = await make('One'); assert.equal(J(await send(cleo, { name: 'First' }, `${AT}/${one}`)).name, 'First'); assert.equal((await send(cleo, { remove: true }, `${AT}/${one}`)).status, 200); assert.equal(await rows(), 0); assert.equal((await cleo.get(`${AT}/${one}`)).status, 404);
  await make(SECRET); const data = await cleo.get('/you/data.json'); assert.deepEqual(J(data).versions.map(v => [v.on, v.kind, v.words]), [['articles/night-ferry', 'auto', 5]]); assert.ok(!data.text.includes('Quillfeather')); assert.match((await cleo.get('/you/access/')).text, /You have 1 now/);
  await cleo.post('/account/forget-versions', {}); assert.equal(await rows(), 1, 'only when they say they\'re sure'); await wren.post('/account/forget-versions', { sure: '1' }); assert.equal(await rows(), 1, 'only their own'); await cleo.post('/account/forget-versions', { sure: '1' }); assert.equal(await rows(), 0);
  await make('Two'); const { id } = await site.db.prepare('SELECT person_id AS id FROM kept_versions').first(), r = await cleo.post('/account/close', { sure: '1' }); assert.ok(r.status < 400, r.text); assert.equal(await site.db.prepare('SELECT 1 AS yes FROM people WHERE id = ?').bind(id).first(), null); assert.equal(await rows(), 0);
});

test('they follow an entry to its new address', async () => {
  const { kept } = store(); await kept.add('p', fog, { text: 'P' }, ''); await kept.add('o', fog, { text: 'O' }, ''); await kept.moved(fog, 'mist'); for (const p of ['p', 'o']) { assert.equal((await kept.list(p, { ...fog, slug: 'mist' })).items.length, 1); assert.equal((await kept.list(p, fog)).items.length, 0); }
});

test('a new entry\'s versions wait in the tab until it has an address, then go along in order', async () => {
  let at = null, down = true, t = 1000; const got = [], ask = async (path, o) => { if (!o) return { items: [], more: false }; if (down) throw Object.assign(new Error('no'), { code: 'offline' }); const b = JSON.parse(o.body); got.push([path, b]); return { version: { id: `real-${got.length}`, at: '', kind: b.kind }, newer: null }; };
  const v = ownVersions({ ask, at: () => at, now: () => t }), a = await v.add({ text: 'One', kind: 'auto', key: 'a' }); assert.equal(v.where, 'this tab'); assert.equal((await v.add({ text: 'One', kind: 'auto', key: 'b' })).unchanged, true); t += 500; const b = await v.add({ text: 'Two', kind: 'auto', key: 'c', base: a.version.id });
  assert.deepEqual((await v.list()).items.map(x => x.id), [b.version.id, a.version.id]); assert.equal((await v.read(a.version.id)).text, 'One'); await v.rename(a.version.id, 'Start');
  at = '/kept'; t += 500; await assert.rejects(v.add({ text: 'Three', kind: 'saved', key: 'd', base: b.version.id }), { code: 'offline' }); down = false; await v.add({ text: 'Three', kind: 'saved', key: 'd', base: b.version.id });
  assert.deepEqual(got.map(([, x]) => [x.text, x.key, x.base ?? null, x.age ?? null, x.name ?? null]), [['One', 'a', null, 1000, 'Start'], ['Two', 'c', 'real-1', 500, null], ['Three', 'd', 'real-2', null, null]]); assert.equal(v.where, 'the site');
});
