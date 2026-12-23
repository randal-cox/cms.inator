import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBrowser, newSite, ORIGIN } from './browser.js';

test('by email: a code, then signed in and back where you were going', async () => {
  const site = newSite(), b = newBrowser(site);
  const sent = await b.get('/members/a?x=1');
  assert.deepEqual([sent.status, sent.to], [303, '/account/sign-in?to=%2Fmembers%2Fa%3Fx%3D1']);
  assert.equal((await b.post('/account/email', { email: ' Mia@Example.org ', to: '/members/a?x=1' })).to, '/account/code');
  const code = site.mail.last('mia@example.org');
  assert.match(code, /^\d{8}$/);
  assert.equal((await b.post('/account/code', { code: `${code.slice(0, 4)} ${code.slice(4)}` })).to, '/members/a?x=1');
  assert.equal((await b.whoami()).groups.length, 0);
});

test('a code works once, for ten minutes, in the browser that asked, with five tries', async () => {
  const site = newSite(), b = newBrowser(site), other = newBrowser(site), ask = () => b.post('/account/email', { email: 'mia@example.org' });
  await ask();
  let code = site.mail.last('mia@example.org');
  assert.equal((await other.post('/account/code', { code })).status, 400);
  const flow = b.jar.get('flow');
  assert.equal((await b.post('/account/code', { code })).status, 303);
  b.jar.set('flow', flow);
  assert.match((await b.post('/account/code', { code })).text, /already used/);

  await ask(); code = site.mail.last('mia@example.org'); site.clock.now += 10 * 60 * 1000;
  assert.match((await b.post('/account/code', { code })).text, /expired/);

  await ask(); code = site.mail.last('mia@example.org');
  const wrong = code === '00000000' ? '11111111' : '00000000';
  const all = await Promise.all(Array.from({ length: 5 }, () => b.post('/account/code', { code: wrong })));
  assert.ok(all.every(r => r.status === 400));
  assert.equal((await b.post('/account/code', { code })).status, 400, 'the right code is too late');
});

test('only so many codes per address, however fast they are asked for', async () => {
  const site = newSite(), b = newBrowser(site);
  const all = await Promise.all(Array.from({ length: 8 }, () => b.post('/account/email', { email: 'mia@example.org' })));
  assert.deepEqual(all.map(r => r.status).sort(), [303, 303, 303, 429, 429, 429, 429, 429]);
  assert.equal(site.mail.sent.length, 3);
  site.clock.now += 10 * 60 * 1000 + 1;
  assert.equal((await b.post('/account/email', { email: 'mia@example.org' })).status, 303);
});

test('one visitor can\'t use up another person\'s codes; many together are held to a limit', async () => {
  const site = newSite({ visitorOf: async (r, email) => r.headers.get('x-test-visitor') + email }), b = newBrowser(site), ask = async (who, email = 'mia@example.org') => (await b.post('/account/email', { email }, { headers: { 'x-test-visitor': who } })).status;
  for (let i = 0; i < 8; i++) assert.equal(await ask('mallory'), i < 3 ? 303 : 429);
  assert.equal(await ask('mia'), 303, 'Mia still gets a code'); assert.equal(await ask('mallory', 'cleo@example.org'), 303);
  for (let i = 0; i < 20; i++) await ask('bot' + i);
  assert.equal(site.mail.sent.filter(m => m.to === 'mia@example.org').length, 15);
});

test('every way in reaches the same person, and a provider\'s word for an address isn\'t enough', async () => {
  const site = newSite(), b = newBrowser(site), id = async x => (await x.whoami()).person.id;
  await b.signIn('mia@example.org');
  const mia = await id(b);

  const viaGitHub = newBrowser(site), back = await viaGitHub.with('github', 'mia@example.org');
  assert.equal(back.to, '/account/code');
  assert.equal(await viaGitHub.whoami(), null, 'not signed in until the address is proven');
  await viaGitHub.post('/account/code', { code: site.mail.last('mia@example.org') });
  assert.equal(await id(viaGitHub), mia);

  const again = newBrowser(site), codes = site.mail.sent.length;
  await again.with('github', 'mia@example.org');
  assert.equal(await id(again), mia);
  assert.equal(site.mail.sent.length, codes, 'only the first time needs a code');
});

