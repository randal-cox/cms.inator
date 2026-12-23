/* cms.inator's local simulator: enough of GitHub's REST API to hold a repository in memory, spoken to through `fetch`,
   so the real client code runs. Checks what GitHub checks: the App's signature, tokens that run out, and a file's sha
   before it's replaced. */
import { createHash, createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';

const blobSha = text => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
const newSha = () => randomBytes(20).toString('hex');
const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** @param {{ owner: string, repo: string, base?: string, files: Record<string, string>, now?: () => number, web?: string }} o */
export function simulateGitHub({ owner, repo, base = 'main', files, now = Date.now, web = 'https://github.example' }) {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const app = { appId: '1', installationId: '2', privateKey: keys.privateKey.export({ type: 'pkcs1', format: 'pem' }) };
  const commits = new Map(), branches = new Map(), pulls = [], tokens = new Map(), calls = [], asked = [];
  const iso = () => new Date(now()).toISOString();
  function commit(branch, change, { message, author }) {
    const parent = branches.get(branch), sha = newSha();
    commits.set(sha, { sha, parents: parent ? [parent] : [], files: { ...commits.get(parent)?.files, ...change }, message, author: { ...author, date: iso() } });
    branches.set(branch, sha);
    return sha;
  }
  commit(base, files, { message: 'The site', author: { name: 'Site', email: 'site@example.org' } });
  const at = ref => commits.get(branches.get(ref) ?? ref);
  const show = pr => ({ ...pr, html_url: `${web}/${owner}/${repo}/pull/${pr.number}`, head: { ref: pr.head, sha: pr.state === 'open' ? branches.get(pr.head) : pr.headSha }, base: { ref: pr.base }, labels: pr.labels.map(name => ({ name })) });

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
    if (method === 'PATCH' && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) { if (!body.force) return json(422, { message: 'Update is not a fast forward' }); branches.set(m[1], body.sha); return json(200, {}); }
    if (m = /^\/contents\/(.+)$/.exec(p)) {
      if (method === 'GET') { const text = at(q.get('ref') ?? base)?.files[m[1]]; return text === undefined ? json(404, { message: 'Not Found' }) : json(200, { path: m[1], sha: blobSha(text), encoding: 'base64', content: Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n') }); }
      if (method === 'PUT') {
        const old = at(body.branch).files[m[1]], text = Buffer.from(body.content, 'base64').toString('utf8');
        if (old !== undefined && !body.sha) return json(422, { message: '"sha" wasn\'t supplied.' });
        if (body.sha && (old === undefined || blobSha(old) !== body.sha)) return json(409, { message: `${m[1]} does not match ${body.sha}` });
        const sha = commit(body.branch, { [m[1]]: text }, { message: body.message, author: body.author ?? { name: 'site-app[bot]', email: 'app@example.org' } });
        return json(old === undefined ? 201 : 200, { commit: { sha }, content: { sha: blobSha(text) } });
      }
    }
    if (method === 'GET' && p === '/commits') {
      const out = [], path = q.get('path');
      for (let c = at(q.get('sha') ?? base); c; c = commits.get(c.parents[0])) if (c.files[path] !== commits.get(c.parents[0])?.files[path]) out.push({ sha: c.sha, commit: { message: c.message, author: c.author } });
      return json(200, out.slice(0, Number(q.get('per_page') ?? 30)));
    }
    if (method === 'GET' && p === '/pulls') {
      const head = q.get('head')?.replace(owner + ':', '');
      const per = Number(q.get('per_page') ?? 30), from = (Number(q.get('page') ?? 1) - 1) * per;
      return json(200, pulls.filter(x => (q.get('state') === 'all' || x.state === (q.get('state') ?? 'open')) && (!head || x.head === head) && (!q.get('base') || x.base === q.get('base'))).toReversed().slice(from, from + per).map(show));
    }
    if (method === 'POST' && p === '/pulls') {
      if (pulls.some(x => x.state === 'open' && x.head === body.head)) return json(422, { message: 'A pull request already exists' });
      const pr = { number: pulls.length + 1, title: body.title, body: body.body ?? '', head: body.head, base: body.base, draft: !!body.draft, state: 'open', merged_at: null, labels: [], created_at: iso() };
      pulls.push(pr); return json(201, show(pr));
    }
    if (method === 'POST' && (m = /^\/issues\/(\d+)\/labels$/.exec(p))) { pulls[m[1] - 1].labels.push(...body.labels); return json(200, []); }
    return json(501, { message: `The simulator doesn't do ${method} ${p}` });
  }

  return {
    app, fetch, calls, asked, pulls, branches, commits,
    file: (path, ref = base) => at(ref)?.files[path],
    /** What a person does on GitHub: merge or close, usually leaving the branch behind. */
    merge(number) {
      const pr = pulls[number - 1], from = at(pr.head), site = at(base).files;
      commit(base, Object.fromEntries(Object.entries(from.files).filter(([path, text]) => site[path] !== text)), { message: pr.title, author: from.author });
      Object.assign(pr, { state: 'closed', merged_at: iso(), headSha: from.sha });
    },
    close(number) { const pr = pulls[number - 1]; Object.assign(pr, { state: 'closed', headSha: branches.get(pr.head) }); },
    push: (change, author = { name: 'Someone', email: 's@example.org' }, branch = base) => commit(branch, change, { message: 'Change', author })
  };
}
