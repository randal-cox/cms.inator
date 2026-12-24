// Running a site day to day: setting people up, long lists, finding things, and saying what was done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { meant } from '../src/server/listing.js';
import { newBrowser, ORIGIN } from './browser.js';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, ids = {};
  for (const n of names) { const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); ids[n] = (await b.whoami()).person.id;
    b.open = async p => JSON.parse((await b.get('/cms/api/entry/' + p)).text); b.save = async (p, text, sha = null) => { const r = await b.put('/cms/api/entry/' + p, { text, sha }); assert.equal(r.status, 200, r.text); return JSON.parse(r.text); };
    b.act = async (p, action, more = {}) => { const r = await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, ...more } }); return { status: r.status, ...JSON.parse(r.text) }; }; }
  return { site, hub: site.hub, as, ids };
}
const plain = t => t.slice(t.indexOf('<main')).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, '\'').replace(/\s+/g, ' ');

test('a new writer is set up in one step, with a page of their own', async () => {
  const { site, hub, as: { ada } } = await start('ada'), add = more => ada.post('/account/people', { name: 'Zoë O\'Hara', email: 'zoe@example.org', group: 'contributors', entry: ':new', ...more });
  const r = await add(); assert.equal(r.status, 303); const said = await ada.get(r.to); assert.match(plain(said.text), /Zoë O'Hara is here\. No email was sent, so tell them to sign in at http:\/\/localhost:4330\/account\/sign-in with zoe@example\.org/);
  assert.match(hub.file('content/people/zoe-ohara.yml'), /Zoë O'Hara/); const zoe = newBrowser(site); await zoe.signIn('zoe@example.org'); assert.equal((await zoe.whoami()).person.entry, 'zoe-ohara');
  assert.equal((await zoe.put('/cms/api/entry/articles/mine', { sha: null, text: '---\ntitle: Mine\nauthors: [zoe-ohara]\n---\n\nHi.\n' })).status, 200);
  assert.equal((await add({ name: 'Zoe Ohara', email: 'zoe2@example.org' })).status, 303); assert.ok(hub.file('content/people/zoe-ohara-2.yml'), 'another address, not hers');
  const no = await add({ name: 'Someone', email: 'not an email' }); assert.equal(no.status, 400); assert.match(no.text, /value="Someone"/); assert.match(no.text, /value="contributors" selected/, 'what was typed is still there');
});
test('someone who can\'t start anything yet is told why, and so is whoever can put it right', async () => {
  const { site, as: { ada } } = await start('ada'); await ada.post('/account/people', { name: 'Pip', email: 'pip@example.org', group: 'contributors', entry: '' });
  assert.match(plain((await ada.get('/account/people')).text), /They can't start anything until they have a byline/); const pip = newBrowser(site); await pip.signIn('pip@example.org'); assert.match(plain((await pip.get('/cms/')).text), /your account has no byline/);
});
test('running the site is given and given up only after a question, and other changes say what they did', async () => {
  const { site, as: { ada }, ids } = await start('ada', 'colin', 'cleo'), change = f => ada.post('/account/people', f), roles = async id => (await site.people.get(id)).granted;
  const asked = await change({ person: ids.colin, group: 'admins', on: '1' }); assert.equal(asked.status, 200); assert.match(plain(asked.text), /part of .*\? They could then add and remove people/); assert.ok(!(await roles(ids.colin)).includes('admins'));
  assert.equal((await change({ person: ids.colin, group: 'admins', on: '1', sure: '1' })).status, 303); const own = await change({ person: ids.ada, group: 'admins', on: '' }); assert.match(plain(own.text), /couldn't undo this yourself/); assert.ok((await roles(ids.ada)).includes('admins'));
  const r = await change({ person: ids.cleo, group: 'members', on: '1' }); assert.match((await ada.get(r.to)).text, /is in Members now[\s\S]*?>Undo</); await change({ person: ids.cleo, group: 'members', on: '' });
  assert.doesNotMatch((await ada.get(r.to)).text, /is in Members now/, 'only said while it\'s so');
});
test('a long list has pages, and every set of twenty can be ticked', async () => {
  const { hub, as: { cleo } } = await start('cleo'); hub.push(Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`content/articles/many-${String(i).padStart(3, '0')}.md`, `---\ntitle: Many ${String(i).padStart(3, '0')}\nauthors: [cleo]\npublished: 2026-01-01\n---\n\nWords.\n`])));
  const at = '/cms/content/articles?q=many-&sort=title', ticked = t => [...t.matchAll(/value="[0-9a-f]{40} (many-\d+)"[^>]* checked/g)].map(m => m[1]), one = (await cleo.get(at)).text;
  assert.match(plain(one), /130 of \d+\. Page 1 of 2/); assert.equal(one.match(/name="pick"/g).length, 100); assert.equal((await cleo.get(at + '&page=2')).text.match(/name="pick"/g).length, 30);
  assert.deepEqual([ticked((await cleo.get(at + '&all=2')).text).length, ticked((await cleo.get(at + '&all=2')).text)[0], ticked((await cleo.get(at + '&page=2&all=2')).text).length], [20, 'many-020', 10]);
  const pick = [...one.matchAll(/name="pick" value="([^"]+)"/g)].slice(3, 5).map(m => m[1]), send = tag => cleo.post(at, new URLSearchParams([['action', 'tag'], ['tag', tag], ...pick.map(p => ['pick', p])]));
  const no = await send(''); assert.equal(no.status, 400); assert.deepEqual(ticked(no.text), ['many-003', 'many-004']); assert.match(no.text, /value="tag" selected/);
  const yes = await send('food'); assert.match(yes.text, /” added, 2 of them:<\/strong> Many 003, Many 004/); assert.deepEqual(ticked(yes.text), []);
});
test('finding things by who wrote them, whatever the quote marks, and nearly right', async () => {
  const { hub, as: { cleo } } = await start('cleo'); hub.push({ 'content/articles/kettle.md': '---\ntitle: The ferryman’s kettle\nauthors: [cleo]\ntags: [food]\npublished: 2026-12-01\n---\n\nTea.\n' });
  const find = async q => plain((await cleo.get('/cms/all?q=' + encodeURIComponent(q))).text); for (const q of ['ferryman\'s', 'ferryman’s kettle', 'kettle marsh']) assert.match(await find(q), /ferryman’s kettle/, q);
  assert.match(await find('ketlte'), /Did you mean kettle ?\?/); assert.doesNotMatch(await find('zzzzqqq'), /Did you mean/);
  const e = (title, text) => ({ slug: 'x', values: { title }, text }); assert.equal(meant([e('Secret harbour', '')], 'harbor'), 'harbour'); assert.equal(meant([e('Boats', '')], 'boat'), null, 'found already'); assert.equal(meant([], 'word'), null);
});
test('the dashboard has what you started, whoever\'s name is on it, and what\'s coming in order', async () => {
  const { hub, as: { cleo, wren } } = await start('cleo', 'wren'), e = await cleo.open('articles/night-ferry'); await cleo.save('articles/night-ferry', e.text + 'x\n', e.sha);
  const mine = async b => /Your work in progress<\/h2>([\s\S]*?)<\/section>/.exec((await b.get('/cms/')).text)[1]; assert.match(await mine(cleo), /Night ferry/i); assert.doesNotMatch(await mine(wren), /Night ferry/i);
  for (const [s, d] of [['later', '2031-05-01'], ['sooner', '2031-02-01']]) hub.push({ [`content/articles/${s}.md`]: `---\ntitle: ${s}\nauthors: [cleo]\npublished: ${d}\n---\n\nx\n` });
  const soon = /Coming up<\/h2>([\s\S]*?)<\/section>/.exec((await cleo.get('/cms/')).text)[1]; assert.ok(soon.indexOf('sooner') < soon.indexOf('later'));
});
test('the review queue shows what would change, and goes on to the next one', async () => {
  const { hub, as: { cleo, colin, wren } } = await start('cleo', 'colin', 'wren'), said = '---\ntitle: Low light\nauthors: [colin]\n---\n\nFirst <b>words</b>.\n\nMore.\n';
  await colin.save('articles/low-light', said); await colin.act('articles/low-light', 'submit'); const f = await colin.open('articles/reading-the-tide'); await colin.save('articles/reading-the-tide', f.text.replace('title: ', 'title: Again, ') + '\nA new ending.\n', f.sha); await colin.act('articles/reading-the-tide', 'submit');
  const one = await cleo.get('/cms/review'), text = plain(one.text); assert.match(text, /1 of 2 waiting/); assert.match(text, /What it says .*First &lt;b&gt;words/); assert.match(one.text, /<a href="\/cms\/review\/articles\/reading-the-tide">Next/); assert.match((await cleo.get('/cms/')).text, /one by one/);
  const send = (b, p, action, more = {}) => b.open(p).then(e => b.post('/cms/review/' + p, { sha: e.sha, action, ...more })); const back = await send(cleo, 'articles/low-light', 'return', { note: 'Say why.' });
  assert.match(back.to, /^\/cms\/review\/articles\/reading-the-tide\?did=return/); const two = await cleo.get(back.to); assert.match(plain(two.text), /Sent back: Low light/); assert.match(plain(two.text), /1 of 1 waiting/); assert.match(two.text, /<ins>.*Again, /); assert.match(two.text, /<summary>\d+ paragraphs unchanged|added: <\/span>A new ending/);
  assert.equal((await colin.open('articles/low-light')).notes.at(-1).text, 'Say why.');
  const old = await cleo.post('/cms/review/articles/reading-the-tide', { sha: 'a'.repeat(40), action: 'publish', note: '' }); assert.equal(old.status, 409); assert.match(plain(old.text), /read it again first/); assert.equal((await send(cleo, 'articles/reading-the-tide', 'publish', { note: 'Well done' })).status, 400);
  const done = await send(cleo, 'articles/reading-the-tide', 'publish'); assert.match(plain((await cleo.get(done.to)).text), /Published: Again.*Nothing is waiting for you/); assert.match(hub.file('content/articles/reading-the-tide.md'), /A new ending/);
  for (const p of ['/cms/review', '/cms/review/articles/low-light']) assert.doesNotMatch((await colin.get(p)).text, /First &lt;b/, 'nor is it a way for a writer to approve'); assert.equal((await wren.post('/cms/review/articles/low-light', { sha: 'x', action: 'publish' }, { headers: { origin: 'https://evil.example' } })).status, 403);
});
test('a quick edit changes only those fields, and leaves tags it can\'t show', async () => {
  const { hub, as: { cleo, colin } } = await start('cleo', 'colin'), p = 'articles/night-ferry', f = 'content/articles/night-ferry.md', was = hub.file(f); hub.push({ [f]: was.replace(/^tags:.*$/m, 'tags: [gone-tag, night]') }); const page = await cleo.get('/cms/quick/' + p); assert.equal(page.status, 200);
  assert.match((await cleo.get('/cms/content/articles')).text, /href="\/cms\/quick\/articles\/night-ferry"/); const { sha } = await cleo.open(p), send = (more, b = cleo) => b.post('/cms/quick/' + p, new URLSearchParams(Object.entries({ sha, title: 'Night boat', published: '2026-12-01', ...more })));
  assert.equal((await colin.get('/cms/quick/' + p)).status, 409); assert.equal((await send({}, colin)).status, 409); for (const [more, status] of [[{ published: 'soon' }, 400], [{ published: '2026-02-31' }, 400], [{ title: ' ' }, 400], [{ sha: 'x' }, 409]]) assert.equal((await send(more)).status, status);
  const r = await send({ tags: 'food' }); assert.match(plain((await cleo.get(r.to)).text), /“Night boat” is saved/); const now = hub.file(f); assert.match(now, /title: Night boat/); assert.match(now, /tags: \[gone-tag, food\]/); assert.equal(now.split('---\n').slice(2).join(), was.split('---\n').slice(2).join());
});
test('what uses an entry: by name, by link, and never what this person can\'t open', async () => {
  const { hub, as: { cleo, wren } } = await start('cleo', 'wren'), A = more => `---\ntitle: T\nauthors: [cleo]\npublished: 2026-12-01\n${more}---\n\n`;
  hub.push({ 'content/articles/a.md': A('tags: [food]\n') + 'x\n', 'content/articles/b.md': A('') + 'See [this](/tags/food/).\n', 'content/articles/c.md': A('') + 'Not [this](/tags/food-and-drink/).\n', 'content/articles/d.md': A('tags: [food]\nvisibility: studio\n') + 'x\n' });
  const uses = async b => JSON.parse((await b.get('/cms/api/entry/tags/food/uses')).text).uses.filter(u => u.title === 'T').map(u => [u.slug, u.how.length]).sort();
  const seen = await uses(wren); assert.deepEqual(seen.filter(([s]) => s !== 'd'), [['a', 1], ['b', 1]]); assert.ok(!seen.some(([s]) => s === 'd'));
});
test('a page that asks to be in the menu is told when the settings leave it out', async () => {
  const { hub, as: { cleo } } = await start('cleo'); hub.push({ 'content/pages/visit.md': '---\ntitle: Visit\nmenu: true\n---\n\nCome by.\n' });
  assert.match((await cleo.get('/cms/api/entry/pages/visit/check')).text, /written out in the site's settings/);
});
