import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGroups } from '../src/content/groups.js';
import { createSite } from '../src/content/site-file.js';
import { versionsOf } from '../src/content/access.js';
import { mayOpen, readEntry } from '../src/content/entries.js';
import { findLeaks } from '../src/content/leaks.js';
import { passagesOf, readPassages, textFor, zonesOf } from '../src/content/passages.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

const NOW = Date.UTC(2026, 11, 23), all = () => true, none = () => false;
const groups = createGroups({
  members: { label: 'Members', gate: '/members/' }, curators: { label: 'Curators', gate: '/curators/', includes: ['members'] },
  studio: { label: 'Studio', gate: '/studio/' }, friends: { label: 'Friends' }
});
const site = createSite({ addresses: { essays: '/essays/{slug}/' }, github: { owners: ['@o/pub'], groups: {}, people: {} } }, { backend: { name: 'github', repo: 'o/r' }, collections: [{ name: 'essays', folder: 'content/essays' }] });
const essays = site.collection('essays'), entry = (slug, fields, body) => ({ collection: essays, slug, path: site.pathOf(essays, slug), entry: readEntry(essays, `---\ntitle: ${slug}\n${fields}\n---\n${body}`) });
const only = (who, text, otherwise) => `{only ${who}}\n${text}\n${otherwise === undefined ? '' : `{otherwise}\n${otherwise}\n`}{end only}\n`;

test('a part for some readers, and what everyone else gets instead', () => {
  const body = `Start.\n\n${only('members, studio', 'Secret.', 'Open.')}\nEnd.\n`;
  assert.deepEqual(readPassages(body).parts[1], { groups: ['members', 'studio'], text: 'Secret.\n', otherwise: 'Open.\n' });
  const open = textFor(body, none), full = textFor(body, all);
  assert.ok(open.includes('Open.') && !open.includes('Secret') && !/only|otherwise|members/.test(open)); assert.ok(full.includes('Secret.') && !full.includes('Open.'));
  assert.equal(textFor(only('members', 'Secret.'), none).trim(), '', 'without {otherwise}, nothing'); assert.equal(textFor(body.replaceAll('\n', '\r\n'), none).includes('Secret'), false);
  assert.equal(textFor('Only members. {cite a} {figure /x.jpg}', none), 'Only members. {cite a} {figure /x.jpg}', 'other text is left as it was');
});

test('a slip in a marker stops the entry, and never shows the part', () => {
  for (const bad of ['{only members}\nSecret.', '{only Members}\nSecret.\n{end only}', '{ only members }\nSecret.\n{end only}', '{only}\nSecret.\n{end only}', '- {only members}\nSecret.\n{end only}', 'x {only members}\nSecret.\n{end only}',
    '{only members}\nSecret.\n{endonly}', '{only members}\nSecret.\n{/only}', '{only members}\n{only studio}\nSecret.\n{end only}\n{end only}', '{otherwise}\nSecret.', '{end only}', '{only members}\na\n{otherwise}\nb\n{otherwise}\nc\n{end only}', '    {only members}\nSecret.\n{end only}', '{Only members}\nSecret.\n{End only}']) {
    const r = readPassages(bad); assert.ok(r.problem, bad); assert.deepEqual(r.parts, [], bad); assert.throws(() => textFor(bad, none), /The text/);
    assert.deepEqual(versionsOf(groups, essays, 'x', entry('x', '', bad).entry).versions, [], bad);
    assert.ok(findLeaks({ groups, entries: [entry('x', '', bad)], files: [] }).length, bad);
  }
  assert.match(passagesOf(entry('x', 'excerpt: "{only members} hush"', 'Hi.').entry).problem, /"excerpt"/);
});

