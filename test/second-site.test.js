// The CMS on a site that isn't the demo: its own names for articles, people, tags, dates, and roles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newBrowser } from './browser.js';
import { CMS, CONFIG, FILES, startSecond } from './second-site.js';
import { createSite } from '../src/content/site-file.js';
import { readEntry } from '../src/content/entries.js';
import { standing } from '../src/site/build.js';
import { copyOf, newEntry } from '../src/editor/entry.js';

const site = await startSecond(), as = async who => { const b = newBrowser(site); await b.signIn(`${who}@example.org`); return b; };
const bea = await as('bea'), dov = await as('dov'), ines = await as('ines'), fay = await as('fay');
const words = r => r.text.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' '), api = async (b, p) => JSON.parse((await b.get(p)).text);

test('every page of the CMS opens, and none shows a slip', async () => {
  for (const b of [bea, ines]) {
    const seen = new Set(), todo = ['/cms/', '/you/', '/cms/calendar', '/cms/to-fix'];
    while (todo.length) {
      const p = todo.pop(); if (seen.has(p) || seen.size > 200) continue; seen.add(p);
      const r = await b.get(p); assert.ok(r.status === 200 || (r.status === 303 && p === '/account'), `${p}: ${r.status}`); assert.doesNotMatch(words(r), /undefined|\[object|\bNaN\b/, p);
      for (const [, h] of r.text.matchAll(/href="(\/[^"#]*)/g)) if (/^\/(cms|you|account)\b/.test(h) && !/sign-out|\.(css|js)|month=|\?/.test(h)) todo.push(h.replaceAll('&amp;', '&'));
    }
    assert.ok(seen.size > 25, String(seen.size));
  }
  for (const p of ['/cms/', '/cms/api/site', '/cms/content/essays']) assert.equal((await fay.get(p)).status, 403, p);
});

test('the site\'s own words for its articles, tags, and dates', async () => {
  const front = words(await bea.get('/cms/')); assert.match(front, /3 published/); assert.match(front, /1 scheduled/); assert.match(front, /Coming up Next year/); assert.match(front, /Latest on the site For friends/);
  const list = words(await bea.get('/cms/content/essays')); assert.match(list, /Topic Any Houses Time/); assert.match(list, /Author Any Ines Bell Omar Finch/); assert.match(list, /Scheduled for 20 Jan/); assert.match(list, /Add a topic/);
  assert.match(words(await bea.get('/cms/content/essays?tag=houses')), /1 of 4/);
  const topics = (await bea.get('/cms/content/topics')).text; assert.match(topics, /<th scope="col">Essays<\/th>/); assert.match(topics, /href="\/cms\/content\/essays\?tag=time">2</);
  assert.match(words(await bea.get('/cms/calendar?month=2027-01')), /Next year/);
  const roles = (await bea.get('/cms/roles')).text; assert.match(roles, /href="\/cms\/new\/roles"/); assert.match(roles, /href="\/cms\/edit\/roles\/board"/); assert.doesNotMatch((await bea.get('/cms/')).text, /content\/roles/);
});

test('a writer starts an essay, an editor publishes it, and it gets today\'s date in the site\'s own field', async () => {
  const me = (await api(ines, '/cms/api/site')).me, essays = site.content.collections({ ...me }).find(c => c.name === 'essays'); assert.match(newEntry(essays, me, { on: '2027-02-01' }), /date: 2027-02-01/);
  const made = JSON.parse((await ines.put('/cms/api/entry/essays/on-lamps', { text: '---\ntitle: On lamps\nauthors: [ines]\ntopics: [houses]\n---\n\nA lamp.\n', sha: null })).text); assert.ok(made.sha);
  assert.equal((await ines.post('/cms/api/entry/essays/on-lamps/act', null, { json: { action: 'publish', sha: made.sha } })).status, 409); assert.equal(site.hub.file('src/essays/on-lamps.md') ?? null, null);
  assert.equal((await dov.post('/cms/api/entry/essays/on-lamps/act', null, { json: { action: 'publish', sha: made.sha } })).status, 200);
  assert.match(site.hub.file('src/essays/on-lamps.md'), /^date: 2026-12-23$/m); assert.doesNotMatch(site.hub.file('src/essays/on-lamps.md'), /published:/);
  assert.doesNotMatch(copyOf(essays, FILES['src/essays/on-doors.md'], me), /^date:/m);
});

test('tagging several uses the site\'s own field', async () => {
  const { sha } = await api(dov, '/cms/api/entry/essays/on-waiting');
  assert.match((await dov.post('/cms/content/essays', new URLSearchParams([['action', 'tag'], ['tag', 'houses'], ['pick', `${sha} on-waiting`]]))).text, /added:<\/strong> On waiting/);
  assert.match(site.hub.file('src/essays/on-waiting.md'), /^topics: \[time, houses\]$/m); assert.doesNotMatch(site.hub.file('src/essays/on-waiting.md'), /^tags:/m);
});

test('a date in the site\'s own field holds an entry back, however it\'s written', () => {
  const essays = createSite(CMS, CONFIG).collection('essays'), now = Date.UTC(2026, 11, 23, 12), at = front => standing(readEntry(essays, `---\ntitle: A\n${front}\n---\nText`), now);
  assert.equal(at('date: 2026-12-01'), 'published'); assert.equal(at('date: 2027-01-20'), 'scheduled');
  for (const odd of ['date: next spring', 'Date: 2027-01-20', 'date: [2027-01-20]\ndate: 2026-01-01', 'draft: yes', 'Draft: true']) assert.equal(at(odd), 'off', odd);
});

test('a name that isn\'t there is a mistake, not a guess', () => {
  assert.throws(() => createSite({ ...CMS, articles: 'essay' }, CONFIG), /"articles" names "essay"/); assert.throws(() => createSite({ ...CMS, tags: 'x' }, CONFIG), /"tags" names "x"/); assert.throws(() => createSite({ ...CMS, dates: 'day' }, CONFIG), /"dates" names "day"/);
});

test('the check points out a date the CMS isn\'t using', () => {
  const { dates, ...rest } = CMS; assert.equal(dates, 'date');
  assert.deepEqual(createSite(CMS, CONFIG).advice, []); assert.match(createSite(rest, CONFIG).advice.join(), /Essays.*"date".*dates: \{ essays: date \}.*essays: false/);
});
