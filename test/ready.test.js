// The look at a site's Cloudflare settings before it goes live, and how much the CMS asks of GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startDemo } from '../demo/start.js';
import { createAppToken, createRepository } from '../src/server/github.js';
import { run } from '../tools/cli.js';
import { checkSettings, readJsonc } from '../tools/ready.js';
import { newBrowser, ORIGIN } from './browser.js';

const DEMO = fs.readFileSync('demo/wrangler.jsonc', 'utf8'), GOOD = DEMO.replace('FILL-IN', '01234567-89ab-cdef-0123-456789abcdef').replaceAll('low-water.example', 'low-water.press');

test('settings that are filled in and safe pass; each mistake is named', () => {
  assert.deepEqual(checkSettings(GOOD, { origin: 'https://low-water.press' }), []); assert.equal(checkSettings(DEMO).length, 3, 'the demo\'s are an example, and say so');
  for (const [from, to, why] of [['"run_worker_first": true', '"run_worker_first": false', /private areas to anyone/], ['"run_worker_first": true', '"run_worker_first": ["/members/*"]', /must be true/], ['"run_worker_first": true', '"x": 1', /must be true/],
    ['"ORIGIN": "https:', '"ORIGIN": "http:', /https/], ['low-water.press"', 'low-water.press/"', /nothing after it/], ['"binding": "DB"', '"binding": "D"', /"DB"/], ['"name": "EMAIL"', '"name": "MAIL"', /nobody can sign in/], ['"MAIL_FROM"', '"FROM"', /MAIL_FROM/], ['*/5 * * * *', '0 0 * * *', /triggers\.crons/], ['"CODES_LIMIT"', '"X"', /without end/], ['"vars": {', '"vars": { "GITHUB_APP_KEY": "x",', /GITHUB_APP_KEY is in vars/]]) {
    assert.ok(GOOD.includes(from), from); assert.match(checkSettings(GOOD.replace(from, to)).join('\n'), why, to);
  }
  assert.match(checkSettings(GOOD, { origin: 'https://other.press' }).join(), /built for https:\/\/other\.press/); assert.match(checkSettings('{').join(), /can't be read/);
  // Another environment starts from nothing but the files: it needs its own database and address.
  assert.match(checkSettings(GOOD.replace('"vars": {', '"env": { "staging": {} }, "vars": {')).join('\n'), /In "staging": d1_databases/);
  assert.deepEqual(readJsonc('{ "a": "// not, a /* comment */", /* one */ "b": [1, 2,], // two\n }'), { a: '// not, a /* comment */', b: [1, 2] });
});

test('cms-inator ready', async () => { const said = []; assert.equal(await run(['ready', '--root', 'demo'], { log: t => said.push(t) }), 1); assert.match(said.join('\n'), /database_id/); assert.equal(await run(['ready', '--root', 'docs'], { log() {} }), 1); });

test('however many drafts are open, a page asks GitHub for little', async () => {
  const site = await startDemo({ origin: ORIGIN }), ada = newBrowser(site), { hub } = site; await ada.signIn('ada@example.org');
  for (let i = 0; i < 60; i++) assert.equal((await ada.put(`/cms/api/entry/articles/draft-${i}`, { text: `---\ntitle: Draft ${i}\nauthors: [ada]\n---\n\nHello.\n`, sha: null })).status, 200);
  for (const p of ['/cms/', '/cms/content/articles', '/cms/media', '/cms/api/site', '/cms/rename/articles/night-ferry', '/cms/to-fix']) { const before = hub.calls.length, r = await ada.get(p); assert.equal(r.status, 200, p); assert.ok(hub.calls.length - before <= 12, `${p}: ${hub.calls.length - before}`); }
  assert.match((await ada.get('/cms/content/articles')).text, /Draft 59/);
});

test('many texts at once: in order, missing ones as null, and long ones whole', async () => {
  const long = 'é'.repeat(600_000), { hub } = await startDemo({ origin: ORIGIN }), repo = createRepository({ owner: 'example', repo: 'demo-site', fetch: hub.fetch, token: createAppToken({ ...hub.app, fetch: hub.fetch }) });
  const at = { collection: 'articles', slug: 'long', path: 'content/articles/long.md' }; await repo.save({ ...at, text: long, sha: null, author: { name: 'A', email: 'a@example.org' } });
  const got = await repo.texts([{ path: 'cms.yml' }, at, { path: at.path }, { ...at, slug: 'none' }]); assert.equal(got[0], fs.readFileSync('demo/cms.yml', 'utf8')); assert.equal(got[1], long); assert.deepEqual(got.slice(2), [null, null]); assert.deepEqual(await repo.texts([]), []);
  const broken = createRepository({ owner: 'example', repo: 'demo-site', token: async () => 't', fetch: async () => new Response('{"errors":[]}') }); await assert.rejects(broken.texts([at]), /didn't give the files/);
});
