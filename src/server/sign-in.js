/* cms.inator: signing in. Every way leads to the same person.

   - By email: we send a code; typing it proves the address.
   - By a provider (Google, GitHub): the provider says who it is. The first time, that isn't enough to decide which person
     here it is, so the address is proven with one emailed code, unless the provider vouches for the address itself
     (`emailProven`, as Google can for the mailboxes it runs). After that, the provider alone is enough.

   So everyone has a proven email on file, and nobody is ever matched to an account because two addresses look alike.

   A mailer is { send({ to, code }) }. A provider is:
     { id, label, origin, authorizeUrl({ state, challenge, redirectUri }), identify({ code, verifier, redirectUri }) }
   where identify gives { subject, label, email, emailProven }: subject is the provider's permanent id for the account. */
import { randomCode, randomToken, sha256 } from './crypto.js';
import { Refused, normalEmail } from './people.js';

export const FLOW_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
export const MAX_CODES = 15;                    // to one address, whoever asks…
export const CODES_WINDOW_MS = 15 * 60 * 1000;  // …in this long
export const VISITOR_CODES = 3;                 // to one address, for one visitor…
export const VISITOR_MS = 10 * 60 * 1000;       // …in this long. After it, who asked is cleared.

/**
 * Clear what's no longer needed: who asked for a code, and then the sign-in itself. Every new sign-in does this, and so does Cloudflare's
 * clock every 5 minutes, so on a quiet site too nothing about a visitor is kept for more than 15.
 */
export const tidy = (db, now) => db.batch([
  db.prepare('DELETE FROM flows WHERE created_at <= ?').bind(now - CODES_WINDOW_MS),
  db.prepare('UPDATE flows SET visitor = NULL WHERE visitor IS NOT NULL AND created_at <= ?').bind(now - VISITOR_MS)]);

const EXPIRED = 'That sign-in has expired or was already used. Please start again.';

