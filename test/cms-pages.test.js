import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) { as[n] = newBrowser(site); await as[n].signIn(`${n}@example.org`); }
  return { site, as };
}
const about = async b => JSON.parse((await b.get('/cms/api/site')).text);

test('the CMS is for people who can open drafts', async () => {
  const { site, as } = await start('mia');
  const out = newBrowser(site);
  assert.match((await out.get('/cms/')).to, /^\/account\/sign-in/);
  assert.equal((await out.get('/cms/api/site')).status, 401);
  assert.equal((await as.mia.get('/cms/')).status, 403);
  assert.equal((await as.mia.get('/cms/edit/articles/reading-the-tide')).status, 403);
  assert.equal((await as.mia.get('/cms/api/site')).status, 403);
});

test('nobody is shown a restricted entry, or its title, unless they may open it', async () => {
  const { as } = await start('colin', 'cleo');
  for (const path of ['/cms/', '/cms/api/site']) {
    assert.ok(!(await as.colin.get(path)).text.includes('plans-for-the-spring-issue'), path);
    assert.ok((await as.cleo.get(path)).text.includes('plans-for-the-spring-issue'), path);
  }
});

test('a restricted draft of a new entry is hidden the same way', async () => {
  const { as } = await start('colin', 'cleo');
  const r = await as.cleo.put('/cms/api/entry/articles/secret-plan', { sha: null, text: '---\ntitle: Secret\nauthors: [cleo]\nvisibility: curators\n---\nX\n' });
  assert.equal(r.status, 200);
  assert.ok((await as.cleo.get('/cms/')).text.includes('secret-plan'));
  assert.ok(!(await as.colin.get('/cms/')).text.includes('secret-plan'));
  assert.ok(!(await as.colin.get('/cms/api/site')).text.includes('secret-plan'));
});

test('collections and new entries are offered only where they could be used', async () => {
  const { as } = await start('ada', 'cleo', 'colin');
  const can = async b => Object.fromEntries((await about(b)).collections.map(c => [c.name, c.create]));
  assert.deepEqual(await can(as.colin), { articles: true, tags: false, series: false, people: false });
  assert.deepEqual(await can(as.cleo), { articles: true, tags: true, series: true, people: true, pages: true });
  assert.equal((await can(as.ada)).groups, true);
  assert.equal((await as.colin.get('/cms/edit/groups/admins')).status, 404);
  assert.equal((await as.cleo.get('/cms/api/entry/groups/admins')).status, 404);
});

test('the editor page runs only this site\'s own scripts, and its address can\'t inject any', async () => {
  const { as } = await start('colin');
  const r = await as.colin.get('/cms/edit/articles/reading-the-tide');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self';/);
  assert.ok(!/unsafe|https?:/.test(r.headers.get('content-security-policy')));
  assert.ok(!(await as.colin.get('/cms/edit/articles/%22%3E%3Cscript%3E')).text.includes('"><script>'));
  for (const f of ['/cms/app/editor/page.js', '/cms/app/content/yaml.js', '/cms/app/draft/editor/editor.js', '/cms/host.js']) assert.equal((await as.colin.get(f)).status, 200, f);
});

test('the activity log goes by day, and something new to review is read with its headings', async () => {
  const site = await startDemo({ origin: ORIGIN }), b = newBrowser(site); await b.signIn('ada@example.org');
  const log = (await b.get('/cms/activity')).text; assert.match(log, /<tbody><tr class="day"><th scope="rowgroup" colspan="3">\d+ \w+ \d{4}<\/th><\/tr><tr><td class="date"><time datetime="[^"]+Z">\d\d:\d\d<\/time>/); assert.match(log, /Times are in UTC/);
const c = newBrowser(site); await c.signIn('colin@example.org'); const at = '/cms/api/entry/articles/geese', json = r => JSON.parse(r.text);
  const read = async text => { const old = await c.get(at), saved = json(await c.put(at, { text, sha: old.status === 200 ? json(old).sha : null })); await c.post(at + '/act', null, { json: { action: 'submit', sha: saved.sha } }); return (await b.get('/cms/review/articles/geese')).text; }, top = '---\ntitle: Geese\nauthors: [colin]\ntags: [weather]\n---\n';
  const review = await read(top + 'One.\n\n## A <b>hundred</b>\n\nTwo ## three.\n'); assert.match(review, /What it says/); assert.match(review, /<h3>A &lt;b&gt;hundred&lt;\/b&gt;<\/h3><p>Two ## three\.<\/p>/);
  const code = await read(top + '```\na\n\n# not a heading\n```\n'); assert.match(code, /# not a heading/); assert.doesNotMatch(code, /<h3>/);
  assert.match((await b.get('/cms/content/articles')).text, /Tick some to change them together/);
});

test('a member\'s own pages speak of what they can do, and signing out is on each', async () => {
  const site = await startDemo({ origin: ORIGIN }), mia = newBrowser(site), colin = newBrowser(site); await mia.signIn('mia@example.org'); await colin.signIn('colin@example.org');
  for (const p of ['', 'reading/', 'roles/', 'access/']) assert.match((await mia.get('/you/' + p)).text, /action="\/account\/sign-out"><button>Sign out<\/button>/, p);
  assert.match((await mia.get('/you/')).text, /Changes you suggest carry this name/); assert.match((await colin.get('/you/')).text, /Your edits carry this name/);
  assert.doesNotMatch((await mia.get('/you/access/')).text, /Versions of what you write/); assert.match((await colin.get('/you/access/')).text, /Versions of what you write/);
  assert.doesNotMatch((await newBrowser(site).get('/you/reading/')).text, /Sign out/);
});

test('sending something back takes a word on why, and the dashboard opens a reader\'s suggestions', async () => {
  const site = await startDemo({ origin: ORIGIN }), c = newBrowser(site); await c.signIn('colin@example.org'); const at = '/cms/api/entry/articles/geese', json = r => JSON.parse(r.text);
  const saved = json(await c.put(at, { text: '---\ntitle: Geese\nauthors: [colin]\ntags: [weather]\n---\nOne.\n', sha: null })); await c.post(at + '/act', null, { json: { action: 'submit', sha: saved.sha } });
  const b = newBrowser(site); await b.signIn('cleo@example.org'); const page = '/cms/review/articles/geese', { sha } = json(await b.get(at));
  const bare = await b.post(page, { sha, action: 'return', note: ' ' }); assert.equal(bare.status, 400); assert.match(bare.text, /Say in the note what needs changing/); assert.equal(json(await b.get(at)).draft?.stage ?? json(await b.get(at)).pr.stage, 'review');
  const told = await b.post(page, { sha, action: 'return', note: 'More geese.' }); assert.ok(told.status < 400); assert.equal(json(await b.get(at)).pr.stage, 'draft');
  const full = await startDemo({ origin: ORIGIN, drafts: true }), d = newBrowser(full); await d.signIn('cleo@example.org'); assert.match((await d.get('/cms/')).text, /how-to-read-a-chart-by-touch#suggestions"/);
  assert.match((await c.get('/cms/')).text, /sent it back:<\/strong> More geese\./);
});
