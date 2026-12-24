import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createSite } from '../src/content/site-file.js';
import { createAppToken } from '../src/server/github.js';
import { newBrowser, newSite } from './browser.js';

const CONFIG = { backend: { name: 'github', repo: 'o/r' }, collections: [
  { name: 'essays', label_singular: 'Essay', folder: 'content/essays', create: true, fields: [{ name: 'authors', widget: 'relation', collection: 'people', multiple: true }] },
  { name: 'people', folder: 'content/people', extension: 'yml', format: 'yaml' },
  { name: 'fixed', folder: 'content/fixed', create: false },
  { name: 'groups', folder: 'content/groups', extension: 'yml', format: 'yaml' }] };
const CMS = { people: 'people', needs: { groups: 'manage-people' } };
const GROUPS = {
  members: { label: 'Members', gate: '/members/' },
  contributors: { label: 'Contributors', gate: '/contributors/', includes: ['members'], may: ['open-drafts'] },
  curators: { label: 'Curators', gate: '/curators/', includes: ['contributors'], may: ['edit-others'] },
  admins: { label: 'Admins', gate: '/admins/', includes: ['curators'], may: ['manage-people'] }
};
const page = (fields, body = 'Text.') => `---\n${fields}\n---\n${body}\n`;
const FILES = {
  'content/essays/tide.md': page('title: Tide\nauthors: [colin]'),
  'content/essays/lamp.md': page('title: Lamp\nauthors: [ada]'),
  'content/essays/plans.md': page('title: Plans\nauthors: [cleo]\nvisibility: curators'),
  'content/people/colin.yml': 'name: Colin\n', 'content/people/ada.yml': 'name: Ada\n',
  'content/groups/members.yml': 'label: Members\ngate: /members/\n'
};

async function start() {
  const site = newSite({ groups: GROUPS, site: createSite(CMS, CONFIG), files: FILES }), as = {}, ids = {};
  for (const [name, group, entry] of [['ada', 'admins', 'ada'], ['cleo', 'curators', 'cleo'], ['colin', 'contributors', 'colin'], ['mia', 'members', null]]) {
    const id = ids[name] = await site.people.personWithEmail(`${name}@example.org`);
    await site.people.rename(id, name[0].toUpperCase() + name.slice(1));
    await site.people.setGrant({ actor: null, person: id, group, on: true });
    if (entry) await site.people.setEntry({ actor: null, person: id, entry });
    const b = as[name] = newBrowser(site); await b.signIn(`${name}@example.org`);
    const json = r => ({ status: r.status, ...(r.headers.get('content-type').startsWith('application/json') && JSON.parse(r.text)) });
    b.open = async e => json(await b.get('/cms/api/entry/' + e));
    b.save = async (e, text, sha, headers = {}) => json(await b.put('/cms/api/entry/' + e, { text, sha }, headers));
  }
  return { site, hub: site.hub, as, ids };
}

test('a save is a commit and one draft pull request, by the person, without their email', async () => {
  const { hub, as, ids } = await start(), { colin } = as;
  const e = await colin.open('essays/tide');
  assert.deepEqual([e.status, e.draft, e.mayEdit], [200, false, true]);
  const first = await colin.save('essays/tide', e.text + 'More — text ✓\n', e.sha);
  assert.deepEqual([first.status, first.created], [200, true]);
  const second = await colin.save('essays/tide', e.text + 'Again.\n', first.sha);
  assert.equal(second.created, false);
  assert.equal(hub.pulls.length, 1);
  const pr = hub.pulls[0];
  assert.deepEqual([pr.head, pr.draft, pr.title, pr.labels], ['cms/essays/tide', true, 'Edit essay "tide"', ['sveltia-cms/draft']]);
  assert.equal(hub.file('content/essays/tide.md'), FILES['content/essays/tide.md'], 'the site itself is untouched');
  const c = hub.commits.get(hub.branches.get('cms/essays/tide'));
  assert.deepEqual([c.author.name, c.author.email], ['Colin', `${ids.colin}@users.noreply.localhost`]);
  assert.ok(!JSON.stringify([...hub.commits.values(), ...hub.pulls]).includes('colin@example.org'));
  assert.equal((await as.cleo.open('essays/tide')).text, e.text + 'Again.\n', 'others open the draft, not a second copy');
});

