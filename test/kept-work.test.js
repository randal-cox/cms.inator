// Never losing work in the editor: two tabs, a browser that keeps nothing, answers that never come, and entries that go away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountEntry } from '../src/editor/entry.js';
import { ask, askAs } from '../src/editor/ask.js';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';
import { newPage, newStorage } from './page.js';

const articles = { name: 'articles', label: 'Articles', one: 'Article', kind: 'page', create: true, fields: [{ name: 'title', label: 'Title', widget: 'string' }, { name: 'excerpt', label: 'Excerpt', widget: 'text', required: false }] };
const TEXT = '---\ntitle: Fog\n---\nHello.\n', tick = () => new Promise(r => setImmediate(r));
class Conflict extends Error { conflict = true; }
function open(t, { storage = newStorage(), slug = 'fog', text = TEXT, sha = 'a1', page = newPage(), ...o } = {}) {
  const body = { text: '' }, sent = []; let n = 1;
  if (!t.clock) { t.mock.timers.enable({ apis: ['setInterval'] }); t.clock = true; }
  const api = mountEntry(page.root, { collection: articles, slug, text, sha, mayEdit: true, pr: null, storage, draft: { mountEditor: (h, x) => { body.text = x.text; return body; }, renderArticle: b => ({ html: b }) },
    site: { me: { person: { id: 'p_1' } }, people: 'people', groups: [], entries: { articles: [{ slug: 'fog', title: 'Fog' }] } }, save: async (...a) => { sent.push(a); return { sha: `s${n++}`, pr: null }; }, moved: (...a) => page.went.push(a[0]), ...o });
  const all = s => page.root.querySelectorAll(s), button = l => all('button').findLast(b => b.textContent === l);
  t.after(() => api.close());
  return { page, body, sent, api, storage, button, status: () => page.root.querySelector('.cms-status').textContent, slug: () => page.root.querySelector('#cms-slug'),
    press: async l => { const b = button(l); assert.ok(b, `no "${l}" button`); b.focus(); b.click(); for (let i = 0; i < 6; i++) await tick(); }, type: (s, v) => { const i = page.root.querySelector(s); i.value = v; i.dispatch('input'); },
    second: () => t.mock.timers.tick(1000), kept: () => [...storage.all.values()].map(v => JSON.parse(v).text), leaving: () => page.window.dispatch('beforeunload').defaultPrevented,
    lost: () => { for (let n = page.document.activeElement; n; n = n.parent) { if (n.hidden) return true; if (n === page.root) return false; } return true; } };
}
const older = t => { const f = open(t); f.body.text = 'Older'; f.second(); f.api.close(); return f.storage; };

