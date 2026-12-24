// What's pointed out before an entry is published, and on the To fix page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findUnfinished, placesIn } from '../src/content/check.js';
import { createGroups } from '../src/content/groups.js';
import { startDemo } from '../demo/start.js';
import { options } from '../demo/site/cms/host.js';
import { newBrowser, ORIGIN } from './browser.js';

const articles = { name: 'articles', kind: 'page', fields: [{ name: 'tags', label: 'Tags', widget: 'relation', collection: 'tags', value_field: '{{slug}}', multiple: true, required: false }] };
const find = (body, o = {}) => findUnfinished({ collection: articles, entry: { values: o.values ?? {}, body }, render: options.render, ...o });

test('missing text, words left to fill in, and headings out of order', () => {
  assert.deepEqual(find('Hello.\n\n## One\n\n### Two\n\n## Three'), []); assert.deepEqual(find(' \n'), ['There\'s no text yet.']);
  for (const s of ['TODO: ring back', 'About TK people', 'Lorem ipsum dolor', 'Since 1910 [citation needed]', 'xx XXX xx']) assert.match(find(s).join(), /still in the text/, s);
  for (const s of ['Teach todo lists', 'A tk of sorts', 'Mastodon', 'Write `TODO` here', '```\nTODO\n```']) assert.deepEqual(find(s), [], s);
  assert.match(find('# Big').join(), /"Big" is as big/); assert.match(find('## A\n\n#### Deep').join(), /"Deep" skips a level. Use ### /); assert.match(find('### First').join(), /skips a level. Use ## /);
});

test('pictures nobody described, and sources the site doesn\'t have', () => {
  const P = '/uploads/old-slip-1600x1000-bd059bc52511ab77.jpg';
  assert.deepEqual(find(`{figure ${P} | caption:"C"}`), ['The picture "old slip" has no description, for people who can\'t see it.']); assert.equal(find(`Hi ![](${P})`).length, 1);
  for (const s of [`{figure ${P} | alt:"Steps"}`, `{figure ${P} | alt:""}`, `![Steps](${P})`]) assert.deepEqual(find(s), [], s);
  assert.deepEqual(find('A {cite a | cue:"A 1900"; b | cue:"B 1901"}. {cite list all}', { works: [{ id: 'a' }] }), ['The source "B 1901" isn\'t in the site\'s list of works.']); assert.deepEqual(find('A {cite b}', { works: [] }), []);
  // A marker as cite.inator wrote them before 0.6.
  const old = 'The source "A 1900" is cited with "note:", which is now "cue:". Open that citation in the editor and save it, or change the word.';
  for (const s of ['{cite a | note:"A 1900"}', '{cite b | cue:"B"; a | note:"A 1900"}', '{cite a | cue:"A 1900" | note:"Old"}', '{cite a | note:"Old" | cue:"A 1900"}']) assert.deepEqual(find(`Hi ${s}.`), [old], s);
  for (const s of ['{cite a | cue:"note: this"}', '`{cite a | note:"A 1900"}`', '{cite endnote | note:"x"}', '{cite a}. Please note: it rained.']) assert.deepEqual(find(`Hi ${s}.`), [], s);
});

test('links: only the site\'s own are judged, by who can open them', () => {
  const groups = createGroups({ members: { label: 'M', gate: '/members/' }, studio: { label: 'S', gate: '/studio/', includes: ['members'] } });
  const files = new Map([['/a/index.html', '<h2 id="two">'], ['/é/index.html', ''], ['/members/index.html', ''], ['/members/x/index.html', ''], ['/studio/y/index.html', ''], ['/feed.xml', '']]);
  const at = (address, granted = ['studio']) => placesIn({ files, groups, origin: 'https://site.test', address, mayRead: p => groups.mayRead(p, granted) }), open = at('/a/');
  for (const h of ['/a/', '/a', 'https://site.test/a/', '#two', '../a/#two', '/a/?x=1', '/%C3%A9/', '/feed.xml', '/file.pdf', 'https://other.test/gone', 'mailto:x@example.org', '/account', '/members/', '#top']) assert.equal(open(h), null, h);
  for (const [h, why] of [['/b/', 'missing'], ['b/', 'missing'], ['#three', 'part'], ['/a/#three', 'part'], ['/members/x/', 'restricted'], ['/cms/edit/a/b', 'cms'], ['http://[', 'missing']]) assert.equal(open(h), why, h);
  assert.equal(at('/studio/y/')('/members/x/'), null, 'the studio includes members'); assert.equal(at('/members/x/')('/studio/y/'), 'restricted'); assert.equal(at('/members/x/')('/members/gone/'), 'missing');
  // Whether a restricted page exists isn't told to someone who couldn't read it.
  assert.equal(at('/members/x/', [])('/members/x/'), at('/members/x/', [])('/members/gone/')); assert.equal(open('/members/x/'), open('/members/gone/'));
  assert.deepEqual(find('[here](/b/) and [](/a/) and [soon]()', { place: open }), ['The link "soon" doesn\'t go anywhere yet.', 'The link "here" goes to /b/, which isn\'t on the site.']);
});

test('a link the site\'s Markdown leaves out is noticed', () => {
  assert.match(find('See [them](www.example.org/a).').join(), /"them" is left out of the page, as "www\.example\.org\/a"/); assert.match(find('[x](javascript:a)').join(), /left out/);
  for (const s of ['[a](https://example.org/b_(c))', '[a](/é/)', '[a](</a b/>)', '[a](/a "Title")', '`[a](www.x)`', '```\n[a]()\n```', '\\[a](b)', '[a][b]', '[**bold** words](/a/)']) assert.deepEqual(find(s), [], s);
});

test('a tag or a byline that readers won\'t see', () => {
  const named = (c, s) => ({ label: s.toUpperCase(), onSite: s === 'ok' });
  assert.deepEqual(find('Hi', { values: { tags: ['ok', 'gone'] }, named }), ['Tags: "GONE" isn\'t on the site, so readers won\'t see it.']); assert.deepEqual(find('Hi', { values: { tags: ['x'] }, named: () => null }), []);
  assert.deepEqual(find('Hi', { values: { tags: ['x'] }, named: () => ({ label: 'X', onSite: false, some: true }) }), ['Tags: "X" isn\'t for everyone, so not every reader will see it.']);
});

test('on the site: a draft is checked as saved, by those who may open it, and it can still be published', async () => {
  const site = await startDemo({ origin: ORIGIN, drafts: true }), as = {}, at = 'articles/a-village-called-nowhere';
  for (const n of ['ada', 'wren', 'colin', 'mia']) { as[n] = newBrowser(site); await as[n].signIn(`${n}@example.org`); }
  const check = async (n, p = at) => { const r = await as[n].get(`/cms/api/entry/${p}/check`); return r.status === 200 ? JSON.parse(r.text).found : r.status; };
  const found = await check('wren'); assert.equal(found.length, 3); assert.match(found[0], /TODO/); assert.match(found[1], /the-wrong-map/); assert.match(found[2], /not everyone/);
  assert.equal(await check('mia'), 404); assert.deepEqual(await check('colin', 'articles/reading-the-tide'), []);
  const now = JSON.parse((await as.ada.get(`/cms/api/entry/${at}`)).text); assert.equal((await as.ada.post(`/cms/api/entry/${at}/act`, null, { json: { action: 'publish', sha: now.sha } })).status, 200);
  assert.match((await as.wren.get('/cms/to-fix')).text, /A village called Nowhere/);
  assert.match((await as.ada.get('/cms/to-fix')).text, /Small lights/); assert.match((await as.colin.get('/cms/to-fix')).text, /Nothing to fix/, 'only what\'s theirs to change'); assert.notEqual((await as.mia.get('/cms/to-fix')).status, 200);
});

test('a figure shown as code isn\'t checked as one', () => {
  const collection = { fields: [] }, look = body => findUnfinished({ collection, entry: { values: {}, body }, render: s => s });
  assert.equal(look('{figure /media/a.png}\n').length, 1); assert.deepEqual(look('Write this:\n\n```\n{figure /media/a.png}\n```\n'), []); assert.deepEqual(look('Write `{figure /media/a.png}` there.\n'), []);
});

test('To fix says what\'s wrong with the menu, to whoever can change it, and which date can\'t be read', async () => {
  const site = await startDemo({ origin: ORIGIN }), ada = newBrowser(site), wren = newBrowser(site); await ada.signIn('ada@example.org'); await wren.signIn('wren@example.org');
  const head = site.hub.branches.get('main'), files = site.hub.commits.get(head).files, menu = 'content/settings/site.yml', ferry = 'content/articles/night-ferry.md';
  files[menu] = String(files[menu]).replace('/about/]', '/about/, /nowhere/]'); files[ferry] = String(files[ferry]).replace(/^published: .*$/m, 'published: 15 January');
  const hers = (await ada.get('/cms/to-fix')).text; assert.match(hers, /The menu(?:'|&#39;)s (?:"|&quot;)\/nowhere\/(?:"|&quot;) isn/); assert.match(hers, /Its date, (?:"|&quot;)15 January(?:"|&quot;), can(?:'|&#39;)t be read/);
  assert.doesNotMatch((await wren.get('/cms/to-fix')).text, /nowhere/);
});
