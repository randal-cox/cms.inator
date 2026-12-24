// Changes to people that happen whole or not at all, whatever fails or arrives at the same moment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { createPeople, Refused } from '../src/server/people.js';
import { createSignIn } from '../src/server/sign-in.js';
import { newBrowser, newSite, ORIGIN } from './browser.js';

const rows = async (site, sql, ...a) => (await site.db.prepare(sql).bind(...a).all()).results, count = async (site, t) => (await rows(site, `SELECT * FROM ${t}`)).length;
/** People kept in a database where writing to the log fails, and all else works. */
const noLogPeople = site => createPeople({ db: { batch: s => site.db.batch(s), prepare: s => (/INTO access_log/.test(s) ? { bind: () => site.db.prepare('INSERT INTO nowhere SELECT 1') } : site.db.prepare(s)) }, groups: site.groups, now: () => site.clock.now });
async function two() {
  const site = newSite(), mine = newBrowser(site), other = newBrowser(site); await mine.signIn('mia@example.org'); const id = (await mine.whoami()).person.id;
  await site.people.link(id, { provider: 'email', subject: 'old@example.org', label: 'old@example.org' }); return { site, mine, other, id };
}

test('no change without its log entry, and none half done', async () => {
  const { site, mine, other, id } = await two(), people = noLogPeople(site); await other.signIn('old@example.org');
  await site.people.setGrant({ actor: null, person: id, group: 'members', on: true }); const n = await count(site, 'access_log');
  for (const change of [() => people.unlink(id, 'email', 'old@example.org', mine.jar.get('session')), () => people.setGrant({ actor: id, person: id, group: 'admins', on: true }), () => people.setGrant({ actor: id, person: id, group: 'members', on: false }),
    () => people.setEntry({ actor: id, person: id, entry: 'mia' }), () => people.add({ actor: id, email: 'zed@example.org', name: 'Zed', group: 'members' }), () => people.remove({ actor: id, person: id })]) await assert.rejects(change(), /nowhere/);
  const { person, granted, emails } = await site.people.get(id); assert.deepEqual([person.entry, granted, emails], [null, ['members'], ['mia@example.org', 'old@example.org']]);
  assert.equal(await count(site, 'people'), 1); assert.equal(await count(site, 'access_log'), n); assert.ok(await other.whoami(), 'still signed in, since the address is still there');
  await site.people.unlink(id, 'email', 'old@example.org', mine.jar.get('session')); assert.equal(await other.whoami(), null); assert.ok(await mine.whoami());
});

test('only what changed is logged', async () => {
  const { site, id } = await two(), log = async () => (await rows(site, 'SELECT action FROM access_log ORDER BY id')).map(r => r.action), grant = (group, on) => site.people.setGrant({ actor: id, person: id, group, on });
  await grant('members', true); await grant('members', true); await grant('members', false); await grant('members', false); await grant('admins', true); await assert.rejects(grant('admins', false), { status: 409 });
  await assert.rejects(site.people.remove({ actor: id, person: id }), { status: 409 }); await site.people.rename(id, 'Mia'); await site.people.rename(id, 'Mia'); await site.people.rename(id, 'Mia S');
  await site.people.unlink(id, 'email', 'old@example.org'); await assert.rejects(site.people.unlink(id, 'email', 'mia@example.org'), Refused);
  assert.deepEqual(await log(), ['add-method', 'grant', 'revoke', 'grant', 'rename', 'remove-method']);
});

test('a way of signing in that was just removed lets nobody in', async () => {
  const { site, id } = await two(), via = { provider: 'email', subject: 'old@example.org' }, signIn = createSignIn({ db: site.db, people: site.people, mailer: site.mail, providers: [], redirectUri: String, now: () => site.clock.now });
  const flow = await signIn.startEmail({ email: 'old@example.org', returnTo: '/' }), done = await signIn.finishEmail({ flow, code: site.mail.last('old@example.org') }); assert.deepEqual([done.person, done.via], [id, via]);
  assert.ok(await site.people.startSession(id, via)); await site.people.unlink(id, 'email', 'old@example.org');
  const before = await count(site, 'sessions'); await assert.rejects(site.people.startSession(id, via), { status: 403 }); assert.equal(await count(site, 'sessions'), before);
  await assert.rejects(site.people.startSession('p_gone'), { status: 403 });
});

