// The site as it runs on Cloudflare: the build's own output, through the real worker. Only Cloudflare and GitHub are simulated.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGroups } from '../src/content/groups.js';
import { cloudflareMail } from '../src/server/mail.js';
import { createPeople } from '../src/server/people.js';
import { github, google } from '../src/server/providers.js';
import { createWorker, visitorOf } from '../src/server/worker.js';
import { simulateD1 } from '../src/sim/d1.js';
import { simulateGitHub } from '../src/sim/github.js';
import { folderAssets } from '../src/sim/site.js';
import { options } from '../demo/site/cms/host.js';
import { run } from '../tools/cli.js';
import { firstAdmin } from '../tools/first-admin.js';
import { listFiles, sourceFiles } from '../tools/read-site.js';

const ORIGIN = 'https://low-water.example', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-inator-')), out = path.join(dir, 'public'), server = path.join(dir, 'site.js');
const build = async (...more) => { const said = []; return [await run(['build', out, '--root', 'demo', '--static', 'site', '--origin', ORIGIN, '--render', 'site/cms/host.js', ...more], { log: t => said.push(t) }), said.join('\n')]; };
let site;
before(async () => { const [code, said] = await build('--server', server); assert.equal(code, 0, said); site = (await import(pathToFileURL(server).href)).default; });
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const quietly = async (t, f) => { const said = []; t.mock.method(console, 'error', (...a) => said.push(a.join(' '))); await f(); return said.join('\n'); };

function start({ env: more = {}, ...o } = {}) {
  const files = Object.fromEntries(sourceFiles('demo').map(f => ['demo/' + f, f]).map(([from, f]) => [f, f.startsWith('static/') ? fs.readFileSync(from) : fs.readFileSync(from, 'utf8')]));
  const hub = simulateGitHub({ owner: 'example', repo: 'demo-site', files }), sent = [], db = simulateD1();
  const env = { ORIGIN, DB: db, ASSETS: folderAssets(out), EMAIL: { send: async m => { sent.push(m); return { messageId: '1' }; } }, MAIL_FROM: 'sign-in@low-water.example',
    VISITOR_KEY: 'k'.repeat(32), GITHUB_APP_ID: hub.app.appId, GITHUB_APP_INSTALLATION_ID: hub.app.installationId, GITHUB_APP_KEY: hub.app.privateKey, ...more };
  const worker = createWorker({ site, render: options.render, fetch: hub.fetch, ...o });
  function browser() {
    const jar = new Map();
    return { jar, async send(p, { form, json, headers = {}, at = ORIGIN, method = form || json ? 'POST' : 'GET' } = {}) {
      const r = await worker.fetch(new Request(at + p, { method, redirect: 'manual', headers: { cookie: [...jar].map(c => c.join('=')).join('; '), ...((form || json) && { origin: ORIGIN }), ...headers }, ...(form && { body: new URLSearchParams(form) }), ...(json && { body: JSON.stringify(json) }) }), env);
      for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v); }
      return { status: r.status, headers: r.headers, to: r.headers.get('location'), text: await r.text() };
    }, async signIn(email) { await this.send('/account/email', { form: { email } }); return this.send('/account/code', { form: { code: /is (\d{4} \d{4})/.exec(sent.at(-1).text)[1] } }); } };
  }
  return { worker, env, hub, db, sent, browser };
}
const runAll = async (db, sql) => { for (const s of sql.split(/;\s*/).filter(Boolean)) await db.prepare(s).bind().run(); };

