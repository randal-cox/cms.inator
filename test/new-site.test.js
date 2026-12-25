// A second site, made by `cms-inator new`: sound from the start, with a CMS that works, and nothing of the demo's in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { run } from '../tools/cli.js';
import { newSite } from '../tools/new-site.js';
import { startSite } from '../tools/serve-site.js';
import { newBrowser, ORIGIN } from './browser.js';

const HARD = 'Ana\'s "Notes": tea & #1 – Ünder', BY = 'Zoë O\'Hara: writer';
function make(t, args = ['--title', HARD, '--by', BY]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms new ')), root = path.join(dir, 'my site'), said = []; t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const call = (...a) => run(a, { log: m => said.push(m) }); assert.equal(call('new', root, ...args), 0, said.join('\n'));
  return { root, said, call, at: f => path.join(root, f), read: f => fs.readFileSync(path.join(root, f), 'utf8') };
}
const all = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(d => d.isFile()).map(d => path.join(d.parentPath, d.name));

test('a new site passes every check, and builds with nothing left of the demo', async t => {
  const { root, call, said, at } = make(t), on = (...a) => call(...a, '--root', root);
  assert.equal(on('check'), 0, said.join('\n')); assert.equal(on('access', '--write'), 0);
  assert.equal(on('codeowners', '--write'), 1); assert.match(said.at(-1), /github\.owners/);
  assert.equal(on('ready'), 1); assert.match(said.join('\n'), /repository is still an example/);
  assert.equal(await on('build', at('.cms-inator/public'), '--server', at('.cms-inator/site.js'), '--static', 'site', '--render', 'site/cms/host.js', '--origin', 'https://notes.press'), 0, said.join('\n'));
  assert.equal(on('leaks', at('.cms-inator/public')), 0, said.join('\n'));
  // The CMS's own files are passed over only while they're exactly ours.
  fs.appendFileSync(at('.cms-inator/public/cms/app/content/access.js'), '// changed'); assert.equal(on('leaks', at('.cms-inator/public')), 1); assert.match(said.at(-1), /access\.js/);
  assert.match(fs.readFileSync(at('.cms-inator/public/index.html'), 'utf8'), /Ana&#39;s &quot;Notes&quot;: tea &amp; #1 – Ünder/);
  for (const f of all(root).filter(f => !f.includes('/cms/app/') && !f.endsWith('README.md'))) assert.ok(!/low.?water|demo-site|cleo|tide-mill/i.test(fs.readFileSync(f, 'utf8')), f);
  // Its worker finds cms.inator, from a folder with a space in its name.
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', `const w = await import(${JSON.stringify('file://' + encodeURI(at('worker.js')))}); console.log(typeof w.default.fetch)`]).toString().trim(), 'function');
  assert.ok(fs.existsSync(path.join(root, JSON.parse(/"migrations_dir": ("[^"]*")/.exec(fs.readFileSync(at('wrangler.jsonc'), 'utf8'))[1]))));
});

test('build.sh fetches cms.inator where it\'s missing, and stops at an unready site before building it', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms build ')), ours = path.join(dir, 'cms.inator'), site = path.join(dir, 'repo'); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Its git is a stand-in, so nothing is fetched: it says what was asked for, and puts this copy of cms.inator there.
  const files = newSite({ title: 'Notes', by: 'Bo', repo: 'zoe-h/notes', ours: '../cms.inator' }); for (const [f, text] of files) { fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true }); fs.writeFileSync(path.join(site, f), text); }
  fs.mkdirSync(path.join(dir, 'bin')); fs.writeFileSync(path.join(dir, 'bin/git'), '#!/bin/sh\necho "$@" >> "$SAID"\nfor last; do :; done\nln -s "$OURS" "$last"\n', { mode: 0o755 });
  const build = () => { try { return { ok: true, out: execFileSync('sh', [path.join(site, 'build.sh')], { cwd: dir, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${path.dirname(process.execPath)}:${process.env.PATH}`, SAID: path.join(dir, 'said'), OURS: path.resolve('.') } }) }; } catch (e) { return { ok: false, out: e.stdout + e.stderr }; } };
  const first = build(); assert.equal(first.ok, false); assert.match(first.out, /ORIGIN is still an example/); assert.match(first.out, /database_id/); assert.ok(!fs.existsSync(path.join(site, '.cms-inator')), 'nothing was built');
  assert.match(fs.readFileSync(path.join(dir, 'said'), 'utf8'), /^clone --quiet --depth 1 --branch main https:\/\/github\.com\/randal-cox\/cms\.inator \.\.\/cms\.inator\n$/); assert.ok(fs.existsSync(ours));
  for (const f of ['build.sh', 'wrangler.jsonc']) fs.writeFileSync(path.join(site, f), fs.readFileSync(path.join(site, f), 'utf8').replaceAll('notes.example', 'notes.press').replace('FILL-IN', '0f0e0d0c-0b0a-4908-8706-050403020100'));
  const second = build(); assert.ok(second.ok, second.out); assert.match(second.out, /No leaks/); assert.ok(fs.existsSync(path.join(site, '.cms-inator/site.js')) && fs.existsSync(path.join(site, '.cms-inator/public/index.html')));
  assert.equal(fs.readFileSync(path.join(dir, 'said'), 'utf8').split('\n').length, 2, 'fetched once');
});

test('with a repository, GitHub is told who reviews', t => {
  const { root, call, read } = make(t, ['--title', 'Notes', '--by', 'Zoë', '--repo', 'zoe-h/notes']);
  assert.equal(call('codeowners', '--write', '--root', root), 0); assert.match(read('.github/CODEOWNERS'), /^\* @zoe-h$/m); assert.match(read('admin/config.yml'), /repo: zoe-h\/notes,/);
});

test('it never writes into a folder with something in it, or into cms.inator, and says what it needs', t => {
  const { root, call, said, read } = make(t), was = read('cms.yml');
  assert.equal(call('new', root, '--title', 'Other', '--by', 'Bo'), 1); assert.match(said.at(-1), /isn't empty/); assert.equal(read('cms.yml'), was);
  assert.equal(call('new', 'demo/another', '--title', 'Other', '--by', 'Bo'), 1); assert.match(said.at(-1), /outside cms\.inator/); assert.ok(!fs.existsSync('demo/another'));
  const free = path.join(root, '../free'); for (const [args, why] of [[['--by', 'Bo'], /--title/], [['--title', 'X'], /--by/], [['--title', 'X', '--by', '!!'], /no letters/], [['--title', 'X\ny: 1', '--by', 'Bo'], /one line/], [['--title', 'X', '--by', 'Bo', '--repo', 'nope'], /owner\/name/]]) { assert.equal(call('new', free, ...args), 1); assert.match(said.at(-1), why); }
  assert.ok(!fs.existsSync(free)); fs.mkdirSync(path.join(free, '.git'), { recursive: true }); assert.equal(call('new', free, '--title', '漢字', '--by', 'Bo'), 0, 'a new repository is fine'); assert.match(fs.readFileSync(path.join(free, 'wrangler.jsonc'), 'utf8'), /"name": "my-site"/);
});

const saveAs = async (b, p, change) => { const now = JSON.parse((await b.get('/cms/api/entry/' + p)).text), r = await b.put('/cms/api/entry/' + p, { text: change(now.text), sha: now.sha }); assert.equal(r.status, 200, r.text); return JSON.parse(r.text).sha; };
const publish = (b, p, sha) => b.post(`/cms/api/entry/${p}/act`, undefined, { form: undefined, json: { action: 'publish', sha } });

test('its CMS works: the admin edits and publishes, and by default the files stay as they were', async t => {
  const { root, read } = make(t), site = await startSite(root, { origin: ORIGIN }), b = newBrowser(site), was = read('content/articles/hello.md');
  assert.deepEqual(site.who[0], ['admins@example.org', 'Admins']); await b.signIn('admins@example.org'); assert.equal((await b.get('/')).status, 200);
  const first = (await b.get('/cms/')).text; assert.match(first, /<h1>Hello, Zoë/); assert.match(first, /Getting started/); assert.match(first, /href="\/cms\/edit\/settings\/site">Set the site&#39;s name/);
  const w = newBrowser(site); await w.signIn('writers@example.org'); assert.doesNotMatch((await w.get('/cms/')).text, /Getting started/);
  const sha = await saveAs(b, 'articles/hello', x => x.replace('title: Hello', 'title: Good morning')), r = await publish(b, 'articles/hello', sha); assert.equal(r.status, 200, r.text);
  assert.match((await b.get('/articles/hello/')).text, /Good morning/); assert.equal(read('content/articles/hello.md'), was);
});

test('with --keep, what\'s published is written to the files, but never over a change made there', async t => {
  const { root, read, at } = make(t), log = [], site = await startSite(root, { origin: ORIGIN, keep: true, log: m => log.push(m) }), b = newBrowser(site); await b.signIn('admins@example.org');
  let sha = await saveAs(b, 'articles/hello', x => x.replace('title: Hello', 'title: Good morning')); assert.match(read('content/articles/hello.md'), /title: Hello/, 'a draft isn\'t written');
  assert.equal((await publish(b, 'articles/hello', sha)).status, 200); assert.match(read('content/articles/hello.md'), /title: Good morning/); assert.deepEqual(log, ['✓ Wrote content/articles/hello.md']);
  fs.appendFileSync(at('content/pages/about.md'), 'Typed by hand.\n'); sha = await saveAs(b, 'pages/about', x => x + '\nFrom the CMS.\n'); assert.equal((await publish(b, 'pages/about', sha)).status, 200);
  assert.match(read('content/pages/about.md'), /Typed by hand/); assert.ok(!read('content/pages/about.md').includes('From the CMS')); assert.match(read('.cms-inator/not-written/content/pages/about.md'), /From the CMS/); assert.match(log.at(-1), /left alone/);
});

test('serve answers on this computer, and says who can sign in', async t => {
  const { root } = make(t), port = 40000 + Math.floor(Math.random() * 20000), p = spawn(process.execPath, [path.resolve('tools/cli.js'), 'serve', '--no-open'], { cwd: root, env: { ...process.env, PORT: String(port) } }); t.after(() => p.kill());
  const said = await new Promise((done, fail) => { let s = ''; p.stdout.on('data', d => { s += d; if (s.includes('Ctrl+C')) done(s); }); p.stderr.on('data', d => { s += d; }); p.on('exit', () => fail(new Error(s))); });
  assert.match(said, /admins@example\.org {2}Admins/); assert.doesNotMatch(said, /Warning/); assert.match(said, /Nothing done here is kept/); assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);
});
