/* cms.inator's local simulator: a mailbox instead of email, and a "Google" and "GitHub" where you type an address
   instead of signing in. They check what the real ones check (the return address, one use per answer, and the PKCE
   verifier), so a mistake in our half shows here. Anyone can be anyone in here: never part of a deployed site. */
import { html, page } from '../server/pages.js';

export function simulateMail() {
  const sent = [], notices = [];
  return { sent, notices, async notice(m) { notices.push(m); }, async send({ to, code }) { sent.push({ to, code }); }, last: to => sent.findLast(m => m.to === to)?.code };
}

/** @param {{ id: string, label: string, origin: string, proves?: (email: string) => boolean }} o `proves`: the addresses this provider vouches for. */
export function simulateProvider({ id, label, origin, proves = () => false }) {
  const answers = new Map();
  const subjectOf = email => `${id}-${[...email].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)}`;
  const challengeOf = async verifier => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
  const redirectAllowed = uri => uri === `${origin}/account/back/${id}`;
  return {
    id, label, origin,
    authorizeUrl: ({ state, challenge, redirectUri }) => `${origin}/sim/${id}?${new URLSearchParams({ state, challenge, redirect_uri: redirectUri })}`,
    async identify({ code, verifier, redirectUri }) {
      const a = answers.get(code); answers.delete(code);
      if (!a || a.redirectUri !== redirectUri || a.challenge !== await challengeOf(verifier)) throw new Error(`${label} (simulated) refused the answer.`);
      return { subject: a.subject, label: a.email, email: a.email, emailProven: proves(a.email) };
    },
    /** What the person does on the provider's own page. `subject` lets a test change an account's address. */
    answer(url, email, subject = subjectOf(email)) {
      const p = new URL(url).searchParams, redirectUri = p.get('redirect_uri');
      if (!redirectAllowed(redirectUri)) throw new Error('That return address isn\'t registered.');
      const code = crypto.randomUUID();
      answers.set(code, { email, subject, redirectUri, challenge: p.get('challenge') });
      return `${redirectUri}?${new URLSearchParams({ state: p.get('state'), code })}`;
    }
  };
}

/** The simulator's own pages: the mailbox, and each provider's sign-in page. Everything under /sim/. */
export function simulatorPages({ mail, providers, hub = null }) {
  const respond = (body, status = 200) => new Response(String(body), { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  return async request => {
    const url = new URL(request.url);
    // As on the site itself: another site's form can't press the buttons in here.
    if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return respond(page('Not allowed', html`<p>That request didn't come from this site.</p>`), 403);
    if (url.pathname === '/sim/mail') return respond(page('Simulated mailbox', html`<p>Codes the site has "sent", newest first. <a href="/account/code">Back to entering the code</a></p>
${mail.sent.length ? html`<ul class="plain">${mail.sent.toReversed().map(m => html`<li><strong>${m.code.slice(0, 4)} ${m.code.slice(4)}</strong> to ${m.to}</li>`)}</ul>` : html`<p>Nothing yet.</p>`}
<h2>Other emails</h2>${mail.notices.length ? mail.notices.toReversed().map(m => html`<details><summary>${m.subject} <span class="note">to ${m.to}</span></summary><p>${m.text.split(/(https?:\/\/\S+)/).map((s, i) => (i % 2 ? html`<a href="${s}">${s}</a>` : s.split('\n').map((l, n) => html`${n > 0 && html`<br>`}${l}`)))}</p></details>`) : html`<p>Nothing yet.</p>`}`));
    if (hub && (url.pathname === '/sim/github' || url.pathname.startsWith('/sim/github/'))) {
      if (request.method === 'POST') { const f = await request.formData(); hub[f.get('do') === 'merge' ? 'merge' : 'close'](Number(f.get('number'))); return new Response(null, { status: 303, headers: { location: '/sim/github' } }); }
      return respond(page('Simulated GitHub', html`<p>Drafts the site has saved, newest first. Merging one here publishes it to the simulated repository.</p>
${hub.pulls.length ? hub.pulls.toReversed().map(pr => { const c = hub.commits.get(pr.headSha ?? hub.branches.get(pr.head)), site = hub.commits.get(hub.branches.get(pr.base)).files; return html`<h2>#${pr.number} ${pr.title}</h2>
<p>${pr.merged_at ? 'Merged' : pr.state === 'open' ? 'Draft, open' : 'Closed'}. Branch <code>${pr.head}</code>. Last saved by ${c.author.name}.</p>
${pr.state === 'open' && Object.entries(c.files).filter(([k, v]) => site[k] !== v).map(([k, v]) => html`<details><summary>${k}</summary><pre>${typeof v === 'string' ? v : `A picture or other file, ${Math.ceil(v.length / 1024)} KB`}</pre></details>`)}
${pr.state === 'open' && html`<div class="row">${['merge', 'close'].map(d => html`<form method="post">${html`<input type="hidden" name="number" value="${pr.number}"><input type="hidden" name="do" value="${d}">`}<button aria-label="${d} number ${pr.number}">${d === 'merge' ? 'Merge' : 'Close without merging'}</button></form>`)}</div>`}`; }) : html`<p>Nothing yet.</p>`}`));
    }
    const p = providers.find(x => url.pathname === `/sim/${x.id}`);
    if (!p) return respond(page('Not in the simulator', ''), 404);
    if (request.method === 'POST') { const f = await request.formData(); return new Response(null, { status: 303, headers: { location: p.answer(request.url, String(f.get('email')).trim().toLowerCase()) } }); }
    return respond(page(`Simulated ${p.label}`, html`<p>The real ${p.label} would ask you to sign in. Here, type who to be.</p>
<form method="post"><label for="email">Email address</label><input id="email" name="email" type="email" required> <button class="main">Continue</button></form>`));
  };
}
