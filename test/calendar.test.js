// The calendar: what's on which day, and that it shows each person only what they may open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { monthOf, plan } from '../src/server/calendar.js';
import { newBrowser, ORIGIN } from './browser.js';

const e = (slug, onSite, published, more = {}) => ({ collection: 'articles', slug, values: { title: slug, ...(published && { published }) }, onSite, trashed: false, ...more });
const drafted = date => ({ draft: { stage: 'draft' }, draftText: `---\ntitle: x\n${date ? `published: ${date}\n` : ''}---\nx\n` });

test('each entry is on its day; a draft\'s own date is only a plan', () => {
  const { days, undated } = plan([e('out', 'published', '2026-12-01'), e('soon', 'scheduled', '2027-01-01'), e('new', null, '2026-12-09'), e('undated', null), e('off', 'off', '2026-12-02'), e('bin', 'off', '2026-12-02', { trashed: true }),
    e('moved', 'published', '2026-12-01', drafted('2026-12-20')), e('same', 'published', '2026-12-01', drafted('2026-12-01')), e('back', 'off', '2026-12-02', drafted('2026-12-02')), e('odd', null, 'someday')]);
  assert.deepEqual(Object.fromEntries([...days].map(([d, l]) => [d, l.map(x => `${x.e.slug} ${x.how}`)])), { '2026-12-01': ['moved published', 'out published', 'same published'], '2027-01-01': ['soon scheduled'], '2026-12-09': ['new planned'], '2026-12-20': ['moved planned'], '2026-12-02': ['back planned'] });
  assert.deepEqual(undated.map(x => x.slug), ['odd', 'undated']);
});

test('only a real month is taken from the address', () => {
  const now = Date.UTC(2026, 11, 23); assert.equal(monthOf('2027-02', now), '2027-02');
  for (const bad of [null, '', '2027-13', '2027-00', '0000-01', '2027-1', '"><script>']) assert.equal(monthOf(bad, now), '2026-12', String(bad));
});

test('the calendar page shows each person what they may open', async () => {
  const site = await startDemo({ origin: ORIGIN }), [cleo, colin, mia, out] = ['cleo', 'colin', 'mia', null].map(() => newBrowser(site)); await cleo.signIn('cleo@example.org'); await colin.signIn('colin@example.org'); await mia.signIn('mia@example.org');
  const save = await cleo.put('/cms/api/entry/articles/secret-plan', { text: '---\ntitle: Secret plan\nauthors: [cleo]\nvisibility: curators\npublished: 2031-02-14\n---\nx\n', sha: null }); assert.equal(save.status, 200, save.text);
  const page = (await cleo.get('/cms/calendar?month=2031-02')).text; assert.match(page, /<h1>February 2031<\/h1>/); assert.match(page, /Secret plan/); assert.match(page, /month=2031-01"[\s\S]*month=2031-03"/); assert.equal(page.match(/<time /g).length, 28); assert.match(page, /\/cms\/new\/articles\?on=2031-02-14/);
  const his = await colin.get('/cms/calendar?month=2031-02'); assert.equal(his.status, 200); assert.ok(!his.text.includes('Secret plan'));
  assert.ok(!(await mia.get('/cms/calendar')).text.includes('class="month')); assert.notEqual((await out.get('/cms/calendar')).status, 200);
  for (const p of ['/cms/calendar?month=2026-12', '/cms/calendar?month=2027-01']) assert.match((await cleo.get(p)).text, /class="(published|scheduled)"/, p);
});
