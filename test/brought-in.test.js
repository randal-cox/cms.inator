// A draft that took in the site's version says so when it's saved, and publishing trusts that. So it must never say it when it isn't so. Each of
// these was shown to go wrong before it was fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountEntry } from '../src/editor/entry.js';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';
import { newPage, newStorage } from './page.js';
const articles = { name: 'articles', label: 'Articles', one: 'Article', kind: 'page', create: true, fields: [{ name: 'title', label: 'Title', widget: 'string' }, { name: 'excerpt', label: 'Excerpt', widget: 'text', required: false }] };
const TEXT = '---\ntitle: Fog\nmood: "grey"\n---\nHello.\n', tick = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };
class Conflict extends Error { conflict = true; }
function open(t, { storage = newStorage(), slug = 'fog', text = TEXT, sha = 'a1', collection = articles, ...o } = {}) {
  const page = newPage(), body = { text: '', merge: false, get mergeView() { return { isOpen: body.merge }; } }, sent = []; let n = 1, hook;
  if (!t.clock) { t.mock.timers.enable({ apis: ['setInterval'] }); t.clock = true; }
  // openMerge as draft.inator does it: accept replaces the text as one undoable step; leave changes nothing.
  body.openMerge = x => { body.asked = x; body.merge = true; body.before = body.text; return new Promise(r => { body.choose = (k, c) => hook.merge.onExtraItem(k, c); body.finish = async (v, ch = {}) => { for (const [k, c] of Object.entries(ch)) hook.merge.onExtraItem(k, c); body.merge = false; if (v !== null) body.text = v; r({ accepted: v !== null }); await tick(); }; }); };
  body.ctrlZ = () => { body.text = body.before; };
  const api = mountEntry(page.root, { collection, slug, text, sha, mayEdit: true, pr: null, storage, draft: { mountEditor: (h, x) => { hook = x; body.text = x.text; return body; }, renderArticle: b => ({ html: b }) },
    site: { me: { person: { id: 'p_1' } }, people: 'people', groups: [], entries: { articles: [{ slug: 'fog', title: 'Fog' }] } }, save: async (...a) => { sent.push(a); return { sha: `s${n++}`, pr: null }; }, moved: (...a) => page.went.push(a[0]), ...o });
  const all = s => page.root.querySelectorAll(s), button = l => all('button').findLast(b => b.textContent === l);
  t.after(() => api.close());
  const vis = c => { const x = page.root.querySelector(c); return x.hidden ? null : x.textContent; };
  return { page, body, sent, api, storage, button, status: () => page.root.querySelector('.cms-status').textContent, bar: () => vis('.cms-apart'), notice: () => vis('.cms-notice'),
    press: async l => { const b = button(l); assert.ok(b, `no "${l}"`); b.focus(); b.click(); await tick(); }, type: (s, v) => { const i = page.root.querySelector(s); i.value = v; i.dispatch('input'); } };
}
const V1 = 'c'.repeat(40), V2 = 'd'.repeat(40);

test('settled side by side, then undone in the text: the draft doesn\'t claim it, and can\'t be published over theirs', async t => {
  const site = await startDemo({ origin: ORIGIN }), hub = site.hub, b = newBrowser(site); await b.signIn('cleo@example.org');
  const J = r => ({ status: r.status, ...JSON.parse(r.text) }), at = '/cms/api/entry/articles/night-ferry', path = 'content/articles/night-ferry.md', get = async () => J(await b.get(at));
  const e0 = await get(), paras = e0.text.trimEnd().split('\n\n'), last = paras.at(-1);
  await b.put(at, { text: e0.text.replace(last, last + ' MINE.'), sha: e0.sha });
  hub.push({ [path]: e0.text.replace(last, last + ' THEIRS.') });
  const now = await get(); assert.ok(now.apart); const meta = J(await b.get('/cms/api/site')), sent = [];
  const { draft: _d, ...ent } = now, e = open(t, { ...ent, slug: 'night-ferry', site: meta, collection: meta.collections.find(c => c.name === 'articles'), newer: get, actions: now.actions,
    save: async (text, sha, to, a, u, joins = null) => { sent.push(joins); const r = J(await b.put(at, { text, sha, ...(joins && { joins }) })); if (r.status !== 200) throw Object.assign(new Error(r.error), { conflict: r.status === 409 }); return r; },
    act: async (action, sha) => { const r = J(await b.post(at + '/act', null, { json: { action, sha } })); if (r.status !== 200) throw new Error(r.error); return r; } });
  await e.press('Bring them together');
  await e.body.finish(e.body.text.replace('MINE.', 'MINE. THEIRS.'));
  e.body.ctrlZ(); t.mock.timers.tick(1000); e.body.text += '\nOne more line.\n'; await e.press('Save');
  await e.press('Publish'); await tick(); if (e.button('Publish anyway')) await e.press('Publish anyway');
  assert.deepEqual(sent, [null]); assert.ok(e.bar()); assert.deepEqual(e.page.went, []); assert.ok(hub.file(path).includes('THEIRS'));
});

