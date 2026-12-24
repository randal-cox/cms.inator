// The entry editor on a page: what it saves, keeps, and refuses, and that nobody's typing is lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountEntry } from '../src/editor/entry.js';
import { newPage, newStorage } from './page.js';

const articles = { name: 'articles', label: 'Articles', one: 'Article', kind: 'page', fields: [{ name: 'title', label: 'Title', widget: 'string' }, { name: 'excerpt', label: 'Excerpt', widget: 'text', required: false }, { name: 'published', label: 'Published', widget: 'date', required: false }] };
const TEXT = '---\ntitle: Fog\n# kept\nmood: "grey"\n---\nHello.\n', tick = () => new Promise(r => setImmediate(r));
class Conflict extends Error { conflict = true; }

/** Open the editor. `body` stands in for draft.inator, through the interface the editor may use. */
function open(t, { storage = newStorage(), slug = 'fog', text = TEXT, sha = 'a1', id = 'p_1', ...o } = {}) {
  const page = newPage(), body = { text: '' }, sent = [], saved = []; let n = 1;
  if (!t.clock) { t.mock.timers.enable({ apis: ['setInterval'] }); t.clock = true; }
  const api = mountEntry(page.root, { collection: articles, slug, text, sha, mayEdit: true, pr: null, storage, draft: { mountEditor: (host, x) => { body.text = x.text; return body; }, renderArticle: b => ({ html: `<p>${b}</p>` }) },
    site: { me: { person: { id } }, people: 'people', groups: [], entries: { articles: [{ slug: 'fog', title: 'Fog' }] } }, save: async (...a) => { sent.push(a); return { sha: `s${n++}`, pr: { url: '#', number: 7, stage: 'draft' } }; }, saved: s => saved.push(s), moved: (...a) => page.went.push(a[0]), ...o });
  const all = sel => page.root.querySelectorAll(sel), button = label => all('button').find(b => b.textContent === label);
  const e = { page, body, sent, saved, api, storage, all, button, status: () => page.root.querySelector('.cms-status').textContent, notice: () => { const x = page.root.querySelector('.cms-notice'); return x.hidden ? null : x.textContent; },
    second: () => t.mock.timers.tick(1000), press: async label => { const b = button(label); assert.ok(b, `no "${label}" button`); b.click(); await tick(); await tick(); }, type: (sel, v) => { const i = page.root.querySelector(sel); i.value = v; i.dispatch('input'); },
    kept: () => [...storage.all].map(([k, v]) => [k.split(':').slice(2).join(':').split('#')[0], JSON.parse(v).text]) };
  t.after(() => api.close()); return e;
}
const leaving = e => e.page.window.dispatch('beforeunload').defaultPrevented;

