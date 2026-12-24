// GitHub or the database failing, answering late, or losing an answer. What was done is said to be done, what wasn't isn't, and nobody's words are lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ask, by, FERRY, no, once, second, start } from './second-server.js';
const P = 'articles/fine', at = ['articles', 'fine'], NEW = '---\ntitle: Fine\nauthors: [colin]\n---\n\nHello.\n', N = ['articles', 'night-ferry'];
const quiet = t => t.mock.method(console, 'error', () => {}), anywhere = (hub, words) => [...hub.branches.values()].some(sha => Object.values(hub.commits.get(sha).files).some(f => String(f).includes(words)));
async function drafted(...names) { const x = await start('cleo', ...names), { repository } = second(x.site), a = await repository.load(FERRY), text = a.text + 'First.\n'; const { sha } = await repository.save({ ...FERRY, text, sha: a.sha, author: by('W') }); await repository.setStage(FERRY, 'review'); return { ...x, repository, text, sha }; }

test('a save that arrives just after its draft was published or discarded isn\'t deleted with the branch', async t => {
  quiet(t);
  for (const action of ['publish', 'discard']) {
    const { site, hub, as: { cleo }, repository, text, sha } = await drafted(); let go, saving; const gate = new Promise(r => { go = r; }), closed = () => hub.pulls.at(-1).state === 'closed';
    saving = second(site, { hook: once(/^PUT \/contents/, () => gate) }).repository.save({ ...FERRY, text: text + 'WRITTEN BY WREN\n', sha, author: by('Wren') });
    await new Promise(r => setTimeout(r, 20)); let let_ = false;
    await second(site, { hook: async (m, p) => { if (!let_ && p === '/graphql' && closed()) { let_ = true; go(); await saving; } } }).content.act(cleo.me, ...N, { action, sha });
    assert.ok(let_); assert.ok(anywhere(hub, 'WRITTEN BY WREN'), action); const now = await repository.load(FERRY); assert.match(now.text, /WRITTEN BY WREN/); assert.equal(now.pr?.stage, 'draft', 'it has a pull request of its own');
  }
});
test('discarding asks for the version that was seen', async () => {
  const { site, as: { cleo }, repository, text, sha } = await drafted(); let n = 0;
  await assert.rejects(second(site, { hook: async (m, p) => { if (p === '/git/ref/heads/cms/articles/night-ferry' && ++n === 2) await repository.save({ ...FERRY, text: text + 'WREN\n', sha, author: by('Wren') }); } }).content.act(cleo.me, ...N, { action: 'discard', sha }), /saved this since/);
  assert.match((await repository.load(FERRY)).text, /WREN/);
});
test('an approval never stands for text nobody read', async t => {
  quiet(t); const { site, hub, as: { colin, cleo } } = await start('colin', 'cleo'); await colin.save(P, NEW); await colin.act(P, 'submit'); let { sha } = await colin.open(P), approved = null;
  await second(site, { hook: async (m, p) => { if (m === 'PUT' && p.startsWith('/contents/') && !approved) approved = await cleo.act(P, 'approve'); } }).content.save(colin.me, ...at, { text: NEW + 'Unread.\n', sha });
  assert.equal(approved.status, 200); assert.equal((await cleo.open(P)).pr.stage, 'review');
  await cleo.act(P, 'approve'); assert.equal((await cleo.open(P)).pr.stage, 'ready'); ({ sha } = await colin.open(P));
  await assert.rejects(second(site, { hook: (m, p) => (/labels$/.test(p) ? no(502, 'Bad gateway') : null) }).content.save(colin.me, ...at, { text: NEW + 'More.\n', sha })); assert.equal((await cleo.open(P)).sha, sha, 'nothing was saved');
  hub.push({ 'content/articles/fine.md': NEW + 'From GitHub.\n' }, undefined, 'cms/articles/fine'); const e = await cleo.open(P); assert.equal(e.pr.stage, 'review'); assert.ok(e.actions.includes('approve'));
  assert.doesNotMatch((await cleo.get('/cms/content/articles?status=ready')).text, /Approved</);
});
test('trying again after a save whose answer was lost finishes it', async t => {
  quiet(t);
  for (const [what, re, landed] of [['the text', /^PUT \/contents/, true], ['the pull request', /^POST \/pulls/, false]]) {
    const { site, hub, as: { cleo } } = await start('cleo'), { repository, content } = second(site), a = await repository.load(FERRY), text = a.text + 'Mine.\n';
    const fails = second(site, { hook: once(re, async (m, p, i) => { if (landed) await hub.fetch('https://api.github.com/repos/example/demo-site' + p, i); return no(502, 'x'); }) }).content;
    await assert.rejects(fails.save(cleo.me, ...N, { text, sha: a.sha }), undefined, what); const r = await content.save(cleo.me, ...N, { text, sha: a.sha }); assert.equal(r.pr.stage, 'draft'); assert.equal((await repository.drafts()).length, 1);
  }
});
test('a merge whose answer was lost is found out, and a cut-short rename can be tried again', async t => {
  quiet(t); const { site, hub, as: { cleo }, sha } = await drafted(), pass = (p, i) => hub.fetch('https://api.github.com/repos/example/demo-site' + p, i);
  const lost = once(/merge$/, async (m, p, i) => { await pass(p, i); return no(502, 'x'); }); assert.equal((await second(site, { hook: lost }).content.act(cleo.me, ...N, { action: 'publish', sha })).draft, false); assert.match(hub.file(FERRY.path), /First/);
  const now = (await cleo.open('articles/small-lights')).sha, S = ['articles', 'small-lights'];
  await assert.rejects(second(site, { hook: once(/^POST \/git\/refs/, async (m, p, i) => { await pass(p, i); return no(502, 'x'); }) }).content.act(cleo.me, ...S, { action: 'rename', sha: now, to: 'two-lights' }));
  await second(site).content.act(cleo.me, ...S, { action: 'rename', sha: now, to: 'two-lights' }); assert.ok(hub.file('content/articles/two-lights.md'));
});
test('a draft of something changed on the site since isn\'t put out on top of it', async () => {
  const { site, hub, as: { cleo }, sha, text } = await drafted(); hub.push({ [FERRY.path]: text.replace('First.\n', '').replace('title:', '# touched\ntitle:') }); const before = hub.calls.length;
  await assert.rejects(second(site).content.act(cleo.me, ...N, { action: 'publish', sha }), /changed on the site, outside this draft/); assert.ok(!hub.calls.slice(before).some(c => /merge$/.test(c)), 'GitHub, which joins them line by line, isn\'t asked');
});
test('a file over 1 MB opens whole, and one that isn\'t UTF-8 isn\'t opened to be damaged', async () => {
  const { hub, as: { cleo } } = await start('cleo'), was = hub.file(FERRY.path); hub.push({ [FERRY.path]: was.replace('tags:', 'visibility: members\ntags:') + 'Long. '.repeat(200_000) });
  const e = await cleo.open('articles/night-ferry'); assert.ok(e.text.length > 1_200_000); assert.deepEqual(e.access.read.includes('Everyone'), false);
  hub.push({ [FERRY.path]: '\ufeff' + was }); assert.ok((await cleo.open('articles/night-ferry')).text.startsWith('\ufeff---')); hub.push({ [FERRY.path]: Buffer.from(was + 'Caf\u00e9', 'latin1') });
  const r = await cleo.open('articles/night-ferry'); assert.equal(r.status, 409); assert.match(r.error, /UTF-8/);
});
test('a repository without draft pull requests, and an answer in part', async () => {
  const { site, as: { cleo, colin } } = await start('cleo', 'colin'), { content } = second(site, { hook: (m, p, i) => (m === 'POST' && p === '/pulls' && JSON.parse(i.body).draft ? no(422, 'Draft pull requests are not supported in this repository.') : null) });
  const s = await content.save(colin.me, ...at, { text: NEW, sha: null }); assert.equal(s.pr.stage, 'draft'); await content.act(cleo.me, ...at, { action: 'publish', sha: s.sha });
  const part = second(site, { hook: (m, p, i) => (p === '/graphql' && /f0: object/.test(JSON.parse(i.body).query) ? new Response(JSON.stringify({ data: { repository: { f0: null } }, errors: [{ message: 'Something went wrong' }] })) : null) });
  await assert.rejects(part.repository.texts([{ path: FERRY.path }]), /in part/);
});
test('several at once: a failure is listed, and what was done is still said', async t => {
  quiet(t); const { site, hub, as: { cleo } } = await start('cleo'), form = new URLSearchParams({ action: 'unpublish' }); for (const s of ['night-ferry', 'small-lights']) form.append('pick', `${(await cleo.open('articles/' + s)).sha} ${s}`);
  const { app } = second(site, { hook: (m, p, i) => (m !== 'GET' && /small-lights/.test(p + (i.body ?? '')) ? no(502, 'Bad gateway') : null) }), r = await ask(app, cleo, '/cms/content/articles', form), text = await r.text();
  assert.equal(r.status, 200); assert.match(text, /Night ferry/); assert.match(text, /may or may not have been changed/); assert.match(hub.file(FERRY.path), /draft: true/); assert.ok(!hub.branches.has('cms/articles/small-lights'), 'and no draft is left that nobody wrote');
});
test('published, though it can\'t be read again; and refused, with the draft as it was', async t => {
  quiet(t); const { site, hub, as: { colin, cleo } } = await start('colin', 'cleo'); await colin.save(P, NEW); await colin.act(P, 'submit'); await cleo.act(P, 'approve'); const { sha } = await cleo.open(P);
  await assert.rejects(second(site, { hook: (m, p) => (p.endsWith('/merge') ? no(405, 'At least 1 approving review is required') : null) }).content.act(cleo.me, ...at, { action: 'publish', sha }), /won't put this/);
  const e = await cleo.open(P); assert.deepEqual([e.text, e.pr.stage], [NEW, 'ready']); let merged = false;
  await second(site, { hook: (m, p) => { if (p.endsWith('/merge')) merged = true; else if (merged && m === 'GET') return no(502, 'Bad gateway'); } }).content.act(cleo.me, ...at, { action: 'publish', sha }); assert.ok(hub.file('content/articles/fine.md'));
});
test('a new entry where a deleted one was starts without the old one\'s suggestions', async () => {
  const { hub, as: { ada, wren } } = await start('ada', 'wren'), f = 'content/articles/deal.md'; hub.push({ [f]: '---\ntitle: Deal\nauthors: [ada]\npublished: 2026-12-20\nvisibility: studio\n---\n\nSECRETTEXT here.\n' }); await ada.get('/');
  assert.equal((await ada.api('articles/deal/suggest', { quote: 'SECRETTEXT here', text: 'SECRETTEXT there' })).status, 200); hub.push({ [f]: undefined }); await ada.get('/');
  await wren.save('articles/deal', '---\ntitle: Mine\nauthors: [wren]\n---\n\nHi.\n'); await wren.act('articles/deal', 'publish'); assert.deepEqual((await wren.open('articles/deal')).suggestions, []);
});
test('a private picture isn\'t let out by spelling its address with escapes', async () => {
  const N = 'secret-10x10-0123456789abcdef.png', { hub, as: { wren, colin, cleo } } = await start('wren', 'colin', 'cleo');
  hub.push({ [`static/uploads/${N}`]: 'PICTURE', 'content/articles/deal.md': `---\ntitle: Deal\nauthors: [ada]\npublished: 2026-12-20\nvisibility: studio\nimage: /uploads/${N}\n---\nText\n` });
  for (const odd of [`\\x73${N.slice(1)}`, `\\u0073${N.slice(1)}`, `\\U00000073${N.slice(1)}`]) assert.ok((await wren.save('articles/mine', `---\ntitle: Mine\nauthors: [wren]\npublished: 2026-12-20\nimage: "/uploads/${odd}"\n---\n\nHi.\n`)).status >= 400, odd);
  assert.equal((await colin.get('/uploads/' + N)).status, 404);
  hub.push({ 'content/articles/deal.md': `---\ntitle: Deal\nauthors: [ada]\npublished: 2026-12-20\nimage: "\\/uploads/\\x73${N.slice(1)}"\n---\nText\n` }); await cleo.post('/cms/media', { sure: '1', pick: N }); assert.ok(hub.file('static/uploads/' + N), 'a page still shows it');
});
