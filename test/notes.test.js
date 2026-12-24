// Seeing a draft in the site's design, and notes between the people working on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text, more = {}) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null, ...more }));
    b.act = async (p, action, note) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, note } }));
    b.note = async (p, text, o) => json(await b.post(`/cms/api/entry/${p}/note`, null, { json: { text }, ...o }));
    b.see = p => b.get('/cms/preview/' + p);
  }
  return { site, hub: site.hub, as, out: newBrowser(site) };
}
const P = 'articles/geese', NEW = '---\ntitle: Counting geese\nauthors: [colin]\ntags: [maps]\n---\n\nAt **dawn**. <script>alert(1)</script>\n';

test('a draft is seen as the site would show it, and only by people working on it', async () => {
  const { out, as: { colin, cleo, mia } } = await start('colin', 'cleo', 'mia');
  await colin.save(P, NEW);
  for (const who of [colin, cleo]) {
    const r = await who.see(P);
    assert.equal(r.status, 200); assert.match(r.text, /<h1>Counting geese/); assert.match(r.text, /<strong>dawn<\/strong>/); assert.match(r.text, /Preview\./);
    assert.match(r.text, /<title>Counting geese · Low Water/); assert.match(r.text, />About</, 'with the site\'s own menu, which Colin can\'t edit');
    assert.ok(!r.text.includes('<script>alert')); assert.ok(!r.text.includes('/theme/site.js')); assert.match(r.text, /src="data:image\/svg\+xml,/, 'its drawn cover, which isn\'t on the site yet');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'/); assert.match(r.headers.get('cache-control'), /no-store/);
  }
  assert.match((await out.get('/cms/preview/' + P)).to, /sign-in/);
  assert.equal((await mia.see(P)).status, 403);
  assert.equal((await out.get('/articles/geese/')).status, 404); assert.ok(!(await out.get('/')).text.includes('Counting geese'));
});

test('changes to a published page, one that\'s scheduled, one off the site, and the front page', async () => {
  const { out, as: { ada, cleo } } = await start('ada', 'cleo'), f = 'articles/night-ferry', e = await cleo.open(f);
  await cleo.save(f, e.text + 'A line to come.\n');
  assert.match((await cleo.see(f)).text, /A line to come/); assert.ok(!(await out.get('/articles/night-ferry/')).text.includes('A line to come'));
  await cleo.save(P, NEW.replace('tags', 'published: 2099-01-01\ntags')); assert.match((await cleo.see(P)).text, /<h1>Counting geese/);
  await cleo.act('articles/small-lights', 'unpublish'); assert.match((await cleo.see('articles/small-lights')).text, /<h1>Small lights/);
  const s = await ada.open('settings/site'); await ada.save('settings/site', s.text.replace('title: Low Water', 'title: High Water'));
  assert.match((await ada.see('settings/site')).text, /High Water/); assert.ok(!(await out.get('/')).text.includes('High Water'));
  assert.equal((await cleo.see('settings/site')).status, 404);
  assert.equal((await ada.see('groups/members')).status, 404);
});

test('a preview doesn\'t name restricted entries its viewer can\'t open', async () => {
  const { as: { colin, ada } } = await start('colin', 'ada');
  // Something only editors may read, which Colin wrote; and another for editors, with the same tag, which he didn't.
  for (const [slug, who] of [['his', 'colin'], ['theirs', 'ada']]) {
    await ada.save(`articles/${slug}`, `---\ntitle: Secret of ${slug}\nauthors: [${who}]\ntags: [maps]\nvisibility: curators\n---\nText.\n`); await ada.act(`articles/${slug}`, 'publish');
  }
  assert.match((await ada.see('articles/his')).text, /Secret of theirs/);
  const r = await colin.see('articles/his');
  assert.equal(r.status, 200); assert.match(r.text, /Secret of his/); assert.ok(!r.text.includes('Secret of theirs'));
  assert.equal((await colin.see('articles/theirs')).status, 404);
});

test('a picture still in the draft shows in the preview', async () => {
  const { hub, as: { cleo } } = await start('cleo'), name = Object.keys(hub.commits.get(hub.branches.get('main')).files).find(f => /^static\/uploads\/.+\.(png|jpg)$/.test(f)).replace('static', '');
  await cleo.save(P, NEW.replace('tags', `image: ${name}\ntags`));
  const src = /class="cover" src="([^"]+)"/.exec((await cleo.see(P)).text)[1];
  assert.equal(src, `/cms/media/articles/geese${name.replace('/uploads', '')}`); assert.equal((await cleo.get(src)).status, 200);
});

