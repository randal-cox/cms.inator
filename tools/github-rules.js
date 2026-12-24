/* cms.inator: does GitHub hold what the CMS only asks for? The CMS checks its own people, but anyone who can write to the
   repository can go round it, unless GitHub's own rules for the branch stop them. This only reads. It changes nothing on GitHub.

   `ask(path)` gives GitHub's answer to a GET as { status, body }, 200 or not. The command uses GitHub's own `gh`, signed in as whoever runs
   it, so no key passes through here; tests give one that's invented. */
import { execFileSync } from 'node:child_process';

/** Ask through `gh`, which is already signed in. */
export function askWithGh(path) {
  let out, failed = null;
  try { out = execFileSync('gh', ['api', '--method', 'GET', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, maxBuffer: 1 << 24 }); }
  catch (e) { if (e.code === 'ENOENT') throw new Error('This needs GitHub\'s command line tool, gh, signed in: https://cli.github.com'); failed = e; out = e.stdout ?? ''; }
  let body = null; try { body = JSON.parse(out); } catch { /* said below */ }
  const status = failed ? Number(body?.status) || 0 : 200;
  if (!status || !body) throw new Error(`GitHub didn't answer: ${String(failed?.stderr ?? '').trim().split('\n')[0] || 'it sent something that can\'t be read'}`);
  return { status, body };
}

/** Everything the check looks at. What this person may not see is null, never a guess. */
export function readRules({ owner, repo, base }, ask) {
  const at = `repos/${owner}/${repo}`, get = (path, missing = null) => { const { status, body } = ask(at + path); return status === 200 ? body : status === 404 ? missing : null; };
  const about = get(''); if (!about) throw new Error(`GitHub doesn't show ${owner}/${repo} to you. Is the name right, and is gh signed in as someone who can open it?`);
  const branch = get(`/branches/${encodeURIComponent(base)}`); if (!branch) throw new Error(`${owner}/${repo} has no branch called ${base}.`);
  const rules = get(`/rules/branches/${encodeURIComponent(base)}?per_page=100`);
  const sets = [...new Set((rules ?? []).map(r => r.ruleset_id))].map(id => { const own = (rules ?? []).find(r => r.ruleset_id === id); return { id, ...(own.ruleset_source_type === 'Repository' ? get(`/rulesets/${id}`) : null) }; });
  // GitHub says "Branch not protected" to someone who may know, and only "Not Found" to anyone else.
  const older = branch.protected ? ask(`${at}/branches/${encodeURIComponent(base)}/protection`) : null, none = !branch.protected || older.body?.message === 'Branch not protected';
  return { private: about.private === true, merges: about.allow_merge_commit ?? null, tidies: about.delete_branch_on_merge === true, rules, sets, classic: older?.status === 200 ? older.body : null, hidden: !none && older.status !== 200, owners: get('/codeowners/errors') };
}

/**
 * @param {ReturnType<typeof readRules>} r
 * @param {{ base: string, restricted: number }} o  `restricted`: how many entries only some readers may see.
 * @returns {{ problems: string[], advice: string[] }}
 */
