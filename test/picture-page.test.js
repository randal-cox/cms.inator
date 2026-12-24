// One picture's own page: where it's used, and changing what's said of it everywhere at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';
import { codeRanges } from '../vendor/draft-inator/editor/code.js';
import { figuresIn, sayOf } from '../src/content/figure.js';

test('every figure of it says the new words, and nothing else changes', () => {
  const t = 'Hi.\n\n{figure /u/a.jpg | alt:"Old | one" | width:half | caption:"Stays"}\n\n{figure /u/b.jpg | alt:"B"}\n\n{figure /u/a.jpg}\n\n```\n{figure /u/a.jpg}\n```\n';
  const r = sayOf(t, '/u/a.jpg', { alt: 'A "slip" | low', credit: '' }, codeRanges(t)), [a, b, c, d] = figuresIn(r.text);
  assert.deepEqual(a, { src: '/u/a.jpg', alt: 'A "slip" | low', width: 'half', caption: 'Stays' }); assert.deepEqual(b, { src: '/u/b.jpg', alt: 'B' }); assert.equal(c.alt, 'A "slip" | low'); assert.deepEqual(d, { src: '/u/a.jpg' }, 'code is left');
  assert.deepEqual([r.shown, r.left, r.changes.length], [2, 0, 2]); assert.equal(sayOf(r.text, '/u/a.jpg', { alt: 'A "slip" | low' }).changes.length, 1, 'only the one in code is left to do');
  for (const alt of ['two\nlines', '} | align:full {figure /x.jpg', '$& $1', '{', '\\', '"']) { const o = sayOf('{figure /u/a.jpg | alt:"x"}', '/u/a.jpg', { alt }), all = figuresIn(o.text); assert.equal(all.length, 1); assert.equal(all[0].alt, o.left ? 'x' : alt, alt); assert.deepEqual(Object.keys(all[0]), ['src', 'alt']); }
});

const NAME = page => /href="\/cms\/picture\/([^"]*a-day-of-tide[^"]*)"/.exec(page)[1], picks = page => [...page.matchAll(/name="pick" value="([^"]+)"/g)].map(m => m[1]);
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}; for (const n of names) { as[n] = newBrowser(site); await as[n].signIn(`${n}@example.org`); }
  return { as, hub: site.hub, files: () => site.hub.commits.get(site.hub.branches.get('main')).files, out: newBrowser(site) };
}
const send = (b, to, words, pick) => { const f = new URLSearchParams(words); for (const p of pick) f.append('pick', p); return b.post(to, f); };

