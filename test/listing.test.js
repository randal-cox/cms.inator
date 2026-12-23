// The lists of entries: finding, filtering, counting, and the views people save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { askOf, choose, glimpse, queryOf } from '../src/server/listing.js';
import { MAX_VIEWS } from '../src/server/views.js';
import { newBrowser, ORIGIN } from './browser.js';

const entry = (slug, more = {}) => ({ collection: 'articles', slug, values: { title: slug, ...more.values }, text: '', visibility: 'public', groups: [], onSite: 'published', draft: null, trashed: false, ...more });
const names = r => r.shown.map(e => e.slug), ask = s => askOf(new URLSearchParams(s));
async function start(...who) { const site = await startDemo({ origin: ORIGIN }), as = {}; for (const n of who) { as[n] = newBrowser(site); await as[n].signIn(`${n}@example.org`); } return { site, as }; }
const listed = r => [...r.text.matchAll(/<th scope="row"><a href="\/cms\/edit\/([^"]+)"/g)].map(m => m[1]);

test('filters work together, and the counts say what each status would show', () => {
  const entries = [entry('Apple', { text: 'about pears', values: { published: '2026-03-01', tags: ['food'] } }), entry('Pears', { values: { published: '2026-01-01', tags: ['food'] } }), entry('Crème', { onSite: null, draft: { stage: 'review' } }),
    entry('Late', { values: { published: '2026-03-31' }, visibility: 'groups', groups: ['members'] }), entry('Old', { trashed: true, onSite: 'off' })];
  const c = q => choose({ entries, ask: ask(q), problems: new Map([['articles/Apple', ['The picture "x" has no description, for people who can\'t see it.']]]) });
  assert.deepEqual(names(c('')), ['Crème', 'Late', 'Apple', 'Pears']); assert.deepEqual(names(c('q=pears')), ['Pears', 'Apple'], 'a title comes before a mention'); assert.deepEqual(names(c('q=CREME')), ['Crème']);
  assert.deepEqual(names(c('from=2026-03-01&to=2026-03-31')), ['Late', 'Apple'], 'both days count'); assert.deepEqual(names(c('read=members')), ['Late']); assert.deepEqual(names(c('read=everyone&tag=food&sort=oldest')), ['Pears', 'Apple']);
  assert.deepEqual(names(c('problem=picture')), ['Apple']); assert.deepEqual(names(c('problem=link')), []); assert.deepEqual(names(c('status=trash')), ['Old']); assert.deepEqual(names(c('from=soon&status=toString&problem=constructor')).length, 4, 'nonsense is no filter');
  const { counts } = c('tag=food&status=review'); assert.deepEqual([counts[''], counts.published, counts.review, counts.trash], [2, 2, 0, 0]);
});

test('an address is read for what a list understands, and written back the same', () => {
  assert.equal(queryOf(ask('q=a+b&col=tags&col=words&col=evil&x=1&status=draft&all=1')), 'q=a+b&status=draft&col=tags&col=words&all=1');
  assert.equal(queryOf(ask('q=a&all=1'), { keep: true }), 'q=a'); assert.equal(ask('q=' + 'x'.repeat(999)).q.length, 200);
});

test('a glimpse shows the words as they were written, and never a field\'s name', () => {
  const e = entry('Title', { text: '---\npublished: 2026-01-01\n---\n\nThe ﬁne Crème brûlée was late, as ever.\n' }), g = glimpse(e, 'brulee');
  assert.deepEqual([g.before, g.word, g.after], ['The ﬁne Crème ', 'brûlée', ' was late, as ever.']); assert.equal(glimpse(e, 'title'), null); assert.equal(glimpse(e, 'published'), null);
  assert.equal(glimpse(entry('T', { text: '---\ntags: [weather, tides]\n---\n\nLow tides.' }), 'tides').before, 'Low '); assert.equal(glimpse(entry('T', { text: '---\ntags: [weather, tides]\n---\n\nHm.' }), 'tides').before, 'weather, ');
  assert.equal(choose({ entries: [e], ask: ask('q=published') }).shown.length, 0); assert.equal(glimpse(e, 'fine').word, 'ﬁne');
});

