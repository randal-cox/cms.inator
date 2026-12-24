// Mistakes an outside review found in who someone is, and what they keep. Each was shown to happen before it was fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { createGroups } from '../src/content/groups.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, id = n => site.people.personWithEmail(`${n}@example.org`);
  for (const n of names) await (as[n] = newBrowser(site)).signIn(`${n}@example.org`);
  return { site, as, id };
}

test('nobody can take another person\'s name, however it\'s written, and a change of name is noted without the names', async () => {
  const { as: { ada, colin }, id } = await start('ada', 'colin');
  for (const n of ['Cleo Marsh', ' cleo  MARSH ', 'Cleo\u200b Marsh', 'Ｃleo Marsh', 'CleoMarsh']) assert.equal((await colin.post('/account/name', { name: n })).status, 409, n);
  assert.equal((await colin.whoami()).person.name, 'Colin Reed'); assert.equal((await colin.post('/account/name', { name: 'Colin Reed' })).to, '/you/');
  assert.equal((await colin.post('/account/name', { name: 'Col Reed' })).to, '/you/');
  const log = (await ada.get('/cms/activity?show=people')).text; assert.match(log, new RegExp(`<a href="/account/people/${await id('colin')}">Col Reed</a></td><td>changed their own name`)); assert.ok(!log.includes('Colin Reed'));
});

test('someone can be taken out of a role that\'s gone, so they aren\'t back in it if it\'s made again', async () => {
  const { site, as: { ada }, id } = await start('ada'), mia = await id('mia');
  await site.db.prepare("INSERT INTO grants (person_id, group_id, granted_at) VALUES (?, 'old-role', 1)").bind(mia).run();
  assert.match((await ada.get('/account/people')).text, /Still in "old-role"/);
  assert.equal((await ada.post('/account/people', { person: mia, group: 'old-role', on: '1' })).status, 404);
  assert.equal((await ada.post('/account/people', { person: mia, group: 'old-role', on: '' })).status, 303);
  assert.ok(!(await ada.get('/account/people')).text.includes('old-role'));
});

test('an admin who has never signed in doesn\'t count as someone to take over', async () => {
  const { site, as: { ada }, id } = await start('ada'), me = await id('ada');
  for (const p of await site.people.list()) if (p.id !== me && p.granted.includes('admins')) await site.people.remove({ actor: me, person: p.id });
  await ada.post('/account/people', { name: 'Typo', email: 'cleo@exmaple.org', group: 'admins' });
  assert.equal((await ada.post('/account/close', { sure: '1' })).status, 409); assert.equal((await ada.post('/account/people', { person: me, group: 'admins', on: '', sure: '1' })).status, 409);
  await newBrowser(site).signIn('cleo@exmaple.org'); assert.equal((await ada.post('/account/close', { sure: '1' })).to, '/account/closed');
});

test('removing a way to sign in signs out the other browsers, and keeps this one', async () => {
  const { site, as: { colin } } = await start('colin'), old = newBrowser(site);
  await site.people.link((await colin.whoami()).person.id, { provider: 'email', subject: 'old@example.org', label: 'old@example.org' }); await old.signIn('old@example.org');
  assert.equal((await old.whoami()).person.name, 'Colin Reed');
  await colin.post('/account/remove-method', { provider: 'email', subject: 'old@example.org' }); assert.equal(await old.whoami(), null); assert.equal((await colin.whoami()).person.name, 'Colin Reed');
});

test('a name that\'s too long adds nobody', async () => {
  const { site, as: { ada } } = await start('ada'), before = (await site.people.list()).length;
  assert.equal((await ada.post('/account/people', { name: 'x'.repeat(101), email: 'long@example.org', group: '' })).status, 400); assert.equal((await site.people.list()).length, before);
});

test('a gate holds for letters some disks take for others', () => {
  const g = createGroups({ members: { label: 'M', gate: '/members/' }, studio: { label: 'S', gate: '/studio/' } });
  for (const p of ['/member\u017f/', '/member\u017f/x', '/\u017ftudio/', '/\ufb06udio/', '/MEMBERS/x']) assert.equal(g.mayRead(p, []), false, p);
  assert.equal(g.mayRead('/membership/', []), true);
});
