import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { cleanPicture, kindOf, MAX_PICTURE, pictureName, picturesIn, sizeIn } from '../src/content/pictures.js';
import { FIGURE, readFigure } from '../src/content/figure.js';
import { findLeaks } from '../src/content/leaks.js';
import { buildSite } from '../src/site/build.js';
import { options } from '../demo/site/cms/host.js';
import { startDemo } from '../demo/start.js';
import { listFiles, readSite } from '../tools/read-site.js';
import { newBrowser, ORIGIN } from './browser.js';

const DIR = 'demo/static/uploads/', stored = fs.readdirSync(DIR), named = s => stored.find(f => f.startsWith(s)), read = s => new Uint8Array(fs.readFileSync(DIR + named(s)));
const bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map(p => Buffer.from(p)))), has = (b, text) => Buffer.from(b).includes(text);
const segment = (marker, body) => bytes([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255], body);
const exif = way => bytes('Exif\0\0', 'MM', [0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, way, 0, 0, 0, 0, 0, 0], 'GPS 51.5074 N, Phone Model X');
const jpg = read('old-slip-steps'), png = read('a-day-of-tide'), withExif = way => bytes(jpg.subarray(0, 2), segment(0xe1, exif(way)), segment(0xfe, Buffer.from('shot at home')), jpg.subarray(2), 'hidden after the end');
const chunk = (kind, body) => { const n = Buffer.alloc(4); n.writeUInt32BE(body.length); return bytes(n, kind, body, [0, 0, 0, 0]); };
const riff = (...chunks) => { const all = chunks.map(([k, b]) => { const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return bytes(k, n, b, b.length % 2 ? [0] : []); }), size = Buffer.alloc(4); size.writeUInt32LE(4 + all.reduce((n, c) => n + c.length, 0)); return bytes('RIFF', size, 'WEBP', ...all); };

test('a stored picture has nothing in it about where, when, or how it was made', () => {
  const j = cleanPicture(withExif(1));
  assert.deepEqual([j.ext, j.width, j.height], ['jpg', 1600, 1000]);
  for (const s of ['GPS', 'Phone', 'shot at home', 'hidden after']) assert.ok(!has(j.bytes, s), s);
  assert.deepEqual(j.bytes, cleanPicture(jpg).bytes, 'and the picture itself is unchanged');
  const p = cleanPicture(bytes(png.subarray(0, 33), chunk('tEXt', Buffer.from('Author\0Someone')), chunk('eXIf', Buffer.from('GPS')), png.subarray(33)));
  assert.deepEqual(p.bytes, cleanPicture(png).bytes);
  const x = [0x0c, 0, 0, 0, 99, 0, 0, 49, 0, 0], w = cleanPicture(riff(['VP8X', Buffer.from(x)], ['VP8 ', Buffer.alloc(11)], ['EXIF', Buffer.from('GPS 51')], ['XMP ', Buffer.from('Someone')]));
  assert.deepEqual([w.ext, w.width, w.height, w.bytes[20]], ['webp', 100, 50, 0]);
  assert.ok(!has(w.bytes, 'GPS') && !has(w.bytes, 'Someone')); assert.equal(new DataView(w.bytes.buffer).getUint32(4, true), w.bytes.length - 8);
});

test('files that aren\'t pictures, are damaged, too big, or lie on their side are refused in words', () => {
  const no = (b, re) => assert.throws(() => cleanPicture(b), e => e.name === 'BadPicture' && re.test(e.message));
  no(bytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), /JPEG, PNG, or WebP/); no(bytes('GIF89a'), /JPEG/); no(new Uint8Array(0), /JPEG/);
  no(jpg.subarray(0, 5000), /damaged/); no(png.subarray(0, 5000), /damaged/); no(bytes([0xff, 0xd8, 0xff]), /damaged/); no(new Uint8Array(MAX_PICTURE + 1), /5 MB/); no(withExif(6), /on its side/);
  for (let i = 0; i < 400; i++) { const b = (i % 2 ? jpg : png).slice(0, 3000); b[(i * 7919) % 3000] ^= 255; try { cleanPicture(b); } catch (e) { assert.equal(e.name, 'BadPicture', String(e)); } }
});

