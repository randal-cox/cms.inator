// Longer fields with Markdown in them, such as a bio: an editor of their own, saved safely, and shown on the site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { options } from '../demo/site/cms/host.js';
import { findUnfinished } from '../src/content/check.js';
import { readEntry } from '../src/content/entries.js';
import { findLeaks } from '../src/content/leaks.js';
import { readYaml, writeYaml } from '../src/content/yaml.js';
import { mountEntry } from '../src/editor/entry.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { newBrowser, ORIGIN } from './browser.js';
import { newPage, newStorage } from './page.js';

const people = { name: 'people', label: 'Bylines', one: 'Byline', kind: 'data', fields: [{ name: 'name', label: 'Name', widget: 'string' }, { name: 'bio', label: 'About', widget: 'markdown', required: false }, { name: 'role', label: 'Role', widget: 'string', required: false }] };
const TEXT = 'name: Ben\n# kept\nbio: "Old *words*."\nrole: Writer\n', tick = () => new Promise(r => setImmediate(r));
function open(t, o = {}) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const page = newPage(), editors = [], sent = [], storage = newStorage();
  const api = mountEntry(page.root, { collection: people, slug: 'ben', text: TEXT, sha: 'a1', mayEdit: true, pr: null, storage, draft: { mountEditor: (at, x) => { const e = { ...x, focus() { e.focused = true; } }; editors.push(e); return e; }, renderArticle: () => ({ html: '' }) },
    site: { me: { person: { id: 'p_1' } }, people: 'people', groups: [], entries: { people: [] } }, save: async (...a) => { sent.push(a); return { sha: 's1', pr: null }; }, ...o });
  t.after(() => api.close()); const toggle = page.root.querySelector('.di-disclose'), press = async label => { page.root.querySelectorAll('button').find(b => b.textContent === label).click(); await tick(); await tick(); };
  return { api, page, editors, sent, storage, toggle, press };
}

test('a bio opens in an editor of its own, and only what\'s typed there is changed', async t => {
  const e = open(t); assert.equal(e.editors.length, 0, 'not until it\'s wanted'); assert.match(e.toggle.textContent, /About.*Old \*words\*/);
  e.toggle.click(); const [bio] = e.editors; assert.equal(bio.text, 'Old *words*.'); assert.ok(bio.focused); assert.equal(bio.storageKey, null); assert.equal(e.api.dirty, false, 'opening it changes nothing');
  bio.text = 'New.\n\nTwo "paragraphs".'; assert.equal(e.api.text, 'name: Ben\n# kept\nbio: |-\n  New.\n\n  Two "paragraphs".\nrole: Writer\n'); t.mock.timers.tick(1000); assert.match(JSON.stringify([...e.storage.all.values()]), /Two/, 'kept in this browser, like the text');
  e.toggle.click(); assert.match(e.toggle.textContent, /New\. Two/); e.toggle.click(); assert.equal(e.editors.length, 1, 'closing and opening keeps the same editor');
  const role = e.page.root.querySelectorAll('input').at(-1); role.value = 'Editor'; role.dispatch('input'); bio.text += ' More.';
  await e.press('Save'); assert.equal(e.sent[0][0], 'name: Ben\n# kept\nbio: |-\n  New.\n\n  Two "paragraphs". More.\nrole: Editor\n'); assert.equal(e.api.dirty, false);
});

test('without that editor it\'s a plain box, and someone who may only read gets no editor', t => {
  const e = open(t, { mayEdit: false }); e.toggle.click(); assert.equal(e.editors.length, 0);
});

test('long text comes back from the file exactly as it was written', () => {
  for (const v of ['One.\n\nTwo *b*.\n', '- a: b\n- c #x', ' lead\nmore', '\n\nafter', 'end\n\n\n', 'end\n  ', 'a\u2028b\nc', 'back\\slash\n\n ', '\tcode\nx', '"q": \'r\'\n---\n...\n'])
    for (const old of ['bio: Old\n', 'bio: |\n  Old\n  words\n', 'bio: "x"\n', '']) { const t = writeYaml(`name: T\n${old}role: R\n`, { bio: v }), { values, stray } = readYaml(t); assert.equal(values.bio, v, JSON.stringify(t)); assert.equal(values.role, 'R'); assert.equal(stray, null); }
});

const s = readSite('demo'), of = s.site.collection('people');
function built(bio, more = '') {
  const entries = [...s.entries, { collection: of, slug: 'ben', path: 'ben', entry: readEntry(of, writeYaml(`name: Ben Oddly\n${more}`, { bio })) }], { files, copies, problems } = buildSite({ ...s, entries, render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
  return { files, problems, leaks: findLeaks({ ...s, entries, media: s.site.media, files: [...files].map(([path, text]) => ({ path, text })), others: [...copies.keys()] }) };
}

test('on their page it\'s formatted, and in lists it\'s plain words', () => {
  const { files, problems, leaks } = built('Ben *counts* [geese](/articles/the-long-listen/ "x").[^1]\n\n<script>alert(1)</script>\n\n[^1]: By eye.\n\n' + 'Word after word. '.repeat(40)); assert.deepEqual(problems, []);
  const page = files.get('/people/ben/index.html'), list = files.get('/people/index.html');
  assert.match(page, /<em>counts<\/em>/); assert.match(page, /<li id="fn:1">/); assert.ok(!page.includes('<script>alert')); assert.match(page, /<meta name="description" content="Ben counts geese\.[^"]{100,240}…"/);
  assert.match(list, /<p dir="auto">Ben counts geese\.[^<]*…<\/p>/); assert.match(files.get('/search.json'), /By eye/); assert.deepEqual(leaks, []);
});

test('a restricted person\'s bio stays behind their gate, and one that can\'t be drawn is named', () => {
  const { files, leaks } = built('SECRET words about *Ben* that nobody else should ever get to read.', 'visibility: members\n'); assert.deepEqual(leaks, []);
  for (const [p, t] of files) if (!s.groups.gatesFor(p).length) assert.ok(!/SECRET|Ben Oddly/.test(t), p); assert.match(files.get('/members/people/ben/index.html'), /SECRET words about <em>Ben/);
  assert.match(built('>'.repeat(5000) + 'a').problems.join(), /people\/ben: its text has too many quotes/); assert.match(built('Open.\n\n{only members}\nx\n{end only}\n').problems.join(), /marker for some readers in "bio"/);
});

test('the checks read it too, and the server saves it, or says why not', async () => {
  assert.match(findUnfinished({ collection: people, entry: { values: { bio: 'TODO: ask. [here]()' }, body: '' }, render: options.render, place: () => null }).join(' '), /here/); assert.deepEqual(findUnfinished({ collection: people, entry: { values: { name: 'Tomas', bio: 'Fine.' }, body: '' }, render: options.render }), []);
  const b = newBrowser(await startDemo({ origin: ORIGIN })); await b.signIn('tomas@example.org'); const p = '/cms/api/entry/people/tomas', e = JSON.parse((await b.get(p)).text);
  const no = await b.put(p, { text: writeYaml(e.text, { bio: '[a]('.repeat(5000) }), sha: e.sha }); assert.ok(no.status >= 400); assert.match(no.text, /square brackets/);
  const yes = await b.put(p, { text: writeYaml(e.text, { bio: 'Tomas *listens*.\n\nThen he writes.' }), sha: e.sha }); assert.equal(yes.status, 200, yes.text); assert.match((await b.get('/cms/preview/people/tomas')).text, /Tomas <em>listens<\/em>/);
});
