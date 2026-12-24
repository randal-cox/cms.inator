import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGroups } from '../src/content/groups.js';
import { createSite } from '../src/content/site-file.js';
import { accessFile, addressOf } from '../src/content/access.js';
import { readEntry, visibilityOf } from '../src/content/entries.js';
import { codeowners } from '../src/content/codeowners.js';
import { findLeaks } from '../src/content/leaks.js';
import { run } from '../tools/cli.js';

const groups = createGroups({
  members: { label: 'Members', gate: '/members/' }, curators: { label: 'Curators', gate: '/curators/', includes: ['members'] },
  studio: { label: 'Studio', gate: '/studio/' }, friends: { label: 'Friends' }
});
const config = { backend: { name: 'github', repo: 'o/r' }, collections: [{ name: 'essays', folder: 'content/essays' }] };
const site = createSite({ addresses: { essays: '/essays/{slug}/' }, github: { owners: ['@o/pub'], groups: { curators: '@o/cur' }, people: { ada: '@ada' } } }, config);
const essays = site.collection('essays');
const entry = (slug, fields, body = '') => ({ collection: essays, slug, path: site.pathOf(essays, slug), entry: readEntry(essays, `---\ntitle: ${slug}\n${fields}\n---\n${body}`) });

test('access.json says which groups open each gate, through what they include', () => {
  assert.deepEqual(accessFile(groups).gates[0], { path: '/members/', label: 'Members', groups: ['members', 'curators'] });
});

test('a restricted entry\'s page belongs behind the gate that opens for its groups and nobody else', () => {
  const at = v => addressOf(groups, essays, 'x', entry('x', v).entry);
  assert.deepEqual(at(''), { address: '/essays/x/' });
  assert.deepEqual(at('visibility: unlisted'), { address: '/essays/x/' });
  assert.deepEqual(at('visibility: curators'), { address: '/curators/essays/x/' });
  assert.deepEqual(at('visibility: [members, curators]'), { address: '/members/essays/x/' });
  assert.match(at('visibility: [members, studio]').problem, /no one gate/);
  assert.match(at('visibility: friends').problem, /has no gate/);
  assert.match(at('visibility: curator').problem, /doesn't exist: curator/);
});

test('a visibility that can\'t be read means nobody, never everybody', () => {
  for (const v of ['visibility: {a: b}', 'visibility:\n  - a: b', 'visibility: [public, members]', 'visibility: []', 'visibility: public\nvisibility: members']) {
    const r = visibilityOf(entry('x', v).entry);
    assert.deepEqual([r.kind, r.groups, !!r.problem], ['groups', [], true], v);
  }
});

test('leaks: pages, links, lists, and words', () => {
  const secret = 'We will open with the lighthouse photographs, and **hold the longer** survey of coastal maps until the summer.';
  const entries = [entry('plans', 'visibility: curators', secret + '\n\nAll the world is a stage and all the people players.'), entry('quiet', 'visibility: unlisted'),
    entry('open', '', 'As he wrote: all the world is a stage and all the people players.')];
  const find = (path, text) => findLeaks({ groups, entries, files: [{ path, text }] });
  const leaks = (path, text, re) => assert.match(find(path, text).join('\n'), re, text), fine = (path, text) => assert.deepEqual(find(path, text), [], text);
  leaks('/essays/plans/index.html', '<p>Hi</p>', /its page is public/);
  leaks('/essays/plans.html', '<p>Hi</p>', /its page is public/);
  leaks('/index.html', '<a href="/curators/essays/plans/">x</a>', /points to a gated page, \/curators\/essays\/plans\//);
  leaks('/essays/a/index.html', '<a href="../../curators/x">x</a>', /points to a gated page, \/curators\/x/);
  leaks('/index.html', '<a href=/curators/x>x</a>', /gated page/);
  leaks('/sitemap.xml', '<loc>https://example.org/curators/essays/plans/</loc>', /gated page/);
  leaks('/search.json', '{"url":"\\/curators\\/essays\\/plans\\/"}', /gated page/);
  leaks('/sitemap.xml', '<loc>https://example.org/essays/quiet/</loc>', /unlisted/);
  leaks('/index.html', '<p>…with the lighthouse photographs, and <strong>hold the longer</strong> survey of coastal&nbsp;maps</p>', /contains text from essays\/plans/);
  leaks('/search.json', JSON.stringify({ text: secret }), /contains text from essays\/plans/);
  fine('/curators/essays/plans/index.html', `<p>${secret}</p><a href="/curators/x">x</a>`);
  fine('/index.html', '<a href="/curators/">Curators</a> <a href="/members">Members</a> <a href="/membership/x">y</a>');
  fine('/index.html', '<a href="/essays/quiet/">a link is fine</a>');
  fine('/essays/open/index.html', '<p>As he wrote: all the world is a stage and all the people players.</p>');
});

test('CODEOWNERS: editors with a GitHub name review; anyone else falls back to the owners, and is said', () => {
  const r = codeowners({ site, groups, entries: [entry('a', 'editors: [ada, curators]'), entry('b', 'editors: [bob]'), entry('c', '')] });
  assert.match(r.text, /^\* @o\/pub\n\n\/content\/essays\/a\.md @ada @o\/cur\n\/content\/essays\/b\.md @o\/pub\n$/m);
  assert.deepEqual(r.notes, ['essays/b: "bob" has no GitHub name in cms.yml.']);
  assert.throws(() => codeowners({ site: { github: { owners: ['pub * @evil'], groups: {}, people: {} } }, groups, entries: [] }), /not a GitHub name/);
});

test('mistakes in the site\'s settings are refused, in words', () => {
  const bad = (cms, cfg, re) => assert.throws(() => createSite(cms, { ...config, ...cfg }), re);
  bad({ peple: 'x' }, {}, /unknown setting "peple"/);
  bad({ people: 'x' }, {}, /isn't a collection/);
  bad({ needs: { essays: 'magic' } }, {}, /isn't a permission/);
  bad({}, { backend: { name: 'github' } }, /repo: owner\/name/);
  bad({}, { collections: [{ name: 'g', folder: 'content/groups' }] }, /must need manage-people/);
  bad({}, { collections: [{ name: 'g', folder: 'content' }] }, /must need manage-people/);
  bad({}, { collections: [{ name: 'g', folder: '../x' }] }, /can't be used/);
});

test('the command line: the demo is sound, an out-of-date file fails, and --write fixes it', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-')), out = [], go = (...a) => { out.length = 0; return run([...a, '--root', dir], { log: m => out.push(m) }); };
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.cpSync('demo', dir, { recursive: true, filter: p => !p.includes('.cms-inator') });
  for (const c of [['check'], ['access'], ['codeowners'], ['leaks', 'demo/site']]) assert.equal(go(...c), 0, out.join('\n'));
  fs.appendFileSync(path.join(dir, 'content/groups/members.yml'), 'includes: [studio]\n');
  assert.equal(go('access'), 1); assert.match(out[0], /out of date/);
  assert.equal(go('access', '--write'), 0); assert.equal(go('access'), 0);
  fs.appendFileSync(path.join(dir, 'content/groups/members.yml'), 'may: [fly]\n');
  assert.equal(go('check'), 1);
  assert.equal(go('leaks', os.tmpdir() + '/cms-nothing-here'), 1);
});