test('a stale window gets a conflict, and nothing is overwritten', async () => {
  const { hub, as } = await start(), a = await as.colin.open('essays/tide'), b = await as.cleo.open('essays/tide');
  await as.cleo.save('essays/tide', b.text + 'Cleo.\n', b.sha);
  const r = await as.colin.save('essays/tide', a.text + 'Colin.\n', a.sha);
  assert.deepEqual([r.status, r.conflict], [409, true]);
  assert.match(hub.file('content/essays/tide.md', 'cms/essays/tide'), /Cleo/);
  const both = await as.cleo.open('essays/tide');
  const raced = await Promise.all(['x', 'y'].map(t => as.cleo.save('essays/tide', both.text + t, both.sha)));
  assert.deepEqual(raced.map(r => r.status).sort(), [200, 409]);
});

test('a branch left behind after merging doesn\'t block the next draft', async () => {
  const { hub, as } = await start(), { colin } = as;
  let e = await colin.open('essays/tide');
  await colin.save('essays/tide', page('title: Tide\nauthors: [colin]', 'Two.'), e.sha);
  hub.merge(1);
  hub.push({ 'content/essays/tide.md': page('title: Tide\nauthors: [colin]', 'Three.') });
  e = await colin.open('essays/tide');
  assert.match(e.text, /Three/);
  const r = await colin.save('essays/tide', page('title: Tide\nauthors: [colin]', 'Four.'), e.sha);
  assert.deepEqual([r.status, r.pr.number], [200, 2]);
  hub.close(2);
  assert.match((await colin.open('essays/tide')).text, /Three/, 'a closed draft is over');
});

test('work on a branch that never reached a pull request is still the draft', async () => {
  const { hub, as } = await start(), { colin } = as;
  let e = await colin.open('essays/tide');
  await colin.save('essays/tide', e.text + 'Two.\n', e.sha);
  hub.merge(1);
  hub.push({ 'content/essays/tide.md': e.text + 'Two.\nUnseen.\n' }, undefined, 'cms/essays/tide');
  e = await colin.open('essays/tide');
  assert.match(e.text, /Unseen/);
  assert.equal(e.draft, true);
  await colin.save('essays/tide', e.text + 'Three.\n', e.sha);
  assert.match(hub.file('content/essays/tide.md', 'cms/essays/tide'), /Unseen\.\nThree/);
});

test('who may open and edit what', async () => {
  const { as, site } = await start(), { ada, cleo, colin, mia } = as;
  const table = { 'essays/tide': [[ada, 1], [cleo, 1], [colin, 1], [mia, null]], 'essays/lamp': [[ada, 1], [cleo, 1], [colin, 0], [mia, null]],
    'essays/plans': [[ada, 1], [cleo, 1], [colin, null], [mia, null]], 'people/colin': [[ada, 1], [cleo, 1], [colin, 1]], 'people/ada': [[colin, 0]], 'groups/members': [[ada, 1], [cleo, null], [colin, null]] };
  for (const [e, rows] of Object.entries(table)) for (const [b, may] of rows) {
    const r = await b.open(e);
    assert.equal(r.status === 200 ? Number(r.mayEdit) : null, may, e);
    if (may === 1) continue;
    const saved = await b.save(e, FILES[`content/${e}.${e.startsWith('essays') ? 'md' : 'yml'}`] + 'x: 1\n', r.sha ?? 'x');
    assert.ok([403, 404].includes(saved.status), `${e}: ${saved.status}`);
  }
  assert.equal(site.hub.pulls.length, 0);
  assert.equal((await colin.open('essays/plans')).error, (await colin.open('essays/not-there')).error, 'a restricted entry looks like none');
  assert.equal((await newBrowser(site).get('/cms/api/entry/essays/tide')).status, 401);
});

