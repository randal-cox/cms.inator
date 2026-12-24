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

// What can't be seen, or looks like a space: control and format characters, fillers, joiners, variation selectors, and the blank Braille pattern.
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;

export function createPeople({ db, groups, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  /** The log entry for a change to `args[0]`, a person, where `when` (SQL over args) holds. It goes in the change's own batch, before it, so there's never one without the other. */
  const log = (actor, action, detail, when, ...args) => { const n = args.length; return q(`INSERT INTO access_log (at, actor, action, person_id, detail) SELECT ?${n + 1}, ?${n + 2}, ?${n + 3}, ?1, ?${n + 4} WHERE ${when}`, ...args, now(), actor, action, detail); };
  const THERE = 'EXISTS (SELECT 1 FROM people WHERE id = ?1)';

  const personFor = async (provider, subject) => q('SELECT person_id FROM methods WHERE provider = ? AND subject = ?', provider, subject).first('person_id');
  const addMethod = (m, person) => q('INSERT INTO methods (provider, subject, person_id, label, added_at) VALUES (?, ?, ?, ?, ?)', m.provider, m.subject, person, m.label, now());

  /** Link a proven method to a person. Fine if it's already theirs; refused if it's someone else's. */
  async function link(person, method) {
    const owner = await personFor(method.provider, method.subject);
    if (owner === person) return;
    if (owner) throw new Refused('That sign-in already belongs to another account here, so it can\'t be added to this one.', 409);
    try { await db.batch([addMethod(method, person), log(person, 'add-method', method.provider, THERE, person)]); }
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
    const free = `EXISTS (SELECT 1 FROM methods WHERE person_id = ?1 AND provider = ?2 AND subject = ?3)
      AND (?2 <> 'email' OR (SELECT count(*) FROM methods WHERE person_id = ?1 AND provider = 'email') > 1)`, it = [person, provider, subject];
    // Whoever got in that way is out too, in the same step. `token` is the browser that asked, which stays.
    const steps = await db.batch([
      q(`DELETE FROM sessions WHERE person_id = ?1 AND token_hash <> ?4 AND ${free}`, ...it, token ? await sha256(token) : ''),
      log(person, 'remove-method', provider, free, ...it),
      q(`DELETE FROM methods WHERE person_id = ?1 AND provider = ?2 AND subject = ?3 AND ${free}`, ...it)]);
    if (!steps.at(-1).meta.changes) throw new Refused('Keep at least one email address, so there\'s always a way back in.');
  }

  /**
   * Sign a person in. `via`, { provider, subject }, is the way they came: if it was removed while they were signing in, they're not let in.
   * Without it, they need only have some way to sign in.
   */
  async function startSession(person, via = null) {
    const token = randomToken(), still = `EXISTS (SELECT 1 FROM methods WHERE person_id = ?1${via ? ' AND provider = ?2 AND subject = ?3' : ''})`, it = via ? [person, via.provider, via.subject] : [person], n = it.length;
    const steps = await db.batch([
      q(`UPDATE people SET signed_in = 1 WHERE id = ?1 AND ${still}`, ...it),
      q('DELETE FROM sessions WHERE expires_at <= ?', now()),
      q(`INSERT INTO sessions (token_hash, person_id, created_at, expires_at) SELECT ?${n + 1}, ?1, ?${n + 2}, ?${n + 3} WHERE ${still}`, ...it, await sha256(token), now(), now() + SESSION_MS)
    ]);
    if (!steps.at(-1).meta.changes) throw new Refused('That way of signing in was just removed. Please start again.', 403);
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

  /** A name as it's kept, or a refusal: too long, nothing anyone could see, or someone else's here. Names say who did what, so two people can't share one. */
  async function nameFor(name, person = null) {
    const s = String(name ?? '').replace(/\s+/g, ' ').replace(UNSEEN, '').replace(/ +/g, ' ').trim(), same = x => x.normalize('NFKC').toUpperCase().toLowerCase().replace(UNSEEN, '').replace(/\s/g, '');
    if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(s) || s.length > 100) throw new Refused('Enter a name of up to 100 characters.');
    const others = (await q('SELECT id, name FROM people').all()).results.filter(p => p.id !== person).map(p => p.name);
    if (others.some(n => same(n) === same(s))) throw new Refused('Someone here already has that name. Add something to tell you apart, such as a middle initial.', 409);
    return { name: s, others: JSON.stringify(others) };
  }
  // SQL can't tell that two names look alike. So a name is written only while everyone else's are ones it was compared with (JSON in `n`), and
  // compared again if they aren't: two people taking one name at the same moment can't both have it.
  const compared = n => `NOT EXISTS (SELECT 1 FROM people WHERE id <> ?1 AND name NOT IN (SELECT value FROM json_each(${n})))`;
  /** Do `step`, which says whether it went through, again if something changed under it. */
  async function settle(step) { for (let i = 0; i < 5; i++) if (await step()) return; throw new Refused('Several people are changing names at once. Please try again.', 409); }
  const rename = (person, name) => settle(async () => {
    const { name: s, others } = await nameFor(name, person);
    const steps = await db.batch([
      log(person, 'rename', '', `EXISTS (SELECT 1 FROM people WHERE id = ?1 AND name NOT IN ('', ?2)) AND ${compared('?3')}`, person, s, others),
      q(`UPDATE people SET name = ?2 WHERE id = ?1 AND ${compared('?3')}`, person, s, others)]);
    if (steps.at(-1).meta.changes) return true;
    if (!await exists(person)) throw new Refused('There\'s no such person.', 404);
  });
  const exists = async person => !!await q('SELECT 1 AS yes FROM people WHERE id = ?', person).first();

  /** Say which public entry is this person's own page ('' for none). Only for admins: it lets them edit that page. */
  async function setEntry({ actor, person, entry }) {
    const s = String(entry ?? '').trim(), taken = async () => { if (s && await q('SELECT 1 AS yes FROM people WHERE entry = ? AND id <> ?', s, person).first()) throw new Refused('That page already belongs to someone else\'s account.', 409); };
    if (s && !SLUG.test(s)) throw new Refused('Enter the page\'s short name, as in its address: letters, digits, and hyphens.');
    await taken();
    let steps; try { steps = await db.batch([log(actor, 'set-entry', s, THERE, person), q('UPDATE people SET entry = ?2 WHERE id = ?1', person, s || null)]); }
    catch (error) { await taken(); throw error; }   // two admins at once
    if (!steps.at(-1).meta.changes) throw new Refused('There\'s no such person.', 404);
  }

  // An admin who has never signed in may be a mistyped address, so they don't count as someone who can take over.
  const HERE = 'person_id IN (SELECT id FROM people WHERE signed_in = 1)';
  /** Put someone in a group, or take them out. `actor` is who did it, or null for setting up the first admin. */
  async function setGrant({ actor, person, group, on }) {
    // Taking someone out works for a role that's gone as well: were it made again, they'd be back in it.
    if (on && !groups.get(group)) throw new Refused('There\'s no such group.', 404);
    if (!await exists(person)) throw new Refused('There\'s no such person.', 404);
    const has = 'EXISTS (SELECT 1 FROM grants WHERE person_id = ?1 AND group_id = ?2)';
    if (on) {
      await db.batch([log(actor, 'grant', group, `NOT ${has} AND ${THERE}`, person, group),
        q(`INSERT INTO grants (person_id, group_id, granted_by, granted_at) SELECT ?1, ?2, ?3, ?4 WHERE NOT ${has} AND ${THERE}`, person, group, actor, now())]);
      return;
    }
    // Asked in the same step as the change, so two admins removing each other at the same moment can't leave nobody.
    const admin = groups.groupsThatMay('manage-people'), guarded = admin.includes(group), it = [person, group, ...(guarded ? admin : [])];
    const free = guarded ? `${has} AND EXISTS (SELECT 1 FROM grants WHERE group_id IN (${admin.map((_, i) => '?' + (i + 3)).join(', ')}) AND NOT (person_id = ?1 AND group_id = ?2) AND ${HERE})` : has;
    const steps = await db.batch([log(actor, 'revoke', group, free, ...it), q(`DELETE FROM grants WHERE person_id = ?1 AND group_id = ?2 AND ${free}`, ...it)]);
    if (!steps.at(-1).meta.changes && (await grantsOf(person)).includes(group)) throw new Refused('That would leave nobody able to manage people. Add another admin first.', 409);
  }

  /** One person as whoami() gives them, with their emails, for an admin looking at what they can do. Null if there's nobody. */
  async function get(person) {
    const p = await q('SELECT id, name, entry FROM people WHERE id = ?', person).first(); if (!p) return null;
    const granted = await grantsOf(p.id);
    return { person: p, granted, groups: groups.expand(granted), may: groups.permissions(granted), emails: (await methods(p.id)).filter(m => m.provider === 'email').map(m => m.label) };
  }

  /**
   * Remove a person, and everything kept about them: how they sign in, where they're signed in, their roles, and their
   * notes. The logs keep that things happened, but not that it was them: their id is also in the history of what they wrote, beside
   * their name, so it's taken out of every entry. `actor` may be the person.
   * The last admin can't go. That's asked in the same step as the removal, so two leaving at once can't leave nobody.
   */
  async function remove({ actor, person }) {
    const gone = async () => { if (!await exists(person)) throw new Refused('There\'s no such person.', 404); }; await gone();
    const admin = groups.groupsThatMay('manage-people'), of = admin.map((_, i) => '?' + (i + 2)).join(', ') || 'NULL';
    const free = 'NOT EXISTS (SELECT 1 FROM grants WHERE person_id = ?1)';   // true once the first step has gone through
    const steps = await db.batch([
      q(`DELETE FROM grants WHERE person_id = ?1 AND (NOT EXISTS (SELECT 1 FROM grants WHERE person_id = ?1 AND group_id IN (${of})) OR EXISTS (SELECT 1 FROM grants WHERE person_id <> ?1 AND group_id IN (${of}) AND ${HERE}))`, person, ...admin),
      q(`DELETE FROM flows WHERE (link_person = ?1 OR email IN (SELECT subject FROM methods WHERE person_id = ?1 AND provider = 'email')) AND ${free}`, person),
      ...['methods', 'sessions', 'notes', 'suggestions', 'notices_off', 'notices_sent', 'views', 'kept_versions'].map(t => q(`DELETE FROM ${t} WHERE person_id = ?1 AND ${free}`, person)),
      q(`UPDATE grants SET granted_by = NULL WHERE granted_by = ?1 AND ${free}`, person),
      q(`UPDATE suggestions SET decided_by = NULL WHERE decided_by = ?1 AND ${free}`, person),
      q(`UPDATE access_log SET detail = '' WHERE person_id = ?1 AND action = 'set-entry' AND ${free}`, person),   // a byline is as good as a name
      log(actor, actor === person ? 'close-account' : 'remove-person', '', `${free} AND ${THERE}`, person),
      ...[['access_log', 'person_id'], ['access_log', 'actor'], ['content_log', 'actor']].map(([t, c]) => q(`UPDATE ${t} SET ${c} = '' WHERE ${c} = ?1 AND ${free}`, person)),
      q(`DELETE FROM people WHERE id = ?1 AND ${free}`, person)
    ]);
    if (steps.at(-1).meta.changes) return;
    await gone();   // someone else removed them a moment ago
    throw new Refused(actor === person ? 'You\'re the only one who can manage people. Make someone else an admin first.' : 'That would leave nobody able to manage people. Add another admin first.', 409);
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
    const known = async () => { if (await personFor('email', e)) throw new Refused('Someone with that address is already here.', 409); }; await known();
    if (group && !groups.get(group)) throw new Refused('There\'s no such role.', 404);
    if (!String(name ?? '').trim()) throw new Refused('Enter their name.');
    const id = 'p_' + randomToken().slice(0, 20);
    await settle(async () => {
      const { name: s, others } = await nameFor(name); await known();
      const steps = await db.batch([
        q(`INSERT INTO people (id, name, created_at) SELECT ?1, ?2, ?3 WHERE ${compared('?4')} AND NOT EXISTS (SELECT 1 FROM methods WHERE provider = 'email' AND subject = ?5)`, id, s, now(), others, e),
        q(`INSERT INTO methods (provider, subject, person_id, label, added_at) SELECT 'email', ?2, ?1, ?2, ?3 WHERE ${THERE}`, id, e, now()),
        log(actor, 'add-person', '', THERE, id),
        ...(group ? [log(actor, 'grant', group, THERE, id), q(`INSERT INTO grants (person_id, group_id, granted_by, granted_at) SELECT ?1, ?2, ?3, ?4 WHERE ${THERE}`, id, group, actor, now())] : [])]);
      return steps[0].meta.changes > 0;
    });
    return id;
  }

  /** Where someone is signed in. `token` is this browser's, so it can be pointed out. */
  async function sessions(person, token) {
    const mine = token && await sha256(token), rows = (await q('SELECT token_hash, created_at, expires_at FROM sessions WHERE person_id = ? AND expires_at > ? ORDER BY created_at DESC', person, now()).all()).results;
    return rows.map(({ token_hash, ...s }) => ({ ...s, here: token_hash === mine })).sort((a, b) => b.here - a.here);
  }

  /** Everything kept about one person, for them. Who else did something is left out: that's about someone else. */
  async function about(person, token) {
    const at = t => new Date(t).toISOString(), [p, ways, grants, log, notes, work, suggested, versions, views] = await Promise.all([
      q('SELECT name, entry, created_at FROM people WHERE id = ?', person).first(),
      q('SELECT provider, label, added_at FROM methods WHERE person_id = ? ORDER BY added_at', person).all(),
      q('SELECT group_id, granted_at FROM grants WHERE person_id = ? ORDER BY granted_at', person).all(),
      q('SELECT at, action, detail FROM access_log WHERE person_id = ? ORDER BY id', person).all(),
      q('SELECT at, collection, slug, text FROM notes WHERE person_id = ? ORDER BY id', person).all(),
      q('SELECT at, action, collection, slug, detail FROM content_log WHERE actor = ? ORDER BY id', person).all(),
      q('SELECT at, collection, slug, quote, text, why, state, reply FROM suggestions WHERE person_id = ? AND state <> \'withdrawn\' ORDER BY id', person).all(),
      q('SELECT at, collection, slug, kind, name, about FROM kept_versions WHERE person_id = ? ORDER BY at, n', person).all(),
      q('SELECT at, name, list, query FROM views WHERE person_id = ? ORDER BY id', person).all()]);
    return { name: p.name, page: p.entry, since: at(p.created_at), waysToSignIn: ways.results.map(m => ({ with: m.provider, as: m.label, since: at(m.added_at) })), emailsTurnedOff: await noticesOff(person), roles: grants.results.map(g => ({ role: g.group_id, since: at(g.granted_at) })),
      signedIn: (await sessions(person, token)).map(s => ({ since: at(s.created_at), until: at(s.expires_at), thisBrowser: s.here })), changes: log.results.map(l => ({ at: at(l.at), what: l.action, detail: l.detail })), notes: notes.results.map(n => ({ at: at(n.at), on: `${n.collection}/${n.slug}`, text: n.text })),
      suggestions: suggested.results.map(({ at: t, collection, slug, ...s }) => ({ at: at(t), on: `${collection}/${slug}`, ...s })),
      savedViews: views.results.map(v => ({ at: at(v.at), name: v.name, list: v.list || 'everything', shows: v.query })),
      // Each one's text is in its article, for as long as they may open that.
      versions: versions.results.map(v => ({ at: at(v.at), on: `${v.collection}/${v.slug}`, kind: v.kind, name: v.name, words: JSON.parse(v.about).words })),
      work: work.results.map(w => ({ at: at(w.at), what: w.action, on: w.collection ? `${w.collection}/${w.slug}` : w.slug, detail: w.detail })) };
  }

  return { toTell, noticesOff, setNotices, get, remove, sessions, about, add, personFor, link, personWithEmail, methods, unlink, startSession, endSession, endAllSessions, whoami, rename, setEntry, setGrant, list };
}