test('a code that couldn\'t be sent doesn\'t count', async () => {
  const site = newSite(), b = newBrowser(site), send = site.mail.send, ask = () => b.post('/account/email', { email: 'mia@example.org' });
  site.mail.send = async () => { throw new Refused('The email couldn\'t be sent.', 502); };
  for (let i = 0; i < 4; i++) assert.equal((await ask()).status, 502);
  assert.equal(await count(site, 'flows'), 0); site.mail.send = send; assert.equal((await ask()).status, 303);
});

test('names nobody could tell apart, or see, are refused', async () => {
  const site = newSite(), a = await site.people.personWithEmail('a@example.org'), b = await site.people.personWithEmail('b@example.org'); await site.people.rename(a, 'Cleo Marsh');
  for (const c of ['\u3164', '\u034f', '\ufe0f', '\u115f', '\u1160', '\uffa0', '\u2800', '\u200b', '\u{e0100}']) { await assert.rejects(site.people.rename(b, `Cleo${c} Marsh${c}`), { status: 409 }); await assert.rejects(site.people.rename(b, c), { status: 400 }); }
  await site.people.rename(b, 'Zoë \u3164 O\'Neil'); assert.equal((await site.people.get(b)).person.name, 'Zoë O\'Neil');
});

test('two people taking one name at the same moment: one gets it', async () => {
  const site = newSite(), a = await site.people.personWithEmail('a@example.org'), b = await site.people.personWithEmail('b@example.org');
  const both = await Promise.allSettled([site.people.rename(a, 'Cleo Marsh'), site.people.rename(b, 'CLEO MARSH'), site.people.add({ actor: a, email: 'c@example.org', name: 'Cleo  marsh' })]);
  assert.deepEqual(both.map(x => x.status).sort(), ['fulfilled', 'rejected', 'rejected']); assert.ok(both.filter(x => x.reason).every(x => x.reason.status === 409));
  const same = await Promise.allSettled(['One', 'Two'].map(name => site.people.add({ actor: a, email: 'd@example.org', name }))); assert.deepEqual(same.map(x => x.status).sort(), ['fulfilled', 'rejected']);
});

test('once someone is removed, their id is nowhere here; saved views are in their download until then', async () => {
  const site = await startDemo({ origin: ORIGIN }), [ada, colin] = [newBrowser(site), newBrowser(site)]; await ada.signIn('ada@example.org'); await colin.signIn('colin@example.org'); const { person } = await colin.whoami();
  const at = '/cms/api/entry/people/colin', e = JSON.parse((await colin.get(at)).text); assert.equal((await colin.put(at, { text: e.text + '\n', sha: e.sha })).status, 200);
  await colin.post('/account/name', { name: 'Colin R' }); await colin.post('/cms/views', { name: 'My list', list: 'articles', query: 'status=draft' });
  assert.deepEqual(JSON.parse((await colin.get('/you/data.json')).text).savedViews.map(v => [v.name, v.list, v.shows]), [['My list', 'articles', 'status=draft']]);
  assert.ok((await rows(site, 'SELECT 1 FROM content_log WHERE actor = ?', person.id)).length);
  assert.equal((await ada.post('/account/people/' + person.id, { sure: '1' })).status, 303);
  for (const { name } of await rows(site, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'")) assert.ok(!JSON.stringify(await rows(site, `SELECT * FROM ${name}`)).includes(person.id), name);
  assert.match((await ada.get('/cms/activity')).text, /removed someone since removed/);
});

test('another site can\'t press the simulator\'s buttons', async () => {
  const site = await startDemo({ origin: ORIGIN, drafts: true }), pr = site.hub.pulls.find(p => p.state === 'open');
  const press = headers => site.fetch(new Request(ORIGIN + '/sim/github', { method: 'POST', headers, body: new URLSearchParams({ number: String(pr.number), do: 'close' }) }));
  for (const h of [{ origin: 'https://evil.example' }, { origin: 'null' }, {}]) { assert.equal((await press(h)).status, 403); assert.equal(pr.state, 'open'); }
  assert.equal((await press({ origin: ORIGIN })).status, 303); assert.notEqual(pr.state, 'open');
});

test('signing in says which way someone came, so one removed at that moment is refused', async () => {
  const site = newSite(), b = newBrowser(site), real = site.people.startSession, seen = [];
  site.people.startSession = (person, via) => { seen.push(via); return real(person, via); };
  await b.signIn('mia@example.org'); assert.deepEqual(seen, [{ provider: 'email', subject: 'mia@example.org' }]);
});