test('an editor changes it in one commit, and a stale page changes nothing', async () => {
  const { as: { cleo, ada }, hub, files } = await start('cleo', 'ada'), to = '/cms/picture/' + NAME((await cleo.get('/cms/media')).text), page = (await cleo.get(to)).text, all = picks(page), before = files();
  assert.ok(all.length); assert.match(page, /Where to change it/);
  const r = await send(cleo, to, { credit: 'Bo "B" Lee', alt: '' }, all), after = files(); assert.equal(r.status, 200, r.text.slice(-900)); assert.match(r.text, /Changed in one entry/);
  const changed = Object.keys(after).filter(f => before[f] !== after[f]); assert.equal(changed.length, all.length);
  const was = figuresIn(before[changed[0]]).find(f => f.src.includes('a-day-of-tide')), now = figuresIn(after[changed[0]]).find(f => f.src.includes('a-day-of-tide')); assert.deepEqual(now, { ...was, credit: 'Bo "B" Lee' }, 'an empty one isn\'t touched');
  const commits = hub.commits.size; assert.equal((await send(cleo, to, { credit: 'Late' }, all)).status, 409); assert.equal((await send(cleo, to, { credit: 'Bo "B" Lee' }, picks(r.text))).status, 400); assert.equal((await send(cleo, to, { credit: '  ' }, picks(r.text))).status, 400); assert.equal((await send(cleo, to, { credit: 'x' }, [])).status, 400);
  assert.equal(hub.commits.size, commits); assert.deepEqual(files(), after); assert.match((await ada.get('/cms/activity')).text, /changed what(?:'|&#39;)s said of a picture in/);
});

test('only people who may publish can, and no one learns of a picture that\'s closed to them', async () => {
  const { as, files, out } = await start('ada', 'cleo', 'wren', 'colin', 'mia'), to = '/cms/picture/' + NAME((await as.ada.get('/cms/media')).text), all = picks((await as.ada.get(to)).text), before = files();
  for (const n of ['wren', 'colin']) { const page = await as[n].get(to); assert.equal(page.status, 200, n); assert.doesNotMatch(page.text, /name="pick"/, n); assert.equal((await send(as[n], to, { credit: 'Mine' }, all)).status, n === 'wren' ? 409 : 403, n); }
  assert.equal((await as.mia.get(to)).status, 403); assert.notEqual((await out.get(to)).status, 200); assert.deepEqual(files(), before);
  for (const p of ['/cms/picture/nothing.jpg', '/cms/picture/%3Cb%3E']) assert.equal((await as.ada.get(p)).status, 404, p); assert.equal((await as.ada.get('/cms/picture/..%2f..%2fcms.yml')).status, 400);
  // A picture only in an article closed to an editor doesn't exist for them, by its page or its form.
  const beach = '/cms/picture/' + /href="\/cms\/picture\/([^"]*empty-beach[^"]*)"/.exec((await as.ada.get('/cms/media')).text)[1], blue = '/cms/api/entry/articles/studio-notes-on-blue', e = JSON.parse((await as.ada.get(blue)).text); assert.equal((await as.cleo.get(beach)).status, 200);
  assert.equal((await as.ada.put(blue, { text: `${e.text}\n{figure /uploads/${beach.split('/').at(-1)} | alt:"SECRET"}\n`, sha: e.sha })).status, 200, 'the picture is where the test thinks');
  assert.match((await as.ada.get(beach)).text, /SECRET/); assert.equal((await as.cleo.get(beach)).status, 404); assert.equal((await send(as.cleo, beach, { credit: 'x' }, ['a articles/studio-notes-on-blue'])).status, 404);
});

test('a draft under way is left alone, and an unused picture says so', async () => {
  const { as: { ada } } = await start('ada'), media = (await ada.get('/cms/media')).text, to = '/cms/picture/' + NAME(media), [pick] = picks((await ada.get(to)).text), at = '/cms/api/entry/' + pick.split(' ')[1], e = JSON.parse((await ada.get(at)).text);
  assert.equal((await ada.put(at, { text: e.text + '\nMore.\n', sha: e.sha })).status, 200);
  const page = (await ada.get(to)).text; assert.match(page, /Waiting on a draft/); assert.equal(picks(page).length, 0); assert.equal((await send(ada, to, { credit: 'x' }, [pick])).status, 409);
  assert.match((await ada.get('/cms/picture/' + /href="\/cms\/picture\/([^"]*empty-beach[^"]*)"/.exec(media)[1])).text, /Not used anywhere/);
});

test('words are filled in only where every place says them, so none go from one entry to another unseen', async () => {
  const { as: { ada }, hub, files, out } = await start('ada'), P = '/uploads/one.png', F = (o = '') => `{figure ${P}${o}}`, art = (t, body, more = '') => `---\ntitle: ${t}\nauthors: [ada]\ntags: [maps]\npublished: 2026-01-01\n${more}---\n\n${body}\n`, at = n => `content/articles/${n}.md`;
  hub.push({ 'static/uploads/one.png': 'x', [at('zz-pub')]: art('Pub', F()), [at('zz-priv')]: art('Priv', F(' | alt:"The secret boathouse" | credit:"Ann"') + '\n\nHi.\n\n' + F(' | alt:"Another" | caption:"Run `ls`" | credit:"Ann"'), 'visibility: [members]\n') });
  const page = (await ada.get('/cms/picture/one.png')).text; assert.match(page, /<textarea[^>]*><\/textarea>/); assert.match(page, /all say the same now/); assert.match(page, /The secret boathouse[\s\S]*Another/, 'and each place is shown');
  assert.equal((await send(ada, '/cms/picture/one.png', { alt: '', credit: '', source: '', licence: 'CC0' }, picks(page))).status, 200); assert.ok(files()[at('zz-pub')].includes(F(' | licence:"CC0"'))); assert.equal(files()[at('zz-priv')].match(/CC0/g).length, 2, 'code in a caption doesn\'t hide a figure');
  assert.doesNotMatch((await out.get('/articles/zz-pub/')).text, /boathouse/);
});

test('past twenty, the rest are on the next page', async () => {
  const { as: { ada }, hub } = await start('ada'); hub.push({ 'static/uploads/one.png': 'x', ...Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`content/articles/zz-${i}.md`, `---\ntitle: Z${i}\nauthors: [ada]\ntags: [maps]\npublished: 2026-01-01\n---\n\n{figure /uploads/one.png | alt:"a"}\n`])) });
  const one = (await ada.get('/cms/picture/one.png')).text, two = (await ada.get('/cms/picture/one.png?from=20')).text; assert.equal(picks(one).length, 20); assert.match(one, /1 to 20 of 23/); assert.match(one, /href="\/cms\/picture\/one\.png\?from=20"/); assert.equal(picks(two).length, 3); assert.equal(new Set([...picks(one), ...picks(two)]).size, 23);
  for (const x of ['-5', 'x', '999']) assert.equal(picks((await ada.get('/cms/picture/one.png?from=' + x)).text).length, 20, x);
});