const draft = TEXT.replace('Hello.', 'Hello.\n\nMine.'), v1 = TEXT.replace('Hello.', 'Theirs1.\n\nHello.'), first = { base: TEXT, text: v1, sha: V1 };
test('what came in was changed since: it asks, and saves it only if that\'s meant', async t => {
  const e = open(t, { text: draft, apart: first }); await e.press('Bring them together'); e.body.text = e.body.text.replace('Theirs1.\n\n', '') + '\nMore.\n'; await e.press('Save');
  assert.equal(e.sent.length, 0); assert.match(e.notice(), /Some of what came in from the site/); await e.press('Not yet'); assert.equal(e.notice(), null); assert.equal(e.sent.length, 0);
  await e.press('Save'); await e.press('Save it like this'); assert.deepEqual([e.sent.length, e.sent[0][5]], [1, V1]);
  const f = open(t, { text: draft, apart: first }); await f.press('Bring them together'); f.body.text += '\nMore.\n'; await f.press('Save'); assert.equal(f.sent.length, 1, 'more writing of one\'s own asks nothing');
});

test('the site changes twice, and the first change was undone here: both come in', async t => {
  let c = true; const v2 = v1.replace('grey', 'green');
  const e = open(t, { text: draft, apart: first, newer: async () => ({ text: draft, sha: 'a1', mayEdit: true, apart: { base: TEXT, text: v2, sha: V2 } }), save: async (...a) => { e.sent.push(a); if (c) { c = false; throw new Conflict('Again.'); } return { sha: 'z', pr: null }; } });
  await e.press('Bring them together'); await e.press('Save'); assert.match(e.bar(), /Again\..*once more/); assert.equal(e.notice(), null, 'one message at a time');
  e.body.text = 'Hello.\n\nMine.\n'; await e.press('Bring them together'); await e.press('Save'); assert.match(e.sent[1][0], /green[\s\S]*Theirs1\.\n\nHello\.\n\nMine\./); assert.equal(e.sent[1][5], V2);
});

test('the site changes, and changes back: what came in can be taken out again', async t => {
  let c = true; const newer = async () => ({ text: draft, sha: 'a1', mayEdit: true, apart: null }), save = e => async (...a) => { e().sent.push(a); if (a[5]) throw new Conflict('Changed again.'); return { sha: 'z', pr: null }; };
  const e = open(t, { text: draft, apart: first, newer, save: save(() => e) }); await e.press('Bring them together'); e.body.text += '\nMore.\n'; await e.press('Save'); assert.match(e.notice(), /gone back to how it was/); assert.equal(e.status(), 'Not saved');
  await e.press('Take it out again'); assert.equal(e.body.text, 'Hello.\n\nMine.\n\nMore.\n'); assert.equal(e.bar(), null); await e.press('Save'); assert.equal(e.sent[1].length, 5); assert.equal(e.status(), 'Saved');
  const k = open(t, { text: draft, apart: first, newer, save: save(() => k) }); await k.press('Bring them together'); await k.press('Save'); await k.press('Keep it'); await k.press('Save'); assert.ok(k.sent[1][0].includes('Theirs1')); assert.equal(k.sent[1].length, 5);
});

test('it isn\'t called saved when it\'s only the same text', async t => {
  const same = TEXT.replace('Hello.', 'Same.'), e = open(t, { text: same, apart: { ...first, text: same }, newer: async () => ({ text: same, sha: 'a1', mayEdit: true, apart: { base: TEXT, text: same + '\nTheirs2.\n', sha: V2 } }), save: async () => { throw new Conflict('Changed again.'); } });
  await e.press('Bring them together'); await e.press('Save'); assert.equal(e.status(), 'Not saved'); assert.match(e.bar(), /once more/);
});

test('while it\'s settled side by side, nothing is sent, and what\'s typed in the fields is kept', async t => {
  const acts = [], mine = TEXT.replace('Hello.', 'Mine.'), theirs = TEXT.replace('Hello.', 'Theirs.'), e = open(t, { text: mine, apart: { ...first, text: theirs }, actions: ['submit'], act: async a => { acts.push(a); return {}; } });
  await e.press('Bring them together'); assert.equal(e.bar(), null); assert.equal(e.page.window.dispatch('beforeunload').defaultPrevented, true); await e.press('Send for review'); assert.deepEqual(acts, []); assert.match(e.status(), /Finish the merge/);
  await e.body.finish(null); assert.equal(e.status(), 'Saved'); assert.ok(e.bar());
  const g = open(t, { text: mine.replace('Fog', 'Haze'), apart: { ...first, text: theirs.replace('Fog', 'Mist') } }); await g.press('Bring them together'); g.body.choose('title', 'theirs'); g.type('.di-lead', 'Typed after'); await g.body.finish('Both.\n');
  assert.match(g.api.text, /title: Typed after[\s\S]*Both\./); assert.match(g.notice(), /“Title”: yours is here/); await g.press('Undo'); assert.match(g.api.text, /title: Typed after[\s\S]*Mine\./);
});