test('names come from the contents, and the demo\'s own pictures follow them', async () => {
  for (const f of stored) { const p = cleanPicture(new Uint8Array(fs.readFileSync(DIR + f))); assert.equal(await pictureName(f.replace(/-\d+x\d+-[0-9a-f]{16}/, ''), p), f); assert.deepEqual(sizeIn(f), f.startsWith('an-empty-beach') ? { width: 960, height: 600 } : { width: 1600, height: 1000 }); }
  assert.match(await pictureName('/uploads/../Étude <b>.JPG', cleanPicture(jpg)), /^etude-b-1600x1000-/);
  assert.deepEqual(picturesIn('{figure /uploads/a.jpg | alt:"x"} ![](/uploads/b/c.png) see /uploads/a.jpg. https://x.org/uploads/d.jpg /uploads/../e.jpg', '/uploads'), ['/uploads/a.jpg', '/uploads/b/c.png']);
});

test('figures are read as draft.inator\'s own block reads them', () => {
  const window = { CMS: { registerEditorComponent() {} } }; vm.runInNewContext(fs.readFileSync('vendor/draft-inator/blocks/figure.js', 'utf8'), { window, CMS: window.CMS });
  for (const t of ['{figure /a.jpg}', '{figure "/a b.jpg" | alt:"Say \\"hi\\" | there" | align:right | wrap:yes | width:half}', '{figure /a.jpg | caption:"Size against $p$ {cite x-1 | note:"A, 2006"}" | licence:CC BY | label:fig:one}', '{figure /a.jpg | align:sideways | alt:one | alt:two | odd | wrap:no}', '{figure /a.jpg | caption:"\\frac{a}{b} costs $5 and $10" | source:"https://example.org/a|b"}']) {
    const inside = new RegExp(FIGURE.source, 'm').exec(t)[1], theirs = window.DRAFT_FIGURE.parse(inside), ours = readFigure(inside);
    for (const k of ['src', 'alt', 'caption', 'credit', 'licence', 'source', 'align', 'width', 'wrap', 'label']) assert.equal(ours[k], theirs[k], `${k} in ${t}`);
  }
});

const P = 'articles/fine', TEXT = '---\ntitle: A fine new thing\nauthors: [AUTHOR]\nimage: /uploads/me.jpg\n---\n\n{figure /uploads/me.jpg | alt:"Steps"}\n';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) { const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text, sha = null, pictures) => json(await b.put('/cms/api/entry/' + p, { text, sha, pictures }));
    b.act = async (p, action) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha } })); }
  return { site, hub: site.hub, as, out: newBrowser(site) };
}
const data = b => Buffer.from(b).toString('base64');

test('an upload travels with its draft: private until published, then on the site', async () => {
  const { hub, out, as: { colin, cleo, mia } } = await start('colin', 'cleo', 'mia');
  const r = await colin.save(P, TEXT.replace('AUTHOR', 'colin'), null, [{ path: '/uploads/me.jpg', data: data(bytes(withExif(1), 'x')) }, { path: '/uploads/unused.jpg', data: data(png) }]);
  const to = r.renamed['/uploads/me.jpg'], file = 'static' + to, name = to.slice(9);
  assert.match(to, /^\/uploads\/me-1600x1000-[0-9a-f]{16}\.jpg$/); assert.equal(r.text.split(to).length, 3); assert.deepEqual(Object.keys(r.renamed).length, 1);
  const kept = hub.file(file, 'cms/articles/fine'); assert.equal(kindOf(kept), 'jpg'); assert.ok(!has(kept, 'GPS')); assert.equal(hub.file(file), undefined);
  assert.ok(hub.calls.every(c => !/unused|a-day-of-tide.*PUT/.test(c)));
  assert.equal((await out.get(to)).status, 404); assert.equal((await out.get(`/cms/media/${P}/${name}`)).status, 404); assert.equal((await mia.get(`/cms/media/${P}/${name}`)).status, 404);
  const seen = await cleo.get(`/cms/media/${P}/${name}`); assert.deepEqual([seen.status, seen.headers.get('content-type'), seen.headers.get('x-content-type-options')], [200, 'image/jpeg', 'nosniff']);
  await colin.act(P, 'submit'); assert.equal((await cleo.act(P, 'publish')).onSite, 'published');
  assert.equal((await out.get(to)).status, 200); assert.match((await out.get('/articles/fine/')).text, new RegExp(`<img src="${to}" alt="Steps" width="1600" height="1000"`));
});