test('everything, across collections, for what each person may open; and drafts are searched too', async () => {
  const { as: { colin, wren, ada, mia } } = await start('colin', 'wren', 'ada', 'mia');
  assert.equal((await mia.get('/cms/all')).status, 403);
  const all = listed(await colin.get('/cms/all')); assert.ok(all.some(x => x.startsWith('tags/')) && all.some(x => x.startsWith('articles/')) && !all.some(x => /spring-issue|^groups|^settings/.test(x)));
  assert.deepEqual(listed(await colin.get('/cms/all?q=spring+issue&kind=articles')).filter(x => /plans/.test(x)), []); assert.ok(listed(await ada.get('/cms/all?q=spring+issue')).includes('articles/plans-for-the-spring-issue'));
  const at = '/cms/api/entry/articles/reading-the-tide', e = JSON.parse((await ada.get(at)).text);
  await ada.put(at, { text: e.text.replace('---\n', '---\nvisibility: admins\n') + '\nZanzibar.\n', sha: e.sha });
  assert.deepEqual(listed(await ada.get('/cms/all?q=zanzibar')), ['articles/reading-the-tide']); assert.deepEqual(listed(await wren.get('/cms/all?q=zanzibar')), [], 'a draft closed to someone isn\'t searched for them');
  const cols = (await ada.get('/cms/content/articles?col=words&col=address')).text; assert.match(cols, /<th scope="col">Words<\/th><th scope="col">Address<\/th>/); assert.ok(!cols.includes('<th scope="col">Tags</th>')); assert.match(cols, /href="\/articles\/night-ferry\/"/);
  assert.ok(!(await ada.get('/cms/all?q=%22%3E%3Cscript%3E&tag=%22%3E%3Cscript%3E&from=%22%3E%3Cscript%3E')).text.includes('"><script>'));
});

test('a view is kept for one person, on one list, and goes with them', async () => {
  const { site, as: { ada, colin } } = await start('ada', 'colin'), count = async () => (await site.db.prepare('SELECT count(*) AS n FROM views').first()).n;
  const r = await ada.post('/cms/views', { list: 'articles', name: ' Food,  published ', query: 'tag=food&status=published&evil=1&all=1' }); assert.equal(r.status, 303);
  const to = new URL(r.headers.get('location')); assert.equal(to.pathname + to.search, '/cms/content/articles?status=published&tag=food&kept=yes');
  const page = (await ada.get(to.pathname + to.search)).text; assert.match(page, /aria-label="Your views">[\s\S]*aria-current="page">Food, published<\/a>/); assert.match(page, /role="status"[^>]*>Saved/);
  assert.ok(!(await colin.get('/cms/content/articles')).text.includes('Food, published')); assert.ok(!(await ada.get('/cms/all')).text.includes('Food, published'));
  await ada.post('/cms/views', { list: 'articles', name: 'Food, published', query: 'tag=food' }); assert.equal(await count(), 1, 'the same name again changes it');
  const { id } = await site.db.prepare('SELECT id FROM views').first(); await colin.post('/cms/views', { list: 'articles', remove: id }); assert.equal(await count(), 1, 'nobody else can delete it');
  for (const bad of [{ name: '', query: 'q=a' }, { name: 'x', query: '' }, { name: 'x', query: 'evil=1' }, { name: 'x'.repeat(61), query: 'q=a' }]) assert.equal((await ada.post('/cms/views', { list: '', ...bad })).status, 400);
  assert.equal((await colin.post('/cms/views', { list: 'groups', name: 'x', query: 'q=a' })).status, 404); assert.equal((await ada.post('/cms/views', { list: '//evil.example', name: 'x', query: 'q=a' })).status, 404);
  assert.equal((await ada.post('/cms/views', { list: '', name: 'x', query: 'q=a' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  for (let i = 1; i < MAX_VIEWS; i++) await ada.post('/cms/views', { list: '', name: 'n' + i, query: 'q=a' });
  assert.equal((await ada.post('/cms/views', { list: '', name: 'one more', query: 'q=a' })).status, 409); assert.equal((await ada.post('/cms/views', { list: '', name: 'n1', query: 'q=b' })).status, 303); assert.equal(await count(), MAX_VIEWS);
  await ada.post('/cms/views', { list: 'articles', remove: id }); assert.equal(await count(), MAX_VIEWS - 1);
  await colin.post('/cms/views', { list: '', name: 'mine', query: 'q=a' }); const who = (await site.db.prepare("SELECT person_id AS id FROM views WHERE name = 'mine'").first()).id;
  await site.people.remove({ actor: who, person: who }); assert.equal(await count(), MAX_VIEWS - 1);
});
