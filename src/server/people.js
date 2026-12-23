/* cms.inator: people, the ways they sign in, their sessions, and the groups they're in. `db` is a Cloudflare D1
   database, or the local simulator's stand-in; `now` gives the time in milliseconds. */
import { SLUG } from '../content/site-file.js';
import { randomToken, sha256 } from './crypto.js';

export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

/** A problem the person can be told about in these words. */
export class Refused extends Error { constructor(message, status = 400) { super(message); this.name = 'Refused'; this.status = status; } }

/** An address as we compare it, or null if it isn't one. Dots and +tags are kept: they can be different people. */
export function normalEmail(text) {
  const s = String(text ?? '').trim().toLowerCase();
  return s.length <= 254 && /^[^\s@<>"',;:\\()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

export function createPeople({ db, groups, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const log = (actor, action, person, detail) => q('INSERT INTO access_log (at, actor, action, person_id, detail) VALUES (?, ?, ?, ?, ?)', now(), actor, action, person, detail);

  const personFor = async (provider, subject) => q('SELECT person_id FROM methods WHERE provider = ? AND subject = ?', provider, subject).first('person_id');
  const addMethod = (m, person) => q('INSERT INTO methods (provider, subject, person_id, label, added_at) VALUES (?, ?, ?, ?, ?)', m.provider, m.subject, person, m.label, now());

  /** Link a proven method to a person. Fine if it's already theirs; refused if it's someone else's. */
  async function link(person, method) {
    const owner = await personFor(method.provider, method.subject);
    if (owner === person) return;
    if (owner) throw new Refused('That sign-in already belongs to another account here, so it can\'t be added to this one.', 409);
    try { await db.batch([addMethod(method, person), log(person, 'add-method', person, method.provider)]); }
    catch (error) { if (await personFor(method.provider, method.subject) !== person) throw error; }   // two tabs at once
  }

  /** The person with this proven email, made if new. */
  async function personWithEmail(email) {
    const found = await personFor('email', email);
    if (found) return found;
    const id = 'p_' + randomToken().slice(0, 20);
    try {
      await db.batch([q('INSERT INTO people (id, created_at) VALUES (?, ?)', id, now()), addMethod({ provider: 'email', subject: email, label: email }, id)]);
      return id;
    } catch (error) {
      const other = await personFor('email', email);   // someone finished signing in with it a moment ago
      if (other) return other;
      throw error;
    }
  }

  const methods = async person => (await q('SELECT provider, subject, label FROM methods WHERE person_id = ? ORDER BY added_at, provider', person).all()).results;

  /** Remove a way of signing in. The last email stays: it's everyone's way back in. */
  async function unlink(person, provider, subject, token = null) {
    const r = await q(`DELETE FROM methods WHERE person_id = ?1 AND provider = ?2 AND subject = ?3
      AND (provider <> 'email' OR (SELECT count(*) FROM methods WHERE person_id = ?1 AND provider = 'email') > 1)`, person, provider, subject).run();
    if (!r.meta.changes) throw new Refused('Keep at least one email address, so there\'s always a way back in.');
    // Whoever got in that way is out too. `token` is the browser that asked, which stays.
    await db.batch([q('DELETE FROM sessions WHERE person_id = ? AND token_hash <> ?', person, token ? await sha256(token) : ''), log(person, 'remove-method', person, provider)]);
  }

  async function startSession(person) {
    const token = randomToken();
    await db.batch([
      q('UPDATE people SET signed_in = 1 WHERE id = ?', person),
      q('DELETE FROM sessions WHERE expires_at <= ?', now()),
      q('INSERT INTO sessions (token_hash, person_id, created_at, expires_at) VALUES (?, ?, ?, ?)', await sha256(token), person, now(), now() + SESSION_MS)
    ]);
    return token;
  }
  const endSession = async token => { await q('DELETE FROM sessions WHERE token_hash = ?', await sha256(token)).run(); };
  const endAllSessions = async person => { await q('DELETE FROM sessions WHERE person_id = ?', person).run(); };

  const grantsOf = async person => (await q('SELECT group_id FROM grants WHERE person_id = ?', person).all()).results.map(r => r.group_id);

  /** Who a session belongs to, and what they may do now. Read afresh each time, so removing a group works at once. */
  async function whoami(token) {
    if (!token) return null;
    const p = await q('SELECT p.id, p.name, p.entry FROM sessions s JOIN people p ON p.id = s.person_id WHERE s.token_hash = ? AND s.expires_at > ?', await sha256(token), now()).first();
    if (!p) return null;
    const granted = await grantsOf(p.id);
    return { person: { id: p.id, name: p.name, entry: p.entry }, granted, groups: groups.expand(granted), may: groups.permissions(granted) };
  }

  /** A name as it's kept, or a refusal: too long, or someone else's here. Names say who did what, so two people can't share one. */
  async function nameFor(name, person = null) {
    const s = String(name ?? '').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim(), same = x => x.normalize('NFKC').toUpperCase().toLowerCase().replace(/[\p{C}\s]/gu, '');
    if (!s || s.length > 100) throw new Refused('Enter a name of up to 100 characters.');
    if ((await q('SELECT id, name FROM people').all()).results.some(p => p.id !== person && same(p.name) === same(s))) throw new Refused('Someone here already has that name. Add something to tell you apart, such as a middle initial.', 409);
    return s;
  }
  const rename = async (person, name) => {
    const s = await nameFor(name, person), was = await q('SELECT name FROM people WHERE id = ?', person).first('name');
    await db.batch([q('UPDATE people SET name = ? WHERE id = ?', s, person), ...(was && was !== s ? [log(person, 'rename', person, '')] : [])]);
  };

  /** Say which public entry is this person's own page ('' for none). Only for admins: it lets them edit that page. */
  async function setEntry({ actor, person, entry }) {
    const s = String(entry ?? '').trim();
    if (s && !SLUG.test(s)) throw new Refused('Enter the page\'s short name, as in its address: letters, digits, and hyphens.');
    if (s && await q('SELECT 1 AS yes FROM people WHERE entry = ? AND id <> ?', s, person).first()) throw new Refused('That page already belongs to someone else\'s account.', 409);
    const r = await q('UPDATE people SET entry = ? WHERE id = ?', s || null, person).run();
    if (!r.meta.changes) throw new Refused('There\'s no such person.', 404);
    await log(actor, 'set-entry', person, s).run();
  }

  // An admin who has never signed in may be a mistyped address, so they don't count as someone who can take over.
  const HERE = 'person_id IN (SELECT id FROM people WHERE signed_in = 1)';
  /** Put someone in a group, or take them out. `actor` is who did it, or null for setting up the first admin. */
  async function setGrant({ actor, person, group, on }) {
    // Taking someone out works for a role that's gone as well: were it made again, they'd be back in it.
    if (on && !groups.get(group)) throw new Refused('There\'s no such group.', 404);
    if (!await q('SELECT 1 AS yes FROM people WHERE id = ?', person).first()) throw new Refused('There\'s no such person.', 404);
    let r;
    if (on) r = await q('INSERT INTO grants (person_id, group_id, granted_by, granted_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', person, group, actor, now()).run();
    else {
      const admin = groups.groupsThatMay('manage-people');
      if (!admin.includes(group)) r = await q('DELETE FROM grants WHERE person_id = ? AND group_id = ?', person, group).run();
      else {
        // One statement, so two admins removing each other at the same moment can't leave nobody.
        r = await q(`DELETE FROM grants WHERE person_id = ?1 AND group_id = ?2 AND EXISTS (SELECT 1 FROM grants
          WHERE group_id IN (${admin.map((_, i) => '?' + (i + 3)).join(', ')}) AND NOT (person_id = ?1 AND group_id = ?2) AND ${HERE})`, person, group, ...admin).run();
        if (!r.meta.changes && (await grantsOf(person)).includes(group)) throw new Refused('That would leave nobody able to manage people. Add another admin first.', 409);
      }
    }
    if (r.meta.changes) await log(actor, on ? 'grant' : 'revoke', person, group).run();
  }

  /** One person as whoami() gives them, with their emails, for an admin looking at what they can do. Null if there's nobody. */
  async function get(person) {
    const p = await q('SELECT id, name, entry FROM people WHERE id = ?', person).first(); if (!p) return null;
    const granted = await grantsOf(p.id);
    return { person: p, granted, groups: groups.expand(granted), may: groups.permissions(granted), emails: (await methods(p.id)).filter(m => m.provider === 'email').map(m => m.label) };
  }

  /**
   * Remove a person, and everything kept about them: how they sign in, where they're signed in, their roles, and their
   * notes. The log keeps that it happened, under an id that no longer leads to a name. `actor` may be the person.
   * The last admin can't go. That's asked in the same step as the removal, so two leaving at once can't leave nobody.
   */
  async function remove({ actor, person }) {
    if (!await q('SELECT 1 AS yes FROM people WHERE id = ?', person).first()) throw new Refused('There\'s no such person.', 404);
    const admin = groups.groupsThatMay('manage-people'), of = admin.map((_, i) => '?' + (i + 2)).join(', ') || 'NULL';
    const free = 'NOT EXISTS (SELECT 1 FROM grants WHERE person_id = ?1)';   // true once the first step has gone through
    const steps = await db.batch([
      q(`DELETE FROM grants WHERE person_id = ?1 AND (NOT EXISTS (SELECT 1 FROM grants WHERE person_id = ?1 AND group_id IN (${of})) OR EXISTS (SELECT 1 FROM grants WHERE person_id <> ?1 AND group_id IN (${of}) AND ${HERE}))`, person, ...admin),
      q(`DELETE FROM flows WHERE (link_person = ?1 OR email IN (SELECT subject FROM methods WHERE person_id = ?1 AND provider = 'email')) AND ${free}`, person),
      ...['methods', 'sessions', 'notes', 'suggestions', 'notices_off', 'notices_sent', 'views', 'kept_versions'].map(t => q(`DELETE FROM ${t} WHERE person_id = ?1 AND ${free}`, person)),
      q(`UPDATE grants SET granted_by = NULL WHERE granted_by = ?1 AND ${free}`, person),
      q(`UPDATE suggestions SET decided_by = NULL WHERE decided_by = ?1 AND ${free}`, person),
      q(`UPDATE access_log SET detail = '' WHERE person_id = ?1 AND action = 'set-entry' AND ${free}`, person),   // a byline is as good as a name
      q(`DELETE FROM people WHERE id = ?1 AND ${free}`, person)
    ]);
    if (!steps.at(-1).meta.changes) throw new Refused(actor === person ? 'You\'re the only one who can manage people. Make someone else an admin first.' : 'That would leave nobody able to manage people. Add another admin first.', 409);
    await log(actor, actor === person ? 'close-account' : 'remove-person', person, '').run();
  }

  /** Everyone, for the people page: their name, emails, and the groups they were put in. */
  async function list() {
    const [people, emails, grants] = await Promise.all([
      q('SELECT id, name, entry FROM people ORDER BY name = \'\', name COLLATE NOCASE, created_at').all(),
      q('SELECT person_id, label FROM methods WHERE provider = \'email\' ORDER BY added_at').all(),
      q('SELECT person_id, group_id FROM grants').all()
    ]);
    const of = (rows, id, key) => rows.results.filter(r => r.person_id === id).map(r => r[key]);
    return people.results.map(p => ({ ...p, emails: of(emails, p.id, 'label'), granted: of(grants, p.id, 'group_id') }));
  }

  /** Everyone who may be emailed about work here, as whoami() gives them, with one address and the kinds they've turned off. */
  async function toTell() {
    const [all, here, off] = await Promise.all([list(), q('SELECT id FROM people WHERE signed_in = 1').all(), q('SELECT person_id, kind FROM notices_off').all()]), known = new Set(here.results.map(r => r.id));
    return all.filter(p => known.has(p.id) && p.emails.length).map(p => ({ person: { id: p.id, name: p.name, entry: p.entry }, granted: p.granted, groups: groups.expand(p.granted), may: groups.permissions(p.granted), email: p.emails[0], off: off.results.filter(o => o.person_id === p.id).map(o => o.kind) }));
  }
  const noticesOff = async person => (await q('SELECT kind FROM notices_off WHERE person_id = ? ORDER BY kind', person).all()).results.map(r => r.kind);
  /** Turn kinds of email on or off: { review: false }. Kinds not named stay as they are. */
  async function setNotices(person, choices) {
    const steps = Object.entries(choices).map(([kind, on]) => (on ? q('DELETE FROM notices_off WHERE person_id = ? AND kind = ?', person, kind) : q('INSERT INTO notices_off (person_id, kind) VALUES (?, ?) ON CONFLICT DO NOTHING', person, kind)));
    if (steps.length) await db.batch(steps);
  }

  /** An admin adds someone before they've ever signed in: they'll find their name and role waiting. */
  async function add({ actor, email, name, group }) {
    const e = normalEmail(email);
    if (!e) throw new Refused('Enter an email address, such as name@example.org.');
    if (await personFor('email', e)) throw new Refused('Someone with that address is already here.', 409);
    if (group && !groups.get(group)) throw new Refused('There\'s no such role.', 404);
    if (!String(name ?? '').trim()) throw new Refused('Enter their name.');
    await nameFor(name);
    const id = await personWithEmail(e);
    await rename(id, name); await log(actor, 'add-person', id, '').run();
    if (group) await setGrant({ actor, person: id, group, on: true });
    return id;
  }

  /** Where someone is signed in. `token` is this browser's, so it can be pointed out. */
  async function sessions(person, token) {
    const mine = token && await sha256(token), rows = (await q('SELECT token_hash, created_at, expires_at FROM sessions WHERE person_id = ? AND expires_at > ? ORDER BY created_at DESC', person, now()).all()).results;
    return rows.map(({ token_hash, ...s }) => ({ ...s, here: token_hash === mine })).sort((a, b) => b.here - a.here);
  }

  /** Everything kept about one person, for them. Who else did something is left out: that's about someone else. */
  async function about(person, token) {
    const at = t => new Date(t).toISOString(), [p, ways, grants, log, notes, work, suggested, versions] = await Promise.all([
      q('SELECT name, entry, created_at FROM people WHERE id = ?', person).first(),
      q('SELECT provider, label, added_at FROM methods WHERE person_id = ? ORDER BY added_at', person).all(),
      q('SELECT group_id, granted_at FROM grants WHERE person_id = ? ORDER BY granted_at', person).all(),
      q('SELECT at, action, detail FROM access_log WHERE person_id = ? ORDER BY id', person).all(),
      q('SELECT at, collection, slug, text FROM notes WHERE person_id = ? ORDER BY id', person).all(),
      q('SELECT at, action, collection, slug, detail FROM content_log WHERE actor = ? ORDER BY id', person).all(),
      q('SELECT at, collection, slug, quote, text, why, state, reply FROM suggestions WHERE person_id = ? AND state <> \'withdrawn\' ORDER BY id', person).all(),
      q('SELECT at, collection, slug, kind, name, about FROM kept_versions WHERE person_id = ? ORDER BY at, n', person).all()]);
    return { name: p.name, page: p.entry, since: at(p.created_at), waysToSignIn: ways.results.map(m => ({ with: m.provider, as: m.label, since: at(m.added_at) })), emailsTurnedOff: await noticesOff(person), roles: grants.results.map(g => ({ role: g.group_id, since: at(g.granted_at) })),
      signedIn: (await sessions(person, token)).map(s => ({ since: at(s.created_at), until: at(s.expires_at), thisBrowser: s.here })), changes: log.results.map(l => ({ at: at(l.at), what: l.action, detail: l.detail })), notes: notes.results.map(n => ({ at: at(n.at), on: `${n.collection}/${n.slug}`, text: n.text })),
      suggestions: suggested.results.map(({ at: t, collection, slug, ...s }) => ({ at: at(t), on: `${collection}/${slug}`, ...s })),
      // Each one's text is in its article, for as long as they may open that.
      versions: versions.results.map(v => ({ at: at(v.at), on: `${v.collection}/${v.slug}`, kind: v.kind, name: v.name, words: JSON.parse(v.about).words })),
      work: work.results.map(w => ({ at: at(w.at), what: w.action, on: w.collection ? `${w.collection}/${w.slug}` : w.slug, detail: w.detail })) };
  }

  return { toTell, noticesOff, setNotices, get, remove, sessions, about, add, personFor, link, personWithEmail, methods, unlink, startSession, endSession, endAllSessions, whoami, rename, setEntry, setGrant, list };
}