test('sent back with a note, which its writer sees and readers don\'t', async () => {
  const { hub, as: { colin, cleo } } = await start('colin', 'cleo'), why = 'Lovely. <b>Say</b> where the lake is.';
  await colin.save(P, NEW); await colin.act(P, 'submit', 'Is the opening too slow?');
  assert.match((await cleo.get('/cms/')).text, /Colin Reed asked for a review[\s\S]*Is the opening too slow/);
  await cleo.act(P, 'return', why);
  const e = await colin.open(P);
  assert.deepEqual(e.notes.map(n => [n.by, n.action, n.text]), [['Colin Reed', 'submit', 'Is the opening too slow?'], ['Cleo Marsh', 'return', why]]);
  assert.equal(e.pr.stage, 'draft');
  const home = (await colin.get('/cms/')).text; assert.match(home, /Cleo Marsh sent it back/); assert.ok(!home.includes('<b>Say'));
  assert.equal((await colin.note(P, 'It\'s Lake Orrin.')).notes.length, 3);
  assert.ok(!JSON.stringify([hub.pulls, [...hub.commits.values()].map(c => c.message)]).includes('Lake Orrin'), 'nothing of it goes to GitHub');
  assert.match((await colin.get('/you/data.json')).text, /Lake Orrin/); assert.ok(!(await colin.get('/you/data.json')).text.includes('Lovely'));
});

test('notes end with the draft', async () => {
  const { hub, as: { colin, cleo } } = await start('colin', 'cleo');
  await colin.save(P, NEW); await colin.note(P, 'One'); await cleo.act(P, 'publish');
  assert.deepEqual((await cleo.open(P)).notes, []); assert.equal((await cleo.note(P, 'Late')).status, 409);
  await colin.save(P, NEW + 'More.\n'); assert.deepEqual((await colin.open(P)).notes, []);
  await colin.note(P, 'Two'); hub.merge(hub.pulls.length);   // someone merges it on GitHub, which we aren't told
  await colin.save(P, NEW + 'And more.\n'); assert.deepEqual((await colin.open(P)).notes, []);
  await colin.note(P, 'Three'); await colin.act(P, 'discard'); assert.deepEqual((await colin.open(P)).notes, []);
});

test('who may leave one, and what it may be', async () => {
  const { as: { colin, wren, mia } } = await start('colin', 'wren', 'mia');
  await colin.save(P, NEW);
  assert.equal((await wren.note(P, 'Hello')).status, 403); assert.ok((await mia.note(P, 'Hello')).status >= 400);
  for (const bad of ['', '   ', 'x'.repeat(2001), 5, undefined]) assert.equal((await colin.note(P, bad)).status, 400);
  assert.equal((await colin.note(P, 'Hello', { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await colin.act(P, 'submit', 'x'.repeat(2001))).status, 400); assert.equal((await colin.open(P)).pr.stage, 'draft', 'and nothing was half done');
  assert.deepEqual((await colin.open(P)).notes, []);
});

test('a draft kept from someone who can read the page keeps its notes, and the way in, from them too', async () => {
  const { as: { ada, colin, cleo } } = await start('ada', 'colin', 'cleo');
  // On the site for everyone, and to come; its draft is for the editors only.
  await ada.save(P, NEW.replace('colin', 'ada').replace('tags', 'published: 2099-01-01\ntags')); await ada.act(P, 'publish');
  await ada.save(P, (await ada.open(P)).text.replace('---\n', '---\nvisibility: curators\n')); await ada.note(P, 'The keeper is suing us.');
  assert.equal((await colin.open(P)).status, 404);
  for (const page of ['/cms/', '/cms/all', '/cms/content/articles', '/cms/calendar', '/you/contributing/']) { const t = (await colin.get(page)).text; assert.ok(!t.includes('suing us'), page); }
  assert.match((await colin.get('/cms/')).text, /Counting geese/, 'which he can read on the site when its day comes');
  assert.match((await cleo.get('/cms/')).text, /suing us/);
});

test('a database that fails after a save doesn\'t make it look as if nothing was saved, and a lost note is said', async t => {
  const { site, as: { colin, cleo } } = await start('colin', 'cleo'); await colin.save(P, NEW); await colin.act(P, 'submit');
  const said = t.mock.method(console, 'error', () => {}), db = site.db, was = db.prepare.bind(db); let broken = /^UPDATE notes/;
  t.mock.method(db, 'prepare', sql => { if (broken.test(sql)) throw new Error('the database is away'); return was(sql); });
  assert.equal((await colin.save('articles/geese-again', NEW)).status, 200);
  broken = /^INSERT INTO notes/; const r = await cleo.act(P, 'return', 'Say more about the rice.');
  assert.equal(r.status, 503); assert.match(r.error ?? r.message, /was sent back, but your note couldn't be kept/); assert.equal((await colin.open(P)).pr.stage, 'draft');
  assert.ok(said.mock.callCount() >= 2);
});