test('one page for everyone, and a fuller one behind each gate that lets someone read more', () => {
  const at = (fields, body) => { const r = versionsOf(groups, essays, 'x', entry('x', fields, body).entry); return r.problem ?? r.versions.map(v => v.address); };
  assert.deepEqual(at('', 'Hi.'), ['/essays/x/']);
  assert.deepEqual(at('', only('members', 'a')), ['/essays/x/', '/members/essays/x/']);
  assert.deepEqual(at('', only('members', 'a') + only('curators', 'b') + only('studio', 'c')), ['/essays/x/', '/members/essays/x/', '/curators/essays/x/', '/studio/essays/x/']);
  assert.deepEqual(at('visibility: members', only('curators', 'b')), ['/members/essays/x/', '/curators/essays/x/']);
  assert.deepEqual(at('visibility: curators', only('members', 'a')), ['/curators/essays/x/'], 'editors are members already');
  assert.match(at('visibility: members', only('studio', 'c')), /can't all read the rest/);
  assert.match(at('', only('friends', 'x')), /no gate/); assert.match(at('', only('nobody', 'x')), /doesn't exist/); assert.match(at('', only('members, studio', 'x')), /no one gate/);
  const { versions } = versionsOf(groups, essays, 'x', entry('x', '', only('members', 'a') + only('curators', 'b') + only('studio', 'c')).entry);
  assert.deepEqual(versions.map(v => [['members'], ['curators'], ['studio']].map(v.sees)), [[false, false, false], [true, false, false], [true, true, false], [false, false, true]]);
});

test('opening the file in the CMS takes every group it names', () => {
  const me = (...groups) => ({ person: { entry: 'pip' }, groups, may: ['open-drafts', 'edit-others'] }), at = (fields, body) => ({ site, ...entry('x', fields, body) });
  const both = only('members', 'a') + only('studio', 'b');
  assert.equal(mayOpen(me('members'), at('', both)), false); assert.equal(mayOpen(me('members', 'studio'), at('', both)), true); assert.equal(mayOpen(me(), at('', 'Hi.')), true);
  assert.equal(mayOpen(me('members'), at('authors: [pip]', both)), true, 'its author'); assert.equal(mayOpen({ ...me(), may: ['open-drafts', 'manage-people'] }, at('', both)), true);
  assert.equal(mayOpen(me('members', 'studio'), at('', '{only members}\nSecret.')), false, 'a mistake keeps it to its authors and admins');
});

test('leaks: a file behind one gate, with something from a stricter one', () => {
  const secret = 'The spring issue opens with nine photographs of the old lighthouse stairs.', shared = 'All the world is a stage and all the people players.', short = 'Budget is ninety pounds.';
  const entries = [entry('plans', 'visibility: curators', secret), entry('news', 'visibility: members', shared), entry('mixed', '', `Hello.\n\n${only('studio', `${short}`)}`), entry('log', '', only('members', 'The horn sounded from Tuesday noon until Friday at four in the morning.'))];
  const find = (path, text) => findLeaks({ groups, entries, files: [{ path, text }] }).join('\n');
  assert.match(find('/members/index.html', `<p>${secret}</p>`), /more people can open contains text from essays\/plans/); assert.equal(find('/curators/index.html', `<p>${secret}</p>`), '');
  assert.match(find('/members/index.html', '<a href="/curators/essays/plans/">x</a>'), /points to a gated page/); assert.equal(find('/curators/index.html', '<a href="/members/essays/news/">x</a>'), '', 'editors may open that');
  assert.match(find('/studio/index.html', `<p>${shared}</p>`), /essays\/news/); assert.equal(find('/curators/index.html', `<p>${shared}</p>`), '');
  const horn = '<p>The horn sounded from Tuesday noon until Friday at four in the morning.</p>';
  assert.match(find('/essays/log/index.html', horn), /a part of essays\/log that's only for some readers/); assert.match(find('/search.json', JSON.stringify({ text: horn })), /essays\/log/); assert.equal(find('/members/essays/log/index.html', horn), '');
  for (const p of ['/feed.xml', '/members/index.html']) assert.match(find(p, `<p>${short}</p>`), /essays\/mixed/, 'short parts too'); assert.equal(find('/studio/essays/mixed/index.html', `<p>${short}</p>`), '');
});

test('the built site: the public page, feed, search, and lists have none of it, and the fuller page has it all', async () => {
  const { options } = await import('../demo/site/cms/host.js'), s = readSite('demo'), of = s.site.collection('articles');
  const body = `Beginning.\n\n- a list\n${only('members', '## Hidden heading\n\nWhispered words {figure}\n\n![A map](/uploads/secret-map.jpg)', 'Ask to join.')}\n## After\n\n${only('curators', 'For editors.')}`;
  const made = fields => buildSite({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd one\npublished: 2026-12-22\n${fields}\n---\n${body}`) }], render: options.render, now: NOW, origin: 'https://example.org' });
  const { files, copies, problems } = made('formerly: [older]'), open = [...files].filter(([p]) => !s.groups.gatesFor(p).length), page = files.get('/articles/odd/index.html'), full = files.get('/members/articles/odd/index.html');
  assert.deepEqual(problems, []);
  for (const [p, t] of open) assert.ok(!/Whispered|Hidden heading|hidden-heading|secret-map|For editors|members\/articles/.test(t), p);
  assert.match(page, /Ask to join/); assert.match(full, /Whispered words/); assert.match(full, /<div class="only"><p class="badge">Only for Members<\/p>\s*<h2 id="hidden-heading">/); assert.ok(!/Ask to join|For editors/.test(full.slice(full.indexOf('<article>')))); assert.match(full, /noindex/);
  assert.ok([...copies.keys()].some(k => k.startsWith('/members/') && k.endsWith('secret-map.jpg'))); assert.ok(![...copies.keys()].includes('/uploads/secret-map.jpg'));
  const curators = files.get('/curators/articles/odd/index.html'); assert.match(curators, /For editors/); assert.match(curators, /Whispered/);
  assert.deepEqual(JSON.parse(files.get('/members/fuller.json')).pages['/articles/odd/'], '/members/articles/odd/');
  assert.ok(files.has('/articles/older/index.html') && files.has('/members/articles/older/index.html'), 'an old address leads on from both'); assert.match(files.get('/members/articles/older/index.html'), /url=\/members\/articles\/odd\//);
  const leaks = findLeaks({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd one\n---\n${body}`) }], media: s.site.media, files: [...files].map(([path, text]) => ({ path, text })), others: [...copies.keys()] });
  assert.deepEqual(leaks, []);
});

