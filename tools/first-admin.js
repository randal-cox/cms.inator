/* cms.inator: makes someone the first admin of a new site. Everyone after that is added on the People page, by an admin,
   so there has to be a first. It gives the database commands rather than running them: only whoever holds the site's
   Cloudflare account can. They do nothing if the site already has someone who can manage people, and has signed in. */
import { randomToken } from '../src/server/crypto.js';
import { normalEmail } from '../src/server/people.js';

export function firstAdmin({ groups, email: typed, role, now = Date.now() }) {
  const email = normalEmail(typed), can = groups.groupsThatMay('manage-people'), group = role ?? can[0];
  if (!email) throw new Error('Give the email address they\'ll sign in with.');
  if (!can.length) throw new Error('No group here may manage people. Give one `may: [manage-people]` first.');
  if (!can.includes(group)) throw new Error(`"${group}" can't manage people. Choose from: ${can.join(', ')}.`);
  const s = v => `'${String(v).replaceAll('\'', '\'\'')}'`, id = 'p_' + randomToken().slice(0, 20);
  const nobody = `NOT EXISTS (SELECT 1 FROM grants JOIN people ON people.id = grants.person_id WHERE people.signed_in = 1 AND group_id IN (${can.map(s).join(', ')}))`, them = `SELECT person_id FROM methods WHERE provider = 'email' AND subject = ${s(email)}`;
  return [
    `INSERT INTO people (id, created_at) SELECT ${s(id)}, ${now} WHERE ${nobody} AND NOT EXISTS (${them});`,
    `INSERT INTO methods (provider, subject, person_id, label, added_at) SELECT 'email', ${s(email)}, id, ${s(email)}, ${now} FROM people WHERE id = ${s(id)};`,
    `INSERT INTO grants (person_id, group_id, granted_by, granted_at) SELECT person_id, ${s(group)}, NULL, ${now} FROM methods WHERE provider = 'email' AND subject = ${s(email)} AND ${nobody} ON CONFLICT DO NOTHING;`,
    `INSERT INTO access_log (at, actor, action, person_id, detail) SELECT ${now}, NULL, 'grant', person_id, group_id FROM grants WHERE granted_by IS NULL AND granted_at = ${now} AND group_id = ${s(group)} AND person_id IN (${them});`
  ].join(' ');
}
