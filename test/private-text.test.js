// Mistakes an outside review found in who can read and change content. Each was shown to happen before it was fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { options } from '../demo/site/cms/host.js';
import { readEntry, visibilityOf } from '../src/content/entries.js';
import { findLeaks, isText, unread } from '../src/content/leaks.js';
import { passagesOf } from '../src/content/passages.js';
import { standing } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { newBrowser, ORIGIN } from './browser.js';

const demo = readSite('demo'), articles = demo.site.collection('articles'), read = text => readEntry(articles, text);
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.api = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.api(p)).sha ?? null }));
    b.act = async (p, action, more = {}) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.api(p)).sha, ...more } }));
  }
  return { site, hub: site.hub, as, out: newBrowser(site) };
}
const mine = (body, fields = '') => `---\ntitle: Mine\nauthors: [colin]\n${fields}---\n${body}\n`;

test('a slip in who can read an entry never makes it public', () => {
  const v = 'visibility: members';
  for (const t of [`---\ntitle: Odd\n ${v}\n---\n`, `---\ntitle: Odd\ntags:\n  - maps\n  ${v}\n---\n`, `---\ntitle: Odd\ntags:\n  - ${v}\n---\n`, `title: Odd\n${v}\n---\n`, `---yaml\ntitle: Odd\n${v}\n---\n`, `----\ntitle: Odd\n${v}\n----\n`,
    `---\rtitle: Odd\r${v}\r---\r`, `—-\ntitle: Odd\n${v}\n—-\n`, `---\ntitle: Odd\n---\n${v}\n---\n`, `---\ntitle: Odd\n---\n\n${v}\n\n`, `\u200b---\ntitle: Odd\n${v}\n---\n`, `---\ntitle: Odd\n\u200b${v}\n---\n`, `---\ntitle: Odd\n visiblity: members\n---\n`])
    assert.deepEqual([visibilityOf(read(t + 'Text.')).kind, visibilityOf(read(t + 'Text.')).groups], ['groups', []], JSON.stringify(t));
  // And it doesn't take ordinary writing for one.
  for (const t of ['---\ntitle: Odd\n---\nVisibility: ten miles, and falling by the hour.\n', '---\ntitle: Odd\n---\nText.\n\nvisibility: members\n', '---\ntitle: Odd\ntags:\n  - visibility\n---\nText.\n', 'Text.\n', '— Text.\n'])
    assert.equal(visibilityOf(read(t)).kind, 'public', JSON.stringify(t));
});

