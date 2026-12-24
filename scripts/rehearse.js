// The demo on Cloudflare's own runtime, on this machine: sign-in, the CMS, a picture, publishing, and the limits.
// The database, files, email, and rate limit are Cloudflare's local versions. Only GitHub is our simulation. No account,
// key, or network. It needs Miniflare, which isn't installed here: say where one is.
//   MINIFLARE_MODULE=/path/to/node_modules/miniflare/dist/src/index.js npm run rehearse
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGroups } from '../src/content/groups.js';
import { simulateGitHub } from '../src/sim/github.js';
import { run } from '../tools/cli.js';
import { firstAdmin } from '../tools/first-admin.js';
import { readSite, sourceFiles } from '../tools/read-site.js';
import { checkGates } from '../tools/gates.js';
import { readJsonc } from '../tools/ready.js';

const where = process.env.MINIFLARE_MODULE;
if (!where) { console.error('Set MINIFLARE_MODULE to Miniflare\'s index.js (version 5). docs/going-live.md says more.'); process.exit(2); }
const { Miniflare, convertV4MiniflareOptions, Log, LogLevel, Response: Answer } = await import(pathToFileURL(path.resolve(where)).href);
const root = fileURLToPath(new URL('../', import.meta.url)), demo = path.join(root, 'demo'), at = (...p) => path.join(demo, ...p), read = f => fs.readFileSync(f, 'utf8');
const settings = readJsonc(read(at('wrangler.jsonc'))), ORIGIN = settings.vars.ORIGIN;
if (await run(['build', at('.cms-inator/public'), '--server', at('.cms-inator/site.js'), '--root', demo, '--static', 'site', '--render', 'site/cms/host.js', '--origin', ORIGIN])) process.exit(1);
const { default: site } = await import(pathToFileURL(at('.cms-inator/site.js')).href);

const files = Object.fromEntries(sourceFiles(demo).map(f => [f, f.startsWith('static/') ? fs.readFileSync(at(f)) : read(at(f))]));
const hub = simulateGitHub({ owner: 'example', repo: 'demo-site', files }), said = []; let calls = 0, failed = 0;
class Quiet extends Log { log(m) { said.push(m); } logWithLevel(_, m) { said.push(m); } }

