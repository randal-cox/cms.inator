// What a review of the whole CMS found, on 23 Dec 2026, each with the case that showed it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { options, works } from '../demo/site/cms/host.js';
import { accessFile } from '../src/content/access.js';
import { readEntry, visibilityOf } from '../src/content/entries.js';
import { createGroups, parseGroup } from '../src/content/groups.js';
import { readFrontMatter, writeFrontMatter, writeYaml } from '../src/content/yaml.js';
import { createContent } from '../src/server/content.js';
import { createAppToken, createRepository } from '../src/server/github.js';
import { buildSite } from '../src/site/build.js';
import { listFiles, readSite } from '../tools/read-site.js';
import { newBrowser, newSite, ORIGIN } from './browser.js';

const s = readSite('demo'), of = n => s.site.collections.find(c => c.name === n), NOW = Date.UTC(2026, 11, 23);
const entry = (c, slug, text) => ({ collection: of(c), slug, entry: readEntry(of(c), text) });
const build = (more, groups = s.groups, o = {}) => buildSite({ ...s, groups, entries: [...s.entries, ...more], render: options.render, works, now: NOW, origin: 'https://example.org', ...o });

async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), hub = site.hub, as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); b.me = await b.whoami();
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null }));
    b.act = async (p, action) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha } }));
  }
  /** The same repository, with GitHub answering as `hook` says, where it says anything. */
  const repository = hook => createRepository({ owner: 'example', repo: 'demo-site', token: createAppToken({ ...hub.app, fetch: hub.fetch }), wait: async () => {}, fetch: async (u, i = {}) => await hook(i.method ?? 'GET', decodeURIComponent(new URL(u).pathname.replace('/repos/example/demo-site', '')), i) ?? hub.fetch(u, i) });
  const index = Object.entries(hub.commits.get(hub.branches.get('main')).files).flatMap(([p, text]) => { const at = s.site.entryAt(p); return at ? [{ collection: at.collection.name, slug: at.slug, text }] : []; });
  const content = (repo = site.repository) => createContent({ site: s.site, groups: site.groups, repository: repo, index: async () => index, now: () => NOW, authorEmail: () => 'x@example.org' });
  return { site, hub, as, repository, content };
}
const no = (status, message) => new Response(JSON.stringify({ message }), { status });
const FERRY = { collection: 'articles', slug: 'night-ferry', path: 'content/articles/night-ferry.md' }, by = { name: 'A', email: 'a@example.org' };

