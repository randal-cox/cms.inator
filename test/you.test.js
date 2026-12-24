import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { createGroups } from '../src/content/groups.js';
import { menuItem } from '../src/content/menu.js';
import { newBrowser, ORIGIN } from './browser.js';

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) await (as[n] = newBrowser(site)).signIn(`${n}@example.org`);
  return { site, as, out: newBrowser(site) };
}
const tabs = text => [...text.matchAll(/href="(\/you\/[a-z]*\/?)"/g)].map(m => m[1]);

test('without signing in: only the two tabs kept in the browser', async () => {
  const { out } = await start();
  for (const t of ['reading', 'appearance']) {
    const r = await out.get(`/you/${t}/`);
    assert.equal(r.status, 200, t);
    assert.deepEqual(tabs(r.text), ['/you/reading/', '/you/appearance/']);
  }
  for (const p of ['/you/', '/you/roles/', '/you/contributing/', '/you/access/', '/you/data.json']) assert.equal((await out.get(p)).to, '/account/sign-in?to=' + encodeURIComponent(p), p);
  assert.equal((await out.get('/you/reading')).to, '/you/reading/');
  for (const p of ['/you/nope/', '/you/reading/x/', '/youth/']) assert.equal((await out.get(p)).status, 404, p);
});

test('each tab says what\'s true of this person, and nothing of anyone else', async () => {
  const { as: { cleo, colin } } = await start('cleo', 'colin');
  assert.match((await cleo.get('/you/')).text, /Signed in as <strong>Cleo Marsh<\/strong>/);
  const roles = (await cleo.get('/you/roles/')).text;
  assert.match(roles, /through/); assert.match(roles, /Publish/); assert.ok(!roles.includes('/account/people'));
  const work = (await colin.get('/you/contributing/')).text;
  assert.match(work, /\/cms\/edit\/articles\//);
  assert.ok(!work.includes('/cms/edit/articles/night-ferry'), 'someone else\'s article');
  const access = (await colin.get('/you/access/')).text;
  assert.match(access, /colin@example\.org/); assert.ok(!access.includes('cleo@example.org'));
  assert.match((await colin.get('/you/')).headers.get('cache-control'), /no-store/);
});

test('where you\'re signed in, with this browser first', async () => {
  const { site, as: { colin } } = await start('colin'), phone = newBrowser(site);
  await phone.signIn('colin@example.org');
  const text = (await colin.get('/you/access/')).text;
  assert.ok(text.indexOf('This browser') > 0 && text.indexOf('This browser') < text.indexOf('Another browser'));
  await phone.post('/account/sign-out');
  assert.ok(!(await colin.get('/you/access/')).text.includes('Another browser'));
});

test('your data is all yours: no one else, and no secrets', async () => {
  const { as: { colin } } = await start('colin', 'cleo'), r = await colin.get('/you/data.json'), data = JSON.parse(r.text);
  assert.equal(data.name, 'Colin Reed'); assert.equal(data.waysToSignIn[0].as, 'colin@example.org');
  assert.equal(data.signedIn.filter(s => s.thisBrowser).length, 1);
  for (const secret of ['cleo', 'token', 'hash', 'actor', colin.jar.get('session')]) assert.ok(!r.text.toLowerCase().includes(secret.toLowerCase()), secret);
});

test('a problem is shown on the tab it happened on', async () => {
  const { as: { colin } } = await start('colin');
  const name = await colin.post('/account/name', { name: '' });
  assert.equal(name.status, 400); assert.match(name.text, /role="alert"/); assert.match(name.text, /<h1>Profile/);
  const last = await colin.post('/account/remove-method', { provider: 'email', subject: 'colin@example.org' });
  assert.equal(last.status, 400); assert.match(last.text, /<h1>Access/);
});

test('a menu item is an address here, or words and a secure address', () => {
  assert.deepEqual(menuItem('/tags/'), { label: null, to: '/tags/' });
  assert.deepEqual(menuItem('Our shop | https://shop.example/'), { label: 'Our shop', to: 'https://shop.example/' });
  for (const bad of ['', 'tags', '//evil.example', '/\\evil.example', 'https://shop.example/', 'X | javascript:alert(1)', 'X | http://shop.example/', '| /tags/']) assert.equal(menuItem(bad), null, bad);
});

test('an admin changes the menu; nobody else can, and a bad address is refused', async () => {
  const { out, as: { ada, cleo } } = await start('ada', 'cleo'), P = '/cms/api/entry/settings/site';
  const nav = async () => (await out.get('/')).text.match(/<nav[\s\S]*?<\/nav>/)[0];
  const e = JSON.parse((await ada.get(P)).text), menu = m => e.text.replace(/^menu:.*$/m, `menu: ${m}`);
  assert.match(await nav(), /Articles[\s\S]*Tags[\s\S]*People[\s\S]*About/);
  assert.ok((await cleo.put(P, { text: menu('[/tags/]'), sha: e.sha })).status >= 400);
  const bad = await ada.put(P, { text: menu('["X | javascript:alert(1)"]'), sha: e.sha });
  assert.equal(bad.status, 400); assert.match(bad.text, /menu can't use/);
  const saved = JSON.parse((await ada.put(P, { text: menu('[/tags/, "Our shop | https://shop.example/", /articles/no-such/, /members/]'), sha: e.sha })).text);
  assert.match(await nav(), /Articles/, 'not until it\'s published');
  assert.equal((await ada.post(P + '/act', null, { json: { action: 'publish', sha: saved.sha } })).status, 200);
  const now = await nav();
  assert.match(now, /Tags[\s\S]*href="https:\/\/shop\.example\/"[\s\S]*Our shop[\s\S]*Members/);
  assert.ok(!/People|no-such/.test(now));
});

test('the You page\'s address can\'t become a gate', () => {
  assert.throws(() => createGroups({ a: { label: 'A', gate: '/you/' } }), /can't be a gate/);
});

test('saving for later is offered only on articles everyone can read', async () => {
  const { out, as: { cleo } } = await start('cleo');
  assert.match((await out.get('/articles/night-ferry/')).text, /data-save="Night ferry"/);
  const gated = await cleo.get('/members/articles/the-long-listen/');
  assert.equal(gated.status, 200); assert.ok(!gated.text.includes('data-save'));
});

test('the way to the CMS is there for people who can use it, and only them', async () => {
  const site = await startDemo({ origin: ORIGIN });
  for (const [who, there] of [['ada', true], ['colin', true], ['mia', false], ['nora', false]]) { const b = newBrowser(site); await b.signIn(`${who}@example.org`); const r = await b.get('/you/'); assert.equal(r.status, 200); assert.equal(r.text.includes('<a href="/cms/">'), there, who); }
});
