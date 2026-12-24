// A copy of an entry in one file: which version, for whom, with its pictures, and nothing those readers may not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) { const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.copy = (p, q = '') => b.get(`/cms/export/${p}?file=1${q}`); b.open = async p => JSON.parse((await b.get('/cms/api/entry/' + p)).text); b.versions = async p => (await b.open(p + '/history')).versions;
    b.save = async (p, text) => { const r = await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p).catch(() => ({}))).sha ?? null }); assert.equal(r.status, 200, r.text); }; }
  return { site, as, out: newBrowser(site) };
}
const FOG = 'articles/a-short-history-of-fog';

test('a file that stands alone: its pictures inside, links to the site, and which version it is', async () => {
  const { as: { cleo } } = await start('cleo'), r = await cleo.copy('articles/small-lights'), [v] = await cleo.versions('articles/small-lights');
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-disposition'), `attachment; filename="small-lights-${v.id.slice(0, 7)}.html"`); assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.match(r.text, /<h1>Small lights<\/h1>/); assert.match(r.text, /src="data:image\/jpeg;base64,\/9j/); assert.match(r.text, new RegExp(`Version ${v.id.slice(0, 12)}, saved on `)); assert.match(r.text, /everyone can read/);
  assert.match(r.text, new RegExp(`href="${ORIGIN}/articles/letter-from-the-mill/"`)); assert.ok(!/<script|<link|(?:src|href)="\/|cms-copy|You might like/.test(r.text)); assert.ok(!r.text.includes('@example.org'));
});

test('each audience\'s copy has only what they may read, and an audience it hasn\'t is refused', async () => {
  const { as: { cleo } } = await start('cleo'), page = (await cleo.get('/cms/export/' + FOG)).text;
  assert.match(page, /value="" checked> Everyone/); assert.match(page, /value="members"> Members/);
  const open = (await cleo.copy(FOG)).text, full = await cleo.copy(FOG, '&as=members');
  assert.ok(!/Slept in turns|eleven times|Only for/.test(open)); assert.match(full.text, /Slept in turns/); assert.match(full.text, /eleven times that winter/); assert.match(full.text, /Only for Members\. Please don&#39;t pass it on/); assert.match(full.headers.get('content-disposition'), /-members\.html/);
  for (const as of ['studio', 'nobody', 'admins']) { const r = await cleo.copy(FOG, '&as=' + as); assert.equal(r.status, 400, as); assert.ok(!/turns/.test(r.text)); }
  assert.match((await cleo.copy('articles/the-long-listen', '&as=members')).text, /Only for Members/); assert.equal((await cleo.copy('articles/the-long-listen')).status, 400, 'never quietly the wrong readers');
});

test('only people who may open the entry, and that version, get a copy', async () => {
  const { as: { mia, colin, cleo }, out } = await start('mia', 'colin', 'cleo');
  for (const b of [mia, out]) for (const p of ['/cms/export/articles/small-lights', '/cms/export/articles/small-lights?file=1']) { const r = await b.get(p); assert.ok(r.status !== 200 || !/Small lights/.test(r.text), p); }
  for (const p of ['/cms/export/articles/plans-for-the-spring-issue', '/cms/export/articles/plans-for-the-spring-issue?file=1&as=curators']) assert.equal((await colin.get(p)).status, 404, p);
  assert.equal((await cleo.get('/cms/export/people/ada')).status, 404); assert.equal((await cleo.copy('articles/nowhere')).status, 404); assert.equal((await cleo.copy('articles/small-lights', '&v=' + '0'.repeat(40))).status, 404);
});

test('a draft says so, an older version is that version, and one that was opener than the entry is now says that', async () => {
  const { as: { cleo } } = await start('cleo'), P = 'articles/geese', text = (words, more = '') => `---\ntitle: Counting geese\nauthors: [cleo]\n${more}---\n${words} <img src=x onerror=alert(1)>\n`;
  await cleo.save(P, text('First words.')); await cleo.save(P, text('Second words.', 'visibility: curators\n'));
  const [now, was] = await cleo.versions(P), r = (await cleo.copy(P, '&as=curators')).text; assert.match(r, /Second words/); assert.match(r, /This version is a draft, and isn&#39;t on the site/); assert.ok(!/<img src=x/.test(r)); assert.ok(!r.includes(`${ORIGIN}/curators/articles/geese`));
  const old = (await cleo.copy(P, '&v=' + was.id)).text; assert.match(old, /First words/); assert.ok(!/Second/.test(old)); assert.match(old, /Now only for .*, though this version wasn&#39;t/); assert.notEqual(now.id, was.id);
  assert.match((await cleo.get(`/cms/export/${P}?v=${was.id}`)).text, /> Everyone/);
});

const publish = async (b, p) => { const r = await b.post(`/cms/api/entry/${p}/act`, null, { json: { action: 'publish', sha: (await b.open(p)).sha } }); assert.equal(r.status, 200, r.text); };

test('an old copy says when part of it has since been kept for some readers', async () => {
  const { as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', { text } = await cleo.open(p);
  await cleo.save(p, text + '\nThe third lamp is broken.\n\n![a](/cms-copy/99)\n'); await publish(cleo, p); const [was] = await cleo.versions(p);
  assert.ok(!/Some of this is now/.test((await cleo.copy(p)).text), 'nothing to say about the latest');
  await cleo.save(p, text + '\n{only members}\nThe third lamp is broken.\n{end only}\n'); await publish(cleo, p);
  const old = await cleo.copy(p, `&v=${was.id}`); assert.equal(old.status, 200, old.text); assert.match(old.text, /third lamp/); assert.match(old.text, /Some of this is now only for some readers/);
  for (const q of ['', '&as=members']) assert.ok(!/Some of this is now/.test((await cleo.copy(p, q)).text), q); assert.ok(!/Some of this/.test((await cleo.copy(p, `&v=${(await cleo.versions(p)).at(-1).id}`)).text), 'an older one without it');
});

test('the activity log notes a copy of what isn\'t public, and no other', async () => {
  const { as: { ada, cleo, mia }, site } = await start('ada', 'cleo', 'mia'), p = 'articles/night-ferry', { text } = await cleo.open(p);
  const log = async () => (await site.db.prepare("SELECT slug, detail, actor FROM content_log WHERE action = 'download' ORDER BY id").all()).results, said = async () => (await log()).slice(before).map(l => l.detail); let before = 0;
  const last = async f => { before = (await log()).length; assert.ok([200, 400, 403, 404].includes((await f()).status)); return said(); };
  assert.match((await cleo.get('/cms/export/' + p)).text, /the activity log notes that you took it/);
  assert.deepEqual(await last(() => cleo.copy(p)), [], 'anyone can read it'); assert.deepEqual(await last(() => cleo.get('/cms/export/' + FOG)), [], 'only looked at the page');
  assert.deepEqual(await last(() => cleo.copy(FOG, '&as=members')), ['as read by Members']); assert.deepEqual(await last(() => cleo.copy(FOG, '&as=studio')), [], 'refused'); assert.deepEqual(await last(() => mia.copy(FOG, '&as=members')), [], 'refused');
  const [on] = await cleo.versions(p); await cleo.save(p, text + '\nThe third lamp is broken.\n'); const [draft] = await cleo.versions(p);
  assert.deepEqual(await last(() => cleo.copy(p, '&v=' + draft.id)), ['a draft']); assert.deepEqual(await last(() => cleo.copy(p, '&v=' + on.id)), [], 'still the one on the site');
  await publish(cleo, p); await cleo.save(p, text + '\n{only members}\nThe third lamp is broken.\n{end only}\n'); await publish(cleo, p);
  assert.deepEqual(await last(() => cleo.copy(p, '&v=' + draft.id)), ['an earlier version, open to more people than now'], 'what was public then');
  await cleo.save(p, text.replace(/^---\n/, '---\nvisibility: [members]\n')); await publish(cleo, p); assert.deepEqual(await last(() => cleo.copy(p, '&v=' + on.id)), ['an earlier version, open to more people than now']);
  const later = 'articles/first-swim-of-the-year'; assert.deepEqual(await last(() => cleo.copy(later)), ['not on the site'], 'scheduled');
  const page = (await ada.get('/cms/activity')).text.replace(/<[^>]*>/g, ''); assert.match(page, /Cleo Marsh ?downloaded a copy of Night ferry \(a draft\)/); assert.ok(!/@example/.test(page));
});

test('a private part with its note outside can\'t be saved, and the writer is told where to put it', async () => {
  const { as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', { text, sha } = await cleo.open(p);
  const r = await cleo.put('/cms/api/entry/' + p, { text: text + '\n{only members}\nInner[^s].\n{end only}\n\n[^s]: SECRET note.\n', sha });
  assert.ok(r.status >= 400, String(r.status)); assert.match(r.text, /Move the note inside the part/); assert.equal((await cleo.open(p)).sha, sha);
});

test('a copy names nobody whose page is hidden, even if the person making it can\'t see that page', async () => {
  const { as: { ada, colin } } = await start('ada', 'colin'), { text } = await ada.open('people/tomas');
  await ada.save('people/tomas', text.trimEnd() + '\nvisibility: curators\n'); await publish(ada, 'people/tomas');
  assert.equal((await colin.get('/cms/api/entry/people/tomas')).status, 404);
  for (const b of [ada, colin]) { const c = await b.copy('articles/night-ferry'); assert.equal(c.status, 200); assert.ok(!/tomas/i.test(c.text)); }
  assert.ok(!/tomas/i.test((await colin.get('/cms/preview/articles/night-ferry')).text));
});