test('Google vouches for its own mailboxes, so those need no code; the account is known by its id, not its address', async () => {
  const site = newSite(), b = newBrowser(site);
  await b.with('google', 'gus@gmail.com', { subject: 'g-1' });
  const gus = (await b.whoami()).person.id;
  assert.equal(site.mail.sent.length, 0);
  const moved = newBrowser(site);
  await moved.with('google', 'someone-else@example.org', { subject: 'g-1' });
  assert.equal((await moved.whoami()).person.id, gus);
  const byEmail = newBrowser(site);
  await byEmail.signIn('gus@gmail.com');
  assert.equal((await byEmail.whoami()).person.id, gus, 'and there is a proven email on file');
});

test('a provider\'s answer works once, only in the browser that asked', async () => {
  const site = newSite(), b = newBrowser(site), victim = newBrowser(site);
  const url = (await b.post('/account/with/google', {})).headers.get('location'), answer = site.google.answer(url, 'gus@gmail.com');
  assert.equal((await victim.get(answer)).status, 400);
  assert.equal(await victim.whoami(), null);
  const flow = b.jar.get('flow');
  assert.equal((await b.get(answer)).status, 303);
  b.jar.set('flow', flow);
  assert.equal((await b.get(answer)).status, 400);
});

test('adding and removing ways to sign in', async () => {
  const site = newSite(), mia = newBrowser(site), bob = newBrowser(site);
  await mia.signIn('mia@example.org'); await bob.signIn('bob@example.org');
  await mia.with('github', 'mia@work.example', { form: { link: '1' }, subject: 'gh-9' });
  assert.match((await mia.get('/you/access/')).text, /mia@work\.example/);
  assert.equal((await bob.with('github', 'x@example.org', { form: { link: '1' }, subject: 'gh-9' })).status, 409, 'never taken from its owner');

  assert.equal((await mia.post('/account/remove-method', { provider: 'email', subject: 'mia@example.org' })).status, 400, 'the last email stays');
  await mia.post('/account/email', { email: 'mia@home.example', link: '1' });
  await mia.post('/account/code', { code: site.mail.last('mia@home.example') });
  assert.equal((await mia.post('/account/remove-method', { provider: 'email', subject: 'mia@example.org' })).status, 303);
  await bob.post('/account/remove-method', { provider: 'email', subject: 'mia@home.example' });
  assert.match((await mia.get('/you/access/')).text, /mia@home\.example/, 'only your own');
});

test('adding a way to sign in can\'t be finished after signing out', async () => {
  const site = newSite(), b = newBrowser(site);
  await b.signIn('mia@example.org');
  await b.post('/account/email', { email: 'new@example.org', link: '1' });
  await b.post('/account/sign-out');
  assert.equal((await b.post('/account/code', { code: site.mail.last('new@example.org') })).status, 403);
  assert.equal(await b.whoami(), null);
});

test('sessions end: on signing out, everywhere, and after 30 days; the database never holds a usable token', async () => {
  const site = newSite(), a = newBrowser(site), b = newBrowser(site);
  await a.signIn('mia@example.org'); await b.signIn('mia@example.org');
  const token = a.jar.get('session');
  const kept = await Promise.all(['sessions', 'flows', 'access_log'].map(async t => (await site.db.prepare(`SELECT * FROM ${t}`).all()).results));
  assert.ok(!JSON.stringify(kept).includes(token));
  assert.ok(!JSON.stringify(kept).includes(site.mail.last('mia@example.org')));
  await a.post('/account/sign-out');
  a.jar.set('session', token);
  assert.equal(await a.whoami(), null, 'the old cookie is worthless');
  await a.signIn('mia@example.org');
  await a.post('/account/sign-out', { everywhere: '1' });
  assert.equal(await b.whoami(), null);
  await b.signIn('mia@example.org'); site.clock.now += 30 * 24 * 60 * 60 * 1000;
  assert.equal(await b.whoami(), null);
});

test('never sent to another site after signing in', async () => {
  for (const to of ['https://evil.example/', '//evil.example', '/\\evil.example', '/.//evil.example', 'javascript:alert(1)', '/\t/evil.example']) {
    const site = newSite(), b = newBrowser(site);
    await b.post('/account/email', { email: 'mia@example.org', to });
    const r = await b.post('/account/code', { code: site.mail.last('mia@example.org') });
    assert.equal(new URL(r.headers.get('location')).origin, ORIGIN, to);
  }
});

test('two sign-ins finishing at once make one person', async () => {
  const site = newSite();
  const ids = await Promise.all(Array.from({ length: 5 }, () => site.people.personWithEmail('new@example.org')));
  assert.equal(new Set(ids).size, 1);
});
