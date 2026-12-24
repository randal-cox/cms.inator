/* cms.inator's local simulator: enough of GitHub's REST API to hold a repository in memory, spoken to through `fetch`,
   so the real client code runs. Checks what GitHub checks: the App's signature, tokens that run out, and a file's sha
   before it's replaced. */
import { createHash, createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';

// A file is a string, or bytes if it isn't text.
const blobSha = file => createHash('sha1').update(`blob ${Buffer.byteLength(file)}\0`).update(file).digest('hex');
const fromBytes = b => { const text = b.toString('utf8'); return Buffer.from(text).equals(b) ? text : b; };
const newSha = () => randomBytes(20).toString('hex');
const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** @param {{ owner: string, repo: string, base?: string, files: Record<string, string>, now?: () => number, web?: string }} o */
export function simulateGitHub({ owner, repo, base = 'main', files, now = Date.now, web = 'https://github.example' }) {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const app = { appId: '1', installationId: '2', privateKey: keys.privateKey.export({ type: 'pkcs1', format: 'pem' }) };
  const commits = new Map(), branches = new Map(), pulls = [], tokens = new Map(), calls = [], asked = [], trees = new Map(), blobs = new Map();
  const treeOf = files => { const sha = newSha(); trees.set(sha, files); return sha; };
  const iso = () => new Date(now()).toISOString();
  function commit(branch, change, { message, author }, from = null) {
    const parent = branches.get(branch), sha = newSha(), all = { ...commits.get(parent)?.files, ...change };
    for (const p of Object.keys(all)) if (all[p] === undefined) delete all[p];
    commits.set(sha, { sha, parents: [parent, from].filter(Boolean), files: all, message, author: { ...author, date: iso() } });
    branches.set(branch, sha);
    return sha;
  }
  commit(base, files, { message: 'The site', author: { name: 'Site', email: 'site@example.org' } });
  // Where a branch left the site, and so what each side has changed since.
  const line = sha => { const out = []; for (let c = commits.get(sha); c; c = commits.get(c.parents[0])) out.push(c.sha); return out; };
  const ancestors = sha => { const out = new Set(), todo = [sha]; while (todo.length) { const s = todo.pop(); if (!out.has(s)) { out.add(s); todo.push(...commits.get(s).parents); } } return out; };
  /** The newest commit both have: going back from `to`, the first ones `from` has too, less any that another of them came after. */
  function meeting(from, to) {
    const has = ancestors(from), found = new Set(), seen = new Set(), todo = [to];
    while (todo.length) { const s = todo.pop(); if (seen.has(s)) continue; seen.add(s); if (has.has(s)) found.add(s); else todo.push(...commits.get(s).parents); }
    return [...found].find(s => ![...found].some(o => o !== s && ancestors(o).has(s)));
  }
  function changes(pr) {
    const head = pr.state === 'open' ? branches.get(pr.head) : pr.headSha, from = commits.get(line(branches.get(pr.base)).find(s => ancestors(head).has(s))).files, to = commits.get(head).files, now = at(pr.base).files;
    const mine = Object.keys({ ...from, ...to }).filter(p => from[p] !== to[p]);
    return { files: Object.fromEntries(mine.map(p => [p, to[p]])), clash: mine.some(p => now[p] !== from[p] && now[p] !== to[p]) };
  }
  const at = ref => commits.get(branches.get(ref) ?? ref);
  const show = pr => ({ ...pr, node_id: `PR_${pr.number}`, html_url: `${web}/${owner}/${repo}/pull/${pr.number}`, head: { ref: pr.head, repo: { full_name: pr.from ?? `${owner}/${repo}` }, sha: pr.state === 'open' ? branches.get(pr.head) : pr.headSha }, base: { ref: pr.base }, labels: pr.labels.map(name => ({ name })) });

  function appSigned(jwt) {
    const [h, p, s] = jwt.split('.');
    if (!s || !createVerify('RSA-SHA256').update(`${h}.${p}`).verify(keys.publicKey, Buffer.from(s, 'base64url'))) return false;
    const claims = JSON.parse(Buffer.from(p, 'base64url')), t = now() / 1000;
    return claims.iss === app.appId && claims.iat <= t && claims.exp > t && claims.exp - claims.iat <= 600;
  }

  async function fetch(url, init = {}) {
    const u = new URL(url), method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : null;
    const bearer = new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '') ?? '';
    if (u.pathname === `/app/installations/${app.installationId}/access_tokens` && method === 'POST') {
      if (!appSigned(bearer)) return json(401, { message: 'A JSON web token could not be decoded' });
      const token = 'ghs_' + randomBytes(12).toString('hex'), expires = now() + 60 * 60 * 1000;
      tokens.set(token, expires); asked.push(now());
      return json(201, { token, expires_at: new Date(expires).toISOString() });
    }
    if (!(tokens.get(bearer) > now())) return json(401, { message: 'Bad credentials' });
    // The commits that changed a file, newest first. Like Git: where a merge brought in the file as it was on one side, follow that side.
    const changed = (ref, path) => {
      const out = [], seen = new Set(), todo = [at(ref)], order = [...commits.keys()];
      while (todo.length) { const c = todo.pop(); if (!c || seen.has(c)) continue; seen.add(c); const was = c.parents.map(p => commits.get(p)), same = was.find(p => p.files[path] === c.files[path]); if (!same && (was.length || c.files[path] !== undefined)) out.push(c); todo.push(...(same ? [same] : was)); }
      return out.sort((a, b) => order.indexOf(b.sha) - order.indexOf(a.sha));
    };
    if (u.pathname === '/graphql') {
      const v = body.variables; calls.push('POST /graphql');
      if (v.id) { pulls[v.id.slice(3) - 1].draft = false; return json(200, { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } }); }
      if (v.refs) {
        for (const { name, beforeOid, afterOid } of v.refs) { const b = name.replace(/^refs\/heads\//, ''); if (b === name || branches.get(b) !== beforeOid) return json(200, { data: { updateRefs: null }, errors: [{ message: `${name} isn't at ${beforeOid}` }] }); if (/^0+$/.test(afterOid)) branches.delete(b); else branches.set(b, afterOid); }
        return json(200, { data: { updateRefs: { clientMutationId: null } } });
      }
      if (v.owner !== owner || v.repo !== repo) return json(200, { data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] });
      const asked = [...body.query.matchAll(/(h\d+): history\(first: 1, path: \$(p\d+)\)/g)];
      if (/\{ id \} \}$/.test(body.query)) return json(200, { data: { repository: { id: 'R_1' } } });
      if (asked.length) return json(200, { data: { repository: { object: Object.fromEntries(asked.map(([, h, p]) => [h, { nodes: changed(v.base, v[p]).slice(0, 1).map(c => ({ message: c.message, committedDate: c.author.date, author: { name: c.author.name }, parents: { nodes: c.parents.slice(0, 1).map(oid => ({ oid })) } })) }])) } } });
      if (v.folder) {
        const of = (c, was = c?.files ?? {}) => JSON.stringify(Object.entries(was).filter(([p]) => p.startsWith(v.folder + '/'))), nodes = [];
        for (let c = at(v.base); c; c = commits.get(c.parents[0])) if (of(c) !== of(commits.get(c.parents[0]))) nodes.push({ parents: { nodes: c.parents.slice(0, 1).map(p => { const names = Object.keys(commits.get(p).files).filter(f => f.startsWith(v.folder + '/')).map(f => f.slice(v.folder.length + 1)); return { file: names.length ? { object: { entries: names.map(n => ({ name: n.split('/')[0], type: n.includes('/') ? 'tree' : 'blob' })) } } : null }; }) } });
        return json(200, { data: { repository: { object: { history: { nodes: nodes.slice(0, 50) } } } } });
      }
      // Files by "branch:path", each under the name the question gives it. Long ones are cut, as GitHub does.
      const found = e => { const [, ref, path] = /^([^:]*):(.*)$/s.exec(e), t = at(ref)?.files[path]; return t === undefined ? null : typeof t !== 'string' ? { text: null, isBinary: true, isTruncated: false } : { text: t.slice(0, 512_000), isBinary: false, isTruncated: t.length > 512_000 }; };
      return json(200, { data: { repository: Object.fromEntries([...body.query.matchAll(/(f\d+): object\(expression: \$(e\d+)\)/g)].map(([, f, e]) => [f, found(v[e])])) } });
    }
    const root = `/repos/${owner}/${repo}`;
    if (!u.pathname.startsWith(root + '/')) return json(404, { message: 'Not Found' });
    const p = decodeURIComponent(u.pathname.slice(root.length)), q = u.searchParams;
    calls.push(`${method} ${p}`);
    let m;
    if (method === 'GET' && (m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) return branches.has(m[1]) ? json(200, { ref: 'refs/heads/' + m[1], object: { sha: branches.get(m[1]) } }) : json(404, { message: 'Not Found' });
    if (method === 'POST' && p === '/git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (branches.has(name)) return json(422, { message: 'Reference already exists' });
      branches.set(name, body.sha); return json(201, {});
    }
    if (method === 'PATCH' && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) { if (!body.force && !ancestors(body.sha).has(branches.get(m[1]))) return json(422, { message: 'Update is not a fast forward' }); branches.set(m[1], body.sha); return json(200, {}); }
    if (m = /^\/contents\/(.+)$/.exec(p)) {
      if (method === 'GET') { const text = at(q.get('ref') ?? base)?.files[m[1]]; return text === undefined ? json(404, { message: 'Not Found' }) : /raw/.test(new Headers(init.headers).get('accept')) ? new Response(text) : json(200, { path: m[1], sha: blobSha(text), ...(Buffer.byteLength(text) > 1024 * 1024 ? { encoding: 'none', content: '' } : { encoding: 'base64', content: Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n') }) }); }
      if (method === 'PUT') {
        const old = at(body.branch).files[m[1]], text = fromBytes(Buffer.from(body.content, 'base64'));
        if (old !== undefined && !body.sha) return json(422, { message: '"sha" wasn\'t supplied.' });
        if (body.sha && (old === undefined || blobSha(old) !== body.sha)) return json(409, { message: `${m[1]} does not match ${body.sha}` });
        const sha = commit(body.branch, { [m[1]]: text }, { message: body.message, author: body.author ?? { name: 'site-app[bot]', email: 'app@example.org' } });
        return json(old === undefined ? 201 : 200, { commit: { sha }, content: { sha: blobSha(text) } });
      }
      if (method === 'DELETE') {
        const old = at(body.branch).files[m[1]];
        if (old === undefined) return json(404, { message: 'Not Found' });
        if (blobSha(old) !== body.sha) return json(409, { message: `${m[1]} does not match ${body.sha}` });
        return json(200, { content: null, commit: { sha: commit(body.branch, { [m[1]]: undefined }, { message: body.message, author: body.author }) } });
      }
    }
    if (method === 'GET' && (m = /^\/git\/blobs\/(.+)$/.exec(p))) { for (const c of commits.values()) for (const f of Object.values(c.files)) if (blobSha(f) === m[1]) return new Response(f); return json(404, { message: 'Not Found' }); }
    if (method === 'GET' && (m = /^\/git\/commits\/(.+)$/.exec(p))) return commits.has(m[1]) ? json(200, { sha: m[1], tree: { sha: treeOf(commits.get(m[1]).files) } }) : json(404, { message: 'Not Found' });
    if (method === 'POST' && p === '/git/blobs') { const f = fromBytes(Buffer.from(body.content, 'base64')); blobs.set(blobSha(f), f); return json(201, { sha: blobSha(f) }); }
    if (method === 'POST' && p === '/git/trees') {
      const files = { ...trees.get(body.base_tree) };
      if (!trees.has(body.base_tree)) return json(422, { message: 'base_tree is not a valid tree oid' });
      for (const t of body.tree) { if (t.sha === null && files[t.path] === undefined) return json(422, { message: 'GitRPC::BadObjectState' }); if (t.sha === null) delete files[t.path]; else if (t.sha) { const f = blobs.get(t.sha) ?? [...commits.values()].flatMap(c => Object.values(c.files)).find(f => blobSha(f) === t.sha); if (f === undefined) return json(422, { message: 'tree.sha is not a valid blob' }); files[t.path] = f; } else files[t.path] = t.content; }
      return json(201, { sha: treeOf(files) });
    }
    if (method === 'POST' && p === '/git/commits') {
      if (!trees.has(body.tree)) return json(422, { message: 'Tree SHA does not exist' });
      const sha = newSha(); commits.set(sha, { sha, parents: body.parents, files: trees.get(body.tree), message: body.message, author: { ...(body.author ?? { name: 'site-app[bot]', email: 'app@example.org' }), date: iso() } });
      return json(201, { sha });
    }
    if (method === 'GET' && (m = /^\/git\/trees\/(.+)$/.exec(p))) return json(200, { truncated: false, tree: Object.entries(at(m[1]).files).filter(([, f]) => f !== undefined).map(([path, f]) => ({ path, type: 'blob', size: Buffer.byteLength(f), sha: blobSha(f) })) });
    if (method === 'GET' && (m = /^\/compare\/(.+)\.\.\.(.+)$/.exec(p))) {
      const to = at(m[2]), has = ancestors(at(m[1]).sha), met = meeting(at(m[1]).sha, to.sha), was = commits.get(met)?.files ?? {};
      return json(200, { ahead_by: [...ancestors(to.sha)].filter(s => !has.has(s)).length, merge_base_commit: { sha: met }, files: Object.keys({ ...was, ...to.files }).filter(f => was[f] !== to.files[f]).slice(0, 300).map(f => ({ filename: f, status: to.files[f] === undefined ? 'removed' : was[f] === undefined ? 'added' : 'modified', sha: blobSha(to.files[f] ?? was[f]) })) });
    }
    if (method === 'GET' && p === '/commits') {
      const out = changed(q.get('sha') ?? base, q.get('path')).map(c => ({ sha: c.sha, parents: c.parents.map(sha => ({ sha })), commit: { message: c.message, author: c.author } }));
      return json(200, out.slice(0, Number(q.get('per_page') ?? 30)));
    }
    if (method === 'GET' && p === '/pulls') {
      const head = q.get('head')?.replace(owner + ':', '');
      const per = Number(q.get('per_page') ?? 30), from = (Number(q.get('page') ?? 1) - 1) * per;
      return json(200, pulls.filter(x => (q.get('state') === 'all' || x.state === (q.get('state') ?? 'open')) && (!head || x.head === head) && (!q.get('base') || x.base === q.get('base'))).toReversed().slice(from, from + per).map(show));
    }
    if (method === 'GET' && (m = /^\/pulls\/(\d+)$/.exec(p))) { const pr = pulls[m[1] - 1]; return json(200, { ...show(pr), merged: !!pr.merged_at }); }
    if (method === 'POST' && p === '/pulls') {
      if (pulls.some(x => x.state === 'open' && x.head === body.head && !x.from)) return json(422, { message: 'A pull request already exists' });
      const pr = { number: pulls.length + 1, title: body.title, body: body.body ?? '', head: body.head, base: body.base, draft: !!body.draft, state: 'open', merged_at: null, labels: [], created_at: iso() };
      pulls.push(pr); return json(201, show(pr));
    }
    if (method === 'GET' && (m = /^\/pulls\/(\d+)\/commits$/.exec(p))) { const has = ancestors(branches.get(base)); return json(200, [...ancestors(show(pulls[m[1] - 1]).head.sha)].filter(s => !has.has(s)).reverse().map(s => ({ sha: s, parents: commits.get(s).parents.map(sha => ({ sha })) }))); }
    if (method === 'GET' && (m = /^\/pulls\/(\d+)\/files$/.exec(p))) { const pr = pulls[m[1] - 1], now = at(pr.base).files; return json(200, Object.entries(changes(pr).files).map(([filename, f]) => ({ filename, status: f === undefined ? 'removed' : now[filename] === undefined ? 'added' : 'modified' }))); }
    if (method === 'PUT' && (m = /^\/pulls\/(\d+)\/merge$/.exec(p))) {
      const pr = pulls[m[1] - 1];
      if (pr.state !== 'open' || pr.draft || changes(pr).clash) return json(405, { message: 'Pull Request is not mergeable' });
      if (body.sha !== branches.get(pr.head)) return json(409, { message: 'Head branch was modified. Review and try the merge again.' });
      return json(200, { merged: true, sha: merge(pr, body.commit_title) });
    }
    if (method === 'PATCH' && (m = /^\/pulls\/(\d+)$/.exec(p))) { close(pulls[m[1] - 1]); return json(200, {}); }
    if (method === 'DELETE' && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) return branches.delete(m[1]) ? json(204) : json(422, { message: 'Reference does not exist' });
    if (method === 'PUT' && (m = /^\/issues\/(\d+)\/labels$/.exec(p))) { pulls[m[1] - 1].labels = body.labels; return json(200, []); }
    if (method === 'POST' && (m = /^\/issues\/(\d+)\/labels$/.exec(p))) { pulls[m[1] - 1].labels.push(...body.labels); return json(200, []); }
    return json(501, { message: `The simulator doesn't do ${method} ${p}` });
  }

  function merge(pr, message = pr.title) {
    const head = branches.get(pr.head), sha = commit(pr.base, changes(pr).files, { message, author: commits.get(head).author }, head);
    Object.assign(pr, { state: 'closed', merged_at: iso(), headSha: head });
    return sha;
  }
  const close = pr => { Object.assign(pr, { state: 'closed', headSha: branches.get(pr.head) }); };

  return {
    app, fetch, calls, asked, pulls, branches, commits,
    file: (path, ref = base) => at(ref)?.files[path],
    /** What a person does on GitHub: merge or close, usually leaving the branch behind. */
    merge: number => merge(pulls[number - 1]), close: number => close(pulls[number - 1]),
    push: (change, author = { name: 'Someone', email: 's@example.org' }, branch = base) => commit(branch, change, { message: 'Change', author })
  };
}
