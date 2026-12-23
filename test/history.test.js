import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

const TIDE = 'articles/reading-the-tide', FILE = 'content/articles/reading-the-tide.md';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    const json = r => ({ status: r.status, ...JSON.parse(r.text) });
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, body) => json(await b.put('/cms/api/entry/' + p, body));
  }
  return { site, hub: site.hub, as };
}

test('history lists the draft\'s versions, then the site\'s, by name and never by email', async () => {
  const { hub, as: { colin, ada } } = await start('colin', 'ada');
  hub.push({ [FILE]: hub.file(FILE) + 'From GitHub.\n' }, { name: 'Someone', email: 'secret@example.org' });
  hub.push({ 'content/articles/the-lamp-room.md': 'other' });
  const e = await colin.open(TIDE), s = await colin.save(TIDE, { text: e.text + 'One.\n', sha: e.sha });
  await ada.save(TIDE, { text: e.text + 'Two.\n', sha: s.sha });
  const r = await colin.get(`/cms/api/entry/${TIDE}/history`), h = JSON.parse(r.text);
  assert.deepEqual(h.versions.map(v => [v.where, v.by]), [['draft', 'Ada Quill'], ['draft', 'Colin Reed'], ['site', 'Someone'], ['site', 'Site']]);
  assert.ok(!/@/.test(r.text));
  assert.equal((await colin.open(`${TIDE}/version/${h.versions[1].id}`)).text, e.text + 'One.\n');
});

test('restoring adds a version that says where it came from, and takes none away', async () => {
  const { hub, as: { colin } } = await start('colin');
  const e = await colin.open(TIDE), s = await colin.save(TIDE, { text: e.text + 'One.\n', sha: e.sha });
  const before = (await colin.open(`${TIDE}/history`)).versions, first = before.at(-1).id;
  assert.equal((await colin.save(TIDE, { restore: first, sha: e.sha })).conflict, true, 'not over someone\'s newer save');
  assert.equal((await colin.save(TIDE, { restore: first, sha: s.sha })).status, 200);
  assert.equal((await colin.open(TIDE)).text, e.text);
  const after = (await colin.open(`${TIDE}/history`)).versions;
  assert.deepEqual(after.slice(1), before);
  assert.equal(after[0].restored, first);
  assert.equal(hub.file(FILE), e.text, 'and the site itself waits for review');
  assert.equal((await colin.save(TIDE, { restore: first, sha: (await colin.open(TIDE)).sha })).status, 400, 'nothing to restore');
  assert.equal((await colin.save(TIDE, { restore: first, text: 'x', sha: null })).status, 400);
});

test('history gives nothing away: not a restricted entry, an older restricted version, or another file', async () => {
  const { hub, as: { colin, cleo } } = await start('colin', 'cleo');
  assert.equal((await colin.get('/cms/api/entry/articles/plans-for-the-spring-issue/history')).status, 404);
  const open = hub.file(FILE);
  hub.push({ [FILE]: open.replace('authors: [colin]', 'authors: [cleo]\nvisibility: curators') + 'A secret.\n' });
  hub.push({ [FILE]: open.replace('authors: [colin]', 'authors: [cleo]') });
  const { versions } = await colin.open(`${TIDE}/history`), secret = versions[1].id;
  const r = await colin.get(`/cms/api/entry/${TIDE}/version/${secret}`);
  assert.equal(r.status, 403); assert.ok(!r.text.includes('A secret'));
  assert.match((await cleo.open(`${TIDE}/version/${secret}`)).text, /A secret/);
  hub.push({ 'content/articles/the-lamp-room.md': 'other' });
  assert.equal((await colin.get(`/cms/api/entry/${TIDE}/version/${hub.branches.get('main')}`)).status, 404, 'a commit that isn\'t this entry\'s');
  assert.equal((await colin.save(TIDE, { restore: versions.at(-1).id, sha: (await colin.open(TIDE)).sha })).status, 403, 'reading isn\'t editing, though he once was its author');
});