test('from saving to reading: who gets which page, who may open it, and previews as each reader', async () => {
  const demo = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of ['ada', 'cleo', 'colin', 'mia']) { as[n] = newBrowser(demo); await as[n].signIn(`${n}@example.org`); }
  const put = async (b, slug, body, sha = null) => { const r = await b.put(`/cms/api/entry/articles/${slug}`, { text: `---\ntitle: Two ways\nauthors: [colin]\ntags: [maps]\n---\n${body}`, sha }); return { status: r.status, text: r.text, sha: JSON.parse(r.text).sha }; };
  const bad = await put(as.colin, 'two-ways', '{only members}\nHush.'); assert.ok(bad.status >= 400); assert.match(bad.text, /never ends/);
  assert.match((await put(as.colin, 'two-ways', only('writers', 'Hush.'))).text, /no gate/);
  const { status, sha } = await put(as.colin, 'two-ways', `Hello.\n\n${only('members', 'Hush now.', 'Join us.')}`); assert.equal(status, 200);
  const see = async q => (await as.colin.get(`/cms/preview/articles/two-ways${q}`)).text;
  const access = async b => JSON.parse((await b.get('/cms/api/entry/articles/two-ways')).text).access;
  assert.deepEqual((await access(as.colin)).parts.includes('Studio'), false); assert.ok((await access(as.colin)).edit.roles.includes('Editors'));
  assert.match(await see(''), /Join us/); assert.ok(!(await see('')).includes('Hush now')); assert.match(await see('?as=members'), /Hush now/); assert.match(await see('?as='), /As read by/);
  const act = async (b, action, sha) => { const r = await b.post('/cms/api/entry/articles/two-ways/act', null, { json: { action, sha } }); assert.equal(r.status, 200, r.text); return JSON.parse(r.text).sha ?? sha; };
  await act(as.ada, 'publish', sha);
  const out = newBrowser(demo); assert.ok(!(await out.get('/articles/two-ways/')).text.includes('Hush now')); assert.notEqual((await out.get('/members/articles/two-ways/')).status, 200); assert.notEqual((await out.get('/members/fuller.json')).status, 200);
  assert.match((await as.mia.get('/members/articles/two-ways/')).text, /Hush now/);
  assert.deepEqual(JSON.parse((await as.mia.get('/account/whoami')).text).gates, ['/members/']);
  // Another part, for a group editors aren't in: they can't open the file now, and the panel says so.
  await put(as.ada, 'two-ways', only('members', 'Hush now.') + only('studio', 'Paint.'), JSON.parse((await as.ada.get('/cms/api/entry/articles/two-ways')).text).sha);
  assert.equal((await as.cleo.get('/cms/api/entry/articles/two-ways')).status, 404); assert.deepEqual((await access(as.colin)).edit.roles, ['Admins']); assert.deepEqual((await access(as.colin)).parts, ['Admins']);
});

test('for merging, each part is a zone, in the text\'s own positions', () => {
  const named = t => zonesOf(t).map(z => [z.zone ?? (z.marker ? 'marker' : 'problem'), t.slice(z.start, z.end)]);
  assert.deepEqual(named('A\n\n{only studio, members}\nB\n{otherwise}\nC\n{end only}\nD\n'), [['marker', '{only studio, members}\n'], ['only members, studio', 'B\n'], ['marker', '{otherwise}\n'], ['all but members, studio', 'C\n'], ['marker', '{end only}\n']]);
  assert.deepEqual(zonesOf('No parts here.\n'), []);
  // However its lines end, the words in a zone are the words that part has for its readers.
  for (const nl of ['\n', '\r\n', '\r', '\u2028\n']) { const t = ['A', '{only members}', 'B', '', 'C', '{end only}', 'D'].join(nl); assert.deepEqual(named(t).filter(([k]) => k !== 'marker').map(([k, x]) => [k, x.match(/\w+/g)]), [['only members', ['B', 'C']]], JSON.stringify(nl)); }
  // A part left empty by a merge is pointed out, but an empty {otherwise} is ordinary.
  assert.deepEqual(named('{only members}\n\n{end only}\n').map(z => z[0]), ['marker', 'problem', 'marker']); assert.ok(!named('{only members}\nB\n{otherwise}\n{end only}\n').some(([k]) => k === 'problem'));
  // When there's no telling who a text is for, all of it is "unclear", so mending its markers counts as a change of audience.
  for (const t of ['A\n{only members}\nB\n', '{only member s}\nB\n{end only}\n', 'B\n{end only}\n']) { const z = zonesOf(t); assert.deepEqual([z[0].zone, z[0].start, z[0].end, typeof z[1].problem], ['unclear', 0, t.length, 'string']); }
});