test('the offer of earlier work stays until it\'s answered, whatever else is asked', async t => {
  const e = open(t, { storage: older(t), act: async () => ({}), actions: ['discard', 'publish'], check: async () => ['One.'] });
  await e.press('Discard draft'); await e.press('Cancel'); await e.press('Publish'); await e.press('Go back to it');
  await e.press('Restore it'); assert.match(e.api.text, /Older$/); assert.equal(e.lost(), false); await e.press('Save'); assert.equal(e.sent.length, 1); assert.deepEqual(e.kept(), []);
  const d = open(t, { storage: older(t) }); await d.press('Discard it'); assert.equal(d.lost(), false); assert.deepEqual(d.kept(), []);
});
test('two tabs each keep their own work, and both are offered', async t => {
  const storage = newStorage(), one = open(t, { storage }), two = open(t, { storage });
  one.body.text = 'Tab one'; one.second(); two.body.text = 'Tab two'; two.second(); assert.equal(one.kept().length, 2);
  two.body.text = 'Hello.\n'; two.second(); assert.equal(one.kept().length, 1); two.body.text = 'Tab two'; two.second(); one.api.close(); two.api.close();
  const e = open(t, { storage }); await e.press('Discard it'); await e.press('Restore it'); assert.match(e.api.text, /Tab (one|two)$/);
});
test('work kept under the name used before is still found', t => {
  const storage = newStorage(); storage.setItem('cms:p_1:articles/fog', JSON.stringify({ text: TEXT + 'Old', sha: 'a1', at: 1 })); storage.setItem('cms:p_1:articles/fog-horn#x', JSON.stringify({ text: 'Another entry\'s', sha: 'a1', at: 1 }));
  const e = open(t, { storage }); assert.ok(e.button('Restore it')); assert.doesNotMatch(e.page.root.textContent, /older cop/);
});
test('a browser that keeps nothing never throws typing away unasked', async t => {
  const e = open(t, { storage: newStorage(true), save: async () => { throw new Conflict('Someone else saved this.'); } }); e.body.text = 'Mine'; await e.press('Save'); await e.press('Load the newer version');
  assert.deepEqual(e.page.went, []); assert.match(e.status(), /copy it first/); assert.equal(e.leaving(), true);
  let go; const p = open(t, { storage: newStorage(true), act: () => new Promise(r => { go = () => r({}); }), actions: ['publish'] }); await p.press('Publish'); p.body.text = 'Typed meanwhile'; go(); for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(p.page.went, []); await p.press('Copy my text'); assert.match(p.page.copied[0], /Typed meanwhile/); await p.press('Go on without it'); assert.deepEqual(p.page.went, ['publish']);
});
test('while a save hangs, what\'s typed is kept', async t => {
  const e = open(t, { save: () => new Promise(() => {}) }); e.body.text = 'One'; e.second(); await e.press('Save'); e.body.text = 'One two'; e.second(); assert.match(e.kept()[0], /One two$/); assert.equal(e.leaving(), true);
});
test('an answer that isn\'t whole isn\'t taken for a save, and one that was lost is found out', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>Sign in to this network</html>', { status: 200 }));
  const e = open(t, { save: () => ask('/x', { method: 'PUT' }) }); e.body.text = 'Mine'; await e.press('Save'); assert.match(e.kept()[0], /Mine$/); assert.equal(e.leaving(), true); assert.match(e.status(), /Not saved/);
  const again = open(t, { save: async () => { throw new Conflict('x'); }, newer: async () => ({ text: TEXT.replace('Hello.\n', 'Mine'), sha: 'b2', mayEdit: true, pr: null }) }); again.body.text = 'Mine'; await again.press('Save');
  assert.equal(again.status(), 'Saved'); assert.equal(again.leaving(), false);
});
test('a new entry: its address comes back with it, and a taken one is said where it can be changed', async t => {
  const n = { slug: '', text: '', sha: null }, f = open(t, n); f.type('.di-lead', 'Harbour lights'); f.type('#cms-slug', 'lights'); f.second(); f.api.close();
  const e = open(t, { ...n, text: '---\ntitle: Copy of Fog\n---\nHello.\n', storage: f.storage, save: async () => { throw new Conflict('x'); }, newer: async () => { throw Object.assign(new Error(), { code: 'not-found' }); } });
  await e.press('Restore it'); assert.equal(e.slug().value, 'lights'); await e.press('Save'); const said = e.page.root.querySelector('#cms-slug-error'); assert.equal(said.hidden, false); assert.match(said.textContent, /Another entry has this address/); assert.equal(e.page.document.activeElement, e.slug()); assert.equal(e.button('See what changed'), undefined);
  const g = open(t, n); g.type('.di-lead', 'Harbour lights'); g.second(); g.api.close(); const c = open(t, { ...n, text: '---\ntitle: Copy of Fog\n---\n', storage: g.storage }); await c.press('Restore it'); assert.equal(c.slug().value, 'harbour-lights');
});
test('a draft set aside while its writer types can be started again from what they have', async t => {
  const e = open(t, { save: async () => { throw new Conflict('Someone else saved this.'); }, newer: async () => { throw Object.assign(new Error(), { code: 'not-found' }); } }); e.body.text = 'An hour of work'; await e.press('Save');
  assert.match(e.page.root.querySelector('.cms-notice').textContent, /set this draft aside/); await e.press('Start a new article with it'); assert.deepEqual(e.page.went, ['/cms/new/articles']);
  const again = open(t, { slug: '', text: '', sha: null, storage: e.storage }); await again.press('Restore it'); assert.match(again.api.text, /An hour of work/); assert.equal(again.slug().value, 'fog');
});
test('a reason or a note being written isn\'t lost, nor sent twice', async t => {
  const e = open(t, { act: async () => { throw new Error('The site couldn\'t be reached.'); }, actions: ['return'], mayNote: true, note: async () => ({ notes: [] }) }); await e.press('Back to draft'); e.type('#cms-why', 'A careful reason'); assert.equal(e.leaving(), true);
  e.page.root.querySelector('.cms-notice').querySelector('button').click(); for (let i = 0; i < 6; i++) await tick(); assert.equal(e.page.root.querySelector('#cms-why').value, 'A careful reason'); assert.match(e.status(), /couldn't be reached/);
  const said = [], go = [], n = open(t, { act: async () => ({}), actions: ['publish'], mayNote: true, note: x => { said.push(x); return new Promise(r => go.push(() => r({ notes: [] }))); } });
  n.type('#cms-note', 'Hello'); assert.equal(n.leaving(), true); await n.press('Publish'); assert.deepEqual(n.page.went, []); await n.press('Add note'); await n.press('Add note'); n.type('#cms-note', 'More'); go.forEach(f => f()); await tick(); await tick(); assert.deepEqual(said, ['Hello']); assert.equal(n.page.root.querySelector('#cms-note').value, 'More');
});
test('a field kept as written doesn\'t stop a save, and one author without brackets is shown', async t => {
  const e = open(t, { text: '---\ntitle: >-\n  A long title\n  on two lines\n---\nHello.\n' }); e.body.text = 'Edited'; await e.press('Save'); assert.equal(e.sent.length, 1);
  const c = { ...articles, fields: [...articles.fields, { name: 'authors', label: 'Authors', widget: 'relation', collection: 'people', display_fields: ['name'], multiple: true }] };
  const a = open(t, { collection: c, text: '---\ntitle: Fog\nauthors: colin\n---\nHello.\n', site: { me: { person: { id: 'p_1' } }, people: 'people', groups: [], entries: { people: [{ slug: 'colin', name: 'Colin' }, { slug: 'cleo', name: 'Cleo' }] } } });
  assert.match(a.page.root.querySelector('[data-name="authors"]').textContent, /Colin/); globalThis.document.addEventListener ??= () => {};
  const row = a.page.root.querySelector('[data-name="authors"]'); row.querySelector('.di-pick-open').click(); row.querySelectorAll('li').find(l => l.textContent === 'Cleo').click(); await a.press('Save'); assert.match(a.sent[0][0], /authors: \[colin, cleo\]/);
});
test('a page left open doesn\'t save as whoever signed in since', async t => {
  const site = await startDemo({ origin: ORIGIN }), b = newBrowser(site), at = '/cms/api/entry/articles/a-recipe-for-rough-weather'; await b.signIn('colin@example.org');
  const J = r => ({ status: r.status, ...JSON.parse(r.text) }), colin = J(await b.get('/cms/api/site')).me.person.id, e = J(await b.get(at)); await b.post('/account/sign-out'); await b.signIn('cleo@example.org');
  const cookies = b; t.mock.method(globalThis, 'fetch', async (u, o) => { assert.equal(o.headers['x-cms-as'], colin); const r = await cookies.put(u, JSON.parse(o.body), o.headers); return new Response(r.text, { status: r.status }); });
  askAs(colin); await assert.rejects(ask(at, { method: 'PUT', headers: {}, body: JSON.stringify({ text: e.text + 'By Colin.\n', sha: e.sha }) }), /Someone else has signed in/); askAs(null);
});
