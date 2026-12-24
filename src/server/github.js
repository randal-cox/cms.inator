/* cms.inator: the site's repository on GitHub, written to by the site's GitHub App on a signed-in person's behalf.
   Works the way Sveltia CMS's editorial workflow does, so each sees the other's drafts: one branch per entry,
   `cms/<collection>/<slug>`; one draft pull request on it, labelled `sveltia-cms/draft`. People review and merge; this
   merges only when someone who may publish says so. Grew from draft.inator's workflow saver. The App's key stays here, on the server. */

import { Refused } from './people.js';

const enc = new TextEncoder(), dec = new TextDecoder(), exact = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const binary = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return s; };
export const toBase64 = content => { const b = typeof content === 'string' ? enc.encode(content) : content; return b.toBase64?.() ?? btoa(binary(b)); };   // the runtime's own is many times faster, where it has one
const fromBase64 = b64 => asText(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
/** Bytes as text, exactly: saved again, it's the same bytes. A file in another encoding is refused, since each letter it can't read would be lost at the next save. */
function asText(bytes) { try { return exact.decode(bytes); } catch { throw new UnreadableFile(); } }
const urlSafe = b64 => b64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/** The branch for an entry's draft, as Sveltia names it. */
export const workflowBranch = (collection, slug) => `cms/${collection}/${slug.replaceAll('%', '%25').replaceAll('/', '%2F')}`;

/** A file's id as Git gives it, so a list made from the last build can say which version it shows. */
export async function blobSha(text) {
  const bytes = enc.encode(text), head = enc.encode(`blob ${bytes.length}\0`), all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}

export class SaveConflict extends Error {
  constructor(message = 'Someone else saved this since you opened it, so your changes haven\'t replaced theirs.') { super(message); this.name = 'SaveConflict'; }
}
/** Publishing that can't go ahead, in words for the person. */
export class PublishRefused extends Error { constructor(message) { super(message); this.name = 'PublishRefused'; } }

/** A file that isn't UTF-8 text. */
export class UnreadableFile extends Refused { constructor() { super('This file isn\'t saved as UTF-8 text, so it can\'t be opened here without damaging it. Save it as UTF-8 on GitHub or on a computer first.', 409); this.name = 'UnreadableFile'; } }

// GitHub gives keys as PKCS#1; Web Crypto reads only PKCS#8, which is the same key with a fixed heading.
function pkcs8(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) return der;
  const sized = (tag, ...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); return Uint8Array.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]), ...parts.flatMap(p => [...p])]); };
  return sized(0x30, [2, 1, 0], [0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0], sized(4, der));
}

/** Gives a function that returns a current token for the App's installation, fetching a new one shortly before it runs out. */
export function createAppToken({ appId, privateKey, installationId, api = 'https://api.github.com', fetch: f = globalThis.fetch.bind(globalThis), now = Date.now, cache = {} }) {
  let asking = null;
  async function ask() {
    const key = await crypto.subtle.importKey('pkcs8', pkcs8(privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const at = Math.floor(now() / 1000), part = o => urlSafe(btoa(JSON.stringify(o)));
    const head = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: at - 60, exp: at + 540, iss: String(appId) })}`;
    const signature = urlSafe(btoa(binary(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head))))));
    const res = await f(`${api}/app/installations/${installationId}/access_tokens`, { method: 'POST', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${head}.${signature}`, 'User-Agent': 'cms-inator', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (!res.ok) throw new Error(`GitHub refused the site's App (${res.status}).`);
    const { token, expires_at } = await res.json();
    return { token, until: Date.parse(expires_at) - 5 * 60 * 1000 };
  }
  // `cache` holds { token, until }: a host that makes this anew for each request can pass the same one.
  return async () => {
    if (cache.token && now() < cache.until) return cache.token;
    asking ??= ask().finally(() => { asking = null; });
    Object.assign(cache, await asking);
    return cache.token;
  };
}

/**
 * @param {{ token: () => Promise<string>, owner: string, repo: string, base?: string, labelPrefix?: string, api?: string, fetch?: typeof fetch }} o
 */