test('a draft can add a picture, but never change or remove one', async () => {
  const { hub, as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', e = await cleo.open(p), old = 'static/uploads/' + named('old-slip');
  for (const change of [{ [old]: 'other' }, { [old]: undefined }, { 'static/other.js': 'x' }]) {
    const now = await cleo.open(p); await cleo.save(p, now.text + 'x\n', now.sha); hub.push(change, undefined, 'cms/articles/night-ferry');
    const r = await cleo.act(p, 'publish'); assert.equal(r.status, 409); assert.match(r.error, /also changes other files/); await cleo.act(p, 'discard');
  }
  assert.equal((await cleo.open(p)).text, e.text);
});

test('a restricted picture can\'t be seen, listed, or borrowed by people outside, and stays behind its gate', async () => {
  const { out, as: { colin, cleo, ada, mia } } = await start('colin', 'cleo', 'ada', 'mia'), secret = named('harbour-at-night');
  assert.equal((await out.get('/uploads/' + secret)).status, 404); assert.equal((await mia.get('/uploads/' + secret)).status, 404);
  assert.equal((await mia.get('/cms/media/articles/small-lights/' + named('two-lights'))).status, 404, 'working copies are for people who write');
  assert.equal((await out.get('/members/uploads/' + secret)).status, 303); assert.equal((await mia.get('/members/uploads/' + secret)).status, 200);
  // Studio's only: Cleo, an editor, isn't in it.
  const p = 'articles/studio-notes-on-blue', e = await ada.open(p), r = await ada.save(p, e.text + '\n{figure /uploads/blue.png}\n', e.sha, [{ path: '/uploads/blue.png', data: data(png.slice()) }]);
  const blue = r.renamed['/uploads/blue.png']; await ada.act(p, 'publish');
  assert.ok(!(await cleo.get('/cms/media')).text.includes('blue-1600')); assert.ok((await ada.get('/cms/media')).text.includes('blue-1600'));
  for (const at of ['articles/studio-notes-on-blue', '-/-', 'articles/night-ferry']) assert.equal((await cleo.get(`/cms/media/${at}/${blue.slice(9)}`)).status, 404, at);
  const mine = await colin.save(P, TEXT.replace('AUTHOR', 'colin').replaceAll('/uploads/me.jpg', blue)); assert.equal(mine.status, 400); assert.match(mine.error, /isn't in the library/);
  assert.equal((await colin.save(P, TEXT.replace('AUTHOR', 'colin').replaceAll('me.jpg', named('old-slip')))).status, 200, 'one that\'s open can be used again');
});

test('bad uploads are refused, and nothing is saved', async () => {
  const { hub, as: { colin } } = await start('colin'), text = TEXT.replace('AUTHOR', 'colin'), send = pictures => colin.save(P, text, null, pictures);
  assert.match((await send([{ path: '/uploads/me.jpg', data: data('<svg/>') }])).error, /me\.jpg: Pictures have to be/); assert.match((await send([{ path: '/uploads/me.jpg', data: '!!' }])).error, /arrive whole/);
  assert.match((await send()).error, /isn't in the library/); assert.equal((await send('x')).status, 400); assert.equal((await send([null])).status, 400);
  assert.ok(!hub.branches.has('cms/articles/fine'));
});

test('the build copies the pictures it uses, and the leak check knows restricted ones', () => {
  const s = readSite('demo'), all = listFiles('demo/static/uploads').map(f => 'static/uploads/' + f), site = buildSite({ ...s, render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org', pictures: all }), secret = '/uploads/' + named('harbour-at-night');
  assert.deepEqual(site.problems, []); assert.deepEqual([...site.copies.keys()].sort(), ['/members' + secret, ...stored.filter(f => !secret.endsWith(f) && f !== named('an-empty-beach')).map(f => '/uploads/' + f)].sort(), 'and not the one nothing uses');
  assert.match(site.files.get('/articles/reading-the-tide/index.html'), /<em>the third step shows<\/em>/);
  const check = (files, others) => findLeaks({ ...s, media: s.site.media, files, others });
  assert.deepEqual(check([...site.files].map(([path, text]) => ({ path, text })), [...site.copies.keys()]), []);
  assert.match(check([], [secret])[0], /but it's public/); assert.match(check([{ path: '/x.html', text: `<img src="${secret}">` }], [])[0], /points to a picture/);
  assert.match(buildSite({ ...s, render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org', pictures: [] }).problems[0], /isn't there/);
});

test('a figure can\'t break out of the page', () => {
  const s = readSite('demo'), of = s.site.collection('articles'), entry = s.entries.find(e => e.slug === 'small-lights');
  const odd = { ...entry, collection: of, slug: 'odd', entry: { ...entry.entry, body: '{figure javascript:alert(1) | alt:x}\n\n{figure /uploads/a.jpg | alt:"\\"><script>x</script>" | caption:"<script>y</script>" | source:"javascript:z"}\n\n{figure //evil.example/a.jpg}' } };
  const t = buildSite({ ...s, entries: [...s.entries, odd], render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' }).files.get('/articles/odd/index.html').split('<div class="prose">')[1];
  assert.ok(!/<script>|(src|href)="(javascript|\/\/)/.test(t.split('</article>')[0]), t);
});