test('however "visibility" is written, a restricted entry is never public', () => {
  const read = fm => visibilityOf(readEntry(of('articles'), `---\n${fm}\n---\nText`)), shut = v => v.kind === 'groups' && !v.groups.length;
  for (const fm of ['visibility:\n\n  - curators', 'visibility:\n\n- curators', 'visibility:\n# who\n- curators', 'visibility:\n# who\n  - curators', '"visibility": curators', "'visibility': [curators]", '  title: x\n  visibility: curators', '? visibility\n: curators', 'Visibility: curators', 'visiblity: curators', 'visibilty: curators', 'visability: curators', 'visibiltiy: curators', 'visibility_: curators', 'title: x\n{visibility: curators}'])
    { const v = read(fm); assert.ok(v.kind === 'groups', fm); assert.ok(shut(v) || v.groups[0] === 'curators', fm); }
  assert.deepEqual(read('visibility:\n\n  - curators').groups, ['curators'], 'a gap in a list is still a list');
  for (const text of [' ---\nvisibility: curators\n---\nText', '\n---\nvisibility: curators\n---\nText', '---\nvisibility: curators\nText', '+++\nvisibility = "curators"\n+++\nText']) assert.ok(shut(visibilityOf(readEntry(of('articles'), text))), text);
  for (const fm of ['title: x', 'visible: yes', 'vision: far', '# note\n\ntitle: x\n# another', 'title: x\nvisibility:']) assert.equal(read(fm).kind, 'public', fm);
  assert.equal(visibilityOf(readEntry(of('articles'), 'Just text.\n\n---\n\nMore.')).kind, 'public');
  const { files, problems } = build([entry('articles', 'zz', '---\ntitle: Z\n"visibility": curators\n---\nText')]);
  assert.match(problems.join(), /articles\/zz: "visibility" can't be told for sure, because of the line: "visibility": curators/); assert.ok(!files.has('/articles/zz/index.html'));
});

test('a gate can\'t vanish because of how it\'s written', () => {
  for (const t of ['label: M\n"gate": /members/', 'label: M\ngate:', 'label: M\n  gate: /x/\nmay: []', ' label: M\n gate: /members/']) assert.throws(() => parseGroup('m', t), /Group "m"/, t);
  assert.throws(() => parseGroup('m', 'label: M\ngate:\n\n  /members/'));
});

test('a change to an empty field, or a list with gaps, is still YAML', () => {
  const set = (fm, c) => writeFrontMatter(`---\n${fm}\n---\n`, c);
  assert.equal(set('visibility:', { visibility: 'members' }), '---\nvisibility: members\n---\n'); assert.equal(set('tags:  # none', { tags: ['a', 'c'] }), '---\ntags:  [a, c] # none\n---\n');
  assert.equal(set('tags:\n\n  - a\ntitle: x', { tags: ['b'] }), '---\ntags:\n  - b\ntitle: x\n---\n', 'none of the old list is left behind');
  assert.throws(() => writeYaml('tags:\n# why\n- a\n', { tags: ['b'] }), /as is/, 'a comment inside is kept, so it isn\'t changed here');
  for (const v of ['x', 3, true, ['a'], 'two\nlines']) assert.deepEqual(readFrontMatter(set('k:', { k: v })).values.k, v);
});

test('someone who manages people can\'t take that away from themselves', async () => {
  const { as: { ada }, hub } = await start('ada'), at = 'groups/admins', { text } = await ada.open(at);
  const r = await ada.save(at, text.replace('manage-people', 'edit-others')); assert.equal(r.status, 409); assert.match(r.error, /stop you managing people/);
  // Saved before this was asked, or on GitHub: it's asked again when it's published.
  await ada.save(at, text + '\n# a note\n'); hub.push({ 'content/groups/admins.yml': text.replace('manage-people', 'edit-others') + '\n# a note\n' }, undefined, 'cms/groups/admins');
  assert.equal((await ada.act(at, 'publish')).status, 409); assert.match(hub.file('content/groups/admins.yml'), /manage-people/);
});

test('one area inside another: only for people in both, everywhere', () => {
  const groups = createGroups({ ...s.groups.definitions, trustees: { label: 'Trustees', gate: '/members/trustees/', includes: ['members'] }, guests: { label: 'Guests', gate: '/members/guests/' } });
  assert.deepEqual(accessFile(groups).gates.find(g => g.path === '/members/guests/').groups, [], 'a guest who isn\'t a member can\'t get there');
  assert.ok(accessFile(groups).gates.find(g => g.path === '/members/trustees/').groups.includes('trustees'));
  const { files, copies } = build([entry('articles', 'merger', '---\ntitle: The merger\ntags: [maps]\nvisibility: trustees\nimage: /uploads/secret-10x10-0123456789abcdef.png\n---\nText')], groups);
  assert.ok(files.has('/members/trustees/articles/merger/index.html'));
  for (const [p, t] of files) if (!p.startsWith('/members/trustees/')) assert.ok(!t.includes('merger'), p);
  assert.deepEqual([...copies.keys()].filter(k => k.includes('secret')), ['/members/trustees/uploads/secret-10x10-0123456789abcdef.png']);
});

test('the log: nobody who has left is named by their byline, and nobody here is called gone', async () => {
  const { site, as: { ada, wren } } = await start('ada', 'wren'), log = async () => (await ada.get('/cms/activity?show=people')).text;
  assert.match(await log(), /<strong>wren<\/strong>/); await site.people.remove({ actor: ada.me.person.id, person: wren.me.person.id }); assert.ok(!(await log()).includes('wren'));
  const id = await site.people.personWithEmail('zed@example.org'); await site.people.setGrant({ actor: null, person: id, group: 'admins', on: true }); await site.people.setGrant({ actor: id, person: ada.me.person.id, group: 'members', on: true });
  const t = await log(); assert.match(t, /Someone with no name yet/); assert.match(t, /gave someone with no name yet/);
});

test('signing in after being signed out on a form leads to a page', async () => {
  const site = newSite();
  for (const [form, page] of [['/account/name', '/you/'], ['/account/remove-method', '/you/access/'], ['/account/people', '/account/people']]) {
    const b = newBrowser(site), r = await b.post(form, { name: 'x' }); assert.equal(decodeURIComponent(r.to), `/account/sign-in?to=${page}`);
  }
  const b = newBrowser(site); assert.match((await b.signIn('a@example.org', `blob:${ORIGIN}/x`)).to, /^\/(account|you)/);
});

test('two people starting a draft at once: one is told, and nothing is lost', async () => {
  const { hub, repository } = await start(), plain = repository(() => null), { text, sha } = await plain.load(FERRY);
  await plain.save({ ...FERRY, text: text + 'old', sha, author: by }); await plain.discard(FERRY); assert.ok(!hub.branches.has('cms/articles/night-ferry'));
  let early = true;   // with no branch there at all
  await assert.rejects(repository(async (m, p) => { if (early && m === 'POST' && p === '/git/refs') { early = false; await plain.save({ ...FERRY, text: text + 'A', sha, author: by }); } }).save({ ...FERRY, text: text + 'B', sha, author: by }), { name: 'SaveConflict' });
  assert.equal((await plain.load(FERRY)).text, text + 'A'); await plain.discard(FERRY);
  for (const when of [/^(POST \/git\/commits|PATCH \/git)/, /^PUT \/contents/]) {
    hub.branches.set('cms/articles/night-ferry', hub.pulls.at(-1).headSha);   // left behind, as when it's closed on GitHub
    let first = true;
    const slow = repository(async (m, p) => { if (first && when.test(`${m} ${p}`)) { first = false; await plain.save({ ...FERRY, text: text + 'A', sha, author: by }); } });
    await assert.rejects(slow.save({ ...FERRY, text: text + 'B', sha, author: by }), { name: 'SaveConflict' }, String(when));
    assert.equal((await plain.load(FERRY)).text, text + 'A'); assert.equal(hub.pulls.filter(p => p.state === 'open').length, 1); await plain.discard(FERRY);
  }
});

test('GitHub tidied the branch itself, or needed a moment: it\'s published, and says so', async () => {
  const { hub, repository, content, as: { cleo } } = await start('cleo'); let busy = 2;
  const repo = repository((m, p) => { if (m === 'DELETE') return no(422, 'Reference does not exist'); if (p.endsWith('/merge') && busy-- > 0) return busy ? no(405, 'Base branch was modified. Review and try the merge again.') : no(409, 'Head branch was modified. Review and try the merge again.'); });
  const { sha } = await repo.load(FERRY); assert.equal((await content(repo).act(cleo.me, 'articles', 'night-ferry', { action: 'unpublish', sha })).onSite, 'off'); assert.match(hub.file(FERRY.path), /draft: true/);
  // The branch it couldn't delete doesn't get in the way.
  const now = await repo.load(FERRY); assert.equal(now.draft, false); assert.equal((await repo.save({ ...FERRY, text: now.text + 'x', sha: now.sha, author: by })).created, true);
});

test('taking something off the site that doesn\'t work leaves no draft that would do the opposite', async () => {
  const { hub, repository, content, as: { cleo } } = await start('cleo');
  const act = async say => { const repo = repository((m, p) => (p.endsWith('/merge') ? no(405, say) : null)), { sha } = await repo.load(FERRY); return content(repo).act(cleo.me, 'articles', 'night-ferry', { action: 'unpublish', sha }); };
  await assert.rejects(act('Base branch was modified.'), /busy/); await assert.rejects(act('At least 1 approving review is required'), /approving review/);
  const e = await cleo.open('articles/night-ferry'); assert.deepEqual([e.draft, e.onSite], [false, 'published']); assert.ok(e.actions.includes('unpublish')); assert.ok(!hub.pulls.some(p => p.state === 'open'));
});

test('a save cut short doesn\'t block the entry', async () => {
  const { hub, repository, as: { cleo } } = await start('cleo'), { text, sha } = await repository(() => null).load(FERRY), at = 'articles/night-ferry';
  await assert.rejects(repository((m, p) => (m === 'PUT' && p.startsWith('/contents') ? no(502, 'Bad gateway') : null)).save({ ...FERRY, text: text + 'x', sha, author: by }));
  assert.ok(hub.branches.has('cms/articles/night-ferry')); let e = await cleo.open(at); assert.equal(e.draft, false); assert.ok(e.actions.includes('unpublish'));
  // Cut short later, once there were words in it: those are kept, and it can be set aside.
  await assert.rejects(repository((m, p) => (m === 'POST' && p === '/pulls' ? no(502, 'Bad gateway') : null)).save({ ...FERRY, text: text + 'x', sha, author: by }));
  e = await cleo.open(at); assert.deepEqual([e.draft, e.actions], [true, ['discard']]); assert.equal((await cleo.act(at, 'discard')).draft, false);
  assert.equal(hub.pulls.length, 1); assert.equal(hub.file(FERRY.path, hub.pulls[0].headSha), text + 'x', 'its pull request keeps the words');
});

test('a pull request from someone\'s own copy isn\'t a draft here', async () => {
  const { hub, repository, as: { cleo } } = await start('cleo'), theirs = number => hub.pulls.push({ number, title: 'x', body: '', head: 'cms/articles/night-ferry', from: 'stranger/demo-site', base: 'main', draft: false, state: 'open', labels: [], headSha: 'f'.repeat(40) });
  theirs(1); assert.deepEqual(await repository(() => null).drafts(), []);
  assert.equal((await cleo.open('articles/night-ferry')).draft, false);
  assert.ok(!/stranger/.test((await cleo.get('/cms/')).text)); const r = await cleo.save('articles/night-ferry', (await cleo.open('articles/night-ferry')).text + 'x'); assert.equal(r.status, 200); assert.equal(r.pr.number, 2);
  theirs(3); assert.equal((await cleo.open('articles/night-ferry')).pr.number, 2);
});

test('a picture in an entry newer than the last build is still only for those who may see it', async () => {
  const { hub, content, as: { cleo, ada } } = await start('cleo', 'ada'), name = 'merger-10x10-0123456789abcdef.png', { path } = FERRY;
  hub.push({ [`static/uploads/${name}`]: 'x', 'content/articles/deal.md': `---\ntitle: Deal\nauthors: [ada]\nvisibility: studio\nimage: /uploads/${name}\n---\nText\n` }); assert.ok(path);
  assert.ok(!(await content().media(cleo.me)).some(p => p.name === name)); await assert.rejects(content().picture(cleo.me, '-', '-', name), { status: 404 });
  assert.ok((await content().media(ada.me)).some(p => p.name === name));
});

test('smaller things on public pages', () => {
  const { files, problems, copies } = build([
    entry('people', 'zed', 'name: Zed Secret\nvisibility: members\n'), entry('tags', 'hush', '---\ntitle: Hush\nvisibility: members\n---\nText'), entry('people', 'una', 'name: Una\nvisibility: unlisted\n'),
    entry('articles', 'odd', '---\ntitle: Odd\npublished: 2026-12-22\nauthors: [zed, ada]\ntags: [maps, hush]\nimage: https://cdn.example/a.jpg\n---\n1910 was the year. 3. kept\n\n1. First\n- Second\n\n{figure /uploads/a-day-of-tide-1600x1000-730eddabba09c3c4.png | caption:"Then {cite marsh-1987-tides} now" | credit:"Bo"}\n\n![a](/uploads/café.jpg)')
  ], s.groups, { pictures: [...listFiles('demo/static/uploads').map(f => 'static/uploads/' + f), 'static/uploads/café.jpg'] });
  assert.deepEqual(problems, []); const page = files.get('/articles/odd/index.html'), found = JSON.parse(files.get('/search.json')).find(e => e.url === '/articles/odd/');
  assert.equal(found.text, '1910 was the year. 3. kept First Second !a'); assert.equal(found.with, 'Ada Quill Maps');
  assert.match(page, /og:image" content="https:\/\/cdn\.example\/a\.jpg"/); assert.match(page, /By <a[^>]*>Ada Quill<\/a> ·/); assert.ok(!/zed|hush/i.test(page)); assert.ok(!files.get('/feed.xml').includes('zed'));
  assert.ok(copies.has('/uploads/café.jpg')); assert.match(page, /src="\/uploads\/caf%C3%A9\.jpg"/);
  for (const p of ['/members/people/zed/', '/members/tags/hush/', '/people/una/']) { assert.ok(files.has(p + 'index.html'), p); assert.match(files.get(p + 'index.html'), /noindex/); }
  const front = files.get('/members/index.html'); for (const [, p] of front.matchAll(/(?:href|src)="(\/members\/[^"]+)"/g)) assert.ok(files.has(p) || files.has(p + 'index.html'), p);
  for (const p of ['/people/index.html', '/tags/index.html', '/sitemap.xml']) assert.ok(!/zed|hush|una\b/i.test(files.get(p)), p);
});
