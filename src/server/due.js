/* cms.inator: scheduled entries on a site that's built ahead. Their day arriving changes no file, so nothing builds the site
   by itself. The worker's clock looks for entries that have come due since the last build, and asks for a new one. */
import { readEntry } from '../content/entries.js';
import { overAt, readDate } from '../content/dates.js';
import { standing } from '../site/build.js';

export const STEP = 5 * 60 * 1000;   // how often the clock runs: triggers.crons
/** Was it still to come when the site was built, and is it due by now? */
export const isLate = (entry, builtAt, now) => builtAt !== null && standing(entry, builtAt) === 'scheduled' && standing(entry, now) === 'published';

/**
 * Whether to ask for a build now. At once when something comes due, then after 15 minutes and an hour in case that one
 * failed, then once a day. It's worked out from the time alone, so there's nothing to store.
 * @param {{ site: object, entries: { collection, slug, text }[], builtAt: number|null, now: number }} o
 */
export function wantsBuild({ site, entries, builtAt, now }) {
  const late = entries.flatMap(e => { const c = site.collection(e.collection), entry = c?.address && readEntry(c, e.text); return entry && isLate(entry, builtAt, now) ? [readDate(entry.values[c.dates])] : []; });
  // An event's day going by changes the site too: it's no longer coming up.
  if (builtAt !== null) for (const e of entries) { const c = site.collection(e.collection), entry = c?.event && c.address && readEntry(c, e.text), over = entry && standing(entry, now) === 'published' && overAt(readDate(entry.values[c.event])); if (over && over > builtAt && over <= now) late.push(over); }
  if (!late.length) return false;
  const n = Math.floor((now - Math.max(...late)) / STEP); return [0, 3, 12].includes(n) || (n > 0 && n % 288 === 0);
}

/** Ask for a build. The address is itself the key to it, so it's never logged. */
export async function askForBuild(hook, f) {
  let url = null; try { url = new URL(hook); } catch { /* said below */ }
  if (url?.protocol !== 'https:') { console.error('cms.inator: BUILD_HOOK isn\'t an address starting with https://, so scheduled entries wait for the next build.'); return false; }
  try {
    const r = await f(url.href, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000) }); if (r.ok) return true;
    console.error(`cms.inator: a build was asked for, for what's scheduled, and refused (${r.status}).`);
  } catch (e) { console.error('cms.inator: a build couldn\'t be asked for, for what\'s scheduled:', e?.name); }   // a message may hold the address
  return false;
}
