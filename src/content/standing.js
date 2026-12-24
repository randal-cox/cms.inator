/* cms.inator: whether an entry is on the site, by its own fields. The build, the CMS, and the leak check all ask here. Runs anywhere. */
import { readDate } from './dates.js';

/** Is this entry in the trash? It's still in its place, marked with the day, and never on the site. */
export const inTrash = entry => entry.values.trashed != null || entry.unreadable.includes('trashed');

// Held back in any way of writing it: `draft: yes`, `Draft: true`. Only `draft: false`, or no draft at all, lets it out.
function heldBack(entry, dates) {
  const says = k => ![dates, 'draft', 'trashed'].includes(k) && ['draft', dates.toLowerCase(), 'trashed'].includes(k.toLowerCase());
  return inTrash(entry) || (entry.values.draft != null && String(entry.values.draft) !== 'false') || entry.unreadable.some(k => k === 'draft' || says(k)) || Object.keys(entry.values).some(says);
}
const dated = v => v != null && v !== '';

/** Is this entry on the site at this time? 'published', 'scheduled', or 'off'. */
export function standing(entry, now) {
  const dates = entry.dates ?? 'published', v = entry.values[dates], at = readDate(v);
  if (heldBack(entry, dates) || entry.unreadable.includes(dates) || (dated(v) && at === null)) return 'off';   // a date we can't read might be one to come
  return at !== null && at > now ? 'scheduled' : 'published';
}

/** If only its date keeps an entry off the site, because it can't be read: what's wrong, in words. Or null. */
export function unclearDate(entry) {
  const dates = entry.dates ?? 'published', v = entry.values[dates]; if (heldBack(entry, dates)) return null;
  if (!entry.unreadable.includes(dates) && !(dated(v) && readDate(v) === null)) return null;
  return `its date${dated(v) ? `, "${String(v).slice(0, 40)}",` : ''} can't be read, so it's kept off the site. Write "${dates}" as 2026-12-24, or 2026-12-24T09:30Z`;
}
