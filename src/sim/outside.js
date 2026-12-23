/* cms.inator's local simulator: a mailbox instead of email, and a "Google" and "GitHub" where you type an address
   instead of signing in. They check what the real ones check (the return address, one use per answer, and the PKCE
   verifier), so a mistake in our half shows here. Anyone can be anyone in here: never part of a deployed site. */
import { html, page } from '../server/pages.js';

export function simulateMail() {
  const sent = [];
  return { sent, async send({ to, code }) { sent.push({ to, code }); }, last: to => sent.findLast(m => m.to === to)?.code };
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
export function simulatorPages({ mail, providers }) {
  const respond = (body, status = 200) => new Response(String(body), { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  return async request => {
    const url = new URL(request.url);
    if (url.pathname === '/sim/mail') return respond(page('Simulated mailbox', html`<p>Codes the site has "sent", newest first. <a href="/account/code">Back to entering the code</a></p>
${mail.sent.length ? html`<ul class="plain">${mail.sent.toReversed().map(m => html`<li><strong>${m.code.slice(0, 4)} ${m.code.slice(4)}</strong> to ${m.to}</li>`)}</ul>` : html`<p>Nothing yet.</p>`}`));
    const p = providers.find(x => url.pathname === `/sim/${x.id}`);
    if (!p) return respond(page('Not in the simulator', ''), 404);
    if (request.method === 'POST') { const f = await request.formData(); return new Response(null, { status: 303, headers: { location: p.answer(request.url, String(f.get('email')).trim().toLowerCase()) } }); }
    return respond(page(`Simulated ${p.label}`, html`<p>The real ${p.label} would ask you to sign in. Here, type who to be.</p>
<form method="post"><label for="email">Email address</label><input id="email" name="email" type="email" required> <button class="main">Continue</button></form>`));
  };
}