test('{access …}, draft.inator\'s way of writing it, is as private as {only …}', () => {
  const text = 'Start.\n\n{access members, studio}\nSecret.\n{access otherwise}\nOpen.\n{access end}\n\nEnd.\n', same = text.replace('{access otherwise}', '{otherwise}').replace('{access end}', '{end only}').replace('{access ', '{only ');
  assert.deepEqual(readPassages(text), readPassages(same)); assert.equal(textFor(text, none), textFor(same, none)); assert.ok(!textFor(text, none).includes('Secret')); assert.ok(textFor(text, all).includes('Secret'));
  assert.deepEqual(zonesOf(text).map(z => z.zone ?? 'marker'), zonesOf(same).map(z => z.zone ?? 'marker')); assert.deepEqual(versionsOf(groups, essays, 'x', entry('x', '', '{access members}\na\n{access end}').entry).versions.map(v => v.address), ['/essays/x/', '/members/essays/x/']);
  // The rest of its grammar isn't read here. It has to stop the entry, and not be shown to everyone.
  for (const bad of ['{access case: members}\nSecret.\n{access end}', '{access members}\nSecret.\n{access case: studio}\nb\n{access end}', 'One {access members:"Secret" | otherwise:"b"} two.', '{access\nmembers:"Secret"}', '{access members | x:1}\nSecret.\n{access end}', '{access members}\nSecret.', '{access members}\nSecret.\n{end only}', '{only members}\nSecret.\n{access end}',
    '{access members}\nSecret.\n{otherwise}\nb\n{access end}', '{access end}', '{access otherwise}\nSecret.', '{access}\nSecret.', '{access members, end}\nSecret.\n{access end}', '{access case}\nSecret.\n{access end}', '{access a_b}\nSecret.\n{access end}', '{end access}', '{/access}', '- {access members}\nSecret.\n{access end}', '{Access members}\nSecret.\n{access end}', '{acc\u200bess members}\nSecret.\n{access end}']) {
    const r = readPassages(bad); assert.ok(r.problem, bad); assert.throws(() => textFor(bad, none), /The text/); assert.deepEqual(versionsOf(groups, essays, 'x', entry('x', '', bad).entry).versions, [], bad); assert.ok(zonesOf(bad).some(z => z.problem), bad);
  }
  assert.match(readPassages('{access members}\nSecret.').problem, /Add \{access end\}/); assert.match(readPassages('{access members}\na\n{end only}').problem, /Write \{access end\} there/); assert.match(readPassages('{access case: members}').problem, /Write \{access members\}/);
  assert.match(versionsOf(groups, essays, 'x', entry('x', '', '{access reviewers}\na\n{access end}').entry).problem, /doesn't exist/, 'an audience that isn\'t a group here');
  for (const line of ['{access  members ,studio }', '  {access\tmembers,\tstudio}  ']) assert.deepEqual(readPassages(`${line}\nSecret.\n{access  end }\n`).parts[1], { groups: ['members', 'studio'], text: 'Secret.\n', otherwise: null }, 'draft.inator doesn\'t mind spaces, so neither does this');
  assert.equal(readPassages('Access is open. The word {accessible} is fine.').problem, null);
});

test('a marker inside a block of code stops the entry, since it isn\'t clear where the part ends', () => {
  for (const bad of ['{access members}\n~~~\n{access end}\nSecret.', '{only members}\na\n```js\n{end only}\nSecret.\n```\n', '```\n{access members}\nSecret.\n{access end}\n```', '{access members}\n````\n```\n{access end}', '{access members}\n- ```\n  {access end}\nSecret.', '{access members}\n> 1. ~~~\n{access end}\nSecret.', '```\n    ```\n{access members}\na\n{access end}', '{access members}\n- ```\n```\n{access end}\nSecret.', '{access members}\n- ```\nx\n  ```\n{access end}\nSecret.']) assert.match(readPassages(bad).problem, /inside a block of code/, bad);
  for (const fine of ['{access members}\n```\ncode\n```\n{access end}\n', '- ```\n  a\n  ```\n\n{access members}\n- ```\n  a\n  ```\n{access end}', '~~~\n```\n~~~\n{access members}\na\n{access end}', '``` not a block ` here\n{access members}\na\n{access end}']) assert.equal(readPassages(fine).problem, null, fine);
});