test('a draft can\'t widen who may see or edit an entry before it\'s reviewed', async () => {
  const { as } = await start(), { cleo, colin } = as;
  const e = await cleo.open('essays/plans');
  await cleo.save('essays/plans', page('title: Plans\nauthors: [cleo, colin]'), e.sha);
  assert.equal((await colin.open('essays/plans')).status, 404);
});

test('new entries: your own, in a collection that takes them, at a name that can\'t point elsewhere', async () => {
  const { hub, as } = await start(), { ada, cleo, colin } = as;
  assert.equal((await colin.save('essays/new', page('title: New\nauthors: [colin]'), null)).status, 200);
  assert.equal(hub.pulls[0].title, 'Add essay "new"');
  assert.match((await colin.save('essays/other', page('title: New\nauthors: [ada]'), null)).error, /Add yourself/);
  assert.equal((await cleo.save('fixed/x', 'text', null)).status, 403);
  assert.equal((await colin.save('essays/new2', page('title: N\nauthors: [colin]\nvisibility: nobody-group'), null)).status, 400);
  for (const slug of ['..%2f..%2fcms', '.github', 'a%2fb', 'a..b', '%2e%2e']) assert.notEqual((await ada.save('essays/' + slug, 'x', null)).status, 200, slug);
  assert.equal(hub.pulls.length, 1);
});

test('a change to a group is checked before it\'s saved', async () => {
  const { as } = await start(), e = await as.ada.open('groups/members');
  assert.match((await as.ada.save('groups/members', 'label: Members\ngate: /members/\nincludes: [admins]\n', e.sha)).error, /circle/);
  assert.equal((await as.ada.save('groups/members', 'label: All members\ngate: /members/\n', e.sha)).status, 200);
});

test('saving from another site is refused; so is saving with no name', async () => {
  const { site, as } = await start(), e = await as.colin.open('essays/tide');
  assert.equal((await as.colin.save('essays/tide', 'x', e.sha, { origin: 'https://evil.example' })).status, 403);
  const id = await site.people.personWithEmail('new@example.org'), b = newBrowser(site);
  await site.people.setGrant({ actor: null, person: id, group: 'curators', on: true });
  await b.signIn('new@example.org');
  assert.match(JSON.parse((await b.put('/cms/api/entry/essays/tide', { text: 'x', sha: e.sha })).text).error, /Add your name/);
});

test('only admins say whose page is whose, and a page has one owner', async () => {
  const { as, ids, hub } = await start();
  assert.equal((await as.colin.post('/account/people', { person: ids.colin, entry: 'ada' })).status, 403);
  assert.equal((await as.ada.post('/account/people', { person: ids.mia, entry: 'colin' })).status, 409);
  assert.equal((await as.ada.post('/account/people', { person: ids.mia, entry: 'nobody' })).status, 400, 'a page that isn\'t there');
  assert.equal((await as.ada.post('/account/people', { person: ids.mia, entry: ':new' })).status, 403, 'nor may someone who can\'t publish make one');
  hub.push({ 'content/people/mia.yml': 'name: Mia\n' }); assert.equal((await as.ada.post('/account/people', { person: ids.mia, entry: 'mia' })).status, 303);
  assert.equal((await as.mia.whoami()).person.entry, 'mia');
});

test('the App\'s token: signed with either kind of key, kept, renewed before it runs out, and never shown', async () => {
  const { hub, site } = await start(), asked = () => hub.asked.length;
  let t = site.clock.now;
  const token = createAppToken({ ...hub.app, fetch: hub.fetch, now: () => t }), before = asked();
  const [a, b] = await Promise.all([token(), token()]);
  assert.equal(a, b); assert.equal(asked(), before + 1);
  t += 54 * 60 * 1000; site.clock.now = t; assert.equal(await token(), a);
  t += 2 * 60 * 1000; site.clock.now = t; assert.notEqual(await token(), a);
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  await assert.rejects(createAppToken({ ...hub.app, privateKey: other, fetch: hub.fetch, now: () => t })(), /refused the site's App \(401\)/);
});
