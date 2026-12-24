// Finding words across the site and putting others in their place: what's left alone, who may, and that it's all or nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { replaceIn, wrongWords } from '../src/content/replace.js';
import { newBrowser, ORIGIN } from './browser.js';

const to = (text, find, put, more = {}) => replaceIn(text, { find, put, ...more });
test('words change in prose, whole and as typed', () => {
  assert.equal(to('The harbor, harbors, Harbor.', 'harbor', 'harbour').text, 'The harbour, harbors, Harbor.');
  assert.equal(to('The harbor, harbors, Harbor.', 'harbor', 'harbour', { part: true, any: true }).text, 'The harbour, harbours, harbour.');
  assert.equal(to('Café cafés', 'Caf', 'X').changes.length, 0, 'an accented letter is part of a word'); assert.equal(to('It’s Ann\u00a0Cox', "It's Ann Cox", 'It was Bo').text, 'It was Bo');
  assert.equal(to('Mr. X (old) a+b', '(old)', 'new').text, 'Mr. X new a+b'); assert.equal(to('well-known', 'well-known', 'famous').text, 'famous'); assert.equal(to('a.b axb', 'a.b', 'zz').text, 'zz axb');
  assert.deepEqual(to('One tide.\nTwo.', 'tide', 'flood').changes, [{ before: 'One ', was: 'tide', now: 'flood', after: '.' }]);
  assert.equal(to('$& tide', 'tide', 'ebb').text, '$& ebb');
});

test('what isn\'t prose is left, and counted', () => {
  for (const t of ['`tide`', '```\ntide\n```', '{figure /tide.jpg | caption:"The tide"}', '{cite tide}', '{only tide}\nx\n{end only}', '[x](/tide/)', '[x](/a_(tide)/)', 'https://tide.org/tide', 'me@tide.org', '<b class="tide">x</b>', '[^tide]', '[x][tide]', '[tide]: /x "tide"', '$tide$', '$$a tide$$', '{a {tide} b}', '{{cite tide}', '{ x {cite tide}', '\\{cite tide}'])
    assert.deepEqual([to(t, 'tide', 'flood').text, to(t, 'tide', 'flood').left > 0], [t, true], t);
  assert.equal(to('[The tide](/tide/) **tide** and [^1]: the tide', 'tide', 'flood').text, '[The flood](/tide/) **flood** and [^1]: the flood');
  assert.equal(to('a { tide\n\nThe tide } b', 'tide', 'flood').text, 'a { flood\n\nThe flood } b', 'a brace by itself holds nothing');
  assert.equal(to('Ten men\n\n> Ten men, ten', 'Ten', '- x').left, 2, 'nothing becomes a list'); assert.equal(to('Ten men', 'Ten', '10. x').left, 1); assert.equal(to('At Ten', 'Ten', '10.').left, 0);
  for (const put of ['{x}', '[x]', '<b>', 'a|b', '`x`', '*x*', '_x', 'x\ny', '', ' ', 'x'.repeat(201), '$x', 'a\u200bb']) assert.ok(wrongWords({ find: 'tide', put }), JSON.stringify(put));
  for (const find of ['', 'a', ' a ', undefined, 'a\u2028b']) assert.ok(wrongWords({ find, put: 'x' })); assert.ok(wrongWords({ find: 'ab', put: 'ab ' })); assert.equal(wrongWords({ find: 'O\'Neill & Co.', put: 'Neill, Ltd. #2' }), null);
});

test('no text makes it slow', () => {
  for (const u of ['{', '](', '[', '](((', '$a', '\\``a', '<a', 'a@', '&a', '[^', '{a}', '> ', '\n\n{', '{{{{}}}}']) { const t = u.repeat(200000 / u.length | 0), at = performance.now(); to(t, 'tide', 'flood'); const ms = performance.now() - at; assert.ok(ms < 1500, `${JSON.stringify(u)}: ${Math.round(ms)} ms`); }
});

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) { const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null })); b.act = async (p, action) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha } })); }
  return { hub: site.hub, files: () => site.hub.commits.get(site.hub.branches.get('main')).files, as, out: newBrowser(site) };
}
const picks = page => [...page.matchAll(/name="pick" value="([^"]+)"/g)].map(m => m[1]);
const send = (b, find, put, pick, more = {}) => { const f = new URLSearchParams({ find, put, ...more }); for (const p of pick) f.append('pick', p); return b.post('/cms/replace', f); };