test('nothing a deployed site runs can reach the simulator, or needs Node', () => {
  const seen = new Set(), root = fileURLToPath(new URL('../', import.meta.url));
  (function follow(file) {
    if (seen.has(file)) return; seen.add(file);
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const [, a, b] of text.matchAll(/(?:^|[;\s])(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|(?<!['"])\bimport\s*\(?\s*['"]([^'"\n]+)['"]/g)) {
      const to = a ?? b; if (to === './.cms-inator/site.js' || to.startsWith('cms-inator/')) continue;
      assert.match(to, /^\.\.?\//, `${file} imports ${to}`); follow(path.resolve(path.dirname(file), to));
    }
  })(path.join(root, 'demo/worker.js'));
  const names = [...seen].map(f => path.relative(root, f)); assert.ok(names.includes('src/server/sign-in.js') && names.includes('vendor/draft-inator/editor/versions.js') && names.length > 15, names.join());
  assert.deepEqual(names.filter(n => n.startsWith('src/sim/') || n.startsWith('test/') || n.startsWith('tools/')), []);
  assert.ok(!listFiles(out).some(f => /(^|\/)sim(\/|\.)/.test(f)), 'and it isn\'t published either');
});

test('a reader, a member\'s gate, and the first admin, from an empty database to a published edit', async () => {
  const { db, hub, sent, browser } = start(), b = browser();
  const front = await b.send('/'); assert.equal(front.status, 200); assert.match(front.text, /Low Water/); assert.match(front.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match((await b.send('/members/articles/the-long-listen/')).to, /\/account\/sign-in/);
  assert.equal((await b.send('/sim/mail')).status, 404); assert.equal((await b.send('/sim/google')).status, 404);
  assert.match((await b.send('/account/sign-in')).text, /Email address/); assert.ok(!(await b.send('/account/sign-in')).text.includes('Google'), 'only the ways that are set up');
  const groups = createGroups(site.groups); await runAll(db, firstAdmin({ groups, email: 'Ada@Example.org' }));
  await b.signIn('ada@example.org'); assert.ok(b.jar.has('__Host-session')); assert.equal(sent.at(-1).to, 'ada@example.org'); assert.equal(sent.at(-1).from.name, 'Low Water'); assert.ok(!/\d{4}/.test(sent.at(-1).subject));
  const me = JSON.parse((await b.send('/account/whoami')).text); assert.ok(me.may.includes('manage-people'));
  await b.send('/account/name', { form: { name: 'Ada Quill' } });
  assert.equal((await b.send('/members/articles/the-long-listen/')).status, 200); assert.equal((await b.send('/cms/')).status, 200); assert.equal((await b.send('/cms/app/editor/page.js')).status, 200); assert.equal((await b.send('/cms/host.js')).status, 200);
  assert.match((await b.send('/cms/preview/articles/night-ferry')).text, /<h1>Night ferry/);
  const at = '/cms/api/entry/articles/night-ferry', e = JSON.parse((await b.send(at)).text);
  const saved = await b.send(at, { method: 'PUT', json: { text: e.text + '\nOne more line.\n', sha: e.sha } }); assert.equal(saved.status, 200, saved.text);
  assert.equal((await b.send(at + '/act', { json: { action: 'publish', sha: JSON.parse(saved.text).sha } })).status, 200);
  assert.match(hub.file('content/articles/night-ferry.md'), /One more line/); assert.ok(!(await b.send('/articles/night-ferry/')).text.includes('One more line'), 'on the site once it\'s built again');
  assert.equal(hub.asked.length, 1, 'GitHub\'s token is kept between requests');
});

test('the first admin is only ever the first', async () => {
  const { db } = start(), groups = createGroups(site.groups), admins = async () => (await db.prepare("SELECT m.subject FROM grants g JOIN methods m ON m.person_id = g.person_id WHERE group_id = 'admins'").bind().all()).results.map(r => r.subject);
  const seen = (d, email) => runAll(d, `UPDATE people SET signed_in = 1 WHERE id IN (SELECT person_id FROM methods WHERE subject = '${email}')`);
  await runAll(db, firstAdmin({ groups, email: 'ada@example.org' })); await seen(db, 'ada@example.org'); await runAll(db, firstAdmin({ groups, email: 'mallory@example.org' }));
  const later = start(); await later.browser().signIn('mallory@example.org'); await runAll(later.db, firstAdmin({ groups, email: 'ada@example.org' })); await seen(later.db, 'ada@example.org'); await runAll(later.db, firstAdmin({ groups, email: 'mallory@example.org' }));
  assert.equal((await later.db.prepare('SELECT count(*) AS n FROM grants').bind().first('n')), 1, 'not even for someone with an account');
  assert.deepEqual(await admins(), ['ada@example.org']); assert.equal((await db.prepare('SELECT count(*) AS n FROM people').bind().first('n')), 1);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM access_log').bind().first('n')), 1);
  // A mistyped address can't lock everyone out: until someone who can manage people has signed in, it can be run again.
  const typo = start(); await runAll(typo.db, firstAdmin({ groups, email: 'ada@exmaple.org' })); await runAll(typo.db, firstAdmin({ groups, email: 'ada@example.org' })); await runAll(typo.db, firstAdmin({ groups, email: 'ada@example.org' }));
  assert.equal((await typo.db.prepare('SELECT count(*) AS n FROM grants').bind().first('n')), 2);
  // Someone who has signed in already keeps their account.
  const two = start(), b = two.browser(); await b.signIn('ada@example.org'); await runAll(two.db, firstAdmin({ groups, email: 'ada@example.org' }));
  assert.ok(JSON.parse((await b.send('/account/whoami')).text).may.includes('manage-people'));
  assert.throws(() => firstAdmin({ groups, email: 'nope' })); assert.throws(() => firstAdmin({ groups, email: 'a@example.org', role: 'members' }), /can't manage people/);
  assert.throws(() => firstAdmin({ groups: createGroups({ members: { label: 'M' } }), email: 'a@example.org' }), /No group/);
});

test('missing or half-done settings: nothing is served, and visitors aren\'t told why', async t => {
  for (const env of [{ ORIGIN: '' }, { VISITOR_KEY: undefined }, { VISITOR_KEY: 'short' }, { DB: undefined }, { ASSETS: undefined }, { MAIL_FROM: undefined }, { EMAIL: undefined, MAIL_FROM: undefined }, { GITHUB_APP_KEY: undefined }, { GOOGLE_CLIENT_ID: 'x' }, { ORIGIN: 'http://low-water.example' }]) {
    const { worker, env: all } = start({ env }); let r; const said = await quietly(t, async () => { r = await worker.fetch(new Request(ORIGIN + '/members/'), all); }); t.mock.restoreAll();
    assert.equal(r.status, 503, JSON.stringify(Object.keys(env))); assert.equal(await r.text(), 'This site isn\'t set up yet.'); assert.match(said, /can't start: .*(isn't|aren't) set|must use https/);
  }
  const { browser } = start({ env: { GITHUB_APP_ID: undefined, GITHUB_APP_INSTALLATION_ID: undefined, GITHUB_APP_KEY: undefined } }), b = browser();
  assert.equal((await b.send('/')).status, 200); assert.equal((await b.send('/cms/')).status, 404); assert.match((await b.send('/members/')).to, /sign-in/);
});

test('one address for the site, and one visitor can\'t ask for codes without end', async () => {
  const asked = [], { browser, sent } = start({ env: { CODES_LIMIT: { limit: async ({ key }) => { asked.push(key); return { success: asked.length < 3 }; } } } }), b = browser();
  const r = await b.send('/tags/?a=1', { at: 'https://low-water.workers.example' }); assert.deepEqual([r.status, r.to], [308, ORIGIN + '/tags/?a=1']);
  assert.equal((await b.send('/account/email', { at: 'https://low-water.workers.example', form: { email: 'a@example.org' } })).status, 421);
  for (const n of [1, 2, 3]) await b.send('/account/email', { form: { email: `a${n}@example.org` }, headers: { 'cf-connecting-ip': '2001:db8:0:7::1' } });
  assert.equal(sent.length, 2); assert.deepEqual(asked, Array(3).fill('2001:db8:0:7'));
  assert.equal(visitorOf('2001:db8:0:7:aaaa:1:2:3'), visitorOf('2001:0db8::7:0:0:0:9')); assert.equal(visitorOf('192.0.2.1'), '192.0.2.1'); assert.equal(visitorOf('::1'), '0:0:0:0'); assert.equal(visitorOf(null), 'unknown');
});

test('who asked for a code is kept scrambled, and cleared within 15 minutes, even if nobody else signs in', async () => {
  let now = Date.UTC(2026, 11, 23); const { worker, env, db, browser } = start({ now: () => now }), b = browser(), ip = '192.0.2.7', rows = async () => (await db.prepare('SELECT * FROM flows').bind().all()).results;
  for (const email of ['mia@example.org', 'cleo@example.org']) await b.send('/account/email', { form: { email }, headers: { 'cf-connecting-ip': ip } });
  const [one, two] = await rows(); assert.match(one.visitor, /^[0-9a-f]{64}$/); assert.notEqual(one.visitor, two.visitor, 'nor can it be told that one visitor asked for both');
  const plain = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip + ' ' + one.email))).toString('hex'); assert.ok(!JSON.stringify([one, two]).includes(ip) && ![one.visitor, two.visitor].includes(plain), 'needs the key');
  now += 9 * 60 * 1000; await worker.scheduled({}, env); assert.ok((await rows()).every(r => r.visitor));
  now += 60 * 1000; await worker.scheduled({}, env); assert.deepEqual((await rows()).map(r => r.visitor), [null, null]);
  now += 5 * 60 * 1000; await worker.scheduled({}, env); assert.deepEqual(await rows(), []);
});

test('an email that can\'t be sent says so, and its address stays out of the log', async t => {
  const mail = cloudflareMail({ binding: { send: async () => { throw Object.assign(new Error('no such mailbox mia@example.org'), { code: 'E_SENDER_DOMAIN_NOT_AVAILABLE' }); } }, from: 'x@example.org', site: 'Low Water' });
  const said = await quietly(t, () => assert.rejects(mail.send({ to: 'mia@example.org', code: '12345678' }), { status: 502 }));
  assert.match(said, /E_SENDER_DOMAIN/); assert.ok(!/mia|12345678/.test(said));
});

const jwt = c => `h.${Buffer.from(JSON.stringify(c)).toString('base64url')}.s`, answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const NOW = Date.UTC(2026, 11, 23), verifier = 'v'.repeat(64), challenge = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(verifier))).toString('base64url');

test('Google: asks for little, and is believed only about its own mailboxes', async t => {
  const calls = [], good = { iss: 'https://accounts.google.com', aud: 'me', exp: NOW / 1000 + 60, nonce: challenge, sub: '108', email: 'mia@gmail.com', email_verified: true };
  const as = (claims, res) => google({ clientId: 'me', clientSecret: 's3cret', now: () => NOW, fetch: async (u, o) => { calls.push([u, Object.fromEntries(o.body)]); return res ?? answer({ id_token: jwt({ ...good, ...claims }) }); } }).identify({ code: 'c', verifier, redirectUri: ORIGIN + '/account/back/google' });
  const url = new URL(google({ clientId: 'me' }).authorizeUrl({ state: 'st', challenge, redirectUri: 'r' })), q = Object.fromEntries(url.searchParams);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth'); assert.deepEqual([q.scope, q.state, q.nonce, q.code_challenge_method], ['openid email', 'st', challenge, 'S256']);
  assert.deepEqual(await as({}), { subject: '108', label: 'mia@gmail.com', email: 'mia@gmail.com', emailProven: true });
  assert.deepEqual([calls[0][0], calls[0][1].code_verifier, calls[0][1].client_secret], ['https://oauth2.googleapis.com/token', verifier, 's3cret']);
  assert.equal((await as({ email: 'mia@work.example', hd: 'work.example' })).emailProven, true);
  assert.equal((await as({ email: 'mia@work.example' })).emailProven, false, 'checked once, long ago, isn\'t proof'); assert.equal((await as({ email: 'x@gmail.com.evil.example' })).emailProven, false);
  const no = await as({ email_verified: false }); assert.deepEqual([no.email, no.emailProven], [null, false]);
  for (const bad of [{ aud: 'other' }, { iss: 'https://evil.example' }, { exp: NOW / 1000 - 1 }, { exp: undefined }, { nonce: 'other' }, { nonce: undefined }, { sub: undefined }]) await assert.rejects(as(bad), { status: 502 }, JSON.stringify(bad));
  const said = await quietly(t, async () => { await assert.rejects(as({}, answer({ error: 'invalid_grant', error_description: 'mia@gmail.com' }, 400)), { status: 502 }); await assert.rejects(as({}, new Response('<html>', { status: 200 })), { status: 502 }); });
  assert.match(said, /invalid_grant/); assert.ok(!/mia|s3cret/.test(said));
});

test('GitHub: the main checked address, still to be proven, and an error sent as a success', async t => {
  const calls = [], as = ({ emails = [{ email: 'old@example.org', primary: false, verified: true }, { email: 'mia@example.org', primary: true, verified: true }], user = { id: 7, login: 'mia', email: 'shown@example.org' }, token = { access_token: 'gho_x' } }) => github({ clientId: 'me', clientSecret: 's', fetch: async (u, o) => { calls.push([u, o.headers.Authorization]); return answer(u.endsWith('access_token') ? token : u.endsWith('/emails') ? emails : user); } }).identify({ code: 'c', verifier, redirectUri: 'r' });
  assert.deepEqual(await as({}), { subject: '7', label: 'mia', email: 'mia@example.org', emailProven: false }); assert.deepEqual(calls.map(c => c[1]), [undefined, 'Bearer gho_x', 'Bearer gho_x']);
  assert.equal((await as({ emails: [{ email: 'mia@example.org', primary: true, verified: false }] })).email, null);
  await assert.rejects(as({ user: { login: 'x' } }), { status: 502 });
  const said = await quietly(t, () => assert.rejects(as({ token: { error: 'bad_verification_code' } }), { status: 502 })); assert.match(said, /bad_verification_code/);
});

test('the build keeps what\'s private apart, and refuses clashes', async () => {
  assert.match(fs.readFileSync(server, 'utf8'), /studio-notes-on-blue/); assert.ok(!listFiles(out).includes('site.js'));
  const [code, said] = await build('--server', path.join(out, 'site.js')); assert.equal(code, 1); assert.match(said, /outside the public folder/);
  const more = path.join(dir, 'more'); fs.mkdirSync(path.join(more, 'theme'), { recursive: true }); fs.writeFileSync(path.join(more, 'index.html'), 'mine'); fs.writeFileSync(path.join(more, 'theme/x.css'), '');
  const clash = await build('--static', more); assert.equal(clash[0], 0, 'the first --static is the one used');
  const said2 = []; assert.equal(await run(['build', path.join(dir, 'other'), '--root', 'demo', '--static', more, '--origin', ORIGIN, '--render', 'site/cms/host.js'], { log: t => said2.push(t) }), 1); assert.equal(said2.filter(s => /same address/.test(s)).length, 2);
  assert.ok(!fs.existsSync(path.join(dir, 'other')));
});

test('public pages have a policy, and a site can bring its own', async () => {
  const b = start().browser(), policy = async p => (await b.send(p)).headers.get('content-security-policy');
  assert.match(await policy('/articles/night-ferry/'), /script-src 'self'; style-src 'self';/); assert.match(await policy('/articles/night-ferry/cover.svg'), /sandbox/);
  assert.equal(await policy('/theme/theme.css'), null); assert.equal((await b.send('/theme/theme.css')).headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await start({ publicPolicy: 'default-src https:' }).browser().send('/')).headers.get('content-security-policy'), 'default-src https:');
  const own = start({ env: { ASSETS: { fetch: async () => new Response('x', { headers: { 'content-type': 'text/html', 'content-security-policy': 'theirs' } }) } } }); assert.equal((await own.browser().send('/')).headers.get('content-security-policy'), 'theirs');
  for (const f of listFiles(out).filter(f => f.endsWith('.html'))) { const t = fs.readFileSync(path.join(out, f), 'utf8'); assert.ok(!/<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=|\stype="application\/ld\+json">)/i.test(t), `${f} has something the policy would block`); }
});

