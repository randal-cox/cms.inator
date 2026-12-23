// Emails about drafts: who gets one, who mustn't, and what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { cloudflareMail } from '../src/server/mail.js';
import { newBrowser, ORIGIN } from './browser.js';

const ALL = ['ada', 'cleo', 'wren', 'tomas', 'colin', 'mia'], P = 'articles/geese', NEW = '---\ntitle: Counting geese\nauthors: [colin]\ntags: [maps]\n---\n\nSECRET WORDS at dawn.\n';
async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, ids = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) });
  for (const n of names.length ? names : ALL) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); ids[n] = (await b.whoami()).person.id;
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null }));
    b.act = async (p, action, note) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, note } }));
    b.note = async (p, text) => json(await b.post(`/cms/api/entry/${p}/note`, null, { json: { text } }));
  }
  /** What's been sent since last asked: who to, and each subject. */
  const box = () => site.mail.notices.splice(0).sort((a, b) => a.to.localeCompare(b.to)), post = () => box().map(m => [m.to.split('@')[0], m.subject]);
  /** Forget what was sent lately, as ten minutes would. */
  const wait = () => site.db.prepare('DELETE FROM notices_sent').run();
  return { site, as, ids, box, post, wait };
}

test('a review is asked for: the people who can act on it hear, and nobody else', async () => {
  const { as: { colin }, box } = await start(); await colin.save(P, NEW); assert.deepEqual(box(), [], 'saving is nobody\'s business yet');
  assert.equal((await colin.act(P, 'submit', 'Is it too LONG?')).status, 200);
  const sent = box(); assert.deepEqual(sent.map(m => m.to), ['ada@example.org', 'cleo@example.org']);
  const { subject, text } = sent[1]; assert.equal(subject, '“Counting geese” is ready for review');
  assert.match(text, /Colin Reed asked for a review\. There's a note with it\./); assert.ok(text.includes(`${ORIGIN}/cms/edit/articles/geese\n`)); assert.ok(text.includes(`${ORIGIN}/you/emails/`));
  assert.doesNotMatch(text, /SECRET|LONG|@/, 'never its words, a note\'s, or an address');
});

test('its writer hears what became of it, and nobody hears of what they did themselves', async () => {
  const { as: { colin, cleo }, post, box } = await start(); await colin.save(P, NEW); await colin.act(P, 'submit'); box();
  await cleo.act(P, 'return', 'Shorter.'); assert.deepEqual(post(), [['colin', '“Counting geese” was sent back to draft']]);
  await cleo.note(P, 'And a picture?'); assert.deepEqual(post(), [['colin', 'A note on “Counting geese”']]);
  await colin.note(P, 'Yes.'); assert.deepEqual(post(), [['cleo', 'A note on “Counting geese”']], 'whoever left a note hears the answer');
  await cleo.act(P, 'publish'); const [m, ...rest] = box(); assert.deepEqual([m.to, m.subject, rest], ['colin@example.org', '“Counting geese” is published', []]); assert.ok(m.text.includes(`${ORIGIN}/articles/geese/\n`), 'with where to read it');
});

test('approved, scheduled, and discarded', async () => {
  const { as: { colin, cleo }, box, post } = await start(); await colin.save(P, NEW.replace('tags', 'published: 2099-01-03\ntags')); await colin.act(P, 'submit'); box();
  assert.equal((await cleo.act(P, 'approve')).status, 200); assert.deepEqual(post(), [['ada', '“Counting geese” is ready to publish'], ['colin', '“Counting geese” was approved']]);
  await cleo.act(P, 'publish'); const [m] = box(); assert.equal(m.subject, '“Counting geese” is scheduled'); assert.match(m.text, /to appear on 3 January 2099/); assert.ok(m.text.includes('/cms/edit/articles/geese'));
  await colin.save('articles/lost', NEW.replace('geese', 'losses')); await cleo.act('articles/lost', 'discard'); const [d, ...none] = box();
  assert.deepEqual([d.to, d.subject, none], ['colin@example.org', 'A draft of “Counting losses” was discarded', []]); assert.ok(d.text.includes('/you/contributing/'), 'not a page that\'s gone');
});

test('an entry only some may read: no email to anyone who can\'t open it, and no title', async () => {
  const { site, ids, as: { colin, cleo, ada }, box, post, wait } = await start();
  await colin.save(P, NEW.replace('tags', 'visibility: admins\ntags')); await colin.act(P, 'submit');
  const sent = box(); assert.deepEqual(sent.map(m => m.to), ['ada@example.org'], 'Cleo reviews, but can\'t open this one'); assert.equal(sent[0].subject, 'An article is ready for review'); assert.doesNotMatch(JSON.stringify(sent), /Counting/);
  await ada.note(P, 'Hm.'); assert.deepEqual(post(), [['colin', 'A note on an article']]);
  // A role taken away counts at once.
  await wait(); await site.people.setGrant({ actor: null, person: ids.colin, group: 'contributors', on: false }); await ada.note(P, 'Still?'); assert.deepEqual(box(), []); assert.equal(cleo.jar.size > 0, true);
});

test('each person chooses, and a box they weren\'t shown isn\'t one they cleared', async () => {
  const { site, as: { colin, cleo, mia }, box, post, wait } = await start(), out = newBrowser(site);
  assert.equal((await out.get('/you/emails/')).to, '/account/sign-in?to=%2Fyou%2Femails%2F'); assert.match((await mia.get('/you/emails/')).text, /only email you codes/);
  const page = (await cleo.get('/you/emails/')).text; assert.equal(page.match(/ checked/g).length, 2); assert.match(page, /cleo@example\.org/); assert.ok(!(await colin.get('/you/emails/')).text.includes('value="review"'));
  await colin.save(P, NEW); const off = await cleo.post('/account/emails', { shown: 'review' }); assert.equal(off.to, '/you/emails/?saved=1'); assert.equal((await cleo.get(off.to)).text.match(/ checked/g).length, 1); assert.match((await cleo.get(off.to)).text, /Saved\./);
  await colin.act(P, 'submit'); assert.deepEqual(post().map(m => m[0]), ['ada']); assert.deepEqual(JSON.parse((await cleo.get('/you/data.json')).text).emailsTurnedOff, ['review']);
  await colin.post('/account/emails', { shown: 'review' }); assert.deepEqual(JSON.parse((await colin.get('/you/data.json')).text).emailsTurnedOff, [], 'nor can they clear it by asking');
  await cleo.post('/account/emails', { shown: 'review', on: 'review' }); await wait(); await cleo.act(P, 'return'); await colin.act(P, 'submit'); assert.ok(post().some(m => m[0] === 'cleo')); box();
  assert.equal((await cleo.post('/account/emails', { shown: 'review' }, { headers: { origin: 'https://evil.example' } })).status, 403); assert.equal((await out.post('/account/emails', {})).to, '/account/sign-in?to=%2Fyou%2Femails%2F');
});

test('the same thing isn\'t sent twice in ten minutes, and an address nobody has signed in with gets nothing', async () => {
  const { site, as: { colin, ada }, post } = await start('colin', 'ada');   // Cleo has been added, but has never signed in
  await colin.save(P, NEW); await colin.act(P, 'submit'); assert.deepEqual(post().map(m => m[0]), ['ada']);
  await Promise.all([1, 2, 3].map(n => ada.note(P, `Note ${n}`))); assert.deepEqual(post().map(m => m[0]), ['colin'], 'once, even at the same moment');
  await ada.note(P, 'More'); assert.deepEqual(post(), []); await site.db.prepare('UPDATE notices_sent SET at = at - 600000').run(); await ada.note(P, 'Later'); assert.deepEqual(post().map(m => m[0]), ['colin']);
});

test('an email that fails, or a name with tricks in it, spoils nothing', async t => {
  const said = t.mock.method(console, 'error', () => {}), { site, as: { colin, ada, cleo }, box } = await start(), send = site.mail.notice;
  await colin.post('/account/name', { name: 'Colin\u202e Reed' }); await colin.save(P, NEW.replace('Counting geese', `"Geese\\nBcc: x@example.org ${'long '.repeat(60)}"`));
  site.mail.notice = async m => { if (m.to.startsWith('ada')) throw new Error('no mailbox ada@example.org'); return send(m); };
  assert.equal((await colin.act(P, 'submit')).status, 200); const [m, ...none] = box(); assert.deepEqual([m.to, none], ['cleo@example.org', []]); assert.doesNotMatch(m.subject, /\n|\u202e/); assert.ok(m.subject.length < 140); assert.match(m.text, /^Colin Reed asked/m);
  assert.equal(said.mock.callCount(), 1); assert.ok(!JSON.stringify(said.mock.calls.map(c => c.arguments)).includes('@'));
  site.db.prepare('DROP TABLE notices_sent').run(); assert.equal((await cleo.act(P, 'return')).status, 200); assert.equal((await ada.open(P)).pr.stage, 'draft');
});

test('someone who leaves takes their choices with them', async () => {
  const { site, ids, as: { ada, colin, cleo } } = await start(); await cleo.post('/account/emails', { shown: 'work' }); await colin.save(P, NEW); await colin.act(P, 'submit');
  assert.equal((await ada.post(`/account/people/${ids.cleo}`, { sure: '1' })).to, '/account/people');
  for (const table of ['notices_off', 'notices_sent']) assert.equal((await site.db.prepare(`SELECT * FROM ${table} WHERE person_id = ?`).bind(ids.cleo).all()).results.length, 0);
});

test('Cloudflare is given the email as it is', async () => {
  const sent = []; await cloudflareMail({ binding: { send: async m => { sent.push(m); } }, from: 'post@example.org', site: 'Low Water' }).notice({ to: 'a@example.org', subject: 'S', text: 'T' });
  assert.deepEqual(sent, [{ to: 'a@example.org', from: { email: 'post@example.org', name: 'Low Water' }, subject: 'S', text: 'T' }]);
});