/** The worker and everything it imports. */
const modules = [], seen = new Set();
(function follow(file) {
  if (seen.has(file)) return; seen.add(file); modules.push({ type: 'ESModule', path: file });
  if (/site\.js$|\.esm\.js$/.test(file)) return;
  for (const [, a, b] of read(file).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').matchAll(/(?:^|[;\s])(?:import|export)\s[^;'"]*?from\s*['"](\.[^'"]+)['"]|import\s*\(?\s*['"](\.[^'"]+)['"]/g)) follow(path.resolve(path.dirname(file), a ?? b));
})(at(settings.main));

const HOOK = 'https://builds.example/hook', builds = [];
const cloud = new Miniflare({ telemetry: { enabled: false }, ...convertV4MiniflareOptions({
  rootPath: root, modulesRoot: root, modules, name: settings.name, compatibilityDate: settings.compatibility_date, cf: false, log: new Quiet(LogLevel.INFO),
  d1Databases: { DB: settings.name }, email: { send_email: settings.send_email }, ratelimits: Object.fromEntries(settings.ratelimits.map(({ name, ...r }) => [name, r])),
  assets: { directory: at(settings.assets.directory), binding: settings.assets.binding, run_worker_first: settings.assets.run_worker_first, routerConfig: { has_user_worker: true }, assetConfig: { not_found_handling: settings.assets.not_found_handling } },
  bindings: { ...settings.vars, VISITOR_KEY: 'rehearsal-only-'.repeat(3), BUILD_HOOK: HOOK, GITHUB_APP_ID: hub.app.appId, GITHUB_APP_INSTALLATION_ID: hub.app.installationId, GITHUB_APP_KEY: hub.app.privateKey },
  async outboundService(r) { if (r.url === HOOK) { builds.push(r.method); return new Answer('{}'); } calls++; const a = await hub.fetch(r.url, { method: r.method, headers: new Headers([...r.headers]), ...(!['GET', 'HEAD'].includes(r.method) && { body: await r.text() }) }); return new Answer(await a.arrayBuffer(), { status: a.status, headers: [...a.headers] }); }
}) });

const most = { calls: 0, on: '' };
function browser() {
  const jar = new Map();
  return async (what, p, want, { form, json, headers = {}, method = form || json ? 'POST' : 'GET' } = {}) => {
    const before = calls, r = await cloud.dispatchFetch(ORIGIN + p, { method, redirect: 'manual', headers: { cookie: [...jar].map(c => c.join('=')).join('; '), ...((form || json) && { origin: ORIGIN }), ...(form && { 'content-type': 'application/x-www-form-urlencoded' }), ...headers }, ...(form && { body: String(new URLSearchParams(form)) }), ...(json && { body: JSON.stringify(json) }) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v); }
    const text = await r.text(); if (calls - before > most.calls) Object.assign(most, { calls: calls - before, on: p });
    check(what, r.status === want, `${r.status}, not ${want}: ${text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
    return { status: r.status, headers: r.headers, text, get json() { return JSON.parse(text); } };
  };
}
const check = (what, ok, why = '') => { if (!ok) failed++; console.log(`${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : ` (${why})`}`); };
/** The code in the last email, which the local email service writes to a file. */
async function lastCode() {
  for (let i = 0; i < 40; i++) { const m = [...said.join('\n').matchAll(/^Text: (\S+)$/gm)].at(-1), code = m && /is (\d{4}) (\d{4})/.exec(read(m[1])); if (code) return code[1] + code[2]; await new Promise(done => setTimeout(done, 50)); }
  return '';
}

try {
  const db = await cloud.getD1Database('DB'), runAll = async sql => { for (const s of sql.replace(/--.*$/gm, '').split(/;\s*(?:\n|$)/).map(x => x.trim()).filter(Boolean)) await db.prepare(s).run(); };
  for (const f of fs.readdirSync(path.join(root, 'migrations')).sort()) await runAll(read(path.join(root, 'migrations', f)));
  await db.exec(firstAdmin({ groups: createGroups(site.groups), email: 'ada@example.org' }));
  check('the database, from the migrations and first-admin', true);

  const out = browser(), ada = browser(), e = '/cms/api/entry/articles/';
  check('the front page has its policy', /default-src 'none'/.test((await out('the front page', '/', 200)).headers.get('content-security-policy') ?? ''));
  await out('a page that isn\'t there', '/nowhere/', 404); await out('the simulator isn\'t there', '/sim/mail', 404);
  for (const p of ['/members/articles/the-long-listen/', '/members/articles/the-long-listen/index.html', '/%6dembers/articles/the-long-listen/', '/cms/']) await out(`closed to visitors: ${p}`, p, 303);
  for (const p of ['/2019/11/breakfast/', '/2019/11/breakfast', '/old/breakfast.html']) {
    let to = p, r; for (let i = 0; i < 3; i++) { r = await cloud.dispatchFetch(ORIGIN + to, { redirect: 'manual' }); if (r.status !== 307) break; to = new URL(r.headers.get('location'), ORIGIN).pathname; }
    check(`an old address leads on: ${p}`, r.status === 200 && /url=\/articles\/breakfast-at-four\/"/.test(await r.text()), `${r.status} at ${to}`);
  }
  await out('a form from another site', '/account/email', 403, { form: { email: 'ada@example.org' }, headers: { origin: 'https://elsewhere.example' } });

  await ada('asks for a code', '/account/email', 303, { form: { email: 'ada@example.org' } }); await ada('enters it', '/account/code', 303, { form: { code: await lastCode() } });
  await ada('gives a name', '/account/name', 303, { form: { name: 'Ada Quill' } }); await ada('reads a private page', '/members/articles/the-long-listen/', 200);
  for (let i = 1; i <= 12; i++) await ada(`draft ${i}`, `${e}draft-${i}`, 200, { method: 'PUT', json: { text: `---\ntitle: Draft ${i}\nauthors: [ada]\n---\n\nHello.\n`, sha: null } });
  for (const p of ['/cms/', '/cms/to-fix', '/cms/content/articles', '/cms/media', '/cms/roles', '/cms/activity', '/account/people', '/you/', '/cms/api/site', '/cms/app/editor/page.js', '/cms/host.js', '/cms/calendar', '/cms/preview/articles/night-ferry', '/cms/preview/series/after-dark', '/cms/export/articles/night-ferry', '/cms/edit/articles/night-ferry', e + 'night-ferry/history', e + 'night-ferry/check']) await ada(p, p, 200);

  const ferry = (await ada('opens an entry', e + 'night-ferry', 200)).json, folder = at('static/uploads'), picture = fs.readFileSync(path.join(folder, fs.readdirSync(folder).find(f => f.endsWith('.jpg'))));
  const saved = (await ada('saves it, with a picture', e + 'night-ferry', 200, { method: 'PUT', json: { text: ferry.text + '\nOne more line.\n\n{figure /uploads/new.jpg | alt:"Steps"}\n', sha: ferry.sha, pictures: [{ path: '/uploads/new.jpg', data: picture.toString('base64') }] } })).json;
  await ada('sees the picture', '/cms/media/articles/night-ferry/' + Object.values(saved.renamed)[0].split('/').pop(), 200);
  const copy = await ada('downloads a copy of the draft', '/cms/export/articles/night-ferry?file=1', 200);
  check('with its new picture inside, as a file', /attachment/.test(copy.headers.get('content-disposition') ?? '') && copy.text.includes(`base64,${picture.toString('base64').slice(0, 40)}`) && /One more line/.test(copy.text));
  await ada('publishes it', e + 'night-ferry/act', 200, { json: { action: 'publish', sha: saved.sha } }); check('it\'s in the repository', /One more line/.test(hub.file('content/articles/night-ferry.md')));
  // A suggestion used in a save, with pasted words noted beside it, and then published.
  await ada('suggests an edit', e + 'small-lights/suggest', 200, { json: { quote: 'x', text: 'y' } });
  const lights = (await ada('sees it in the editor', e + 'small-lights', 200)).json, long = 'These six words were pasted in.';
  const lit = (await ada('uses it', e + 'small-lights', 200, { method: 'PUT', json: { text: `${lights.text}\n${long}\n`, sha: lights.sha, used: lights.suggestions.map(s => s.id), arrived: [{ kind: 'paste', text: long }] } })).json;
  check('what was pasted is noted', (await ada('sees who added what', e + 'small-lights/credit', 200)).json.paragraphs.flat().some(p => p.arrived?.kind === 'paste'));
  await ada('publishes that', e + 'small-lights/act', 200, { json: { action: 'publish', sha: lit.sha } }); check('and the suggestion says so', /On the site/.test((await ada('looks at their suggestions', '/you/suggestions/', 200)).text));
  // A writer's own versions, before any save: compressed in D1, read back whole, and gone when they're old.
  const words = 'Unsaved — “naïve” words. '.repeat(400), own = (await ada('a version is kept', e + 'night-ferry/kept', 200, { json: { text: words, kind: 'auto', key: 'k' } })).json.version;
  check('and comes back as it was', (await ada('reads it', `${e}night-ferry/kept/${own.id}`, 200)).json.text === words); await out('nobody else gets it', `${e}night-ferry/kept/${own.id}`, 401);
  await db.prepare('UPDATE kept_versions SET at = at - 31 * 86400000').run(); await (await cloud.getWorker()).scheduled({ cron: settings.triggers.crons[0] }); check('and an old one is deleted by the clock', await db.prepare('SELECT count(*) AS n FROM kept_versions').first('n') === 0);
  await ada('a save over a newer version is refused', e + 'night-ferry', 409, { method: 'PUT', json: { text: 'x', sha: ferry.sha } });
  for (let i = 1; i <= 6; i++) await out(i < 6 ? `a visitor's code ${i}` : 'and no sixth in a minute', '/account/email', i < 6 ? 303 : 429, { form: { email: `p${i}@example.org` }, headers: { 'cf-connecting-ip': '192.0.2.7' } });
  const marks = async () => (await db.prepare('SELECT count(*) AS n FROM flows WHERE visitor IS NOT NULL').first('n'));
  const kept = await marks(); await db.prepare('UPDATE flows SET created_at = created_at - 600001').run();
  await (await cloud.getWorker()).scheduled({ cron: settings.triggers.crons[0] }); check('who asked for a code is cleared by the clock', kept > 0 && await marks() === 0, `${kept}, then ${await marks()}`);
  // Something scheduled comes due: the worker, at that moment by its clock, asks for a build.
  const next = site.entries.map(e => Date.parse(/^published: (\S+)$/m.exec(e.text)?.[1])).filter(d => d > Date.now()).sort((a, b) => a - b)[0], cron = settings.triggers.crons[0], clock = async t => (await cloud.getWorker()).scheduled({ cron, scheduledTime: new Date(t) });
  if (next) { await clock(next - 300_000); const early = builds.length; await clock(next); check('a build is asked for when a scheduled article is due, and not before', !early && builds.join() === 'POST', `${early}, then ${builds}`); } else console.log('· Nothing in the demo is scheduled, so asking for a build wasn\'t tried.');
  const { problems: ajar, asked } = await checkGates({ ...readSite(demo), origins: [ORIGIN], get: (url, o) => cloud.dispatchFetch(url, { redirect: o.redirect, headers: o.headers }) }); check(`a stranger finds nothing private open, in ${asked} tries`, !ajar.length, ajar.join(' '));
  // Changes to people, each in one batch with its log entry.
  const roles = (form, was) => ada(was, '/account/people', 303, { form }), rowsOf = async (sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;
  await roles({ email: 'otis@example.org', name: 'Otis Fell', group: 'members' }, 'adds someone, with a role');
  const [{ person_id: otis }] = await rowsOf("SELECT person_id FROM methods WHERE subject = 'otis@example.org'"), has = async () => (await rowsOf('SELECT group_id FROM grants WHERE person_id = ?', otis)).map(g => g.group_id).join();
  await ada('can\'t add someone who looks the same', '/account/people', 409, { form: { email: 'other@example.org', name: 'Otis\u200b  Fell' } });
  await roles({ person: otis, group: 'members' }, 'takes the role away'); check('and it\'s gone', await has() === ''); await roles({ person: otis, group: 'members', on: '1' }, 'gives it back'); check('and it\'s there', await has() === 'members');
  const [{ id: adas }] = await rowsOf("SELECT id FROM people WHERE name = 'Ada Quill'");
  await db.prepare("INSERT INTO methods (provider, subject, person_id, label, added_at) VALUES ('email', 'ada2@example.org', ?, 'ada2@example.org', 1)").bind(adas).run();
  await ada('removes an address', '/account/remove-method', 303, { form: { provider: 'email', subject: 'ada2@example.org' } }); await ada('but not the last', '/account/remove-method', 400, { form: { provider: 'email', subject: 'ada@example.org' } });
  await ada('can\'t leave, as the only admin', '/account/close', 409, { form: { sure: '1' } });
  await ada('removes them', `/account/people/${otis}`, 303, { form: { sure: '1' } });
  check('and nothing leads back to them', !(await rowsOf('SELECT id FROM people WHERE id = ?1 UNION ALL SELECT person_id FROM methods WHERE person_id = ?1 UNION ALL SELECT person_id FROM access_log WHERE person_id = ?1 OR actor = ?1 UNION ALL SELECT person_id FROM grants WHERE person_id = ?1', otis)).length);
  check('but the log says it happened', (await rowsOf("SELECT action FROM access_log WHERE action = 'remove-person' AND actor = ?", adas)).length === 1);
  await ada('signs out', '/account/sign-out', 303, { form: {} }); await ada('and is out', '/cms/', 303);
  console.log(`Most calls to GitHub for one page, with 13 drafts open: ${most.calls}, for ${most.on}. Cloudflare allows 50 on the free plan.`);
} catch (error) { failed++; console.error(error); } finally { await cloud.dispose(); }
console.log(failed ? `${failed} went wrong.` : 'All of it works on Cloudflare\'s runtime.'); process.exitCode = failed ? 1 : 0;
