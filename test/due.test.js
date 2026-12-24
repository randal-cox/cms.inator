// Scheduled entries on a site that's built ahead: when the worker asks for a build, and what the dashboard says meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSite } from '../tools/read-site.js';
import { createWorker } from '../src/server/worker.js';
import { askForBuild, STEP, wantsBuild } from '../src/server/due.js';
import { dashboard } from '../src/server/admin.js';
import { simulateD1 } from '../src/sim/d1.js';
import { createContent } from '../src/server/content.js';
import { blobSha } from '../src/server/github.js';

const { site, groups } = readSite('demo'), NEW_YEAR = Date.UTC(2027, 0, 1), HOOK = 'https://builds.example/hook/SECRET';
const article = (slug, more = 'published: 2027-01-01\n') => ({ collection: 'articles', slug, text: `---\ntitle: ${slug}\nauthors: [ada]\n${more}---\n\nHello.\n` });
const at = (now, entries = [article('swim')], builtAt = Date.UTC(2026, 11, 30)) => wantsBuild({ site, entries, builtAt, now });

test('it asks when something comes due, a few times more in case that failed, and then daily', () => {
  assert.equal(at(NEW_YEAR - 1), false); assert.equal(at(NEW_YEAR), true);
  const asked = []; for (let n = 0; n < 900; n++) if (at(NEW_YEAR + n * STEP)) asked.push(n); assert.deepEqual(asked, [0, 3, 12, 288, 576, 864]);
  assert.equal(at(NEW_YEAR, undefined, NEW_YEAR + 1), false, 'built since'); assert.equal(at(NEW_YEAR, undefined, null), false, 'an older build doesn\'t say when');
  for (const more of ['published: 2027-01-01\ndraft: true\n', 'published: 2027-01-01\ntrashed: 2026-12-30\n', 'published: soon\n', 'published: 2026-12-01\n', '']) assert.equal(at(NEW_YEAR, [article('x', more)]), false, more);
  // Something newer coming due starts it off again.
  assert.equal(at(NEW_YEAR + 86_400_000, [article('a'), article('b', 'published: 2027-01-02\n')]), true);
});

test('the clock posts to the hook, only if there is one, and still clears sign-ins', async t => {
  const said = [], calls = []; t.mock.method(console, 'error', (...a) => said.push(a.join(' '))); let answer = async () => new Response('{}');
  const cms = { groups: 'content/groups', people: 'people', addresses: { articles: '/articles/{slug}/' }, needs: { groups: 'manage-people' } }, config = { backend: { name: 'github', repo: 'example/x' }, collections: ['articles', 'people', 'groups'].map(name => ({ name, folder: `content/${name}`, fields: [{ name: 'published', widget: 'datetime' }] })) };
  const worker = createWorker({ site: { at: '2026-12-30T00:00:00Z', cms, config, groups: groups.definitions, entries: [article('swim')] }, fetch: async (...a) => { calls.push(a); return answer(); }, now: () => NEW_YEAR + 20_000 });
  const db = simulateD1(), run = (env, time = NEW_YEAR) => worker.scheduled({ scheduledTime: time }, { DB: db, ...env });
  await run({}); assert.equal(calls.length, 0); await run({ BUILD_HOOK: HOOK }); assert.equal(calls.length, 1); assert.deepEqual([calls[0][0], calls[0][1].method], [HOOK, 'POST']); assert.deepEqual(said, []);
  await run({ BUILD_HOOK: HOOK }, NEW_YEAR - STEP); await run({ BUILD_HOOK: HOOK }, NEW_YEAR + STEP); assert.equal(calls.length, 1);
  answer = async () => { throw new Error('no route to ' + HOOK); }; await run({ BUILD_HOOK: HOOK }); answer = async () => new Response(HOOK, { status: 404 }); await run({ BUILD_HOOK: HOOK });
  await run({ BUILD_HOOK: 'http://builds.example/hook/SECRET' }); await run({ BUILD_HOOK: 'SECRET' }); assert.equal(calls.length, 3, 'never without https');
  assert.equal(said.length, 4); assert.match(said[1], /404/); assert.ok(!said.join().includes('SECRET'), 'the address is a key, so it isn\'t logged'); assert.equal(await askForBuild(HOOK, async () => new Response()), true);
  await assert.rejects(worker.scheduled({ scheduledTime: NEW_YEAR }, { BUILD_HOOK: HOOK, DB: { prepare() { throw new Error('no database'); } } })); assert.equal(calls.length, 4, 'a failing database doesn\'t hold it up');
});

test('the dashboard points out what is due and not there yet', async () => {
  const repository = { drafts: async () => [], listing: async () => Promise.all(['swim', 'later'].map(async slug => ({ path: site.pathOf(site.collection('articles'), slug), sha: await blobSha(article(slug, slug === 'later' ? 'published: 2027-03-01\n' : undefined).text) }))), texts: async () => [] }, me = { person: { id: 'p', name: 'Ada', entry: 'ada' }, groups: ['admins'], granted: ['admins'], may: groups.permissions(['admins']) };
  const listed = async (builtAt, now) => createContent({ site, groups, repository, builtAt, index: async () => [article('swim'), article('later', 'published: 2027-03-01\n')], authorEmail: () => 'x@example.org', now: () => now }).list(me, Promise.resolve([]));
  const page = async (...a) => String(dashboard({ me, collections: site.collections, groups, entries: await listed(...a), now: a[1] }));
  const due = await page(NEW_YEAR - 1, NEW_YEAR + 1); assert.match(due, />Due [^<]*2027</); assert.ok(!due.includes('>Published<'), 'not called published, or listed as on the site'); assert.match(due, /Latest on the site<\/h2><p[^>]*>Nothing is published/);
  assert.match(due, /Due, but not on the site yet[\s\S]*?swim[\s\S]*?Your work in progress/); for (const [b, n] of [[NEW_YEAR - 2, NEW_YEAR - 1], [NEW_YEAR, NEW_YEAR + 1], [null, NEW_YEAR + 1]]) assert.ok(!(await page(b, n)).includes('Due, but'));
});