export function checkRules(r, { base, restricted }) {
  const problems = [], advice = [], where = 'Settings, Rules, on GitHub';
  if (!r.private && restricted) problems.push(`The repository is public, so anyone can read the ${restricted === 1 ? 'entry' : `${restricted} entries`} meant for some readers only. Make it private, or take ${restricted === 1 ? 'it' : 'them'} out: old versions stay in its history.`);
  const unknown = `${base} is protected in a way you may not see, so this can't tell whether it's enough. Ask someone who manages the repository to run it.`;
  // Publishing makes a merge commit, whoever may bypass the rules: this is the repository's own setting.
  if (r.merges === false) problems.push('The repository doesn\'t allow merge commits, so Publish in the CMS will be refused. Turn on "Allow merge commits" (Settings, General, on GitHub).');
  else if (r.merges === null) advice.push('GitHub doesn\'t show you whether the repository allows merge commits, which Publish in the CMS needs. Ask someone who manages it to look (Settings, General, on GitHub).');
  if (r.tidies) advice.push('GitHub deletes a branch as soon as it\'s merged. Turn off "Automatically delete head branches" (Settings, General, on GitHub): the CMS deletes its own, after checking that nothing was added to them meanwhile.');
  if (r.private) advice.push('If this is on GitHub\'s free plan, a private repository has no draft pull requests. The CMS then opens ordinary ones, so on GitHub an unfinished draft looks ready to merge. Merge only from the CMS.');
  if (r.rules === null) return { problems: [...problems, unknown], advice };
  const of = type => r.rules.filter(x => x.type === type), asks = of('pull_request'), c = r.classic, review = c?.required_pull_request_reviews;
  const loose = [], byOwner = asks.some(x => x.parameters?.require_code_owner_review === true) || review?.require_code_owner_reviews === true;
  if (!asks.length && !review) loose.push(`Anyone who can write to the repository can put anything on ${base} without a review, past everything the CMS checks. Require a pull request before merging, with a review from code owners (${where}).`);
  else if (!byOwner) loose.push(`Changes to ${base} need a pull request, but not a review from code owners, so who may edit an entry isn't enforced on GitHub. Turn on "Require review from Code Owners" (${where}).`);
  if (!of('non_fast_forward').length && c?.allow_force_pushes?.enabled !== false) loose.push(`Force pushes to ${base} are allowed, so its history can be rewritten and versions lost. Block them (${where}).`);
  if (!of('deletion').length && c?.allow_deletions?.enabled !== false) loose.push(`${base} can be deleted. Restrict deletions (${where}).`);
  problems.push(...(r.hidden && loose.length ? [unknown] : loose));
  if (r.owners === null) problems.push('GitHub finds no CODEOWNERS file, so it asks nobody in particular for a review. Run "cms-inator codeowners --write", and merge it.');
  else if (r.owners.errors?.length) problems.push(...r.owners.errors.slice(0, 10).map(e => `CODEOWNERS, line ${e.line}: GitHub says "${e.kind}", so that line asks nobody.`));

  // The App publishes by merging, with no review on GitHub, so where one is required it has to be let past.
  const holds = asks.filter(x => x.parameters?.require_code_owner_review || x.parameters?.required_approving_review_count > 0).map(x => r.sets.find(s => s.id === x.ruleset_id)), seen = holds.filter(s => s?.bypass_actors), kinds = seen.flatMap(s => s.bypass_actors);
  const stopped = seen.some(s => !s.bypass_actors.some(a => a.actor_type === 'Integration')) || (review && (review.require_code_owner_reviews || review.required_approving_review_count > 0) && !review.bypass_pull_request_allowances?.apps?.length);
  if (stopped) problems.push('No GitHub App may merge without a review, so Publish in the CMS will be refused. Add the site\'s App, and only that, to those who can bypass the rule.');
  if (seen.length < holds.length) advice.push('You may not see who can bypass these rules, so look with someone who manages the repository: it should be the site\'s App and nobody else.');
  const others = kinds.filter(a => a.actor_type !== 'Integration').length, apps = new Set([...kinds.filter(a => a.actor_type === 'Integration').map(a => String(a.actor_id)), ...(review?.bypass_pull_request_allowances?.apps ?? []).map(a => String(a.id))]).size;
  const named = (review?.bypass_pull_request_allowances?.users?.length ?? 0) + (review?.bypass_pull_request_allowances?.teams?.length ?? 0);
  if (others + named) advice.push(`${others + named === 1 ? 'A person, team, or role' : `${others + named} people, teams, or roles`} can bypass the rules, and so go past the CMS. Keep that only if you mean it.`);
  if (apps > 1) advice.push(`${apps} GitHub Apps can bypass the rules. Only the site's own needs to.`);
  if (c && review && !c.enforce_admins?.enabled) advice.push('Administrators of the repository are let past its branch protection. "Do not allow bypassing the above settings" would stop that, for people and for the App alike.');
  if (byOwner && !asks.some(x => x.parameters?.dismiss_stale_reviews_on_push || x.parameters?.require_last_push_approval) && !review?.dismiss_stale_reviews && !review?.require_last_push_approval) advice.push('An approval on GitHub still counts after more changes are pushed. "Dismiss stale approvals" would ask again, as the CMS does.');
  return { problems, advice };
}
