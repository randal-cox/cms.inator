// Readers suggest changes; the people who can edit the page use them or don't; and nobody learns of a page they can't read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

const E = '/cms/api/entry/', P = 'articles/reading-the-tide';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); const out = r => ({ status: r.status, ...JSON.parse(r.text) });
    b.open = async p => out(await b.get(E + p)); b.save = async (p, body) => out(await b.put(E + p, body)); b.call = async (p, what, json) => out(await b.post(`${E}${p}/${what}`, null, { json }));
    b.suggest = (p, quote = 'the moon', text = 'the old moon', why = '') => b.call(p, 'suggest', { quote, text, why });
  }
  return { site, as };
}
const you = async b => (await b.get('/you/suggestions/')).text;

test('a reader\'s suggestion reaches those who can edit, is used in a draft, and goes out with it', async () => {
  const { site, as: { mia, colin, cleo, wren } } = await start('mia', 'colin', 'cleo', 'wren');
  assert.equal((await mia.suggest(P)).status, 200); const e = await cleo.open(P); assert.deepEqual(e.suggestions.map(s => [s.quote, s.text, typeof s.by]), [['the moon', 'the old moon', 'string']]);
  assert.ok(!('person_id' in e.suggestions[0])); assert.match((await cleo.get('/cms/')).text, /Suggestions from readers[\s\S]*1 suggestion/); assert.match(await you(mia), /Waiting/);
  const [{ id }] = e.suggestions, saved = await cleo.save(P, { text: e.text.replace('the moon', 'the old moon'), sha: e.sha, used: [id] }); assert.equal(saved.status, 200);
  assert.deepEqual((await cleo.open(P)).suggestions, []); assert.match(await you(mia), /not on the site yet/);
  assert.equal((await cleo.call(P, 'act', { action: 'discard', sha: saved.sha })).status, 200); assert.equal((await cleo.open(P)).suggestions.length, 1, 'thrown away with the draft, so it waits again');
  const f = await cleo.open(P), again = await cleo.save(P, { text: f.text.replace('the moon', 'the old moon'), sha: f.sha, used: [id] }); assert.equal((await cleo.call(P, 'act', { action: 'publish', sha: again.sha })).status, 200);
  assert.match(await you(mia), /On the site/); assert.ok(!(await you(mia)).includes('Cleo'), 'not who decided'); assert.equal((await site.db.prepare('SELECT revision FROM suggestions').first()).revision, again.sha);
});

test('declining says why, once, and only those who may edit can', async () => {
  const { as: { mia, wren, cleo } } = await start('mia', 'wren', 'cleo'); await mia.suggest(P); const [{ id }] = (await cleo.open(P)).suggestions;
  assert.equal((await mia.call(P, 'decline', { id })).status, 404); const w = await wren.open(P); if (w.status === 200 && !w.mayEdit) { assert.deepEqual(w.suggestions, []); assert.equal((await wren.call(P, 'decline', { id })).status, 403); }
  assert.equal((await cleo.call('articles/small-lights', 'decline', { id })).status, 409, 'not through another entry'); assert.equal((await cleo.call(P, 'decline', { id, reply: 'It was <b>new</b>.' })).status, 200);
  const page = await you(mia); assert.match(page, /Not used[\s\S]*It was &lt;b&gt;new/); assert.equal((await cleo.call(P, 'decline', { id })).status, 409);
});

test('a page someone can\'t read answers as one that isn\'t there', async () => {
  const { site, as: { mia, nora, ada } } = await start('mia', 'nora', 'ada');
  const none = await nora.suggest('articles/no-such-thing'); assert.equal(none.status, 404);
  const list = await ada.get('/cms/all'); let tried = 0;
  for (const [, c, slug] of list.text.matchAll(/href="\/cms\/edit\/([a-z]+)\/([a-z0-9-]+)"/g)) {
    const e = await ada.open(`${c}/${slug}`); if (e.status !== 200 || (e.onSite === 'published' && !/^visibility: (?!public|unlisted)/m.test(e.text))) continue;
    const r = await nora.suggest(`${c}/${slug}`); tried++; assert.deepEqual([r.status, r.error], [404, none.error], `${c}/${slug}`);
  }
  assert.ok(tried > 3, String(tried)); assert.equal((await site.db.prepare('SELECT count(*) AS n FROM suggestions').first()).n, 0);
  const out = newBrowser(site); assert.equal((await out.post(`${E}${P}/suggest`, null, { json: { quote: 'a', text: 'b' } })).status, 401);
  assert.equal((await mia.post(`${E}${P}/suggest`, null, { json: { quote: 'a', text: 'b' }, headers: { origin: 'https://elsewhere.example' } })).status, 403); assert.equal((await mia.get(`${E}${P}/suggest`)).status, 405);
});

