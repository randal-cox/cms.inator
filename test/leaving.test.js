// What a person can see, as an admin is shown it; removing someone; and closing your own account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, newSite, ORIGIN } from './browser.js';

const NAMES = ['ada', 'cleo', 'wren', 'colin', 'mia', 'nora'], G = 'articles/geese', TEXT = '---\ntitle: Geese\nauthors: [colin]\n---\nHello.\n';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, ids = {};
  for (const n of NAMES) ids[n] = await site.people.personFor('email', `${n}@example.org`);
  for (const n of names) await (as[n] = newBrowser(site)).signIn(`${n}@example.org`);
  return { site, as, ids, out: newBrowser(site) };
}
const everything = async site => { const out = {}; for (const { name } of (await site.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE 'sim%'").all()).results) out[name] = (await site.db.prepare(`SELECT * FROM ${name}`).all()).results; return out; };

test('what an admin is told someone can reach is what happens when they try', async () => {
  const { site, as, ids } = await start(...NAMES), admin = await site.people.whoami(as.ada.jar.get('session'));
  // A draft that narrows who may see a public article counts as well.
  const e = JSON.parse((await as.cleo.get('/cms/api/entry/articles/small-lights')).text);
  await as.cleo.put('/cms/api/entry/articles/small-lights', { text: e.text.replace('---\n', '---\nvisibility: curators\n'), sha: e.sha });
  for (const n of NAMES) {
    const list = await site.content.reach(admin, await site.people.get(ids[n]));
    assert.ok(list.filter(x => x.visibility === 'groups').length >= 5);
    for (const x of list) {
      const r = await as[n].get(`/cms/api/entry/${x.collection}/${x.slug}`), got = r.status === 200 && JSON.parse(r.text);
      assert.deepEqual([x.open, x.edit], [!!got, !!got && got.mayEdit], `${n}: ${x.collection}/${x.slug}`);
      if (x.visibility !== 'groups' || x.read === null) continue;
      const g = site.groups.get(x.groups[0]);
      assert.equal(x.read, (await as[n].get(`${g.gate}${x.collection}/${x.slug}/`)).status === 200, `${n} reads ${x.slug}`);
    }
  }
});

test('only someone who manages people may look, or remove', async () => {
  const { site, as: { ada, cleo }, ids, out } = await start('ada', 'cleo'), at = '/account/people/' + ids.mia;
  const page = (await ada.get(at)).text; assert.match(page, /Mia Sands/); assert.match(page, /The long listen/);
  assert.equal((await cleo.get(at)).status, 403); assert.match((await out.get(at)).to, /sign-in/);
  assert.equal((await cleo.post(at, { sure: '1' })).status, 403);
  assert.equal((await ada.post(at, { sure: '1' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await ada.post(at)).status, 400, 'not without being sure');
  assert.ok(await site.people.get(ids.mia));
  await assert.rejects(site.content.reach(await cleo.whoami(), await site.people.get(ids.mia)), { status: 403 }, 'the list itself refuses, whoever asks for it');
  assert.equal((await ada.get('/account/people/p_0000')).status, 404); assert.equal((await ada.post('/account/people/p_0000', { sure: '1' })).status, 404);
  assert.equal((await ada.post('/account/people/' + ids.ada, { sure: '1' })).status, 400);
});

test('removing someone: signed out at once, and nothing about them is kept', async () => {
  const { site, as: { ada, colin }, ids } = await start('ada', 'colin');
  await colin.put('/cms/api/entry/' + G, { text: TEXT, sha: null });
  await colin.post(`/cms/api/entry/${G}/note`, null, { json: { text: 'My own words' } });
  await colin.post('/account/email', { email: 'colin@work.example', link: '1' });   // and halfway through adding an address
  assert.equal((await ada.post('/account/people/' + ids.colin, { sure: '1' })).to, '/account/people');
  assert.equal(await colin.whoami(), null);
  assert.equal((await colin.post('/account/code', { code: site.mail.last('colin@work.example') })).status >= 400, true);
  const { access_log, content_log, ...rest } = await everything(site);
  assert.ok(!JSON.stringify(rest).includes(ids.colin)); assert.ok(!JSON.stringify([rest, access_log, content_log]).match(/colin@|Colin Reed|My own words/));
  assert.match((await ada.get('/cms/activity')).text, /Ada Quill<\/a><\/td><td>removed someone since removed/);
  assert.equal((await ada.get('/cms/edit/' + G)).status, 200); assert.equal(JSON.parse((await ada.get('/cms/api/entry/' + G)).text).draft, true, 'the draft is still there');
  await colin.signIn('colin@example.org');
  const again = await colin.whoami(); assert.notEqual(again.person.id, ids.colin); assert.deepEqual([again.may, again.groups, again.person.entry], [[], [], null], 'a fresh start');
});

test('an admin who gave out roles can leave, and the roles stay', async () => {
  const { site, as: { ada, cleo }, ids } = await start('ada', 'cleo');
  await ada.post('/account/people', { person: ids.cleo, group: 'admins', on: '1', sure: '1' }); await ada.post('/account/people', { person: ids.nora, group: 'members', on: '1' });
  assert.match((await ada.get('/account/close')).text, /can&#39;t be undone|can't be undone/);
  assert.equal((await ada.post('/account/close')).status, 400);
  assert.equal((await ada.post('/account/close', { sure: '1' })).to, '/account/closed');
  assert.ok(!ada.jar.has('session')); assert.equal((await ada.get('/account/closed')).status, 200);
  assert.deepEqual((await site.people.get(ids.nora)).granted, ['members']); assert.ok((await cleo.whoami()).may.includes('manage-people'));
  const log = (await cleo.get('/cms/activity')).text; assert.match(log, /Someone since removed<\/td><td>closed their own account/); assert.match(log, /Someone since removed<\/td><td>gave Nora Finch/);
});

test('the last admin can\'t leave, nor two at the same moment', async () => {
  const { site, as: { ada }, ids } = await start('ada'), before = JSON.stringify(await everything(site));
  const r = await ada.post('/account/close', { sure: '1' });
  assert.equal(r.status, 409); assert.match(r.text, /only one who can manage people/);
  assert.equal(JSON.stringify(await everything(site)), before, 'and nothing was half done');
  await site.people.setGrant({ actor: null, person: ids.cleo, group: 'admins', on: true });
  const both = await Promise.allSettled([ids.ada, ids.cleo].map(person => site.people.remove({ actor: person, person })));
  assert.deepEqual(both.map(x => x.status).sort(), ['fulfilled', 'rejected']);
});

test('a site without the CMS can still show and remove people', async () => {
  const site = newSite(), a = newBrowser(site), id = await site.people.personWithEmail('ada@example.org'), other = await site.people.personWithEmail('mia@example.org');
  await site.people.setGrant({ actor: null, person: id, group: 'admins', on: true }); await a.signIn('ada@example.org');
  assert.equal((await a.get('/account/people/' + other)).status, 200);
  const m = newBrowser(site); await m.signIn('mia@example.org'); assert.equal((await m.get('/account/people/' + id)).status, 403);
  assert.equal((await a.post('/account/people/' + other, { sure: '1' })).status, 303); assert.equal(await site.people.get(other), null);
});
