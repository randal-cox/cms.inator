// What `check` and `build` say, and when they fail: a note is only told, and a problem stops things.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../tools/cli.js';

function make(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-')), root = path.join(dir, 'site'), out = path.join(dir, 'out'), said = []; t.after(() => fs.rmSync(dir, { recursive: true, force: true })); fs.cpSync('demo', root, { recursive: true, filter: p => !p.includes('.cms-inator') });
  const call = async (...a) => { said.length = 0; const code = await run([...a, '--root', root], { log: m => said.push(m) }); return { code, said: said.join('\n') }; };
  return { out, call, build: () => call('build', out, '--origin', 'https://example.org', '--render', 'site/cms/host.js'), edit: (f, make) => { const at = path.join(root, 'content', f); fs.writeFileSync(at, make(fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : '')); } };
}

test('a page in the menu taken off the site is a note, and the site is still built', async t => {
  const { call, build, edit, out } = make(t); edit('pages/about.md', s => s.replace('\ntitle:', '\ndraft: true\ntitle:'));
  for (const go of [() => call('check'), build]) { const { code, said } = await go(); assert.equal(code, 0, said); assert.match(said, /· The menu's "\/about\/" isn't a page everyone can see/); }
  assert.ok(fs.existsSync(path.join(out, 'index.html')));
});

test('a date nobody can read is told of too', async t => {
  const { call, edit } = make(t); edit('articles/soon.md', () => '---\ntitle: Soon\npublished: Spring 2027\n---\n\nWords.\n');
  assert.match((await call('check')).said, /· articles\/soon: its date, "Spring 2027", can't be read/);
});
