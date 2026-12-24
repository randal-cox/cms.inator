import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { findLeaks } from '../src/content/leaks.js';
import { readSite } from '../tools/read-site.js';
import { buildSite } from '../src/site/build.js';
import { readEntry } from '../src/content/entries.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../tools/cli.js';
import { newBrowser, ORIGIN } from './browser.js';

const NOW = Date.UTC(2026, 11, 23), NEW = '---\ntitle: A fine new thing\nauthors: [AUTHOR]\ntags: [maps]\n---\n\nHello.\n';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`);
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text, sha = null) => json(await b.put('/cms/api/entry/' + p, { text, sha }));
    b.act = async (p, action, sha) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: sha ?? (await b.open(p)).sha } }));
  }
  return { site, hub: site.hub, as, out: newBrowser(site) };
}
const P = 'articles/fine', PAGE = '/articles/fine/';

test('from a contributor\'s draft to the front page: submit, approve, publish', async () => {
  const { hub, out, as: { colin, cleo } } = await start('colin', 'cleo');
  assert.deepEqual((await colin.save(P, NEW.replace('AUTHOR', 'colin'))).actions, ['submit', 'discard']);
  assert.equal((await out.get(PAGE)).status, 404);
  assert.deepEqual((await colin.act(P, 'submit')).actions, ['return', 'discard'], 'a contributor can\'t approve or publish');
  for (const a of ['approve', 'publish']) assert.equal((await colin.act(P, a)).status, 409);
  assert.equal((await cleo.act(P, 'approve')).pr.stage, 'ready');
  const done = await cleo.act(P, 'publish');
  assert.deepEqual([done.status, done.onSite, done.address, done.draft], [200, 'published', PAGE, false]);
  assert.match((await out.get('/')).text, /A fine new thing/);
  assert.match((await out.get('/tags/maps/')).text, /A fine new thing/);
  assert.match(hub.file('content/articles/fine.md'), /^published: \d{4}-\d\d-\d\d$/m, 'dated the day it was published');
  assert.ok(!hub.branches.has('cms/articles/fine'));
  assert.equal((await colin.open(P + '/history')).versions.at(-1).by, 'Colin Reed', 'its writer is still in the history');
});

test('a staff writer publishes their own work, and nobody else\'s', async () => {
  const { as: { wren, colin } } = await start('wren', 'colin');
  await wren.save(P, NEW.replace('AUTHOR', 'wren'));
  assert.equal((await wren.act(P, 'publish')).onSite, 'published');
  await colin.save('articles/his', NEW.replace('AUTHOR', 'colin'));
  assert.deepEqual((await wren.open('articles/his')).actions, []);
  assert.equal((await wren.act('articles/his', 'publish')).status, 403);
  assert.equal((await wren.act('articles/breakfast-at-four', 'unpublish')).status, 403);
});

test('what\'s published is what the publisher saw', async () => {
  const { hub, out, as: { cleo, colin } } = await start('cleo', 'colin');
  await colin.save(P, NEW.replace('AUTHOR', 'colin')); await colin.act(P, 'submit');
  const seen = await cleo.open(P); await cleo.act(P, 'approve');
  const other = await cleo.post(`/cms/api/entry/${P}/act`, null, { json: { action: 'publish', sha: seen.sha }, headers: { origin: 'https://evil.example' } });
  assert.equal(other.status, 403, 'not from another website');
  await colin.save(P, seen.text + 'Sneaked in.\n', seen.sha);
  assert.equal((await cleo.open(P)).pr.stage, 'review', 'a change after approval needs approving again');
  for (const x of ['approve', 'return', 'discard']) assert.equal((await cleo.act(P, x, seen.sha)).conflict, true, x);
  assert.equal((await cleo.act(P, 'publish', seen.sha)).conflict, true);
  hub.push({ 'content/groups/members.yml': 'label: Members\nmay: [manage-people]\n' }, undefined, 'cms/articles/fine');
  const r = await cleo.act(P, 'publish');
  assert.equal(r.status, 409); assert.match(r.error, /also changes other files/); assert.doesNotMatch(r.error, /members\.yml/);
  assert.equal((await out.get(PAGE)).status, 404);
});

test('taking an entry off the site and putting it back; a draft set aside changes nothing', async () => {
  const { hub, out, as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', before = hub.file(`content/${p}.md`);
  assert.equal((await cleo.act(p, 'unpublish')).onSite, 'off');
  assert.equal((await out.get(`/${p}/`)).status, 404);
  assert.ok(!(await out.get('/')).text.includes('Night ferry')); assert.ok(!(await out.get('/search.json')).text.includes('Night ferry'));
  assert.equal((await cleo.act(p, 'republish')).onSite, 'published');
  assert.equal(hub.file(`content/${p}.md`), before);
  const e = await cleo.open(p); await cleo.save(p, e.text + 'x\n', e.sha);
  assert.equal((await cleo.act(p, 'discard')).draft, false);
  assert.equal((await cleo.open(p)).text, before);
});

test('two changes that clash aren\'t merged over each other', async () => {
  const { hub, as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', e = await cleo.open(p);
  await cleo.save(p, e.text + 'Mine.\n', e.sha);
  hub.push({ [`content/${p}.md`]: e.text + 'Theirs.\n' });
  const r = await cleo.act(p, 'publish');
  assert.equal(r.status, 409); assert.match(r.error, /changed on the site, outside this draft.*bring the two together/);
  assert.match(hub.file(`content/${p}.md`), /Theirs/);
});

test('publishing a role changes what its people may do, at once; a role with a mistake can\'t be saved', async () => {
  const { site, as: { ada, colin } } = await start('ada', 'colin'), p = 'groups/contributors', e = await ada.open(p);
  assert.equal((await colin.open('articles/night-ferry')).mayEdit, false);
  assert.equal((await ada.save(p, e.text.replace('open-drafts', 'open-drafts, fly'), e.sha)).status, 400);
  await ada.save(p, e.text.replace('[open-drafts]', '[open-drafts, edit-others]'), e.sha);
  assert.equal((await colin.open('articles/night-ferry')).mayEdit, false, 'not until it\'s published');
  await ada.act(p, 'publish');
  assert.equal((await colin.open('articles/night-ferry')).mayEdit, true);
  assert.ok(site.groups.permissions(['contributors']).includes('edit-others'));
});

test('the public site names nothing scheduled, taken off, or restricted, and has no broken links', async () => {
  const s = readSite('demo'), text = md => md.replace(/</g, '&lt;'), { files, copies, problems } = buildSite({ ...s, render: text, now: NOW, origin: 'https://example.org' });
  assert.deepEqual(problems, []);
  assert.deepEqual(findLeaks({ ...s, files: [...files].map(([path, t]) => ({ path, text: t })) }), []);
  const all = [...files.values()].join('\n');
  for (const t of ['First swim', 'Ten best anchors']) assert.ok(!all.includes(t), t);
  const open = [...files].filter(([p]) => !s.groups.gatesFor(p).length).map(([, t]) => t).join('\n');
  for (const t of ['The long listen', 'Studio notes', 'Plans for the spring', 'How we edit']) assert.ok(!open.includes(t), t);
  assert.ok(files.get('/members/index.html').includes('The long listen'));
  const lists = ['/index.html', '/articles/index.html', '/sitemap.xml', '/feed.xml', '/search.json'].map(p => files.get(p)).join('');
  assert.ok(!lists.includes('press-notes')); assert.ok(files.get('/articles/press-notes/index.html').includes('noindex'));
  for (const [page, t] of files) for (const [, to] of t.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) if (!/^\/(account|cms|theme|you)\b/.test(to)) assert.ok(files.has(to.endsWith('/') ? to + 'index.html' : to) || copies.has(to), `${page} → ${to}`);
  assert.ok(buildSite({ ...s, render: text, now: Date.UTC(2027, 0, 2), origin: 'https://example.org' }).files.has('/articles/first-swim-of-the-year/index.html'), 'and the scheduled one appears on its day');
});

test('an entry\'s own words and fields can\'t break out of the page, or say it\'s public', () => {
  const s = readSite('demo'), of = s.site.collection('articles');
  const make = (fields, body) => buildSite({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', entry: readEntry(of, `---\n${fields}\n---\n${body}`) }], render: x => x.replace(/</g, '&lt;'), now: NOW, origin: 'https://example.org' }).files;
  const f = make('title: "<script>x</script>\\"onload=1"\nexcerpt: "<img src=x>"\npublished: 2026-12-20', '<script>y</script>');
  for (const p of ['/index.html', '/articles/odd/index.html', '/feed.xml']) assert.ok(!/<script>|<img src=x|"onload/.test(f.get(p)), p);
  const g = make('title: Hidden thing\nvisibility: members\nlisted: true\ngate:\naddress: /articles/odd/\nkind: articles', 'x');
  assert.ok(![...g].some(([p, t]) => !p.startsWith('/members/') && t.includes('Hidden thing')));
  assert.ok(!make('title: Unclear date\npublished: next week', 'x').has('/articles/odd/index.html'), 'a date that can\'t be read isn\'t published');
});

test('the back office shows each person only their part, and lets an admin add people', async () => {
  const { as: { ada, colin, cleo }, out } = await start('ada', 'colin', 'cleo');
  for (const p of ['/cms/roles', '/cms/activity', '/account/people']) { assert.equal((await colin.get(p)).status, 403, p); assert.equal((await ada.get(p)).status, 200, p); }
  assert.equal((await colin.get('/cms/content/groups')).status, 404);
  const list = (await colin.get('/cms/content/articles')).text;
  assert.ok(list.includes('First swim') && !list.includes('Plans for the spring'));
  const found = (await cleo.get('/cms/content/articles?tag=food&author=ada&status=published')).text;
  assert.ok(found.includes('Letter from the tide mill') && !found.includes('Breakfast at four'));
  assert.ok(!(await cleo.get('/cms/content/articles?q=%22%3E%3Cscript%3E&status=constructor')).text.includes('"><script>'));
  await ada.post('/account/people', { name: 'Pip New', email: 'pip@example.org', group: 'writers' });
  await out.signIn('pip@example.org');
  assert.deepEqual((await out.whoami()).person.name, 'Pip New');
  assert.match((await ada.get('/cms/activity')).text, /Ada Quill<\/a><\/td><td>gave Pip New the role <strong>Staff writers/);
  assert.equal((await ada.post('/account/people', { name: 'X', email: 'pip@example.org', group: '' })).status, 409);
});

test('the build command writes the site, and never empties a folder it didn\'t make', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-')), log = [], at = d => run(['build', path.join(tmp, d), '--root', 'demo', '--origin', 'https://example.org', '--render', 'site/cms/host.js'], { log: x => log.push(x) });
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  assert.equal(await at('out'), 0, log.join()); assert.equal(await at('out'), 0, 'again');
  for (const f of ['index.html', 'tags/maps/index.html', 'theme/theme.css', 'feed.xml']) assert.ok(fs.existsSync(path.join(tmp, 'out', f)), f);
  fs.mkdirSync(path.join(tmp, 'mine')); fs.writeFileSync(path.join(tmp, 'mine/keep.txt'), 'x');
  assert.equal(await at('mine'), 1); assert.ok(fs.existsSync(path.join(tmp, 'mine/keep.txt')));
});

test('pages made on demand are the pages a build makes', async () => {
  const { options, works } = await import('../demo/site/cms/host.js'), o = { ...readSite('demo'), render: options.render, works, now: NOW, origin: 'https://example.org' }, all = buildSite(o).files, some = buildSite({ ...o, lazy: true }).files;
  assert.deepEqual([...some.keys()].sort(), [...all.keys()].sort());
  for (const [path, text] of all) { assert.equal(typeof text, 'string'); assert.equal(some.get(path), text, path); }
  assert.equal(some.get('/nowhere'), undefined);
});

test('a draft takes in what changed on the site since, in one step, and can then be published', async () => {
  const { hub, out, as: { cleo, colin } } = await start('cleo', 'colin'), p = 'articles/night-ferry', path = `content/${p}.md`, e = await cleo.open(p), branch = 'cms/articles/night-ferry';
  assert.equal(e.apart, null); const mine = await cleo.save(p, e.text + '\nMine.\n', e.sha); assert.equal((await cleo.open(p)).apart, null, 'nothing has changed there');
  const theirs = e.text.replace(/\n---\n/, '\n---\nTheirs.\n\n'); hub.push({ [path]: theirs, 'content/pages/other.md': 'x' });
  const now = await cleo.open(p); assert.deepEqual([now.apart.base, now.apart.text, now.sha], [e.text, theirs, mine.sha]);
  const both = theirs + '\nMine.\n', put = (joins, sha = mine.sha, text = both) => cleo.put('/cms/api/entry/' + p, { text, sha, joins });
  hub.push({ 'static/uploads/new.svg': '<svg/>' }, undefined, branch);   // the draft's own new picture
  // Not over a draft that's moved, a site that's moved, or with a version that isn't the site's.
  const tip = hub.branches.get(branch); for (const [j, s, code] of [['0'.repeat(40), mine.sha, 409], [now.apart.sha, e.sha, 409], ['x', mine.sha, 400], [{}, mine.sha, 400]]) assert.equal((await put(j, s)).status, code);
  assert.equal(hub.branches.get(branch), tip); const r = await put(now.apart.sha); assert.equal(r.status, 200, r.text);
  assert.equal(hub.file(path, branch), both); assert.equal(hub.file('content/pages/other.md', branch), 'x', 'the rest is the site\'s'); assert.equal(hub.file('static/uploads/new.svg', branch), '<svg/>', 'and the draft\'s pictures stay'); assert.deepEqual(hub.commits.get(hub.branches.get(branch)).parents, [tip, hub.branches.get('main')]);
  const after = await cleo.open(p); assert.equal(after.apart, null); assert.equal((await cleo.act(p, 'publish')).draft, false); assert.equal(hub.file(path), both); assert.equal(hub.file('content/pages/other.md'), 'x');
});

test('bringing them together needs an approval again, and is refused where the draft touches other files', async () => {
  const { hub, as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', path = `content/${p}.md`, e = await cleo.open(p); await cleo.save(p, e.text + '\nMine.\n', e.sha);
  await cleo.act(p, 'publish').catch(() => {}); const f = await cleo.open(p); await cleo.save(p, f.text + '\nMore.\n', f.sha); hub.push({ [path]: f.text.replace(/\n---\n/, '\n---\nTheirs.\n\n') });
  const now = await cleo.open(p), pr = hub.pulls.findLast(x => x.state === 'open'); pr.labels = pr.labels.map(l => l.replace(/draft$|pending_\w+$/, 'pending_publish')); assert.equal((await cleo.open(p)).pr.stage, 'ready');
  hub.push({ 'content/groups/members.yml': 'label: Members\nmay: [manage-people]\n' }, undefined, 'cms/articles/night-ferry');
  const r = await cleo.put('/cms/api/entry/' + p, { text: now.text + 'x\n', sha: now.sha, joins: now.apart.sha }); assert.equal(r.status, 409); assert.match(r.text, /also changes other files/); assert.doesNotMatch(r.text, /members\.yml/); assert.equal((await cleo.open(p)).pr.stage, 'ready', 'nothing was changed, so its approval stands'); assert.ok((await cleo.open(p)).apart);
});

test('a draft that took the site\'s version whole keeps its own history, and one saved the same without it still takes it in', async () => {
  const { hub, as: { cleo } } = await start('cleo'), p = 'articles/night-ferry', path = `content/${p}.md`, e = await cleo.open(p), mine = await cleo.save(p, e.text + '\nMine.\n', e.sha); hub.push({ [path]: e.text + '\nTheirs.\n' });
  const { apart } = await cleo.open(p), put = (text, sha) => cleo.put('/cms/api/entry/' + p, { text, sha, joins: apart.sha }), same = await cleo.save(p, apart.text, mine.sha); assert.equal(same.status, 200);
  assert.equal((await put(apart.text, mine.sha)).status, 200); assert.equal((await cleo.open(p)).apart, null);
  const text = (await cleo.get(`/cms/api/entry/${p}/history`)).text; assert.ok((JSON.parse(text).versions ?? JSON.parse(text)).filter(v => v.where === 'draft').length >= 1, text.slice(0, 300));
});
