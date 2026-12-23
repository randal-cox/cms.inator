/* cms.inator: emails to the people a draft is waiting for, and to the people who wrote it. Who may hear of an entry is for
   content.js to decide; this words the email, leaves out who has turned it off, and sends it.

   An email leaves the site, so it says little: the entry's title, who did what, and where to look. Never the text, or a
   note's words, and for an entry only some people may read, not its title either. */

/** The kinds of email, and what each is for. Everyone gets both until they turn one off. */
export const KINDS = {
  review: ['Drafts waiting for me', 'When someone asks for a review, or a draft is ready to publish.'],
  work: ['Work of mine', 'When someone else approves, returns, publishes, or discards a draft I\'m working on, or leaves a note on it. Also when a reader suggests a change to something of mine.']
};
/** Whether this person could ever get this kind. */
export const canGet = (me, kind) => (kind === 'review' ? ['mark-ready', 'publish'].some(p => me.may.includes(p)) : me.may.includes('open-drafts'));

export const QUIET_MS = 10 * 60 * 1000;   // the same thing about the same entry isn't sent again within this

const WORDS = {   // [the subject, what happened]. `it` is the entry's title in quotes, or "An article".
  'review:submit': (it, who) => [`${it} is ready for review`, `${who} asked for a review.`],
  'review:approve': (it, who) => [`${it} is ready to publish`, `${who} approved it.`],
  'work:approve': (it, who) => [`${it} was approved`, `${who} approved it. It isn't on the site until someone publishes it.`],
  'work:return': (it, who) => [`${it} was sent back to draft`, `${who} sent it back, so you can go on working on it.`],
  'work:publish': (it, who, on) => (on ? [`${it} is scheduled`, `${who} published it, to appear on ${on}.`] : [`${it} is published`, `${who} published it.`]),
  'work:discard': (it, who) => [`A draft of ${it.replace(/^An? /, m => m.toLowerCase())} was discarded`, `${who} discarded the draft. Whatever was already on the site is still there.`],
  'work:note': (it, who) => [`A note on ${it.replace(/^An? /, m => m.toLowerCase())}`, `${who} left a note.`],
  'work:suggest': (it, who) => [`A suggestion for ${it.replace(/^An? /, m => m.toLowerCase())}`, `${who} suggested a change. You can use it or decline it in the editor.`]
};
const oneLine = (s, most) => { const t = String(s ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim(), all = [...t]; return all.length > most ? all.slice(0, most - 1).join('') + '…' : t; };

/** @param {{ db: object, people: object, mailer: object, origin: string, now?: () => number }} o `mailer.notice({ to, subject, text })`. Without one, nothing is sent. */
export function createNotices({ db, people, mailer, origin, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  /** True once for each person, entry, and event in any QUIET_MS, however many ask at the same moment. */
  async function first(person, { collection, slug }, event) {
    const r = await q('INSERT INTO notices_sent (person_id, collection, slug, event, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO UPDATE SET at = ?5 WHERE at <= ?6', person, collection, slug, event, now(), now() - QUIET_MS).run();
    return r.meta.changes > 0;
  }
  return {
    /**
     * Tell people what `by` just did. It's done by now, so nothing that goes wrong here may say it wasn't.
     * @param {object} o
     * @param {{ collection: string, slug: string }} o.at
     * @param {{ title: string, one: string, open: boolean }} o.entry  `one`: what to call it, such as "Article". `open`: anyone may read it, so it can be named.
     * @param {(who: object) => string[]} o.kindsFor  The kinds of email this person should get about it, the first they haven't turned off being the one sent.
     */
    async tell({ event, by, at, entry, link, noted = false, on = null, kindsFor }) {
      if (!mailer?.notice) return;
      try {
        await q('DELETE FROM notices_sent WHERE at <= ?', now() - QUIET_MS).run();
        const one = entry.one.toLowerCase(), it = entry.open ? `“${oneLine(entry.title, 100)}”` : `${/^[aeiou]/.test(one) ? 'An' : 'A'} ${one}`, who = oneLine(by.name, 60) || 'Someone';
        const sent = await Promise.allSettled((await people.toTell()).filter(p => p.person.id !== by.id).map(async p => {
          const kind = kindsFor(p).find(k => !p.off.includes(k)); if (!kind || !await first(p.person.id, at, event)) return;
          const [subject, what] = WORDS[`${kind}:${event}`](it, who, on);
          await mailer.notice({ to: p.email, subject, text: `${subject}.\n\n${what}${noted ? ' There\'s a note with it.' : ''}\n\n${origin}${link}\n\nTo choose which emails you get: ${origin}/you/emails/\n` });
        }));
        const failed = sent.filter(s => s.status === 'rejected');
        if (failed.length) console.error(`cms.inator: ${failed.length} of the emails about this couldn't be sent:`, event);
      } catch (e) { console.error('cms.inator: this was done, but nobody was emailed:', event, e?.name); }   // a message may hold an address
    }
  };
}
