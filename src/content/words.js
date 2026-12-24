/* cms.inator: dates and alphabetical order, as the site writes them. A formatter is slow to make and quick to use, so there's one of each. */
const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), medium = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), order = new Intl.Collator(), month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** 9 December 2026; 9 Dec 2026; 9 Dec. */
export const longDate = t => long.format(new Date(t)), mediumDate = t => medium.format(new Date(t)), shortDate = t => short.format(new Date(t));
/** December 2026. */
export const monthName = t => month.format(new Date(t));
/** Words as they're looked for: no capitals, accents, or curls in the quote marks. */
export const flat = s => String(s).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[‘’ʼ′]/g, '\'').replace(/[“”″]/g, '"').replace(/[‐‑–—]/g, '-').toLowerCase();
export const byWords = (a, b) => order.compare(a, b);