test('saving sends the whole file, with only what was changed changed', async t => {
  const e = open(t); assert.equal(e.api.text, TEXT); assert.equal(leaving(e), false);
  e.type('.di-lead', 'Fog, again'); e.body.text += 'More.\n'; e.second(); assert.match(e.status(), /kept in this browser/); assert.equal(leaving(e), true);
  await e.press('Save'); assert.deepEqual(e.sent, [['---\ntitle: Fog, again\n# kept\nmood: "grey"\n---\nHello.\nMore.\n', 'a1', 'fog', [], []]]);
  assert.equal(e.status(), 'Saved'); assert.equal(leaving(e), false); assert.deepEqual(e.kept(), []); assert.match(e.page.root.querySelector('.cms-pr').textContent, /Draft \(#7\)/);
  e.body.text += 'x'; await e.press('Save'); assert.equal(e.sent[1][1], 's1', 'the next save names the revision this one made');
  await e.press('Save'); assert.equal(e.sent.length, 2); assert.match(e.status(), /Nothing has changed/);
});

test('Ctrl+S saves, and only while the editor is open', async t => {
  const e = open(t), key = () => e.page.document.dispatch('keydown', { key: 's', ctrlKey: true }); e.body.text = 'x';
  assert.equal(key().defaultPrevented, true); await tick(); assert.equal(e.sent.length, 1); e.api.close(); e.body.text = 'y'; assert.equal(key().defaultPrevented, false); assert.equal(e.sent.length, 1);
});

test('typing while a save is on its way isn\'t lost, or called saved', async t => {
  let finish; const e = open(t, { save: (...a) => new Promise(r => { finish = () => r({ sha: 's1', pr: null }); e.sent.push(a); }) });
  e.body.text = 'One'; e.button('Save').click(); await tick(); e.body.text = 'One two'; await e.press('Save'); assert.equal(e.sent.length, 1, 'one at a time');
  finish(); await tick(); await tick(); assert.match(e.status(), /Not saved yet/); assert.match(e.kept()[0][1], /One two$/); assert.equal(leaving(e), true);
});

test('a new entry: its address follows its title, and typing after the first save stays with it', async t => {
  const e = open(t, { slug: '', text: '', sha: null }); e.type('.di-lead', 'A Fine Day!'); assert.equal(e.page.root.querySelector('#cms-slug').value, 'a-fine-day');
  e.type('#cms-slug', 'fine'); e.type('.di-lead', 'A Fine Day'); assert.equal(e.page.root.querySelector('#cms-slug').value, 'fine', 'until it\'s been changed by hand');
  e.second(); assert.deepEqual(e.kept().map(k => k[0]), ['articles/']);
  await e.press('Save'); assert.deepEqual(e.sent[0].slice(1), [null, 'fine', [], []]); assert.deepEqual(e.saved, ['fine']); assert.deepEqual(e.kept(), []);
  e.body.text = 'After the save'; e.second(); assert.deepEqual(e.kept().map(k => k[0]), ['articles/fine']); e.api.close();
  // Another new entry isn't offered it, and this one is.
  const next = open(t, { slug: '', text: '', sha: null, storage: e.storage }); assert.equal(next.notice(), null); next.api.close();
  const back = open(t, { slug: 'fine', text: e.sent[0][0], sha: 's1', storage: e.storage }); assert.match(back.notice(), /unsaved work/); await back.press('Restore it'); assert.match(back.body.text, /After the save/);
});

test('a new entry needs a title, and an address that\'s free and well made', async t => {
  const e = open(t, { slug: '', text: '', sha: null }); await e.press('Save'); assert.match(e.status(), /Title is required/); assert.equal(e.page.document.activeElement, e.page.root.querySelector('.di-lead'));
  e.type('.di-lead', 'T'); for (const [slug, why] of [['', /Give it an address/], ['Not Good', /small letters/], ['fog', /Another entry/]]) { e.type('#cms-slug', slug); await e.press('Save'); assert.match(e.status(), why); }
  assert.equal(e.sent.length, 0);
});

test('a save that fails keeps the work, says why, and can be tried again', async t => {
  let ok = false; const e = open(t, { save: async (...a) => { e.sent.push(a); if (!ok) throw new Error('The site couldn\'t be reached.'); return { sha: 's1', pr: null }; } });
  e.body.text = 'Mine'; await e.press('Save'); assert.equal(e.status(), 'Not saved'); assert.match(e.notice(), /couldn't be reached/); assert.match(e.kept()[0][1], /Mine$/); assert.equal(e.body.text, 'Mine');
  ok = true; await e.press('Save'); assert.equal(e.notice(), null); assert.equal(e.status(), 'Saved'); assert.equal(e.sent[1][1], 'a1');
});

test('someone else saved first: theirs isn\'t replaced, and mine can be copied or brought back', async t => {
  const e = open(t, { save: async () => { throw new Conflict('Someone else saved this.'); } }); e.body.text = 'Mine'; await e.press('Save');
  assert.match(e.notice(), /Someone else/); await e.press('Copy my text'); assert.match(e.page.copied[0], /Mine$/); await e.press('Load the newer version'); assert.deepEqual(e.page.went, ['reload']); assert.equal(leaving(e), false, 'and the browser doesn\'t ask');
  const next = open(t, { storage: e.storage, text: TEXT + 'Theirs', sha: 'b2' }); assert.match(next.notice(), /saved since/); assert.match(next.body.text, /Theirs/);
});

test('someone else saved first, in the same place: the two are settled side by side', async t => {
  const both = TEXT.replace('mood: "grey"', 'mood: "blue"').replace('Hello.', 'Hi there.').replace('title: Fog', 'title: Mist'), newer = { text: both, sha: 'b2', pr: null, mayEdit: true };
  const clash = (more = {}, o = {}) => { const e = open(t, { newer: async () => ({ ...newer, ...more }), ...o, save: async (...a) => { e.sent.push(a); if (a[1] !== 'b2') throw new Conflict('Someone else saved this.'); return { sha: 'c3', pr: null }; } });
    e.body.openMerge = x => { e.asked = x; return new Promise(r => { e.settle = (text, choices = {}) => { if (text !== null) e.body.text = text; for (const [k, v] of Object.entries(choices)) e.chose(k, v); r({ accepted: text !== null, text: e.body.text }); }; }); }; return e; };
  let hook; const e_ = {}, e = clash({}, { draft: { mountEditor: (host, x) => { hook = x; e_.text = x.text; return e_; }, renderArticle: b => ({ html: b }) } }), chose = (k, v) => hook.merge.onExtraItem(k, v);
  e.chose = chose; e.body = Object.assign(e_, { openMerge: e.body.openMerge }); e_.text = 'Goodbye.\n'; e.type('.di-lead', 'Haze');
  await e.press('Save'); assert.match(e.notice(), /You both changed “Title”.*same place in the text.*side by side/); assert.equal(e.button('Put both together'), undefined);
  // Left: everything is as it was, and it's offered again.
  await e.press('Settle it side by side'); assert.equal(e.notice(), null); assert.equal(e.asked.base, 'Hello.\n'); assert.equal(e.asked.theirs, 'Hi there.\n');
  assert.deepEqual(e.asked.extraItems.map(x => [x.id, x.choices.map(c => c.label)]), [['title', ['Yours: Haze', 'Theirs: Mist']]]);
  e.settle(null); await tick(); assert.equal(e_.text, 'Goodbye.\n'); assert.match(e.notice(), /side by side/); assert.equal(e.sent.length, 1);
  // Accepted: my text, their title, and the field only they changed. Saved only when I say, on top of theirs.
  await e.press('Settle it side by side'); e_.text = 'Goodbye there.\n'; e.settle('Goodbye there.\n', { title: 'theirs' }); await tick(); await tick();
  const all = both.replace('Hi there.', 'Goodbye there.'); assert.equal(e.api.text, all); assert.match(e.notice(), /settled, and not saved yet/); assert.equal(e.sent.length, 1); assert.equal(leaving(e), true);
  await e.press('Undo'); assert.match(e.api.text, /title: Haze[\s\S]*mood: "grey"[\s\S]*Goodbye\.\n$/); await e.press('Save'); assert.equal(e.sent[1][1], 'a1');
  await e.press('Settle it side by side'); e.settle('Goodbye there.\n', { title: 'mine' }); await tick(); await tick(); await e.press('Save'); assert.deepEqual(e.sent[2].slice(0, 2), [all.replace('title: Mist', 'title: Haze'), 'b2']); assert.equal(e.status(), 'Saved');
});

test('two saves aren\'t settled side by side when that could change who reads it', async t => {
  let hook; const draft = body => ({ mountEditor: (host, x) => Object.assign((hook = x, body), { text: x.text, openMerge: async () => { throw new Error('not here'); } }), renderArticle: b => ({ html: b }) }), PART = '\n{only members}\nPrivate.\n{end only}\n';
  const offered = async (was, theirs, mine) => { const body = {}, e = open(t, { text: was, draft: draft(body), newer: async () => ({ text: theirs, sha: 'b2', pr: null, mayEdit: true }), save: async () => { throw new Conflict('Someone else saved this.'); } }); body.text = mine; await e.press('Save'); assert.ok(e.button('Copy my text')); return !!e.button('Settle it side by side'); };
  const only = s => s.replace('title: Fog', 'title: Fog\nvisibility: members');
  assert.equal(await offered(TEXT, TEXT.replace('Hello.', 'Hi.'), 'Bye.\n'), true);
  assert.equal(await offered(TEXT, only(TEXT).replace('Hello.', 'Hi.'), 'Bye.\n'), false, 'they closed it'); assert.equal(await offered(only(TEXT), TEXT.replace('Hello.', 'Hi.'), 'Bye.\n'), false, 'they opened it');
  assert.equal(await offered(only(TEXT), only(TEXT).replace('Hello.', 'Hi.'), 'Bye.\n'), true, 'one audience, the same in all three');
  assert.equal(await offered(TEXT + PART, TEXT.replace('Hello.', 'Hi.') + PART, 'Bye.\n' + PART), true, 'the view says who reads each part');
  assert.equal(await offered(only(TEXT) + PART, only(TEXT).replace('Hello.', 'Hi.') + PART, 'Bye.\n' + PART), true); assert.equal(hook.zoneLabel(null), 'everyone who may read the entry'); assert.equal(hook.zoneLabel('only members'), 'only members');
  open(t, { draft: draft({}) }); assert.equal(hook.zoneLabel(null), 'everyone'); assert.match(hook.zoneLabel('unclear'), /unclear/);
});

test('someone else saved first: both can go together, once looked over, or it says what clashes', async t => {
  const newer = { text: TEXT.replace('mood: "grey"', 'mood: "blue"') + '\nTheirs.\n', sha: 'b2', pr: null, mayEdit: true }; let clash = true;
  const e = open(t, { newer: async () => newer, save: async (...a) => { e.sent.push(a); if (clash) throw new Conflict('Someone else saved this.'); return { sha: 'c3', pr: null }; } });
  e.type('.di-lead', 'Mist'); await e.press('Save'); assert.match(e.notice(), /different places/); await e.press('Put both together');
  const all = newer.text.replace('Fog', 'Mist'); assert.equal(e.api.text, all); assert.equal(e.sent.length, 1, 'not saved by itself'); assert.match(e.notice(), /“mood”, and the text, in one place/); assert.match(e.status(), /Not saved yet/); assert.equal(e.kept()[0][1], all);
  await e.press('Undo'); assert.equal(e.api.text, TEXT.replace('Fog', 'Mist')); await e.press('Save'); assert.equal(e.sent[1][1], 'a1', 'and it\'s back on what it started from');
  await e.press('Put both together'); clash = false; await e.press('Save'); assert.deepEqual(e.sent[2].slice(0, 2), [all, 'b2']); assert.equal(e.status(), 'Saved'); assert.equal(e.notice(), null);
  const same = open(t, { newer: async () => ({ ...newer, text: TEXT.replace('Fog', 'Haze') }), save: async () => { throw new Conflict('Someone else saved this.'); } }); same.type('.di-lead', 'Mist'); await same.press('Save');
  assert.match(same.notice(), /You both changed “Title”/); assert.ok(!same.button('Put both together')); assert.ok(same.button('Copy my text'));
  for (const o of [{ mayEdit: false }, { trashed: true }]) { const no = open(t, { newer: async () => ({ ...newer, ...o }), save: async () => { throw new Conflict('Someone else saved this.'); } }); no.body.text = 'Mine'; await no.press('Save'); assert.ok(!no.button('Put both together')); }
  const off = open(t, { newer: async () => { throw new Error('offline'); }, save: async () => { throw new Conflict('Someone else saved this.'); } }); off.body.text = 'Mine'; await off.press('Save'); assert.ok(off.button('Copy my text'));
});

test('unsaved work on offer is never written over before it\'s answered', async t => {
  const first = open(t); first.body.text = 'Precious'; first.second(); first.api.close(); const { storage } = first, kept = first.kept();
  const e = open(t, { storage }); e.body.text = 'Something new'; e.second(); assert.ok(e.kept().some(k => k[1] === kept[0][1])); assert.equal(e.kept().length, 2, 'and what\'s typed meanwhile is kept too'); await e.press('Save'); assert.equal(e.sent.length, 0); assert.match(e.status(), /First restore or discard/);
  await e.press('Discard it'); assert.match(e.kept()[0][1], /Something new$/); await e.press('Save'); assert.equal(e.sent.length, 1);
  const other = open(t, { storage: Object.assign(newStorage(), { all: storage.all }), id: 'p_2' }); assert.equal(other.notice(), null, 'someone else on this computer isn\'t shown it');
});

test('a browser that won\'t keep things isn\'t said to have kept them', t => { const e = open(t, { storage: newStorage(true) }); e.body.text = 'x'; e.second(); assert.equal(e.status(), 'Not saved yet'); assert.equal(leaving(e), true); });

test('publishing saves first; if either fails, the page and the work stay', async t => {
  const did = [], act = async (...a) => { did.push(a); }, e = open(t, { act, actions: ['publish', 'discard'], pr: { url: '#', number: 7 } });
  e.body.text = 'New'; await e.press('Publish'); assert.equal(e.sent.length, 1); assert.deepEqual(did, [['publish', 's1', undefined]]); assert.deepEqual(e.page.went, ['publish']);
  const stuck = open(t, { act, actions: ['publish'], save: async () => { throw new Error('No.'); } }); stuck.body.text = 'New'; await stuck.press('Publish'); assert.equal(did.length, 1, 'nothing old is published');
  const refused = open(t, { act: async () => { throw new Error('Not now.'); }, actions: ['publish', 'discard'] }); refused.body.text = 'New'; refused.second();
  await refused.press('Discard draft'); assert.match(refused.notice(), /Set this draft aside/); await refused.press('Discard draft'); assert.match(refused.kept()[0]?.[1] ?? '', /New$/, 'still kept, as it wasn\'t discarded'); assert.equal(refused.page.went.length, 0);
});

test('sending work back can say why, and cancelling does nothing', async t => {
  const did = [], e = open(t, { act: async (...a) => { did.push(a); }, actions: ['return'], mayNote: true, note: async () => ({ notes: [] }), pr: { url: '#', number: 7, stage: 'review' } });
  await e.press('Back to draft'); await e.press('Cancel'); assert.equal(did.length, 0); await e.press('Back to draft'); e.type('#cms-why', 'Too long'); e.all('.cms-notice')[0].querySelector('button').click(); await tick(); assert.deepEqual(did, [['return', 'a1', 'Too long']]);
});

test('previewing saves what\'s on the screen first', async t => {
  const e = open(t, { preview: true }), link = () => e.all('a').find(a => a.textContent === 'Preview'); assert.equal(link().click().defaultPrevented, false);
  e.body.text = 'New'; link().click(); await tick(); await tick(); assert.equal(e.sent.length, 1); assert.equal(e.page.opened[0].location, '/cms/preview/articles/fog');
  const bad = open(t, { preview: true, save: async () => { throw new Error('No.'); } }); bad.body.text = 'New'; bad.all('a').find(a => a.textContent === 'Preview').click(); await tick(); await tick(); assert.equal(bad.page.opened[0].closed, true);
});

test('pictures get their lasting names in the text, and typing meanwhile stays', async t => {
  let finish; const e = open(t, { save: text => new Promise(r => { finish = () => r({ sha: 's1', pr: null, text: text.replaceAll('/uploads/a.png', '/uploads/a-1x1-ff.png'), renamed: { '/uploads/a.png': '/uploads/a-1x1-ff.png' } }); }) });
  e.body.text = '![x](/uploads/a.png)'; e.button('Save').click(); await tick(); e.body.text += ' and more'; finish(); await tick(); await tick(); assert.equal(e.body.text, '![x](/uploads/a-1x1-ff.png) and more'); assert.match(e.status(), /Not saved yet/);
});

test('someone who may only read it gets no way to change it', t => {
  const e = open(t, { mayEdit: false }); assert.equal(e.button('Save'), undefined); assert.equal(e.page.root.querySelector('.cms-fields').disabled, true); assert.match(e.status(), /not change it/); assert.equal(e.page.root.querySelector('#cms-slug'), null); e.second(); assert.deepEqual(e.kept(), []);
});

test('cropping a picture puts the new one in the text, and the original can come back', async t => {
  let next = '/uploads/a-2.jpg'; const from = {}, pictures = { swap: (x, a, b) => x.replaceAll(a, b), used: x => [...new Set(x.match(/\/uploads\/[\w-]+\.jpg/g) ?? [])].map(path => ({ path, label: path.slice(9), url: 'blob:x', original: path in from })), original: p => from[p], edit: async p => { if (next instanceof Error) throw next; if (next) from[next] = p; return next; } };
  const e = open(t, { pictures, text: '---\ntitle: Fog\n---\n![x](/uploads/a.jpg)\n' }), panel = () => e.page.root.querySelector('.cms-pictures'); e.second();
  assert.equal(panel().hidden, false); assert.match(panel().textContent, /Pictures here \(1\)/); assert.equal(e.button('Use the original'), undefined);
  e.body.text += 'Typed just now.'; await e.press('Crop or turn'); assert.equal(e.body.text, '![x](/uploads/a-2.jpg)\nTyped just now.'); assert.match(e.status(), /Not saved yet/); assert.equal(e.page.document.activeElement.getAttribute('data-path'), '/uploads/a-2.jpg');
  await e.press('Use the original'); assert.match(e.body.text, /uploads\/a\.jpg/);
  next = null; await e.press('Crop or turn'); assert.match(e.body.text, /uploads\/a\.jpg/, 'cancelled'); next = new Error('Couldn\'t open it.'); await e.press('Crop or turn'); assert.match(e.status(), /Couldn't open/);
  e.body.text = 'None.'; e.second(); assert.equal(panel().hidden, true);
  const reader = open(t, { pictures, mayEdit: false, text: '---\ntitle: Fog\n---\n![x](/uploads/a.jpg)\n' }); reader.second(); assert.equal(reader.button('Crop or turn'), undefined);
});

test('the editor has a heading that says what\'s open, and Escape closes its menu', t => {
  const e = open(t, { act: async () => {}, actions: ['unpublish', 'trash'] }), [h, ...more] = e.all('h1'); assert.equal(h.textContent, 'Article: Fog'); assert.equal(more.length, 0);
  const menu = e.page.root.querySelector('.cms-more'); menu.open = true; e.button('Move to trash').dispatch('keydown', { key: 'Escape' }); assert.equal(menu.open, false); assert.equal(e.page.document.activeElement.textContent, 'More');
});

test('a new entry\'s heading follows its first save', async t => {
  const e = open(t, { slug: '', text: '', sha: null }), h = e.all('h1')[0]; assert.equal(h.textContent, 'New article');
  e.type('.di-lead', 'A Fine Day'); await e.press('Save'); assert.equal(h.textContent, 'Article: A Fine Day'); assert.equal(e.api.title, 'A Fine Day');
});

test('after a move, the page says how it went, and keeps saying it', t => {
  const e = open(t, { did: 'publish' }), at = e.page.document.activeElement; assert.equal(e.status(), 'Published'); assert.equal(at, e.all('h1')[0]); assert.equal(at.getAttribute('aria-describedby'), 'cms-status'); e.second(); assert.equal(e.status(), 'Published');
  assert.equal(open(t, { did: 'publish', text: '---\ntitle: Fog\npublished: 2999-01-01\n---\n' }).status(), 'Scheduled');
  assert.notEqual(open(t, { did: 'constructor' }).page.document.activeElement?.tagName, 'H1');
});

test('a question starts the keyboard on Cancel, which puts it back', async t => {
  const e = open(t, { act: async () => {}, actions: ['discard', 'trash'] }), on = () => e.page.document.activeElement.textContent;
  await e.press('Discard draft'); assert.equal(on(), 'Cancel'); await e.press('Cancel'); assert.equal(on(), 'Discard draft'); assert.equal(e.notice(), null);
  await e.press('Move to trash'); await e.press('Cancel'); assert.equal(on(), 'More');
});

test('before publishing: save, say what looks unfinished, and let the writer decide', async t => {
  const did = [], order = []; let found = ['One.', 'Two.'];
  const e = open(t, { act: async a => { did.push(a); return {}; }, actions: ['publish'], check: async () => { order.push(e.sent.length); return found; } });
  e.body.text += 'More.'; await e.press('Publish'); await tick(); assert.deepEqual(order, [1], 'saved first'); assert.deepEqual(did, []); assert.match(e.notice(), /2 things to look at first:.*One\.Two\./);
  const on = e.page.document.activeElement; assert.equal(on.textContent, 'Go back to it'); assert.equal(on.getAttribute('aria-describedby'), 'cms-found');
  await e.press('Go back to it'); assert.equal(e.notice(), null); assert.equal(e.status(), 'Saved'); assert.equal(e.page.document.activeElement.textContent, 'Publish'); assert.deepEqual(did, []);
  await e.press('Publish'); await e.press('Publish anyway'); assert.deepEqual(did, ['publish']);
});

test('with nothing found, or a check that fails, publishing goes ahead', async t => {
  for (const check of [async () => [], async () => { throw new Error('offline'); }, undefined]) { const did = [], e = open(t, { act: async a => { did.push(a); return {}; }, actions: ['publish'], check }); await e.press('Publish'); await tick(); assert.deepEqual(did, ['publish']); }
});

test('a chosen entry is a link to its own page, in a new tab, where this person may open that collection', async t => {
  const rel = (name, collection, more) => ({ name, label: name, widget: 'relation', collection, display_fields: ['{{name}}'], required: false, ...more });
  const collection = { name: 'essays', label: 'Essays', one: 'Essay', kind: 'page', fields: [{ name: 'title', label: 'Title', widget: 'string' }, rel('authors', 'people', { multiple: true }), rel('topic', 'topics'), rel('secret', 'hidden'), { name: 'visibility', label: 'Who', widget: 'string', required: false }] };
  const e = open(t, { collection, text: '---\ntitle: A\nauthors: [ada, gone]\ntopic: "night & day"\nsecret: x\n---\nText\n',
    site: { me: { person: { id: 'p_1' } }, people: 'people', groups: [], collections: [{ name: 'people' }, { name: 'topics' }], entries: { people: [{ slug: 'ada', name: 'Ada' }], topics: [{ slug: 'night & day', name: 'Night' }], hidden: [{ slug: 'x', name: 'X' }] } } });
  const links = e.all('a').filter(a => a.getAttribute('target') === '_blank' && a.getAttribute('href').startsWith('/cms/edit/'));
  assert.deepEqual(links.map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('rel')]), [['Ada', '/cms/edit/people/ada', 'noopener'], ['Night', '/cms/edit/topics/night%20%26%20day', 'noopener']]);
  assert.ok(e.all('.di-none').some(n => n.textContent === 'Everyone')); assert.equal(leaving(e), false);
});

/** An editor with a cursor, as draft.inator's is: insert() replaces the selection, or goes in at `at`. */
function typing() {
  let v = '', heard = {}; const b = { sel: [0, 0], get text() { return v; }, set text(t) { v = t; heard.change?.({ text: v, source: 'api' }); }, on: (type, fn) => { heard[type] = fn; },
    insert(s, { at } = {}) { const [x, y] = at == null ? b.sel : [at, at]; v = v.slice(0, x) + s + v.slice(y); b.sel = [x + s.length, x + s.length]; heard.change?.({ text: v, source: 'insert' }); return { start: x, end: x + s.length }; },
    paste(s) { const x = b.sel[0]; b.insert(s); heard.provenance({ kind: 'paste', text: s, range: { start: x, end: x + s.length }, detail: {} }); } };
  return b;
}
const parted = t => { const text = typing(), e = open(t, { collection: { ...articles, address: '/articles/{slug}/' }, site: { me: { person: { id: 'p_1' } }, people: 'people', groups: [{ slug: 'members', label: 'Members', gate: '/members/' }], entries: { articles: [] } }, text: '---\ntitle: T\n---\nHello there, everyone.\n\nThe end.\n', draft: { mountEditor: (host, x) => { text.text = x.text; return text; }, renderArticle: () => ({ html: '' }) } }); return { ...e, text, add: () => e.press('Add a part at the cursor') }; };

test('a part for some readers goes in at the cursor, on lines of its own', async t => {
  const e = parted(t); e.text.sel = [24, 24]; await e.add();
  assert.equal(e.text.text, 'Hello there, everyone.\n\n{access members}\n\nWhat Members read here.\n\n{access otherwise}\n\nWhat everyone else reads here.\n\n{access end}\n\nThe end.\n');
  e.text.sel = [50, 50]; const was = e.text.text; await e.add(); assert.equal(e.text.text, was, 'not inside another'); assert.match(e.status(), /can't go inside another/);
});

test('or around what\'s selected, and nothing selected is lost', async t => {
  const e = parted(t); e.text.sel = [6, 11]; await e.add();
  assert.match(e.text.text, /^Hello \n\n\{access members\}\n\nthere\n\n\{access end\}\n\n, everyone\.\n\nThe end\.\n$/); assert.match(e.status(), /only for Members|kept in this browser/);
});

test('what\'s pasted is said with the save, and survives a reload before it', async t => {
  const long = 'Words from another place, more than five of them.', e = parted(t); e.text.sel = [24, 24]; e.text.paste(long + ' '); e.second();
  assert.deepEqual([...e.storage.all.values()].map(v => JSON.parse(v).arrived), [[{ kind: 'paste', text: long }]]);
  await e.press('Save'); assert.deepEqual(e.sent[0][3], [{ kind: 'paste', text: long }]);
});

const asking = (t, suggestions, o) => { const text = typing(), e = open(t, { text: '---\ntitle: T\n---\nThe *old* tide came in, and the tide went out.\n', suggestions: suggestions.map((s, i) => ({ id: i + 1, at: 1, by: 'Mia', why: '', ...s })), draft: { mountEditor: (host, x) => { text.text = x.text; return text; }, renderArticle: () => ({ html: '' }) }, ...o }); return Object.assign(e, { text, asked: () => e.page.root.querySelector('.cms-asked') }); };

test('a reader\'s suggestion is used in the text, can be put back, and goes with the save', async t => {
  const e = asking(t, [{ quote: 'old tide came', text: 'old tide crept' }, { quote: 'the tide', text: 'it' }]); assert.match(e.asked().textContent, /readers \(2\)/);
  await e.press('Use it'); assert.equal(e.text.text, 'The *old* tide crept in, and the tide went out.\n'); assert.match(e.status(), /Save to keep it/);
  assert.match(e.asked().textContent, /It now reads: The \*old\* tide crept in, and the tide went out\.Marked as used/);
  await e.press('Undo'); assert.equal(e.text.text, 'The *old* tide came in, and the tide went out.\n'); assert.equal(e.api.dirty, false);
  await e.press('Use it'); await e.press('Save'); assert.deepEqual(e.sent[0][4], [1]); assert.match(e.asked().textContent, /readers \(1\)/);
});

test('words that can\'t be found once are left to the editor, and declining takes an answer', async t => {
  const said = []; const e = asking(t, [{ quote: 'tide', text: 'sea' }], { decline: async (...a) => { said.push(a); return { suggestions: [] }; } });
  await e.press('Use it'); assert.match(e.status(), /in the text 2 times/); assert.equal(e.api.dirty, false);
  await e.press('Decline'); e.page.root.querySelector('#cms-reply').value = 'We like it.'; e.page.root.querySelector('.cms-notice').querySelectorAll('button').find(b => b.textContent === 'Decline').click(); await tick(); await tick();
  assert.deepEqual(said, [[1, 'We like it.']]); assert.equal(e.asked().hidden, true); await e.press('Save'); assert.deepEqual(e.sent, []);
});

test('unsaved work that\'s restored still says which suggestions went into it', async t => {
  const e = asking(t, [{ quote: 'old tide came', text: 'old tide crept' }]); await e.press('Use it'); e.api.close();
  const back = asking(t, [{ quote: 'old tide came', text: 'old tide crept' }], { storage: e.storage }); await back.press('Restore it'); await back.press('Save'); assert.deepEqual(back.sent[0][4], [1]);
});

test('a picture used before offers what was said about it, and adds only that', async t => {
  const said = { from: 'The slip', words: { alt: 'Steps', credit: 'Ann Lee', licence: 'CC BY 4.0' } }, p = { path: '/u/a.jpg', label: 'a', url: '/a', said };
  const text = typing(), e = open(t, { text: '---\ntitle: T\n---\n{figure /u/a.jpg | alt:"Mine"}\n', pictures: { used: x => (x.includes('/u/a.jpg') ? [p] : []) }, draft: { mountEditor: (host, x) => { text.text = x.text; return text; }, renderArticle: () => ({ html: '' }) } });
  assert.match(e.page.root.querySelector('.cms-pictures').textContent, /Pictures here \(1\): details to add[\s\S]*As in “The slip”: Ann Lee · CC BY 4\.0/); await e.press('Add its credit and licence');
  assert.equal(text.text, '{figure /u/a.jpg | alt:"Mine" | credit:"Ann Lee" | licence:"CC BY 4.0"}\n'); assert.equal(e.button('Add its credit and licence'), undefined); assert.equal(e.api.dirty, true);
});

test('Versions, in the text\'s own File menu, opens the entry\'s history, and leaves the text where it is', t => {
  let given; const look = { mountEditor: (host, x) => { given = x; return { text: x.text }; }, renderArticle: b => ({ html: b }) }, e = open(t, { draft: look, editorOptions: { file: { export: false, print: false } } });
  assert.deepEqual([given.file.export, given.file.print, given.versions], [false, false, undefined], 'what the host turned off stays off, and the text keeps no versions of its own');
  given.file.versions(); assert.deepEqual(e.page.opened.map(w => w.location), ['/cms/history/articles/fog']); assert.deepEqual(e.page.went, []); e.api.close();
  const fresh = open(t, { slug: '', text: '', sha: null, draft: look }); given.file.versions(); assert.equal(fresh.page.opened.length, 0); assert.match(fresh.status(), /Save it first/);
});

test('with versions kept: the editor saves once, marks its version, and points to later writing that never got saved', async t => {
  const calls = [], later = { id: 'v9', kind: 'auto', at: '2026-12-20T10:00:00Z' }; let items = [later], given, opened = 0;
  const versions = { list: async () => ({ items, more: false }), read: async id => ({ ...later, id, text: 'Written on the train.\n' }), add: async () => {} }, storage = newStorage();
  const draft = { mountEditor: (host, x) => { given = x; return { text: x.text, saveVersion: async () => { calls.push('version'); }, openVersions: () => { opened++; } }; }, renderArticle: b => ({ html: b }) };
  const e = open(t, { draft, versions, storage, save: async () => { calls.push('save'); return { sha: 's1', pr: null }; } }); await tick(); await tick();
  assert.equal(given.versions, versions); assert.equal(given.file.save, false, 'one Save button, ours'); assert.equal(given.file.settings, false); assert.equal(given.file.versions, undefined);
  assert.match(e.notice(), /isn't what's saved now/); await e.press('Look at it'); assert.equal(opened, 1); assert.equal(e.notice(), null); e.api.close();
  const again = open(t, { draft, versions, storage }); await tick(); await tick(); assert.equal(again.notice(), null, 'said once'); again.api.close();
  items = [{ ...later, id: 'v10', kind: 'saved' }]; const saved = open(t, { draft, versions, storage, save: async () => { calls.push('save'); return { sha: 's1', pr: null }; } }); await tick(); await tick(); assert.equal(saved.notice(), null);
  items = [{ ...later, id: 'v11', kind: 'saved', name: 'Night train' }]; const named = open(t, { draft, versions, storage }); await tick(); await tick(); assert.match(named.notice(), /isn't what's saved now/, 'naming a version doesn\'t save the article'); named.api.close();
  saved.type('.di-lead', 'Fog, again'); await saved.press('Save'); assert.deepEqual(calls, ['save', 'version']); assert.equal(saved.status(), 'Saved');
});

test('the fields fold into a line, and open for a new entry, a field to put right, or a writer who left them open', async t => {
  const storage = newStorage(), fold = e => e.page.root.querySelector('.cms-fold'), line = e => e.page.root.querySelector('.cms-fold-line').textContent, coll = { ...articles, fields: [...articles.fields, { name: 'tags', label: 'Tags', widget: 'relation', collection: 'tags', multiple: true, required: true, value_field: '{{slug}}', display_fields: ['label'] }] };
  const site = { me: { person: { id: 'p_1' } }, people: 'people', groups: [], entries: { articles: [], tags: [{ slug: 'maps', label: 'Maps' }] } }, text = '---\ntitle: T\ntags: [maps]\n---\nOne.\n';
  let e = open(t, { storage, collection: coll, site, text }); assert.equal(fold(e).open, false); assert.match(line(e), /Maps/);
  fold(e).querySelector('summary').click(); fold(e).open = true; e.api.close();   // as a browser does
  e = open(t, { storage, collection: coll, site, text }); assert.equal(fold(e).open, true, 'as it was left');
  fold(e).querySelector('summary').click(); e.api.close(); e = open(t, { storage, collection: coll, site, text }); assert.equal(fold(e).open, false);
  e.api.close(); e = open(t, { storage, collection: coll, site, text: '---\ntitle: T\n---\nOne.\n' }); e.body.text = 'Two.\n'; await e.press('Save');
  assert.equal(e.sent.length, 0); assert.equal(fold(e).open, true, 'it holds the field to put right');
  e.api.close(); assert.equal(fold(open(t, { storage, collection: coll, site, slug: null, sha: null, text: '---\ntitle: T\n---\n' })).open, true);
});

test('before something comes off the site, what uses it is said', async t => {
  const uses = async () => [{ collection: 'articles', slug: 'tide', title: 'Tide', how: ['Tags'], onSite: true }, { collection: 'articles', slug: 'old', title: 'Old', how: ['Tags'], onSite: false }];
  const e = open(t, { uses, actions: ['trash'], act: async () => ({}), moved() {}, onSite: 'published' }); await e.press('Move to trash'); assert.match(e.notice(), /One thing on the site uses it[\s\S]*Tide \(Tags\)/); assert.ok(!e.notice().includes('Old'));
  const f = open(t, { uses: async () => { throw new Error('x'); }, actions: ['trash'], act: async () => ({}), moved() {}, onSite: 'published' }); await f.press('Move to trash'); assert.match(f.notice(), /^Move this to the trash\?/, 'not knowing doesn\'t stop it');
  const g = open(t, { actions: ['discard'], act: async () => ({}), moved() {}, onSite: null }); await g.press('Discard draft'); assert.match(g.notice(), /has never been on the site/);
});

test('what changed on the site since the draft began is brought in when asked, and only a save that has it says so', async t => {
  const draft = TEXT.replace('Hello.', 'Hello.\n\nMine.'), site = TEXT.replace('mood: "grey"', 'mood: "blue"').replace('Hello.', 'Theirs.\n\nHello.'), apart = { base: TEXT, text: site, sha: 'c'.repeat(40) }, said = e => { const x = e.page.root.querySelector('.cms-apart'); return x.hidden ? null : x.textContent; };
  assert.equal(said(open(t)), null);
  const e = open(t, { text: draft, apart }); assert.match(said(e), /changed on the site since this draft was started/); assert.equal(leaving(e), false);
  await e.press('Bring them together'); const both = site.replace('Hello.', 'Hello.\n\nMine.'); assert.equal(e.api.text, both); assert.equal(e.sent.length, 0); assert.equal(said(e), null); assert.match(e.notice(), /On the site, someone changed “mood”, and the text, in one place/); assert.equal(leaving(e), true);
  await e.press('Undo'); assert.equal(e.api.text, draft); assert.ok(said(e)); e.body.text += 'x\n'; await e.press('Save'); assert.equal(e.sent[0].length, 5, 'a save without it doesn\'t claim it'); assert.ok(said(e));
  await e.press('Bring them together'); await e.press('Save'); assert.deepEqual([e.sent[1][1], e.sent[1][5]], ['s1', apart.sha]); assert.equal(said(e), null); assert.equal(e.status(), 'Saved'); e.body.text += 'y'; await e.press('Save'); assert.equal(e.sent[2].length, 5);
  // The same change made in both: there's nothing new in the text, and still something to save.
  const same = open(t, { text: site, apart }); await same.press('Bring them together'); assert.equal(same.api.text, site); assert.equal(same.status(), 'Not saved yet'); await same.press('Save'); assert.equal(same.sent[0][5], apart.sha); assert.equal(said(same), null);
  // Who can read it changed there: never put together here.
  const gate = open(t, { text: draft, apart: { ...apart, text: site.replace('---\nT', 'visibility: [members]\n---\nT') } }); await gate.press('Bring them together'); assert.equal(gate.api.text, draft); assert.match(said(gate), /Who can read it was changed.*discard this draft/);
  // The site changed once more before the save: what's here stays, and only the rest is left to bring in.
  const again = { base: TEXT, text: site.replace('"blue"', '"green"'), sha: 'd'.repeat(40) }; let clash = true;
  const late = open(t, { text: draft, apart, newer: async () => ({ text: draft, sha: 'a1', mayEdit: true, apart: again }), save: async (...a) => { late.sent.push(a); if (clash) { clash = false; throw new Conflict('Changed again.'); } return { sha: 'z9', pr: null }; } });
  await late.press('Bring them together'); await late.press('Save'); assert.match(said(late), /Changed again.*once more/); assert.equal(late.api.text, both); assert.equal(late.status(), 'Not saved'); await late.press('Bring them together'); assert.equal(late.api.text, both.replace('"blue"', '"green"')); await late.press('Save'); assert.deepEqual([late.sent[1][1], late.sent[1][5]], ['a1', again.sha]);
});
