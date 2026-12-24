// What's said about a picture, offered again where it's used again, and only to people who may read where it's from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';
import { figuresIn, lacking, withWords } from '../src/content/figure.js';

const WORDS = { alt: 'A "slip", at low \\ water', credit: 'Ann {cite x-1 | note:"A | B"} Lee', licence: 'CC BY 4.0', source: 'https://example.org/a?b=1|2' };

test('only what a figure doesn\'t say is added, and it reads back the same', () => {
  const t = 'Hi.\n\n{figure /u/a.jpg | alt:"Mine" | width:half}\n\n{figure /u/b.jpg}\n\n{figure /u/a.jpg | credit:""}\n'; assert.deepEqual(lacking(t, '/u/a.jpg', WORDS), ['alt', 'credit', 'licence', 'source']);
  const out = withWords(t, '/u/a.jpg', WORDS), [a, b, c] = figuresIn(out);
  assert.deepEqual(a, { src: '/u/a.jpg', ...WORDS, alt: 'Mine', width: 'half' }); assert.deepEqual(b, { src: '/u/b.jpg' }); assert.deepEqual(c, { src: '/u/a.jpg', ...WORDS, credit: '' });
  assert.equal(withWords(out, '/u/a.jpg', WORDS), out); assert.deepEqual(lacking(out, '/u/a.jpg', WORDS), []); assert.ok(out.startsWith('Hi.\n\n{figure /u/a.jpg | alt:"Mine" | width:half | credit:'));
});

test('words that would break the line, or say something else, are never added', () => {
  for (const alt of ['two\nlines', 'open { brace', 'close } brace', '} | align:full {figure /x.jpg', '$& $1', 'costs $5 and $6', '"', '\\', '|']) {
    const out = withWords('{figure /u/a.jpg}', '/u/a.jpg', { alt }), all = figuresIn(out); if (/^(?:open|close) /.test(alt)) assert.equal(all[0]?.alt, alt, 'a brace by itself is escaped'); assert.equal(all.length, 1, alt); assert.deepEqual(all[0], all[0].alt === undefined ? { src: '/u/a.jpg' } : { src: '/u/a.jpg', alt }, alt);
  }
});

test('they come from an entry the person may open, and a picture credited two ways is pointed out', async () => {
  const site = await startDemo({ origin: ORIGIN }), as = {}; for (const n of ['ada', 'cleo', 'colin']) { as[n] = newBrowser(site); await as[n].signIn(`${n}@example.org`); }
  const E = '/cms/api/entry/articles/', get = async (b, p) => JSON.parse((await b.get(p)).text), pictures = async b => (await get(b, '/cms/api/site')).media.pictures;
  const said = (await pictures(as.ada)).find(p => p.path.includes('a-day-of-tide')).said; assert.equal(said.words.licence, 'CC BY 4.0'); assert.ok(said.from && !('caption' in said.words));
  const path = (await pictures(as.ada)).find(p => p.path.includes('two-lights')).path, blue = await get(as.ada, E + 'studio-notes-on-blue');
  assert.equal((await as.ada.put(E + 'studio-notes-on-blue', { text: `${blue.text}\n{figure ${path} | alt:"SECRETWORDS" | credit:"Someone Else" | licence:"None" | source:"Hidden"}\n`, sha: blue.sha })).status, 200);
  assert.match(JSON.stringify(await pictures(as.ada)), /SECRETWORDS/);
  for (const n of ['cleo', 'colin']) { assert.equal((await as[n].get(E + 'studio-notes-on-blue')).status, 404, n); assert.ok(!JSON.stringify(await pictures(as[n])).includes('SECRETWORDS'), n); assert.ok(!(await as[n].get('/cms/media?show=differ')).text.includes('Someone Else'), n); }
  const page = (await as.ada.get('/cms/media?show=differ')).text; assert.match(page, /Someone Else, None, Hidden/); assert.match(page, /1 of \d+/);
});