test('emails about drafts are sent after the answer, not before it', async () => {
  const { worker, env, db, sent } = start(), { personWithEmail, rename, setGrant, startSession } = createPeople({ db, groups: createGroups(site.groups) }), cookie = {}, waits = [];
  for (const [n, group] of [['cleo', 'curators'], ['ada', 'admins']]) { const id = await personWithEmail(`${n}@example.org`); await rename(id, n); await setGrant({ actor: null, person: id, group, on: true }); cookie[n] = `__Host-session=${await startSession(id)}`; }
  let go; const held = new Promise(r => { go = r; }), send = env.EMAIL.send; env.EMAIL.send = async m => { await held; return send(m); };
  const call = async (n, p, method, json) => (await worker.fetch(new Request(`${ORIGIN}/cms/api/entry/articles/geese${p}`, { method, headers: { cookie: cookie[n], origin: ORIGIN }, body: JSON.stringify(json) }), env, { waitUntil: p => { waits.push(p); } })).json();
  const { sha } = await call('cleo', '', 'PUT', { text: '---\ntitle: Geese\n---\nOne.\n', sha: null }); assert.ok(sha);
  assert.equal((await call('ada', '/act', 'POST', { action: 'discard', sha })).gone, true); assert.equal(sent.length, 0); go(); await Promise.all(waits);
  assert.deepEqual(sent.map(m => [m.to, m.subject, m.from.email]), [['cleo@example.org', 'A draft of “Geese” was discarded', 'sign-in@low-water.example']]);
});

