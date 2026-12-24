// Whether GitHub's own rules hold for people who go round the CMS. GitHub's answers here are invented, in the shapes its REST API gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../tools/cli.js';
import { checkRules, readRules } from '../tools/github-rules.js';

const REPO = { owner: 'example', repo: 'site', base: 'main' }, APP = { actor_id: 7, actor_type: 'Integration', bypass_mode: 'always' };
const rule = (type, parameters) => ({ type, parameters, ruleset_source_type: 'Repository', ruleset_id: 1 }), review = more => rule('pull_request', { require_code_owner_review: true, required_approving_review_count: 1, dismiss_stale_reviews_on_push: true, ...more });
const NONE = { status: 404, body: { message: 'Branch not protected' } };   // what GitHub says to someone who may know
const MERGES = { allow_merge_commit: true, delete_branch_on_merge: false };
const GOOD = { '': { private: false, ...MERGES }, '/branches/main': { protected: true }, '/rules/branches/main?per_page=100': [review(), rule('non_fast_forward'), rule('deletion')], '/rulesets/1': { id: 1, bypass_actors: [APP] }, '/branches/main/protection': NONE, '/codeowners/errors': { errors: [] } };
const github = (more = {}) => { const all = { ...GOOD, ...more }, asked = []; return Object.assign(p => { asked.push(p); const k = p.replace(/^repos\/[\w.-]+\/[\w.-]+/, ''), body = all[k]; return body?.body ? body : typeof body === 'number' ? { status: body, body: {} } : body ? { status: 200, body } : { status: 404, body: {} }; }, { asked }); };
const look = (more, restricted = 0) => checkRules(readRules(REPO, github(more)), { base: 'main', restricted }), sound = { problems: [], advice: [] };
const RULES = '/rules/branches/main?per_page=100', bare = { '/branches/main': { protected: false }, [RULES]: [] };

test('sound rules have nothing said about them', () => assert.deepEqual(look({}), sound));

test('how the repository merges, and what the free plan leaves out', () => {
  const as = more => look({ '': { private: false, ...MERGES, ...more } });
  assert.deepEqual(as({ allow_merge_commit: false }).advice, []); assert.match(as({ allow_merge_commit: false }).problems.join(), /doesn't allow merge commits, so Publish/);
  const unsaid = as({ allow_merge_commit: undefined }); assert.deepEqual(unsaid.problems, []); assert.match(unsaid.advice.join(), /doesn't show you whether/, 'not passed over');
  assert.match(as({ delete_branch_on_merge: true }).advice.join(), /Automatically delete head branches/);
  const shut = look({ '': { private: true, ...MERGES } }, 3); assert.deepEqual(shut.problems, []); assert.equal(shut.advice.length, 1); assert.match(shut.advice[0], /no draft pull requests/);
});

test('with no rules, everything that could go wrong is said', () => {
  const { problems } = look({ ...bare, '': { private: false, ...MERGES }, '/codeowners/errors': undefined }, 2), all = problems.join('\n');
  for (const m of [/public, so anyone can read the 2 entries/, /without a review/, /Force pushes/, /can be deleted/, /no CODEOWNERS/]) assert.match(all, m);
  assert.equal(problems.length, 5); assert.equal(look({ '': { private: false } }).problems.length, 0, 'a public repository is fine with nothing restricted');
});

test('each rule on its own', () => {
  const only = (more, m) => { const { problems } = look(more); assert.equal(problems.length, 1, problems.join()); assert.match(problems[0], m); };
  only({ [RULES]: [review({ require_code_owner_review: false }), rule('non_fast_forward'), rule('deletion')] }, /not a review from code owners/);
  only({ [RULES]: [review(), rule('deletion')] }, /Force pushes/); only({ [RULES]: [review(), rule('non_fast_forward')] }, /can be deleted/);
  only({ '/rulesets/1': { id: 1, bypass_actors: [] } }, /Publish in the CMS will be refused/);
  only({ '/codeowners/errors': { errors: [{ line: 4, kind: 'Unknown owner' }] } }, /line 4.*Unknown owner/);
});

test('who else can go past them is pointed out', () => {
  assert.match(look({ '/rulesets/1': { id: 1, bypass_actors: [APP, { ...APP, actor_id: 8 }, { actor_id: 5, actor_type: 'RepositoryRole' }] } }).advice.join('\n'), /A person, team, or role can bypass[\s\S]*2 GitHub Apps/);
  assert.match(look({ [RULES]: [review({ dismiss_stale_reviews_on_push: false }), rule('non_fast_forward'), rule('deletion')] }).advice.join(), /still counts/);
});

test('what this person may not see is said, never passed over', () => {
  assert.match(look({ '/rulesets/1': { id: 1 } }).advice.join(), /may not see who can bypass/);
  assert.match(look({ '/rulesets/1': undefined }).advice.join(), /may not see who can bypass/);
  assert.match(look({ [RULES]: 403 }).problems.join(), /can't tell/); assert.match(look({ [RULES]: [], '/branches/main/protection': 403 }).problems.join(), /can't tell/);
  const some = look({ [RULES]: [rule('copilot_code_review')], '/branches/main/protection': undefined }).problems; assert.equal(some.length, 1); assert.match(some[0], /can't tell/, 'not "anyone can", when there may be more');
  assert.match(look({ [RULES]: [rule('copilot_code_review')], '/branches/main/protection': NONE }).problems.join(), /without a review/);
  assert.throws(() => look({ '': undefined }), /doesn't show example\/site to you/); assert.throws(() => look({ '/branches/main': undefined }), /no branch called main/);
});

test('the older branch protection counts too', () => {
  const classic = { required_pull_request_reviews: { require_code_owner_reviews: true, required_approving_review_count: 1, dismiss_stale_reviews: true, bypass_pull_request_allowances: { users: [], teams: [], apps: [{ id: 7 }] } }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false }, enforce_admins: { enabled: true } };
  assert.deepEqual(look({ [RULES]: [], '/branches/main/protection': classic }), sound);
  assert.match(look({ [RULES]: [], '/branches/main/protection': { ...classic, enforce_admins: { enabled: false } } }).advice.join(), /Administrators/);
  const { bypass_pull_request_allowances, ...shut } = classic.required_pull_request_reviews; assert.ok(bypass_pull_request_allowances);
  assert.match(look({ [RULES]: [], '/branches/main/protection': { ...classic, required_pull_request_reviews: shut } }).problems.join(), /Publish in the CMS will be refused/);
});

test('the command: it only asks about the site\'s own repository, and fails while something is wrong', () => {
  const out = [], good = github({ '': { private: true, ...MERGES } }), go = ask => { out.length = 0; return run(['github', '--root', 'demo'], { log: m => out.push(m), ask }); };
  assert.equal(go(good), 0, out.join('\n')); assert.match(out.join(), /✓ GitHub's rules for main/); assert.ok(good.asked.every(p => p.startsWith('repos/example/demo-site')), good.asked.join());
  assert.equal(go(github({ '': { private: false } })), 1); assert.match(out.join(), /✗ The repository is public/);
  assert.equal(go(() => { throw new Error('GitHub didn\'t answer: no network'); }), 1); assert.match(out.join(), /no network/);
});
