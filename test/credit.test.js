// Entries deleted on GitHub, and whose saves an entry's words came in with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptText, creditText } from '../src/content/credit.js';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

const FILE = 'content/articles/reading-the-tide.md', TIDE = '/cms/api/entry/articles/reading-the-tide', BY = { name: 'Someone', email: 'secret@example.org' };
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {};
  for (const n of names) { const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); b.json = async (p, body) => { const r = await (body ? b.put(p, body) : b.get(p)); return { status: r.status, ...JSON.parse(r.text) }; }; }
  return { site, hub: site.hub, as };
}
const runs = texts => creditText(texts).map(p => p.map(r => `${r.from}:${r.text}`).join('|'));

test('words stay with whoever brought them, through edits, moves, and restores', () => {
  assert.deepEqual(runs(['One two three four.']), ['0:One two three four.']);
  assert.deepEqual(runs(['One two three four.', 'One two extra three four.\n\nA new end.']), ['0:One two |1:extra |0:three four.', '1:A new end.']);
  assert.deepEqual(runs(['Aaa.\n\nBbb.', 'Bbb.\n\nAaa.']), ['0:Bbb.', '0:Aaa.'], 'moving isn\'t writing');
  assert.deepEqual(runs(['Aaa.\n\nBbb.', 'Aaa.', '', 'Aaa.\n\nBbb.']), ['0:Aaa.', '0:Bbb.'], 'nor is bringing back');
  assert.deepEqual(runs(['One two three four.', 'One two three five.', 'One two three four.']), ['0:One two three four.']);
  assert.deepEqual(runs([]), []); assert.deepEqual(runs(['x', '']), []);
  // Whatever happens, the text that comes out is the text that's there.
  let seed = 7; const pick = n => (seed = (seed * 48271) % 2147483647) % n, w = ['tide', 'mud', 'the', 'a', 'goose', '**slow**', '—', 'æ'], line = () => Array.from({ length: 1 + pick(9) }, () => w[pick(w.length)]).join(' ');
  const texts = [[line(), line()]]; for (let i = 0; i < 60; i++) { const t = [...texts.at(-1)]; if (pick(3) && t.length) t[pick(t.length)] += ' ' + line(); else if (pick(2)) t.splice(pick(t.length + 1), 0, line()); else t.splice(pick(t.length + 1), 1); texts.push(t); }
  for (let i = 1; i <= texts.length; i++) assert.equal(creditText(texts.slice(0, i).map(t => t.join('\n\n'))).map(p => p.map(r => r.text).join('')).join('\n\n'), texts[i - 1].join('\n\n'));
});

test('who added what: by name, for those who may open the entry, and nothing of an older text', async () => {
  const { hub, as: { colin, ada } } = await start('colin', 'ada'), text = hub.file(FILE);
  hub.push({ [FILE]: text + '\nA SECRET line.\n' }, BY); hub.push({ [FILE]: text }, BY);
  const e = await colin.json(TIDE); await colin.json(TIDE, { text: e.text + '\nColin\'s own line.\n', sha: e.sha });
  const r = await ada.get(TIDE + '/credit'), c = JSON.parse(r.text); assert.equal(r.status, 200);
  assert.deepEqual(c.versions.map(v => v.by), ['Site', 'Someone', 'Someone', 'Colin Reed']); assert.ok(!/SECRET|@example/.test(r.text));
  assert.equal(c.paragraphs.at(-1)[0].from, 3); assert.equal(c.paragraphs[0][0].from, 0);
  assert.equal((await colin.get('/cms/api/entry/articles/plans-for-the-spring-issue/credit')).status, 404); assert.equal((await ada.get('/cms/api/entry/people/ada/credit')).status, 409);
});