export function createRepository({ token, owner, repo, base = 'main', labelPrefix = 'sveltia-cms/', api = 'https://api.github.com', fetch: f = globalThis.fetch.bind(globalThis), wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  const root = `${api}/repos/${owner}/${repo}`, each = s => s.split('/').map(encodeURIComponent).join('/');
  async function call(path, { method = 'GET', body, ok404 = false, raw = false, clash = /PUT|DELETE/.test(method) } = {}) {
    const res = await f(root + path, {
      method,
      headers: { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', Authorization: `Bearer ${await token()}`, 'User-Agent': 'cms-inator', 'X-GitHub-Api-Version': '2022-11-28', ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) })
    });
    if (ok404 && res.status === 404) return null;
    if (clash && (res.status === 409 || res.status === 422)) throw new SaveConflict();
    if (!res.ok) { let detail = ''; try { detail = (await res.json()).message || ''; } catch { /* no reason given */ } throw Object.assign(new Error(`GitHub said ${res.status}${detail ? ': ' + detail : ''} (${method} ${path})`), { status: res.status, detail }); }
    return res.status === 204 ? null : raw ? new Uint8Array(await res.arrayBuffer()) : res.json();
  }
  const file = (path, ref) => call(`/contents/${each(path)}?ref=${encodeURIComponent(ref)}`, { ok404: true });
  /** A file with its text: { sha, text }, or null. Over 1 MB GitHub sends no content with it, so that's asked for by the same sha. */
  const read = async (path, ref) => { const found = await file(path, ref); return found && { sha: found.sha, text: found.encoding === 'base64' ? fromBase64(found.content) : asText(await call(`/git/blobs/${found.sha}`, { raw: true })) }; };
  const pullNow = pr => call(`/pulls/${pr.number}`);
  const head = async branch => (await call(`/git/ref/heads/${each(branch)}`, { ok404: true }))?.object.sha ?? null;
  // Someone's copy of a public repository can have a branch by the same name. Its pull requests aren't drafts here.
  const here = pr => pr.head.repo?.full_name?.toLowerCase() === `${owner}/${repo}`.toLowerCase();
  const pulls = async (branch, state) => (await call(`/pulls?state=${state}&head=${encodeURIComponent(`${owner}:${branch}`)}&base=${encodeURIComponent(base)}&sort=created&direction=desc`)).filter(here);

  /**
   * Where an entry's draft stands. A branch can outlive its pull request (merged or closed, and not deleted). If
   * nothing was added since, or it has nothing the site doesn't, it's finished, and the next draft starts afresh from the site. If something was, that's
   * work nobody has seen, so it's still the draft.
   */
  async function draftOf(collection, slug) {
    const branch = workflowBranch(collection, slug), tip = await head(branch);
    if (!tip) return { branch, tip, state: 'none', pr: null };
    const open = (await pulls(branch, 'open'))[0];
    if (open) return { branch, tip, state: 'open', pr: open };
    const last = (await pulls(branch, 'closed'))[0];
    const behind = (await call(`/compare/${each(base)}...${each(branch)}`)).ahead_by === 0;
    return { branch, tip, behind, state: behind || last?.head.sha === tip ? 'finished' : 'unsent', pr: null };
  }
  /** What a file was called before this commit, if the commit is where it moved. The commit may have changed others too. */
  const movedTo = (message, path) => { const m = /^Moved-from: (.+)\nMoved-to: (.+)$/m.exec(message); return m?.[1] === path ? m[2] : null; };
  const movedFrom = (message, path) => { const m = /^Moved-from: (.+)\nMoved-to: (.+)$/m.exec(message); return m?.[2] === path ? m[1] : null; };
  const isDraft = d => d.state === 'open' || d.state === 'unsent';
  // Sveltia's three labels, in its words, are where a draft stands.
  const STAGES = { draft: 'draft', review: 'pending_review', ready: 'pending_publish' };
  const stageOf = pr => ['ready', 'review'].find(s => pr.labels?.some(l => l.name === labelPrefix + STAGES[s])) ?? 'draft';
  const shape = pr => pr && { number: pr.number, url: pr.html_url, stage: stageOf(pr) };
  async function openPull({ collection, slug }) {
    const d = await draftOf(collection, slug);
    if (d.state !== 'open') throw new SaveConflict('There\'s no draft waiting. Reload to see where this stands.');
    return d;
  }

  async function strayed(path, d, site) {
    const was = await read(path, (await call(`/compare/${each(base)}...${d.tip}`)).merge_base_commit.sha);
    return was && was.sha !== site.sha ? { base: was.text, text: site.text, sha: site.sha } : null;
  }
  /**
   * Save `text` to a draft as its next version, and the first that has taken in the site as it is now. `joins` is the site's version of the
   * file that the writer put together with theirs. Everything else is the site's, with the draft's new pictures, and `pictures`. One step, or
   * SaveConflict and nothing is changed. `first` is done once it's sure to be allowed.
   */
  async function join(d, { path, text, sha, joins, media, author, message, pictures, first }) {
    const [tip, from] = await Promise.all([head(d.branch), head(base)]), [mine, site, made] = await Promise.all([file(path, tip), file(path, from), call(`/compare/${from}...${tip}`)]);
    if (mine?.sha !== sha) throw new SaveConflict();
    if (site?.sha !== joins) throw new SaveConflict('This was changed on the site again, just now, so nothing was saved.');
    const other = made.files.find(c => (c.filename !== path || (c.previous_filename ?? path) !== path) && !(media && c.status === 'added' && c.filename.startsWith(media + '/')));
    if (other || made.files.length >= 300) throw new PublishRefused('This draft also changes other files, so it has to be brought together on GitHub.');   // which ones may not be for this person to know
    const { tree: was } = await call(`/git/commits/${from}`);
    const added = await Promise.all(pictures.map(async p => ({ path: p.path, mode: '100644', type: 'blob', sha: (await call('/git/blobs', { method: 'POST', body: { content: toBase64(p.bytes), encoding: 'base64' } })).sha })));
    const tree = await call('/git/trees', { method: 'POST', body: { base_tree: was.sha, tree: [{ path, mode: '100644', type: 'blob', content: text }, ...added.filter(p => !made.files.some(c => c.filename === p.path)), ...made.files.filter(c => c.filename !== path).map(c => ({ path: c.filename, mode: '100644', type: 'blob', sha: c.sha }))] } });
    const commit = await call('/git/commits', { method: 'POST', body: { message, tree: tree.sha, parents: [tip, from], author } });
    await first();
    await call(`/git/refs/heads/${each(d.branch)}`, { method: 'PATCH', body: { sha: commit.sha, force: false }, clash: true });   // refused if someone saved meanwhile
  }

  const newBranch = (branch, sha) => call('/git/refs', { method: 'POST', body: { ref: `refs/heads/${branch}`, sha }, clash: true });
  /**
   * Tidy a branch away, if it's still at `tip`. Someone may have saved to it a moment ago, having just been told their work was
   * saved; then it stays, and is the draft. Only GitHub's other interface can ask that and delete in one step. Nothing depends on it being gone.
   */
  let id = null;
  async function dropBranch(branch, tip) {
    try {
      id ??= (await graphql('query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { id } }', { owner, repo })).data.repository.id;
      await graphql('mutation($repo: ID!, $refs: [RefUpdate!]!) { updateRefs(input: { repositoryId: $repo, refUpdates: $refs }) { clientMutationId } }', { repo: id, refs: [{ name: `refs/heads/${branch}`, beforeOid: tip, afterOid: '0'.repeat(40) }] });
    } catch (e) { if (await head(branch).catch(() => null) === tip) console.error('cms.inator: a finished branch wasn\'t deleted:', branch, e?.message); }
  }
  /** Open a pull request. A private repository on GitHub's free plan has no draft ones; its label says where it stands either way. */
  const openPr = async o => { try { return await call('/pulls', { method: 'POST', body: { base, body: '', ...o } }); } catch (e) { if (o.draft && e.status === 422 && /draft/i.test(e.detail)) return call('/pulls', { method: 'POST', body: { base, body: '', ...o, draft: false } }); throw e; } };
  /** Start a draft's branch from the site as it is now. */
  async function startBranch(d) {
    let sha = await head(base);
    if (d.state === 'none') return newBranch(d.branch, sha);
    // Left over from a finished draft. It's moved forward, never forced or deleted: if someone else started a draft on it a
    // moment ago, GitHub refuses, and theirs is safe. One with changes that aren't on the site is first joined to the site as it is.
    if (!d.behind) sha = (await call('/git/commits', { method: 'POST', body: { message: `Start again from the site`, tree: (await call(`/git/commits/${sha}`)).tree.sha, parents: [sha, d.tip] } })).sha;
    await call(`/git/refs/heads/${each(d.branch)}`, { method: 'PATCH', body: { sha, force: false }, clash: true });
  }

  async function listing(ref) {
    const { tree, truncated } = await call(`/git/trees/${encodeURIComponent(ref)}?recursive=1`);
    if (truncated) throw new Error('The repository is too big to list.');
    return tree.filter(t => t.type === 'blob').map(({ path, size, sha }) => ({ path, size, sha }));
  }

  /**
   * Change several files on the site in one step: one commit, by its own pull request, merged at once. Each change is
   * { path, sha, text }: `sha` is the file as it was seen (null if it wasn't there), and `text` is null to remove it. If
   * any has changed since, SaveConflict. If it can't be finished, nothing is left behind.
   */
  async function change({ branch, changes, author, message, trailer = '' }) {
    const from = await head(base), now = new Map((await listing(from)).map(f => [f.path, f.sha]));
    if (changes.some(c => (now.get(c.path) ?? null) !== c.sha)) throw new SaveConflict();
    const { tree: was } = await call(`/git/commits/${from}`);
    const tree = await call('/git/trees', { method: 'POST', body: { base_tree: was.sha, tree: changes.map(({ path, text }) => ({ path, mode: '100644', type: 'blob', ...(text === null ? { sha: null } : { content: text }) })) } });
    const commit = await call('/git/commits', { method: 'POST', body: { message: trailer ? `${message}\n\n${trailer}` : message, tree: tree.sha, parents: [from], author } });
    let pr = null; branch += '-' + crypto.randomUUID().slice(0, 8);   // each try has its own, so what's left of one that was cut short is never in the way
    try {
      await newBranch(branch, commit.sha);
      pr = await openPr({ title: message, head: branch, draft: false });
      // GitHub joins changes line by line, so ask again that nobody has touched these files.
      if (await head(base) !== from) { const then = new Map((await listing(base)).map(f => [f.path, f.sha])); if (changes.some(c => (then.get(c.path) ?? null) !== c.sha)) throw new SaveConflict(); }
      await land(pr, branch, commit.sha);
    } catch (e) {
      if (pr) await call(`/pulls/${pr.number}`, { method: 'PATCH', body: { state: 'closed' } }).catch(() => {});
      await dropBranch(branch, commit.sha);
      throw e;
    }
  }

  /** GitHub's other interface, which can do a few things the first can't. */
  async function graphql(query, variables) {
    const res = await f(`${api}/graphql`, { method: 'POST', headers: { Authorization: `Bearer ${await token()}`, 'User-Agent': 'cms-inator', 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
    const answer = res.ok ? await res.json() : null;
    // It can answer in part, with nothing where something failed. That must never pass for a file that isn't there.
    if (answer?.errors?.length) throw new Error(`GitHub answered in part: ${answer.errors[0].message ?? answer.errors[0].type}`);
    return { status: res.status, data: answer?.data ?? null };
  }

  /** Merge a pull request as it was at `tip`, and tidy its branch away. */
  async function land(pr, branch, tip) {
    if (pr.draft) {
      // Only GitHub's other interface can say a pull request is no longer a draft.
      const { status, data } = await graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }', { id: pr.node_id });
      if (data?.markPullRequestReadyForReview?.pullRequest?.isDraft !== false) throw new Error(`GitHub wouldn't mark #${pr.number} ready (${status}).`);
    }
    // `sha` here makes GitHub refuse if anything was added to the branch a moment ago.
    for (let tries = 1; ; tries++) {
      try {
        const merged = await call(`/pulls/${pr.number}/merge`, { method: 'PUT', body: { sha: tip, merge_method: 'merge', commit_title: pr.title }, clash: false });
        if (!merged.merged) throw new Error('GitHub didn\'t merge it.');
        break;
      } catch (e) {
        // It may have been merged, and only the answer been lost.
        if ((e.status === undefined || e.status >= 500 || tries > 1) && (await pullNow(pr).catch(() => null))?.merged) break;
        // GitHub needs a moment to notice what we did just before: the last merge, or the last save.
        const soon = (e.status === 405 && /base branch was modified/i.test(e.detail)) || (e.status === 409 && await head(branch) === tip);
        if (soon && tries < 4) { await wait(tries * 400); continue; }
        if (e.status === 409) throw new SaveConflict();
        if (e.status === 405) throw new PublishRefused(/merge commits are not allowed/i.test(e.detail) ? 'The repository doesn\'t allow merge commits, and publishing needs them. Someone who manages it can turn on "Allow merge commits" in its settings on GitHub.' : soon ? 'GitHub is busy with another change to the site. Try again in a minute.' : /review|status check|protect|rule/i.test(e.detail) ? `GitHub won't put this on the site yet: ${e.detail}` : 'The site\'s version changed in a way that can\'t be combined with this draft. Open the history to compare them.');
        throw e;
      }
    }
    await dropBranch(branch, tip);
  }

  /**
   * Many files' texts, 50 to a call: for each { path }, the site's; for each { path, collection, slug }, that entry's
   * draft's; and for each { path, ref }, the one in that version. In the same order, with null for one that isn't
   * there. For lists: only load() gives what a save needs.
   */
  async function texts(wanted) {
    return inFifties(wanted, async group => {
      const refs = group.map(w => w.ref ?? (w.collection ? workflowBranch(w.collection, w.slug) : base)), names = group.map((_, i) => i);
      const { status, data } = await graphql(`query($owner: String!, $repo: String!, ${names.map(i => `$e${i}: String!`).join(', ')}) { repository(owner: $owner, name: $repo) { ${names.map(i => `f${i}: object(expression: $e${i}) { ... on Blob { text isBinary isTruncated } }`).join(' ')} } }`,
        { owner, repo, ...Object.fromEntries(group.map((w, i) => [`e${i}`, `${refs[i]}:${w.path}`])) });
      if (!data?.repository) throw new Error(`GitHub didn't give the files asked for (${status}).`);
      return Promise.all(group.map(async (w, i) => {
        const found = data.repository[`f${i}`]; if (!found) return null;
        if (typeof found.text === 'string' && !found.isBinary && !found.isTruncated) return found.text;
        const bytes = await call(`/contents/${each(w.path)}?ref=${encodeURIComponent(refs[i])}`, { ok404: true, raw: true }); return bytes && dec.decode(bytes);   // for lists, which can show a file that open() won't. Too long for that interface
      }));
    });
  }
  async function inFifties(list, ask) {
    const PER = 50, groups = []; for (let i = 0; i < list.length; i += PER) groups.push(list.slice(i, i + PER));
    return (await Promise.all(groups.map(ask))).flat();
  }

  return {
    texts,

    /** The paths of files that were in a folder (not in folders inside it) at any of its last 50 changes, and aren't now. */
    async removed(folder) {
      const { status, data } = await graphql('query($owner: String!, $repo: String!, $base: String!, $folder: String!) { repository(owner: $owner, name: $repo) { object(expression: $base) { ... on Commit { history(first: 50, path: $folder) { nodes { parents(first: 1) { nodes { file(path: $folder) { object { ... on Tree { entries { name type } } } } } } } } } } } }', { owner, repo, base, folder });
      if (!data?.repository?.object) throw new Error(`GitHub didn't give the history asked for (${status}).`);
      const here = new Set((await listing(base)).map(f => f.path)), before = data.repository.object.history.nodes.flatMap(c => c.parents.nodes).flatMap(c => c.file?.object?.entries ?? []);
      return [...new Set(before.filter(e => e.type === 'blob').map(e => `${folder}/${e.name}`))].filter(p => !here.has(p));
    },

    /**
     * For files that aren't on the site now, how each one went: { by, at, movedTo, text }, `text` being its last, and
     * `movedTo` its new path if we gave it one. Null for one that never was on the site.
     */
    async gone(paths) {
      const last = await inFifties(paths, async group => {
        const names = group.map((_, i) => i);
        const { status, data } = await graphql(`query($owner: String!, $repo: String!, $base: String!, ${names.map(i => `$p${i}: String!`).join(', ')}) { repository(owner: $owner, name: $repo) { object(expression: $base) { ... on Commit { ${names.map(i => `h${i}: history(first: 1, path: $p${i}) { nodes { message committedDate author { name } parents(first: 1) { nodes { oid } } } }`).join(' ')} } } } }`,
          { owner, repo, base, ...Object.fromEntries(group.map((p, i) => [`p${i}`, p])) });
        if (!data?.repository?.object) throw new Error(`GitHub didn't give the history asked for (${status}).`);
        return names.map(i => data.repository.object[`h${i}`].nodes[0] ?? null);
      });
      const were = last.map((c, i) => ({ path: paths[i], ref: c?.parents.nodes[0]?.oid })), found = await texts(were.filter(w => w.ref));
      return last.map((c, i) => (were[i].ref ? { by: c.author?.name ?? 'Unknown', at: c.committedDate, movedTo: movedTo(c.message, paths[i]), text: found.shift() } : null));
    },

    /**
     * The entry as last saved: its open draft, or else the site's. `published` is the site's own text, or null. Asked for, `apart` is what
     * the draft hasn't taken in, if the site's was changed outside it since: { base, text, sha }, `base` being what both began from. Or null.
     */
    async load({ collection, slug, path }, { apart = false } = {}) {
      const d = await draftOf(collection, slug), [site, draft] = await Promise.all([read(path, base), isDraft(d) ? read(path, d.branch) : null]);
      const found = isDraft(d) ? draft : site;
      return { text: found?.text ?? null, sha: found?.sha ?? null, draft: isDraft(d), pr: shape(d.pr), published: site?.text ?? null, ...(apart && { apart: isDraft(d) && draft && site && draft.sha !== site.sha ? await strayed(path, d, site) : null }) };
    },

    /**
     * The entry's saved versions, newest first: its draft's, then the site's (up to 100 of each). Each is a commit that
     * changed its file. Only the author's name is given; Git's email and message stay behind.
     */
    async history({ collection, slug, path }) {
      const d = await draftOf(collection, slug), of = (ref, at) => call(`/commits?sha=${encodeURIComponent(ref)}&path=${encodeURIComponent(at)}&per_page=100`);
      // GitHub's list stops where a file got its name. Our own note on that commit says what it was called before.
      const site = []; let at = path, from = base;
      for (let moves = 0; at && moves < 10; moves++) {
        const list = await of(from, at), i = list.findIndex(c => movedFrom(c.commit.message, at)), was = i < 0 ? null : movedFrom(list[i].commit.message, at);
        site.push(...(i < 0 ? list : list.slice(0, i + 1)).map(c => ({ ...c, path: at })));
        from = list[i]?.parents[0]?.sha; at = was && was.replace(/[^/]*$/, '') === path.replace(/[^/]*$/, '') ? was : null;
      }
      // Where the draft took in the site's version, and kept none of its own words, Git follows only the site's side. So each such commit's own side is asked for too.
      const joined = d.state === 'open' ? (await call(`/pulls/${d.pr.number}/commits?per_page=100`)).filter(c => c.parents.length > 1).map(c => c.parents[0].sha) : [], seen = new Set();
      const draft = isDraft(d) ? (await Promise.all([d.branch, ...joined].map(ref => of(ref, path)))).flat().filter(c => !seen.has(c.sha) && seen.add(c.sha)).map(c => ({ ...c, path })) : [], published = new Set(site.map(c => c.sha));
      const version = where => c => ({ id: c.sha, path: c.path, where, by: c.commit.author?.name ?? 'Unknown', at: c.commit.author?.date ?? null, moved: !!movedFrom(c.commit.message, c.path), restored: /^Restored-from: ([0-9a-f]{40})$/m.exec(c.commit.message)?.[1] ?? null });
      return [...draft.filter(c => !published.has(c.sha)).map(version('draft')), ...site.map(version('site'))];
    },

    /** Say where a draft stands: 'draft', 'review', or 'ready'. */
    async setStage(at, stage) {
      const { pr } = await openPull(at), others = pr.labels.map(l => l.name).filter(n => !n.startsWith(labelPrefix));
      await call(`/issues/${pr.number}/labels`, { method: 'PUT', body: { labels: [...others, labelPrefix + STAGES[stage]] } });
    },

    /**
     * Put a draft on the site by merging it. `sha` is the entry's, as the person saw it; if it has changed since,
     * SaveConflict. A draft that changes any other file is refused: nobody was shown that. New pictures in the
     * `media` folder are the exception; one already there can't be changed this way.
     */
    async publish({ collection, slug, path, sha, media = null }) {
      const { branch, tip, pr } = await openPull({ collection, slug });
      if (((await file(path, tip))?.sha ?? null) !== sha) throw new SaveConflict();
      const changed = await call(`/pulls/${pr.number}/files?per_page=100`);
      const others = changed.filter(c => (c.filename !== path || (c.previous_filename ?? path) !== path) && !(media && c.status === 'added' && c.filename.startsWith(media + '/')));
      if (changed.length === 100) throw new PublishRefused('This draft changes too many files to publish here. Publish it on GitHub.');
      if (others.length) throw new PublishRefused('This draft also changes other files, so it has to be published on GitHub.');
      // GitHub joins two sets of changes line by line. The result could be a text nobody has read, or words for some readers whose marks
      // are gone, so it's only for a file the site still has as it was when this draft began.
      const began = (await call(`/compare/${each(base)}...${tip}`)).merge_base_commit.sha, [was, now] = await Promise.all([file(path, began), file(path, base)]);
      if ((was?.sha ?? null) !== (now?.sha ?? null) && now?.sha !== sha) throw new PublishRefused('This was changed on the site, outside this draft, after the draft was started, so publishing could put out something nobody has read. Open it, and bring the two together first. If that isn\'t offered, copy your changes, discard the draft, and make them again on what\'s there now.');
      await land(pr, branch, tip);
    },

    /** The files in a folder of the site, at any depth: [{ path, size }]. */
    files: async folder => (await listing(base)).filter(f => f.path.startsWith(folder + '/')).map(({ path, size }) => ({ path, size })),

    /** Every file on the site as it is this moment: [{ path, size, sha }]. */
    listing: () => listing(base),

    /** One file's bytes as they were in one version, or null. Ask only for an id that history() gave. */
    bytesIn: (path, id) => call(`/contents/${each(path)}?ref=${encodeURIComponent(id)}`, { ok404: true, raw: true }),

    /** One file's bytes, from an entry's draft if it has it there, or else from the site. Null if it's in neither. */
    async bytes(path, at = null) {
      const from = ref => call(`/contents/${each(path)}?ref=${encodeURIComponent(ref)}`, { ok404: true, raw: true }), d = at && await draftOf(at.collection, at.slug);
      return (d && isDraft(d) && await from(d.branch)) || from(base);
    },

    /**
     * Give an entry another name, on the site, in one step, with `others`, [{ path, sha, text }], that name it. Only for
     * an entry with no draft.
     */
    async move({ collection, slug, path, to, text, sha, others = [], author, message }) {
      const d = await draftOf(collection, slug);
      if (isDraft(d)) throw new SaveConflict();
      await change({ branch: `cms-inator/move-${slug}-${sha.slice(0, 12)}`, changes: [{ path, sha, text: null }, { path: to, sha: null, text }, ...others], author, message, trailer: `Moved-from: ${path}\nMoved-to: ${to}` });
    },

    /** Change several entries on the site in one step: `files`, [{ path, sha, text }]. The ones in `free` can't have a draft. */
    async together({ files, name, author, message, free = [] }) {
      for (const at of free) if (isDraft(await draftOf(at.collection, at.slug))) throw new SaveConflict();
      await change({ branch: `cms-inator/${name}`, changes: files, author, message });
    },

    /** Take files off the site: [{ path, sha }], as they were seen. The site's history keeps them. */
    remove: ({ files, name, author, message }) => change({ branch: `cms-inator/${name}`, changes: files.map(f => ({ ...f, text: null })), author, message }),

    /** Set a draft aside. Its pull request is closed, and keeps every version on GitHub. `sha` is the entry's, as the person saw it, or SaveConflict. */
    async discard(at) {
      const d = await draftOf(at.collection, at.slug);
      if (at.sha !== undefined && ((d.tip && await file(at.path, d.tip))?.sha ?? null) !== at.sha) throw new SaveConflict();
      // One that was cut short has no pull request to keep it, so it gets one.
      const pr = d.state === 'unsent' ? await openPr({ title: `Edit ${at.collection} "${at.slug}"`, head: d.branch, draft: true }) : (await openPull(at)).pr;
      await call(`/pulls/${pr.number}`, { method: 'PATCH', body: { state: 'closed' } });
      await dropBranch(d.branch, d.tip);
    },

    /** The entry's text in one version, or null if it wasn't there. Ask only for an id that history() gave. */
    async version({ path }, id) {
      if (!/^[0-9a-f]{40}$/.test(id)) throw new TypeError('Not a version id.');
      return (await read(path, id))?.text ?? null;
    },

    /** The entries with an open draft: [{ collection, slug, pr }]. */
    async drafts() {
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const list = await call(`/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100&page=${page}`);
        for (const pr of list.filter(here)) { const m = /^cms\/([^/]+)\/(.+)$/.exec(pr.head.ref); if (m) out.push({ collection: m[1], slug: m[2].replaceAll('%2F', '/').replaceAll('%25', '%'), pr: shape(pr) }); }
        if (list.length < 100) break;
      }
      return out;
    },

    /**
     * Save `text` to the entry's draft, starting one if needed. `sha` is what load() or the last save gave (null for a
     * new entry); if the entry has changed since, SaveConflict, and nothing is written. `author` is { name, email }.
     * `joins`: see join().
     * `pictures`, [{ path, bytes }], go first, so there's never a text without its pictures. One already there is left be.
     */
    async save({ collection, slug, path, text, sha, author, message = `Edit ${collection} "${slug}"`, trailer = '', body = '', pictures = [], joins = null, media = null }) {
      if (sha === undefined) throw new TypeError('save() needs the sha that load() gave (null for a new entry).');
      const d = await draftOf(collection, slug), relabel = (pr, stage) => call(`/issues/${pr.number}/labels`, { method: 'PUT', body: { labels: [...pr.labels.map(l => l.name).filter(n => !n.startsWith(labelPrefix)), labelPrefix + STAGES[stage]] } });
      const there = (await file(path, isDraft(d) ? d.branch : base))?.sha ?? null, wanted = await blobSha(text);
      // What's there is what's being saved: an earlier try worked, and was cut short after. Go on from where it stopped.
      const already = there === wanted && there !== sha;
      if (already && !isDraft(d)) return { sha: there, pr: null, created: false };
      if (!already && there !== sha) throw new SaveConflict();
      if (joins && !already && !isDraft(d)) throw new SaveConflict();
      // One already there may be someone else's, saved without the site's version. Then it's still to be taken in.
      const bring = joins && (!already || await read(path, base).then(site => site && strayed(path, d, site)));
      // An approval is for the text that was read, so it goes before the text changes. If that fails, nothing is saved.
      const first = async () => { if ((!already || bring) && d.pr && stageOf(d.pr) === 'ready') await relabel(d.pr, 'review'); };
      if (!bring) await first();
      if (!isDraft(d)) await startBranch(d);
      if (!bring) for (const p of pictures) if (!await file(p.path, d.branch)) await call(`/contents/${each(p.path)}`, { method: 'PUT', body: { message: `Add a picture for ${collection} "${slug}"`, content: toBase64(p.bytes), branch: d.branch, author } });
      const full = trailer ? `${message}\n\n${trailer}` : message;
      if (bring) await join(d, { path, text, sha: there, joins, media, author, message: full, pictures, first });
      else if (!already) await call(`/contents/${each(path)}`, { method: 'PUT', body: { message: full, content: toBase64(text), branch: d.branch, author, ...(sha && { sha }) } });
      // Meanwhile someone may have approved it as it was, or published or discarded it. Then this is a new draft.
      let pr = d.pr && await pullNow(d.pr); if (pr && pr.state !== 'open') pr = null;
      if (pr && !already && stageOf(pr) === 'ready') { await relabel(pr, 'review'); pr.labels = [{ name: labelPrefix + STAGES.review }]; }
      const created = !pr;
      if (!pr) {
        try { pr = await openPr({ title: message, head: d.branch, draft: true, body }); }
        catch (e) { pr = e.status === 422 ? (await pulls(d.branch, 'open'))[0] : null; if (!pr) throw e; }   // someone saving at the same moment made it
      }
      if (!pr.labels?.some(l => l.name.startsWith(labelPrefix))) { try { await call(`/issues/${pr.number}/labels`, { method: 'POST', body: { labels: [labelPrefix + 'draft'] } }); } catch (e) { console.error('cms.inator: a draft was saved without its label, which counts as a draft:', e?.message); } }
      return { sha: wanted, pr: shape(pr), created };
    }
  };
}
