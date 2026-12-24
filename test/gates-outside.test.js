// The outside check: asks a live site for its private pages as a stranger, and says so whenever it can't tell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { ORIGIN } from './browser.js';
import { run } from '../tools/cli.js';
import { readSite } from '../tools/read-site.js';
import { checkGates } from '../tools/gates.js';

const site = readSite('demo'), O = 'https://low-water.example', reply = (status, location) => new Response(null, { status, headers: location ? { location } : {} });
const check = (get, origins = [O]) => checkGates({ ...site, origins, get: async (url, o) => { assert.equal(o.redirect, 'manual'); assert.ok(!('cookie' in o.headers)); return get(new URL(url), url); } });

test('the demo\'s own sign-in keeps every private area closed', async () => {
  const demo = await startDemo({ origin: ORIGIN }), out = [];
  assert.equal(await run(['gates', ORIGIN, '--root', 'demo'], { log: m => out.push(m), get: (url, o) => demo.fetch(new Request(url, { headers: o.headers, redirect: 'manual' })) }), 0, out.join('\n'));
  assert.match(out.at(-1), /^✓ Nothing private was open, in \d\d+ tries/);
});

test('an open page is found, however its address is written', async () => {
  const away = reply.bind(null, 302, 'https://team.cloudflareaccess.com/cdn-cgi/access/login/x');
  assert.deepEqual((await check(away)).problems, []);
  for (const odd of [u => u.pathname.startsWith('/%6d'), u => u.pathname.startsWith('//members'), u => u.pathname.startsWith('/MEMBERS'), u => /members.*index\.html$/.test(u.pathname), u => /^\/members\/.*[^/]$/.test(u.pathname), u => u.pathname === '/members/articles/the-long-listen/']) {
    const { problems } = await check(u => (odd(u) ? reply(200) : away())); assert.equal(problems.length, 1, String(odd)); assert.match(problems[0], /\/members\/ is open to anyone/);
  }
  assert.match((await check(u => (u.pathname.endsWith('/') ? reply(200) : reply(307, u.pathname + '/')))).problems[0], /open to anyone/, 'after tidying its address');
});

test('no answer, or one that settles nothing, is never "closed"', async () => {
  for (const get of [() => reply(500), () => reply(429), () => reply(302), u => reply(302, u.pathname), u => { if (u.pathname.startsWith('/members')) throw new Error('offline'); return reply(403); }]) assert.match((await check(get)).problems.join(), /no clear answer/);
  const { problems } = await check(() => { throw new Error('offline'); }); assert.equal(problems.length, 1); assert.match(problems[0], /Nothing answered at /);
  assert.match((await check(u => reply(301, 'https://www.low-water.example' + u.pathname))).problems[0], /sends people to https:\/\/www\.low-water\.example/);
  const none = await check(() => reply(404)); assert.deepEqual(none.problems, []); assert.equal(none.notes.length, site.groups.list.filter(g => g.gate).length);
});

test('the steps for Cloudflare Access name each area, every address, and exactly the groups it opens for', async () => {
  const out = []; assert.equal(await run(['access', '--checklist', O, 'https://low-water.workers.dev', '--root', 'demo'], { log: m => out.push(m) }), 0); const t = out.join('\n');
  assert.match(t, /### Studio\n\n- \[ \] Covers `low-water\.example\/studio`[^\n]*\n- \[ \] Covers `low-water\.workers\.dev\/studio`[^\n]*\n- \[ \] Allows Admins and Studio, and nobody else/); assert.ok(!t.includes('@'));
  for (const bad of [[], ['low-water.example'], ['http://low-water.example']]) assert.equal(await run(['gates', ...bad, '--root', 'demo'], { log: () => {}, get: () => assert.fail('it asked') }), 1);
});