export function createSignIn({ db, people, mailer, providers, redirectUri, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const provider = id => { const p = providers.find(x => x.id === id); if (!p) throw new Refused('That way of signing in isn\'t available.', 404); return p; };
  // PKCE: ties the provider's answer to the browser that asked. Made from the flow's secret, so there's no more to keep.
  const verifierFor = flow => sha256(flow + ':verifier');

  /** Send a code. `visitor(email)`: who's asking, scrambled, or null where that can't be told; those count as one. Says the same thing whether or not the address is known here. Returns the flow's secret, for a cookie. */
  async function startEmail({ email: typed, returnTo, linkPerson = null, link = null, visitor = null }) {
    const email = normalEmail(typed);
    if (!email) throw new Refused('That doesn\'t look like an email address.');
    await tidy(db, now());
    const flow = randomToken(), code = randomCode(), id = await sha256(flow), who = await visitor?.(email) ?? null;
    // Count and add in one statement, so a burst of requests can't slip past the limit.
    const r = await q(`INSERT INTO flows (id_hash, kind, email, code_hash, provider, subject, label, link_person, return_to, created_at, expires_at, visitor)
      SELECT ?1, 'email', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?13
      WHERE (SELECT count(*) FROM flows WHERE email = ?2 AND created_at > ?11) < ?12
        AND (SELECT count(*) FROM flows WHERE email = ?2 AND visitor IS ?13 AND created_at > ?14) < ?15`,
      id, email, await sha256(flow + ':' + code), link?.provider ?? null, link?.subject ?? null, link?.label ?? null, linkPerson,
      returnTo, now(), now() + FLOW_MS, now() - CODES_WINDOW_MS, MAX_CODES, who, now() - VISITOR_MS, VISITOR_CODES).run();
    if (!r.meta.changes) throw new Refused('Several codes were just sent to that address. Wait 15 minutes, then try again.', 429);
    // A code that was never sent mustn't count towards the limit.
    try { await mailer.send({ to: email, code }); }
    catch (error) { await q('DELETE FROM flows WHERE id_hash = ?', id).run().catch(() => {}); throw error; }
    return flow;
  }

  /** The address a code was just sent to, for the browser that asked and no other, so a slip in typing it can be seen. */
  const sentTo = async flow => (flow ? (await q('SELECT email FROM flows WHERE id_hash = ? AND kind = \'email\' AND code_hash IS NOT NULL AND expires_at > ?', await sha256(flow), now()).first())?.email ?? null : null);

  // Adding a way to sign in is finished only by whoever began it, still signed in: never a way back into an account.
  const stillSignedIn = (row, current) => { if (row.link_person && row.link_person !== current) throw new Refused('Sign in again before adding another way to sign in.', 403); };

  /** Check a typed code. `current` is who this browser is signed in as. Gives the person, where they were going, and `via`, the way they came, for startSession. */
  async function finishEmail({ flow, code, current = null }) {
    if (!flow) throw new Refused(EXPIRED);
    const id = await sha256(flow), typed = String(code ?? '').replace(/[\s-]/g, '');
    // The attempt is counted before the code is compared, so guesses sent all at once are still counted.
    const row = (await q(`UPDATE flows SET attempts = attempts + 1 WHERE id_hash = ? AND kind = 'email' AND code_hash IS NOT NULL
      AND attempts < ? AND expires_at > ? RETURNING *`, id, MAX_ATTEMPTS, now()).all()).results[0];
    if (!row) throw new Refused(EXPIRED);
    if (row.code_hash !== await sha256(flow + ':' + typed)) {
      const left = MAX_ATTEMPTS - row.attempts;
      throw new Refused(left ? `That isn't the code we sent. You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That isn\'t the code we sent, and there are no tries left. Please start again.');
    }
    // Use it up. The row itself stays until the window passes, because it counts towards the limit on codes.
    const used = await q('UPDATE flows SET code_hash = NULL WHERE id_hash = ? AND code_hash IS NOT NULL', id).run();
    if (!used.meta.changes) throw new Refused(EXPIRED);
    let person;
    stillSignedIn(row, current);
    if (row.link_person) { person = row.link_person; await people.link(person, { provider: 'email', subject: row.email, label: row.email }); }
    else person = await people.personWithEmail(row.email);
    if (row.provider) await people.link(person, { provider: row.provider, subject: row.subject, label: row.label });
    return { person, returnTo: row.return_to, via: { provider: 'email', subject: row.email } };
  }

  /** Begin with a provider. Gives the address to send the browser to, and the flow's secret, for a cookie. */
  async function startProvider({ id, returnTo, linkPerson = null }) {
    const p = provider(id), flow = randomToken(), state = await sha256(flow);
    await tidy(db, now());
    await q('INSERT INTO flows (id_hash, kind, provider, link_person, return_to, created_at, expires_at) VALUES (?, \'provider\', ?, ?, ?, ?, ?)', state, p.id, linkPerson, returnTo, now(), now() + FLOW_MS).run();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(await verifierFor(flow)));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    return { flow, url: p.authorizeUrl({ state, challenge, redirectUri: redirectUri(p.id) }) };
  }

  /** The browser is back from a provider. Gives { person, returnTo, via }, or { flow } when a code was sent to finish. */
  async function finishProvider({ id, flow, state, code, current = null, visitor = null }) {
    const p = provider(id);
    if (!flow || !state || !code || state !== await sha256(flow)) throw new Refused(EXPIRED);
    const row = (await q('DELETE FROM flows WHERE id_hash = ? AND kind = \'provider\' AND provider = ? AND expires_at > ? RETURNING *', state, p.id, now()).all()).results[0];
    if (!row) throw new Refused(EXPIRED);
    const who = await p.identify({ code, verifier: await verifierFor(flow), redirectUri: redirectUri(p.id) });
    if (!who?.subject) throw new Refused(`${p.label} didn't say who you are. Please try again.`);
    stillSignedIn(row, current);
    const method = { provider: p.id, subject: String(who.subject), label: who.label || p.label };
    if (row.link_person) { await people.link(row.link_person, method); return { person: row.link_person, returnTo: row.return_to, via: method }; }
    const known = await people.personFor(p.id, method.subject);
    if (known) return { person: known, returnTo: row.return_to, via: method };
    const email = normalEmail(who.email);
    if (!email) throw new Refused(`${p.label} didn't share an email address. Sign in by email first, then add ${p.label} on your account page.`);
    if (who.emailProven === true) {
      const person = await people.personWithEmail(email);
      await people.link(person, method);
      return { person, returnTo: row.return_to, via: method };
    }
    return { flow: await startEmail({ email, returnTo: row.return_to, link: method, visitor }) };
  }

  return { sentTo, startEmail, finishEmail, startProvider, finishProvider };
}
