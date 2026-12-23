// Someone's first visit: where they are, why, and what to do next, without being told anything they shouldn't be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

const PRIVATE = '/members/articles/the-long-listen/', words = r => r.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test('sent to sign in, they\'re told why, and it\'s the same for a private page that isn\'t there', async () => {
  const site = await startDemo({ origin: ORIGIN }), b = newBrowser(site), at = async p => (await b.get((await b.get(p)).to)).text;
  const real = await at(PRIVATE), none = await at('/members/articles/no-such-thing/'); assert.match(real, /only for some of the people/); assert.match(real, /href="\/"/);
  assert.equal(none.replaceAll('no-such-thing', 'the-long-listen'), real); assert.match(await at('/cms/'), /only for some of the people/);
  for (const p of ['/account/sign-in', '/account/sign-in?to=/articles/', '/account/sign-in?to=https://elsewhere.example/members/x']) assert.ok(!(await b.get(p)).text.includes('only for some'), p);
});

test('the code page shows the address typed, to that browser only, and only while the code works', async () => {
  const site = await startDemo({ origin: ORIGIN }), b = newBrowser(site), other = newBrowser(site); await b.post('/account/email', { email: 'Zed+<i>@example.org', to: '/' });
  await b.post('/account/email', { email: 'zed@exmaple.org', to: PRIVATE }); assert.match((await b.get('/account/code')).text, /<strong>zed@exmaple\.org<\/strong>/);
  assert.match((await b.post('/account/code', { code: '00000000' })).text, /<strong>zed@exmaple\.org/); assert.ok(!(await other.get('/account/code')).text.includes('zed'));
  await b.post('/account/code', { code: site.mail.last('zed@exmaple.org') }); assert.ok(!(await b.get('/account/code')).text.includes('zed'));
});

test('someone who may not open a page can see who they are, go back, or sign in as someone else and get there', async () => {
  const site = await startDemo({ origin: ORIGIN }), b = newBrowser(site); await b.signIn('nora@example.org'); const no = await b.get(PRIVATE + '?a=1&b=2'); assert.equal(no.status, 403);
  assert.match(words(no), /signed in as Nora Finch ?, and this account isn't in a group/); assert.ok(!/Members|Mia/.test(words(no))); assert.match(no.text, /name="to" value="\/members\/articles\/the-long-listen\/\?a=1&amp;b=2"/);
  assert.equal(words(await b.get('/members/articles/no-such-thing/')), words(no));
  const out = await b.post('/account/sign-out', { to: PRIVATE }); assert.equal(out.to, '/account/sign-in?to=' + encodeURIComponent(PRIVATE)); assert.equal((await b.get(PRIVATE)).status, 303);
  assert.equal((await b.post('/account/sign-out', { to: 'https://evil.example/x' })).to, '/account/sign-in?to=%2Faccount'); assert.equal((await b.post('/account/sign-out', { to: '//evil.example/x' })).to, '/account/sign-in?to=%2Faccount');
  const back = await b.signIn('mia@example.org', PRIVATE); assert.equal(back.to, PRIVATE); assert.equal((await b.get(PRIVATE)).status, 200);
});