test('a marker with a character in it that doesn\'t show is refused, and says so', async () => {
  for (const c of ['\u200b', '\u00ad', '\u2060', '\ufeff', '\ue000', '\u3164']) for (const m of [`{${c}only members}`, `{on${c}ly members}`, `{only members}${c}`]) assert.ok(passagesOf(read(`---\ntitle: O\n---\nHi\n\n${m}\nPrivate.\n{end only}\n`)).problem, JSON.stringify(m));
  assert.match(passagesOf(read('---\ntitle: O\n---\n{\nonly members}\nPrivate.\n')).problem, /more than one line/); assert.doesNotMatch(passagesOf(read('---\ntitle: O\n---\n{ only members }\n')).problem ?? '', /doesn't show/);
  const { as: { colin } } = await start('colin');
  const r = await colin.save('articles/odd', mine('{\u200bonly curators}\nPrivate.\n{\u200bend only}')); assert.equal(r.status, 400); assert.match(r.error, /doesn't show/);
});

test('an entry held back in any way of writing it stays off the site', () => {
  const at = f => standing(read(`---\ntitle: O\n${f}\n---\nx\n`), Date.UTC(2026, 11, 23));
  for (const f of ['draft: yes', 'draft: "true"', 'draft: 1', 'Draft: true', 'DRAFT: true', 'draft: on', 'draft: [x]', 'Published: 2030-01-01', 'Trashed: 2026-01-01']) assert.equal(at(f), 'off', f);
  for (const f of ['draft: false', 'draft: "false"', 'draft:', 'tags: [draft]']) assert.equal(at(f), 'published', f);
});

test('the leak check reads what a page says out of sight, and text with no spaces between words', () => {
  const words = 'The harbour board will vote in secret on Tuesday to close the old north pier.', café = 'Le café du port a été fermé après une réunion très secrète.';
  const zh = '港口委员会将于星期二秘密投票，决定关闭旧北码头。', ja = '港湾委員会は火曜日に秘密投票を行い、旧北埠頭の閉鎖を決定する。', th = 'คณะกรรมการท่าเรือจะลงคะแนนลับในวันอังคาร';
  const find = (body, path, text) => findLeaks({ groups: demo.groups, entries: [{ collection: articles, slug: 'plan', path: 'p', entry: read(`---\ntitle: Plan\nvisibility: members\n---\n${body}\n`) }], files: [{ path, text }] });
  for (const h of [`<p>${words}</p>`, `<meta name="description" content="${words}">`, `<img src="/a.png" alt='${words}'>`, `<div data-text = "${words}"></div>`, `<!-- <b>${words}</b> -->`]) assert.equal(find(words, '/index.html', h).length, 1, h);
  for (const t of [zh, ja, th]) assert.equal(find(t, '/index.html', `<p>${t}</p>`).length, 1, t);
  assert.equal(find(café, '/index.html', '<p>Le caf&eacute; du port a &eacute;t&eacute; ferm&eacute; apr&egrave;s une r&eacute;union</p>').length, 1);
  assert.equal(find(café, '/a.json', '{"t":"Le caf\\u00e9 du port a \\u00e9t\\u00e9 ferm\\u00e9 apr\\u00e8s une r\\u00e9union"}').length, 1);
  assert.deepEqual(find(zh, '/index.html', '<p>港口委员会</p>'), [], 'a name on its own isn\'t a leak'); assert.deepEqual(find(words, '/index.html', '<p alt="The harbour board">will vote in secret on</p>'), []);
  for (const f of ['old.markdown', 'data.yml', 'a.vtt', 'index.xhtml', 'plain', 'x.ics', '_headers', 'a/.b']) assert.equal(isText(f), true, f);
  assert.deepEqual(unread(['a.html', 'b.png', 'c.pdf', 'd.docx', 'e.woff2']), ['c.pdf', 'd.docx']);
});

test('a picture\'s name can be written two ways, and it\'s the same picture', async () => {
  const { hub, out, as: { cleo } } = await start('cleo'), main = hub.commits.get(hub.branches.get('main')).files, png = Object.entries(main).find(([p]) => /uploads\/.+png$/.test(p))[1];
  hub.push({ 'static/uploads/café map.png': png, 'content/articles/mapped.md': '---\ntitle: Mapped\nauthors: [tomas]\npublished: 2026-05-02\n---\n![Map](/uploads/caf%C3%A9%20map.png)\n' });
  assert.equal((await out.get('/uploads/caf%C3%A9%20map.png')).status, 200); assert.ok(!(await cleo.get('/cms/media?show=unused')).text.includes('café map.png'));
  assert.equal((await cleo.post('/cms/media', { pick: 'café map.png', sure: '1' })).status, 409);
  const entry = read('---\ntitle: R\nvisibility: members\n---\n![](/uploads/caf%C3%A9.png)\n'), look = o => findLeaks({ groups: demo.groups, entries: [{ collection: articles, slug: 'r', path: 'r', entry }], files: [], media: demo.site.media, ...o });
  assert.equal(look({ others: ['/uploads/café.png'] }).length, 1);
  for (const src of ['café.png', 'caf%C3%A9.png']) assert.equal(look({ files: [{ path: '/index.html', text: `<img src="/uploads/${src}">` }] }).length, 1, src);
});

test('a picture\'s description can\'t add anything to the page', () => {
  for (const alt of ['x" onerror="alert(1)', 'a"><meta http-equiv="refresh" content="0;url=https://evil.example/">', '<b title="']) {
    const html = options.render(`![${alt}](/a.png)`); assert.equal(html.match(/</g).length, 3, html); assert.equal(html.match(/"/g).length, 4, html);
  }
  assert.ok(!options.render('![x](javascript:alert)').includes('<img')); assert.ok(options.render('![x](a.png "T")').includes('title="T"'));
});

test('a draft full of spaces doesn\'t hold everyone up', () => {
  const t = performance.now(); for (const s of ['{', '{/', '{end', '｛']) passagesOf(read(`---\ntitle: a\n---\n${s}${' '.repeat(200_000)}x\n`));
  assert.ok(performance.now() - t < 1500);
});

test('taking over an address doesn\'t show what was there before', async () => {
  const { hub, as: { cleo, colin } } = await start('cleo', 'colin'), f = 'content/articles/gone-one.md', P = 'articles/gone-one';
  hub.push({ [f]: '---\ntitle: Gone\nauthors: [tomas]\npublished: 2026-05-02\n---\nWITHDRAWN.\n' }); const old = hub.branches.get('main'); hub.push({ [f]: undefined });
  await colin.save(P, mine('Hi')); assert.equal((await colin.api(P + '/history')).versions.length, 1);
  assert.equal((await colin.api(`${P}/version/${old}`)).status, 404); assert.ok(!JSON.stringify(await colin.api(P + '/credit')).includes('WITHDRAWN'));
  assert.ok((await cleo.api(P + '/history')).versions.length > 1, 'an editor still sees it'); assert.equal((await cleo.api(`${P}/version/${old}`)).status, 200);
  // The same where an entry was made private, and then moved.
  const N = 'articles/night-ferry', e = await cleo.api(N); await cleo.save(N, e.text.replace('\n---\n', '\nvisibility: curators\n---\n')); await cleo.act(N, 'publish');
  assert.equal((await cleo.act(N, 'rename', { to: 'night-boat' })).status, 200); await colin.save(N, mine('Hi')); assert.equal((await colin.api(N + '/history')).versions.length, 1);
});

test('nothing is saved that would stop the site from building, or that\'s not theirs to start', async () => {
  const { as: { wren, colin, cleo } } = await start('wren', 'colin', 'cleo');
  assert.equal((await wren.save('articles/brk', '---\ntitle: B\nauthors: [wren]\nvisibility: writers\n---\nx\n')).status, 400);
  assert.equal((await wren.save('tags/fake', '---\ntitle: Fake\neditors: [wren]\n---\nx\n')).status, 403); assert.equal((await wren.save('people/editor-in-chief', 'name: Chief\neditors: [wren]\n')).status, 403);
  assert.equal((await cleo.save('tags/fine', '---\ntitle: Fine\n---\nx\n')).status, 200); assert.equal((await colin.save('articles/fine', mine('x'))).status, 200);
});

test('an approval is only for the text that was read, and notes only for those working on it', async () => {
  const { site, as: { cleo, colin } } = await start('cleo', 'colin'), P = 'articles/geese', was = site.repository.setStage;
  await colin.save(P, mine('Seen.')); await colin.act(P, 'submit');
  site.repository.setStage = async (...a) => { site.repository.setStage = was; await colin.save(P, mine('UNSEEN.')); return was(...a); };
  assert.equal((await cleo.act(P, 'approve')).status, 409); assert.equal((await colin.api(P)).pr.stage, 'review'); assert.equal((await cleo.act(P, 'approve')).status, 200);
  const S = 'articles/small-lights'; await cleo.save(S, (await cleo.api(S)).text + 'x\n'); await cleo.post(`/cms/api/entry/${S}/note`, null, { json: { text: 'Blunt' } });
  assert.equal((await cleo.api(S)).notes.length, 1); const c = await colin.api(S); assert.deepEqual([c.status, c.mayEdit, c.notes], [200, false, []]);
});
