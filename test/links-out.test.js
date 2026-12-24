import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkLinks, linksOut } from '../tools/links.js';
import { run } from '../tools/cli.js';

const page = (...links) => links.map(l => `<p><a class="x" href="${l}">x</a></p>`).join(''), at = (path, ...links) => ({ path, text: page(...links) });
const web = answers => { const asked = []; return { asked, get: async (url, { method, headers }) => { asked.push([method, url, headers]); const a = answers[url]; if (a instanceof Error) throw a; const [status, location] = [].concat(typeof a === 'function' ? a(method) : a ?? 200); return new Response(null, { status, headers: location ? { location } : {} }); } }; };

test('links out are found in public pages, once each, and never in private areas', () => {
  const links = linksOut([at('/a/index.html', 'https://one.example/x?a=1&amp;b=2#top', '/b/', '#c', 'mailto:a@example.org'), at('/b/index.html', 'https://one.example/x?a=1&amp;b=2'), at('/members/c/index.html', 'https://secret.example/'), { path: '/feed.xml', text: page('https://two.example/') }, { path: '/d/index.html', text: '<link href="https://no.example/"><a title="a > b" href=\'http://three.example\'>x</a>' }], ['/members/']);
  assert.deepEqual([...links], [['https://one.example/x?a=1&b=2', ['/a/', '/b/']], ['http://three.example/', ['/d/']]]);
});

test('what surely doesn\'t work is a problem, and what may is a note', async () => {
  const lost = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }), slow = new DOMException('', 'TimeoutError'), w = web({ 'https://ok.example/': 200, 'https://shy.example/': m => (m === 'HEAD' ? 404 : 200), 'https://gone.example/a': 404, 'https://lost.example/': lost, 'https://slow.example/': slow, 'https://no.example/': 403,
    'https://old.example/': [301, 'https://new.example/'], 'https://lent.example/': [302, 'https://new.example/'], 'https://dead.example/': [301, '/gone'], 'https://dead.example/gone': 410, 'https://loop.example/': [302, 'https://loop.example/'], 'https://trick.example/': [302, 'http://192.168.0.1/admin'] });
  const { problems, notes, asked } = await checkLinks({ files: [at('/a/index.html', ...['ok', 'shy', 'lost', 'slow', 'no', 'old', 'lent', 'dead', 'loop', 'trick'].map(n => `https://${n}.example/`), 'https://gone.example/a', 'http://localhost:3000/', 'http://10.0.0.2/', 'http://[::1]/')], get: w.get });
  assert.equal(asked, 14); assert.deepEqual(problems.map(p => p.split(':').slice(0, 2).join(':')).sort(), ['http://10.0.0.2/', 'http://[', 'http://localhost', 'https://dead.example/', 'https://gone.example/a', 'https://lost.example/'].sort()); assert.match(problems.join('\n'), /no page there \(404\)\. It's on \/a\//);
  const all = notes.join('\n'); assert.match(all, /old\.example\/ has moved to https:\/\/new\.example\//); assert.doesNotMatch(all, /lent|shy|ok\.ex/); assert.match(all, /slow\.example\/: it took too long/); assert.match(all, /no\.example\/: it answered 403/); assert.match(all, /round and round/); assert.match(all, /private address/); assert.equal(notes.length, 5);
  assert.ok(!w.asked.some(([, u]) => /localhost|10\.0|192\.168|::1/.test(u)), 'nobody\'s own network is asked'); assert.ok(w.asked.every(([, , h]) => Object.keys(h).join() === 'accept'), 'and nothing says who\'s asking');
});

test('cms-inator links reads a built folder', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'links-')); t.after(() => fs.rmSync(dir, { recursive: true })); fs.mkdirSync(path.join(dir, 'members')); fs.writeFileSync(path.join(dir, 'index.html'), page('https://gone.example/')); fs.writeFileSync(path.join(dir, 'members/index.html'), page('https://secret.example/'));
  const w = web({ 'https://gone.example/': 404 }), said = [], root = new URL('../demo', import.meta.url).pathname; assert.equal(await run(['links', dir, '--root', root], { log: l => said.push(l), get: w.get }), 1); assert.match(said.join('\n'), /gone\.example/); assert.ok(!w.asked.some(([, u]) => u.includes('secret')));
  fs.writeFileSync(path.join(dir, 'index.html'), 'Hi.'); said.length = 0; assert.equal(await run(['links', dir, '--root', root], { log: l => said.push(l), get: w.get }), 0); assert.match(said.join('\n'), /no links to other sites/);
});