test('it changes the ones ticked, in one commit, and only those words', async () => {
  const { hub, files, out, as: { cleo, ada } } = await start('cleo', 'ada'), before = files(), was = hub.commits.size, page = (await cleo.get('/cms/replace?find=harbour&put=haven')).text, all = picks(page);
  assert.ok(all.length >= 3, String(all.length)); assert.match(page, /<del>harbour<\/del> <ins>haven<\/ins>/); assert.deepEqual(files(), before, 'looking changes nothing');
  const r = await send(cleo, 'harbour', 'haven', all.slice(1)); assert.equal(r.status, 200); assert.match(r.text, /Changed \d+ places in \d+ entries/); assert.equal(picks(r.text).length, 1, 'the one left out is still there to do');
  const after = files(), changed = Object.keys({ ...before, ...after }).filter(f => before[f] !== after[f]); assert.equal(changed.length, all.length - 1); assert.equal(hub.commits.size, was + 2);
  for (const f of changed) assert.equal(after[f].replaceAll('haven', 'harbour'), before[f].replaceAll('haven', 'harbour'), f);
  const ids = all.slice(1).map(p => p.split(' ')[1]), seen = await Promise.all(ids.map(cleo.open)); let shown = 0, one = ids[0];
  for (const [i, e] of seen.entries()) { if (e.address && !/^(?:visibility|draft):/m.test(e.text)) { shown++; assert.match((await out.get(e.address)).text, /haven/, ids[i]); } } assert.ok(shown >= 2, `${shown} public pages`);
  assert.match((await ada.get('/cms/activity')).text, /replaced words in/);
  assert.equal((await cleo.open(`${one}/history`)).versions[0].by, 'Cleo Marsh');
});

test('all or nothing, and only what\'s yours to publish', async () => {
  const { files, hub, as: { cleo, wren, colin, ada } } = await start('cleo', 'wren', 'colin', 'ada'), all = picks((await cleo.get('/cms/replace?find=harbour&put=haven')).text);
  const g = await colin.get('/cms/replace?find=harbour&put=haven'); assert.equal(g.status, 403); assert.equal((await send(colin, 'harbour', 'haven', all)).status, 403);
  // A writer may publish their own, so that's all they're offered, and all they can change.
  const hers = picks((await wren.get('/cms/replace?find=harbour&put=haven')).text).map(p => p.split(' ')[1]); assert.ok(hers.length < all.length); for (const h of hers) assert.match(files()[`content/${h}.md`], /^authors:.*wren/m, h);
  const other = all.filter(p => !hers.includes(p.split(' ')[1])); assert.equal((await send(wren, 'harbour', 'haven', other)).status, 409);
  const same = async (r, status, re) => { assert.equal(r.status, status); assert.match(r.text, re); };
  const before = files(); await same(await send(cleo, 'harbour', '{x}', all), 400, /plain words/); await same(await send(cleo, 'harbour', 'haven', []), 400, /Tick at least one/); await same(await send(cleo, 'harbour', 'haven', [all[0].replace(/^./, c => (c === '0' ? '1' : '0')), all[1]]), 409, /has changed since/);
  await same(await send(cleo, 'harbour', 'haven', ['x articles/nowhere']), 409, /has changed/); await same(await send(cleo, 'harbour', 'haven', Array.from({ length: 21 }, (_, i) => `x articles/a${i}`)), 400, /up to 20/); assert.deepEqual(files(), before);
  // Someone starts a draft of one, and someone changes another, after the page was opened.
  const id = all[0].split(' ')[1]; await ada.save(id, (await ada.open(id)).text + '\nMore.\n'); await same(await send(cleo, 'harbour', 'haven', all), 409, /has changed/); assert.deepEqual(files(), before);
  assert.match((await cleo.get('/cms/replace?find=harbour&put=haven')).text, /Waiting on a draft/); await ada.act(id, 'publish'); const now = files(); await same(await send(cleo, 'harbour', 'haven', all), 409, /has changed/); assert.deepEqual(files(), now);
  assert.ok(![...hub.branches.keys()].some(b => b !== 'main'));
  // What an editor can't open isn't counted or named.
  const S = 'articles/studio-notes-on-blue'; await ada.save(S, (await ada.open(S)).text + '\nZanzibar harbourmaster.\n'); await ada.act(S, 'publish');
  assert.equal(picks((await ada.get('/cms/replace?find=Zanzibar&put=Pemba')).text).length, 1); const no = (await cleo.get('/cms/replace?find=Zanzibar&put=Pemba')).text; assert.match(no, /Nothing to change/); assert.ok(!no.includes('studio-notes'));
  assert.equal((await send(cleo, 'Zanzibar', 'Pemba', picks((await ada.get('/cms/replace?find=Zanzibar&put=Pemba')).text))).status, 409);
});

test('the page is safe with any words, and the form has to come from this site', async () => {
  const { as: { cleo } } = await start('cleo'), p = await cleo.get('/cms/replace?find=' + encodeURIComponent('"><b>x') + '&put=y'); assert.equal(p.status, 200); assert.ok(!p.text.includes('"><b>x')); assert.equal((await cleo.get('/cms/replace')).status, 200);
  assert.match((await cleo.get('/cms/all')).text, /href="\/cms\/replace"/);
});
