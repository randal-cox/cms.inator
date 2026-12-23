/* cms.inator: signing in with Google or GitHub, for real. Each is what sign-in.js calls a provider, and each asks for as
   little as it can: who this is, and one address to reach them at. The tokens they give are used once and never kept. */
import { Refused } from './people.js';

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const challengeOf = async verifier => base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
const web = (...a) => globalThis.fetch(...a);

/** Ask a provider something. What went wrong goes in the log, without anything about the person; they're told to try again. */
async function ask(f, label, url, { form, headers = {} } = {}) {
  let status = 'no answer', why = '';
  try {
    const res = await f(url, { method: form ? 'POST' : 'GET', headers: { Accept: 'application/json', 'User-Agent': 'cms-inator', ...headers }, ...(form && { body: new URLSearchParams(form) }) });
    status = res.status; const body = await res.json();
    if (res.ok && !body.error) return body;   // GitHub says 200 even when it means no
    why = String(body.error ?? '').slice(0, 60);
  } catch { /* said below */ }
  console.error(`cms.inator: ${label} sign-in failed at ${new URL(url).pathname}: ${status} ${why}`);
  throw new Refused(`${label} didn't confirm that sign-in. Please try again.`, 502);
}

export function google({ clientId, clientSecret, fetch: f = web, now = Date.now }) {
  return {
    id: 'google', label: 'Google', origin: 'https://accounts.google.com',
    // `nonce` comes back inside Google's answer, which ties that to this sign-in as well.
    authorizeUrl: ({ state, challenge, redirectUri }) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'openid email', redirect_uri: redirectUri, state, nonce: challenge, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' }),
    async identify({ code, verifier, redirectUri }) {
      const { id_token } = await ask(f, 'Google', 'https://oauth2.googleapis.com/token', { form: { client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' } });
      // It came straight from Google over HTTPS, so its signature needn't be checked. That it's for us, and for this sign-in, does.
      let c; try { c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(id_token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')), x => x.charCodeAt(0)))); } catch { c = {}; }
      if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) || c.aud !== clientId || !(c.exp * 1000 > now()) || c.nonce !== await challengeOf(verifier) || !c.sub) throw new Refused('Google\'s answer wasn\'t for this sign-in. Please try again.', 502);
      const verified = c.email_verified === true || c.email_verified === 'true';
      // Google can only vouch for the mailboxes it runs: Gmail's, and those of an organization on Google (`hd`).
      return { subject: c.sub, label: c.email ?? 'Google', email: verified ? c.email : null, emailProven: verified && (/@gmail\.com$/i.test(c.email ?? '') || !!c.hd) };
    }
  };
}

export function github({ clientId, clientSecret, fetch: f = web }) {
  return {
    id: 'github', label: 'GitHub', origin: 'https://github.com',
    authorizeUrl: ({ state, challenge, redirectUri }) => 'https://github.com/login/oauth/authorize?' + new URLSearchParams({ client_id: clientId, scope: 'user:email', redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256' }),
    async identify({ code, verifier, redirectUri }) {
      const { access_token } = await ask(f, 'GitHub', 'https://github.com/login/oauth/access_token', { form: { client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, redirect_uri: redirectUri } });
      const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${access_token}`, 'X-GitHub-Api-Version': '2022-11-28' };
      const [user, emails] = await Promise.all([ask(f, 'GitHub', 'https://api.github.com/user', { headers }), ask(f, 'GitHub', 'https://api.github.com/user/emails', { headers })]);
      if (!Number.isInteger(user.id) || !Array.isArray(emails)) throw new Refused('GitHub didn\'t say who you are. Please try again.', 502);
      // GitHub checked the address once, but it doesn't run the mailbox, so we prove it with a code the first time.
      return { subject: String(user.id), label: user.login, email: emails.find(e => e.primary && e.verified)?.email ?? null, emailProven: false };
    }
  };
}