test('what\'s published shows in the CMS at once, before the site is built with it', async () => {
  const { db, hub, browser } = start(), people = createPeople({ db, groups: createGroups(site.groups), now: Date.now }), id = await people.personWithEmail('cleo@example.org');
  await people.rename(id, 'Cleo Marsh'); await people.setGrant({ actor: null, person: id, group: 'curators', on: true }); await people.setEntry({ actor: null, person: id, entry: 'cleo' }); const b = browser(); await b.signIn('cleo@example.org');
  const api = async (p, json, method) => { const r = await b.send('/cms/api/entry/' + p, json && { json, method }); assert.equal(r.status, 200, r.text); return JSON.parse(r.text); }, page = async q => (await b.send(q)).text;
  const s = await api('articles/brand-new', { sha: null, text: '---\ntitle: Brand new piece\nauthors: [cleo]\n---\nHello.\n' }, 'PUT'), p = await api('articles/brand-new/act', { action: 'publish', sha: s.sha }, 'POST');
  assert.equal(p.onSite, 'published'); assert.equal(p.address, null, 'no View link to a page that isn\'t there yet'); assert.equal(p.soon, true);
  for (const q of ['/cms/content/articles', '/cms/', '/cms/calendar', '/cms/all?q=brand+new', '/you/contributing/']) assert.match(await page(q), /Brand new piece/, q);
  assert.match(await page('/cms/content/articles?q=brand+new'), /On the site at its next build/);
  const pick = async q => /name="pick" value="([^"]+)"/.exec(await page(q))[1], at = '/cms/content/articles?q=night+ferry'; await b.send(at, { form: { action: 'trash', pick: await pick(at) } });
  assert.match(await page('/cms/content/articles?status=trash'), /Night ferry/); assert.match((await b.send(at + '&status=trash', { form: { action: 'untrash', pick: await pick(at + '&status=trash') } })).text, /Taken out of the trash:/, 'a second change from a fresh page isn\'t refused');
  hub.calls.length = 0; await page('/cms/'); assert.ok(hub.calls.length < 8, `${hub.calls.length} calls to GitHub for the dashboard`);
});
