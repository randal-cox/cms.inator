// Where words came from: what's pasted in is noted with the version it was saved in, and never its words again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markArrivals, placeArrivals, watchArrivals } from '../src/content/arrivals.js';
import { creditText } from '../src/content/credit.js';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

const LONG = 'The harbour froze over in the winter of that year.', TWO = 'Nobody had seen that before. The boats stayed in until March came.';
const P = 'articles/small-lights', API = '/cms/api/entry/';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) { const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); b.json = async (p, body) => { const r = await (body ? b.put(API + p, body) : b.get(API + p)); return { status: r.status, ...JSON.parse(r.text) }; }; }
  return { site, as };
}

test('what arrived is followed while someone writes', () => {
  const w = watchArrivals(), add = (text, all, kind = 'paste') => { w.changed(all); w.add({ kind, text }); }; w.changed('Start of it all, typed by hand here.');
  add(`${LONG}\n\n${TWO}`, `Start of it all, typed by hand here.\n\n${LONG}\n\n${TWO}`);
  assert.deepEqual(w.arrived(`x ${LONG}\n\n${TWO}`), [{ kind: 'paste', text: LONG }, { kind: 'paste', text: TWO }]);
  assert.deepEqual(w.arrived(TWO.replace('until March', 'till March')), [{ kind: 'paste', text: 'Nobody had seen that before.' }], 'a sentence changed since is the writer\'s');
  assert.deepEqual(w.arrived('Nothing left.'), []); add('Just four words here', 'Just four words here'); add('A citation of some five words', 'A citation of some five words', 'insert'); assert.deepEqual(w.arrived('Just four words here. A citation of some five words'), []);
  w.changed(''); add('Start of it all, typed by hand here.', 'Start of it all, typed by hand here.'); assert.deepEqual(w.arrived('Start of it all, typed by hand here.'), [], 'cut and put back is a move');
});

test('only words that are there, and are new, are placed', () => {
  assert.deepEqual(placeArrivals([{ kind: 'paste', text: LONG }, { kind: 'paste', text: LONG }, { kind: 'drop', text: TWO }], `One.\n\n${LONG}`, 'One.'), [{ kind: 'paste', start: 6, end: 6 + LONG.length }]);
  for (const bad of [null, 'x', [null], [{ kind: 'constructor', text: LONG }], [{ kind: 'paste', text: 7 }], [{ kind: 'paste', text: '' }], [{ kind: 'paste', text: LONG }]]) assert.deepEqual(placeArrivals(bad, LONG, LONG), []);
});

test('a piece is marked as wholly or partly from elsewhere', () => {
  const bodies = ['Mine.', `Mine.\n\n${LONG}\n\nAnd as they say: ${LONG}`], at = bodies[1].indexOf(LONG);
  const [a, b, c] = markArrivals(creditText(bodies), bodies, [[], [{ kind: 'paste', start: at, end: at + LONG.length }]]).map(p => p[0].arrived);
  assert.equal(a, undefined); assert.deepEqual(b, { kind: 'paste', all: true }); assert.deepEqual(c, { kind: 'paste', all: false });
});

test('saved with the version, shown in its history through later edits and publishing, and kept without the words', async () => {
  const { site, as: { cleo } } = await start('cleo'), e = await cleo.json(P);
  const one = await cleo.json(P, { text: `${e.text.trimEnd()}\n\n${LONG}\n`, sha: e.sha, arrived: [{ kind: 'paste', text: LONG }, { kind: 'paste', text: 'These words are not in there at all.' }] }); assert.equal(one.status, 200);
  const two = await cleo.json(P, { text: `${e.text.trimEnd()}\n\n${LONG}\n\nTyped after.\n`, sha: one.sha, arrived: [{ kind: 'paste', text: LONG }] }); assert.equal(two.status, 200);
  const { results } = await site.db.prepare('SELECT * FROM arrivals').all(); assert.equal(results.length, 1); assert.equal(results[0].revision, one.sha); assert.ok(!JSON.stringify(results).includes('harbour'));
  const look = async () => (await cleo.json(P + '/credit')).paragraphs.flat().filter(r => r.arrived).map(r => [r.text, r.arrived]);
  assert.deepEqual(await look(), [[LONG, { kind: 'paste', all: true }]]);
  const r = await cleo.post(`${API}${P}/act`, null, { json: { action: 'publish', sha: two.sha } }); assert.equal(r.status, 200, r.text);
  assert.deepEqual(await look(), [[LONG, { kind: 'paste', all: true }]]);
});

test('a note that can\'t be kept, or makes no sense, never stops a save', async () => {
  const { site, as: { cleo } } = await start('cleo'); let e = await cleo.json(P);
  for (const arrived of ['x', { a: 1 }, null, [[]], Array(2000).fill({ kind: 'paste', text: LONG })]) { const r = await cleo.json(P, { text: `${e.text}\n${LONG}\n`, sha: e.sha, arrived }); assert.equal(r.status, 200, JSON.stringify(arrived).slice(0, 40)); e = { text: `${e.text}\n${LONG}\n`, sha: r.sha }; }
  await site.db.prepare('DROP TABLE arrivals').run(); const was = console.error; console.error = () => {};
  try { assert.equal((await cleo.json(P, { text: `${e.text}\n${TWO}\n`, sha: e.sha, arrived: [{ kind: 'paste', text: TWO }] })).status, 200); } finally { console.error = was; }
});