test('it takes words, a few at a time, with nothing hidden in them', async () => {
  const { site, as: { mia, cleo } } = await start('mia', 'cleo');
  for (const bad of [{ quote: '', text: 'x' }, { quote: 'x', text: 'x' }, { quote: 'x', text: 7 }, { quote: ['x'], text: 'y' }, { quote: 'x', text: 'y'.repeat(2001) }, {}]) assert.equal((await mia.call(P, 'suggest', bad)).status, 400, JSON.stringify(bad).slice(0, 50));
  assert.equal((await mia.suggest(P, 'a\u200bb\u202e', 'c\u0000d')).status, 200); assert.deepEqual((await cleo.open(P)).suggestions.map(s => [s.quote, s.text]), [['ab', 'cd']]);
  const many = await Promise.all(Array.from({ length: 9 }, (_, i) => mia.suggest(P, 'w' + i))); assert.equal(many.filter(r => r.status === 200).length, 4); assert.equal(many.find(r => r.status !== 200).status, 429);
  const id = (await site.db.prepare('SELECT id FROM suggestions LIMIT 1').first()).id; await cleo.post('/account/withdraw', { id }); assert.equal((await site.db.prepare('SELECT count(*) AS n FROM suggestions').first()).n, 5, 'only one\'s own');
  await mia.post('/account/withdraw', { id }); await mia.post('/account/withdraw', { id: 'x' });
  const gone = await site.db.prepare('SELECT state, quote, text, why FROM suggestions WHERE id = ?').bind(id).first(); assert.deepEqual({ ...gone }, { state: 'withdrawn', quote: '', text: '', why: '' });
  assert.equal((await you(mia)).match(/Take it back<\/button>/g).length, 4); assert.equal((await cleo.open(P)).suggestions.length, 4); assert.equal(JSON.parse((await mia.get('/you/data.json')).text).suggestions.length, 4);
});

test('the writer is told by email, without the words', async () => {
  const { site, as: { mia } } = await start('mia', 'colin', 'ada'); await mia.suggest(P, 'the SECRETQUOTE', 'other');
  const told = site.mail.notices.splice(0); assert.deepEqual(told.map(m => m.to), ['colin@example.org']); assert.match(told[0].subject, /^A suggestion for “/); assert.ok(!JSON.stringify(told).includes('SECRETQUOTE'));
  await mia.suggest(P, 'another', 'one'); assert.equal(site.mail.notices.length, 0, 'not once for each');
});

test('closing an account takes its suggestions too, and they\'re in what can be downloaded', async () => {
  const { site, as: { mia, cleo, ada } } = await start('mia', 'cleo', 'ada'); await mia.suggest(P); assert.deepEqual(JSON.parse((await mia.get('/you/data.json')).text).suggestions.map(s => [s.on, s.quote]), [[P, 'the moon']]);
  await cleo.call(P, 'decline', { id: (await cleo.open(P)).suggestions[0].id }); await cleo.post('/account/close', { sure: '1' });
  assert.equal((await site.db.prepare('SELECT decided_by FROM suggestions').first()).decided_by, null); await mia.post('/account/close', { sure: '1' }); assert.equal((await site.db.prepare('SELECT count(*) AS n FROM suggestions').first()).n, 0);
});

test('sending and taking back, over and over, comes to an end, and never asks GitHub to find out if a page may be read', async () => {
  const { site, as: { mia } } = await start('mia'), before = site.hub.calls.length; let sent = 0, r;
  for (let i = 0; i < 60; i++) { r = await mia.suggest(P, 'w' + i); if (r.status !== 200) break; sent++; await mia.post('/account/withdraw', { id: (await site.db.prepare('SELECT max(id) AS id FROM suggestions').first()).id }); }
  assert.deepEqual([sent, r.status], [40, 429]); const after = site.hub.calls.length; assert.ok(after - before <= 40 * 6, String(after - before));
  for (let i = 0; i < 10; i++) { await mia.suggest(P); await mia.suggest('articles/no-such-thing'); } assert.equal(site.hub.calls.length, after);
  await site.db.prepare('UPDATE suggestions SET at = at - 86400001').run(); assert.equal((await mia.suggest(P)).status, 200); assert.equal((await site.db.prepare('SELECT count(*) AS n FROM suggestions').first()).n, 1, 'and a day later nothing is kept');
});

test('a draft merged or closed on GitHub, which we aren\'t told of, leaves no suggestion stuck', async () => {
  const { site, as: { mia, cleo } } = await start('mia', 'cleo'), later = () => site.db.prepare('UPDATE suggestions SET decided_at = decided_at - 61000').run();
  const use = async () => { const e = await cleo.open(P); return cleo.save(P, { text: e.text.replace('the moon', 'the old moon') + '\nMore.\n', sha: e.sha, used: e.suggestions.map(s => s.id) }); };
  await mia.suggest(P); await use(); const pr = site.hub.pulls.at(-1); pr.state = 'closed'; site.hub.branches.delete(pr.head);
  assert.deepEqual((await cleo.open(P)).suggestions, [], 'a save may be finishing'); await later(); assert.match((await cleo.get('/cms/')).text, /1 suggestion</); assert.equal((await cleo.open(P)).suggestions.length, 1); assert.match(await you(mia), /Waiting/);
  await use(); site.hub.merge(site.hub.pulls.length); await later(); assert.deepEqual((await cleo.open(P)).suggestions, []); assert.match(await you(mia), /On the site/);
});

test('letters nobody can see are taken out, the newer kinds too', async () => {
  const { as: { mia, cleo } } = await start('mia', 'cleo'); await mia.suggest(P, 'a\u{e0041}\u{e0042}\u3164b', 'c\u061c\u180ed'); assert.deepEqual((await cleo.open(P)).suggestions.map(s => [s.quote, s.text]), [['ab', 'cd']]);
});
