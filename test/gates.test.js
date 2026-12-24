import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server/app.js';
import { createGroups } from '../src/content/groups.js';
import { newBrowser, newSite, GROUPS, ORIGIN } from './browser.js';

async function withPeople() {
  const site = newSite(), ids = {};
  for (const [name, group] of [['ada', 'admins'], ['cleo', 'curators'], ['mia', 'members'], ['nora', null]]) {
    ids[name] = await site.people.personWithEmail(`${name}@example.org`);
    if (group) await site.people.setGrant({ actor: null, person: ids[name], group, on: true });
  }
  const as = async name => { const b = newBrowser(site); await b.signIn(`${name}@example.org`); return b; };
  return { site, ids, as };
}

test('who can open what', async () => {
  const { site, as } = await withPeople(), out = newBrowser(site);
  const table = { ada: [200, 200, 200], cleo: [200, 200, 403], mia: [200, 403, 403], nora: [403, 403, 403] };
  for (const [name, expected] of Object.entries(table)) {
    const b = await as(name), got = [];
    for (const p of ['/members/', '/curators/x.html', '/admins/']) got.push((await b.get(p)).status);
    assert.deepEqual(got, expected, name);
  }
  assert.equal((await out.get('/')).text, 'FILE /');
  site.served.length = 0;
  for (const p of ['/members/', '/members', '/MEMBERS/x', '/%6dembers/', '/members%3F', '/members%23', '/a//members/', '/a/..%2fmembers/', '/%256dembers/']) assert.notEqual((await out.get(p)).status, 200, p);
  assert.deepEqual(site.served, [], 'the files were never even asked for');
});

test('gated pages are never cached; public ones keep their caching', async () => {
  const { as } = await withPeople(), b = await as('mia');
  assert.equal((await b.get('/members/')).headers.get('cache-control'), 'private, no-store');
  assert.equal((await b.get('/')).headers.get('cache-control'), 'public, max-age=3600');
});

test('an admin changes a group and it works at once, and is recorded', async () => {
  const { site, ids, as } = await withPeople(), ada = await as('ada'), nora = await as('nora');
  await ada.post('/account/people', { person: ids.nora, group: 'curators', on: '1' });
  assert.equal((await nora.get('/curators/')).status, 200);
  assert.deepEqual((await nora.whoami()).may, ['mark-ready']);
  await ada.post('/account/people', { person: ids.nora, group: 'curators', on: '' });
  assert.equal((await nora.get('/curators/')).status, 403);
  const log = (await site.db.prepare('SELECT actor, action, detail FROM access_log WHERE actor IS NOT NULL ORDER BY id').all()).results;
  assert.deepEqual(log, [{ actor: ids.ada, action: 'grant', detail: 'curators' }, { actor: ids.ada, action: 'revoke', detail: 'curators' }]);
});

test('only people who may manage people can, and there is always one left', async () => {
  const { site, ids, as } = await withPeople(), ada = await as('ada'), cleo = await as('cleo');
  assert.equal((await cleo.get('/account/people')).status, 403);
  assert.equal((await cleo.post('/account/people', { person: ids.cleo, group: 'admins', on: '1' })).status, 403);
  assert.equal((await ada.post('/account/people', { person: ids.ada, group: 'admins', on: '', sure: '1' })).status, 409);
  await site.people.setGrant({ actor: null, person: ids.cleo, group: 'admins', on: true });
  const both = await Promise.allSettled([ids.ada, ids.cleo].map(person => site.people.setGrant({ actor: null, person, group: 'admins', on: false })));
  assert.deepEqual(both.map(r => r.status).sort(), ['fulfilled', 'rejected']);
});

test('forms from another site are refused', async () => {
  const { ids, as } = await withPeople(), ada = await as('ada');
  for (const origin of ['https://evil.example', 'null', '']) assert.equal((await ada.post('/account/people', { person: ids.nora, group: 'admins', on: '1' }, { headers: { origin } })).status, 403);
});

test('names are shown as text, never as HTML', async () => {
  const { as } = await withPeople(), mia = await as('mia'), ada = await as('ada');
  await mia.post('/account/name', { name: '<img src=x onerror=alert(1)>"' });
  for (const page of [await mia.get('/you/'), await ada.get('/account/people')]) { assert.ok(!page.text.includes('<img')); assert.ok(page.text.includes('&lt;img')); }
  assert.match((await mia.get('/you/')).headers.get('content-security-policy'), /default-src 'none'/);
});

test('the simulator can\'t be reached from a deployed site', async () => {
  // Nothing the app loads, however indirectly, comes from the simulator or from Node.
  // Words in quotes, such as a form field called "from", aren't imports, and no string runs over a line. Every way of writing one is still caught:
  const LOADS = /(?<!['"])\b(?:from|import)\s*\(?\s*['"]([^'"\n]+)['"]/g, loads = s => [...s.matchAll(LOADS)].map(m => m[1]);
  for (const s of ["import a from './x.js'", 'import {a}from"./x.js"', "import './x.js'", "await import('./x.js')", "export * from './x.js'", "import {\n  a\n} from\n './x.js'"]) assert.deepEqual(loads(s), ['./x.js'], s);
  const seen = new Set(), walk = f => {
    if (seen.has(f)) return; seen.add(f);
    for (const spec of loads(fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, ''))) { assert.ok(spec.startsWith('.'), `${f} loads ${spec}`); walk(path.resolve(path.dirname(f), spec)); }
  };
  walk(path.resolve('src/server/app.js'));
  assert.ok(seen.size >= 6);
  assert.ok(![...seen].some(f => f.includes(`${path.sep}sim${path.sep}`)));
  const { site } = await withPeople();
  assert.equal(await (await site.app.fetch(new Request(ORIGIN + '/sim/mail'))).text(), 'FILE /sim/mail', 'to the app it is an address like any other');
});

test('a real site must use https, and its cookies are locked to it', async () => {
  const o = { groups: createGroups(GROUPS), assets: { fetch: async () => new Response('') }, mailer: { send: async () => {} }, db: newSite().db };
  assert.throws(() => createApp({ ...o, origin: 'http://example.org' }), /https/);
  assert.throws(() => createApp({ ...o, origin: 'https://example.org/' }), /only the site's address/);
  const app = createApp({ ...o, origin: 'https://example.org' });
  const r = await app.fetch(new Request('https://example.org/account/email', { method: 'POST', headers: { origin: 'https://example.org' }, body: new URLSearchParams({ email: 'a@example.org' }) }));
  assert.match(r.headers.getSetCookie()[0], /^__Host-flow=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
});

test('when something breaks, the page says nothing about why', async t => {
  const { site } = await withPeople(), b = newBrowser(site);
  t.mock.method(console, 'error', () => {});
  site.db.close();
  b.jar.set('session', 'x');
  const r = await b.get('/members/');
  assert.equal(r.status, 500);
  assert.doesNotMatch(r.text, /D1|SQL|database/i);
});