test('an entry deleted on GitHub is listed, keeps its history, and comes back as a draft', async () => {
  const { hub, as: { ada, colin, mia } } = await start('ada', 'colin', 'mia'), text = hub.file(FILE);
  assert.ok(!(await ada.get('/cms/content/articles?status=trash')).text.includes('Deleted on GitHub'));
  hub.push({ [FILE]: undefined }, BY);
  assert.match((await ada.get('/cms/content/articles?status=trash')).text, /Deleted on GitHub[\s\S]*history\/articles\/reading-the-tide"[\s\S]*by Someone/);
  assert.ok(!(await colin.get('/cms/content/articles?status=trash')).text.includes('Deleted on GitHub'));
  for (const who of [colin, mia]) assert.equal((await who.get(TIDE + '/history')).status, 404, 'its author asks an editor');
  const h = await ada.json(TIDE + '/history'); assert.equal(h.deleted.by, 'Someone'); assert.deepEqual([h.sha, h.versions.length], [null, 2]);
  assert.equal((await ada.json(`${TIDE}/version/${h.versions[0].id}`)).text, null); assert.equal((await ada.json(`${TIDE}/version/${h.versions[1].id}`)).text, text);
  assert.equal((await colin.json(TIDE, { restore: h.versions[1].id, sha: null })).status, 404); assert.equal((await ada.json(TIDE, { restore: h.versions[0].id, sha: null })).status, 400);
  assert.equal((await ada.json(TIDE, { restore: h.versions[1].id, sha: null })).status, 200);
  assert.equal(hub.file(FILE), undefined, 'not on the site until it\'s published'); assert.equal((await ada.json(TIDE)).text, text);
  const after = await ada.json(TIDE + '/history'); assert.equal(after.deleted, null); assert.equal(after.versions.length, 3);
  assert.deepEqual([...new Set((await ada.json(TIDE + '/credit')).paragraphs.flat().map(r => r.from))], [0], 'whoever brings it back didn\'t write it');
  assert.ok(!(await ada.get('/cms/content/articles?status=trash')).text.includes('Deleted on GitHub'));
});

test('a deleted entry stays closed to those it was closed to, and a new address isn\'t a deletion', async () => {
  const { hub, as: { ada, cleo } } = await start('ada', 'cleo'), text = hub.file(FILE);
  hub.push({ [FILE]: text.replace(/^---\n/, '---\nvisibility: admins\n') }); hub.push({ [FILE]: undefined }, BY);
  assert.equal((await cleo.get(TIDE + '/history')).status, 404); assert.ok(!(await cleo.get('/cms/content/articles?status=trash')).text.includes('Deleted on GitHub')); assert.equal((await ada.get(TIDE + '/history')).status, 200);
  const at = '/cms/api/entry/articles/night-ferry', e = await ada.json(at);
  assert.equal((await ada.post(at + '/act', null, { json: { action: 'rename', sha: e.sha, to: 'the-night-ferry' } })).status, 200);
  assert.equal((await ada.get(at + '/history')).status, 404); assert.ok(!(await ada.get('/cms/content/articles?status=trash')).text.includes('history/articles/night-ferry"'));
});

test('deletions are found among many files, not in folders inside, and a folder that\'s new is fine', async () => {
  const { site, hub, as: { ada } } = await start('ada');
  for (let i = 0; i < 55; i++) hub.push({ [`content/articles/gone-${i}.md`]: `---\ntitle: Gone ${i}\n---\n\nText.\n` });
  hub.push(Object.fromEntries(Array.from({ length: 55 }, (_, i) => [`content/articles/gone-${i}.md`, undefined])), BY);
  hub.push({ 'content/articles/deep/x.md': 'x', 'content/articles/notes.txt': 'x' }); hub.push({ 'content/articles/deep/x.md': undefined, 'content/articles/notes.txt': undefined });
  const before = hub.calls.length, { text } = await ada.get('/cms/content/articles?status=trash');
  assert.equal(text.match(/history\/articles\/gone-\d+"/g).length, 55); assert.ok(!/deep|notes\.txt/.test(text)); assert.ok(hub.calls.length - before <= 14, String(hub.calls.length - before));
  assert.equal((await ada.get('/cms/content/tags?status=trash')).status, 200); assert.ok(site);
});

test('who accepted what: only by a decision about that exact text, with that piece in it', () => {
  const run = (bodies, decisions) => { const r = acceptText(creditText(bodies), { bodies, decisions: decisions.map(([action, revision, at]) => ({ action, revision, at, by: action })), revisions: bodies.map((b, i) => (b === null ? false : `r${bodies.indexOf(b)}`)), times: bodies.map((_, i) => i * 1e6) }); return r.paragraphs.map(p => p.map(x => x.accepted.map(n => r.decisions[n].action).join('+')).join('|')); };
  assert.deepEqual(run(['Old one.', 'Old one.\n\nNew two.'], [['publish', 'r0', 1e5]]), ['publish', ''], 'a later paragraph wasn\'t in it');
  assert.deepEqual(run(['Old one.', 'Old one.\n\nNew two.'], [['approve', 'r1', 2e6], ['publish', 'r1', 3e6]]), ['approve+publish', 'approve+publish']);
  assert.deepEqual(run(['Old one.'], [['approve', 'r0', 1], ['return', 'r0', 2]]), [''], 'sent back after all'); assert.deepEqual(run(['Old one.'], [['approve', 'r0', 1], ['return', 'r0', 2], ['approve', 'r0', 3]]), ['approve']);
  assert.deepEqual(run(['Aaa.\n\nBbb.', 'Aaa.', 'Aaa.\n\nBbb.\n'], [['publish', 'r1', 1.5e6]]), ['publish', ''], 'not there when it was decided');
  assert.deepEqual(run(['Old one.'], [['publish', 'gone', 1]]), [''], 'a text we can\'t find');
});

test('approving and publishing are tied to the text as it was, and shown to those who may open it', async () => {
  const { site, as: { colin, cleo } } = await start('colin', 'cleo'), P = '/cms/api/entry/articles/two-hands';
  const act = async (b, action) => { const r = await b.post(P + '/act', null, { json: { action, sha: (await b.json(P)).sha } }); assert.equal(r.status, 200, r.text); };
  await colin.json(P, { text: '---\ntitle: Two hands\nauthors: [colin]\ntags: [maps]\n---\n\nFirst words.\n', sha: null }); await act(colin, 'submit'); await act(cleo, 'approve'); await act(cleo, 'publish');
  const e = await colin.json(P); await colin.json(P, { text: e.text + '\nLater words.\n', sha: e.sha });
  const c = await colin.json(P + '/credit'), said = c.paragraphs.map(p => p[0].accepted.map(n => `${c.decisions[n].action} ${c.decisions[n].by}`));
  assert.deepEqual(said, [['approve Cleo Marsh', 'publish Cleo Marsh'], []]); assert.ok(!JSON.stringify(c).includes('revision'));
  assert.equal((await site.db.prepare("SELECT count(*) AS n FROM content_log WHERE slug = 'two-hands' AND action IN ('start', 'submit') AND revision IS NOT NULL").first()).n, 0);
});
