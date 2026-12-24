/* cms.inator: the calendar: a month of what's on the site, scheduled, or planned, by its date. Works only on entries already
   narrowed to what the person may open. A plain page, with no browser JavaScript. */
import { splitFrontMatter } from '../content/frontmatter.js';
import { readDate } from '../content/dates.js';
import { byWords, longDate, monthName } from '../content/words.js';
import { readFrontMatter } from '../content/yaml.js';
import { html } from '../html.js';
import { at, marks, shell } from './admin.js';
import { dateOf, titleOf } from './listing.js';

const DAY = 86_400_000, iso = t => new Date(t).toISOString().slice(0, 10), dayOf = v => { const t = readDate(v); return t === null ? null : iso(t); };

/** The month asked for, "2026-12", or this one. */
export const monthOf = (asked, now) => (/^(19|20|21)\d\d-(0[1-9]|1[0-2])$/.test(asked ?? '') ? asked : iso(now).slice(0, 7));

/**
 * What goes on which day: { days: Map<"2026-12-23", { e, how }[]>, undated: object[] }. `how`: 'published' or 'scheduled', or
 * 'planned' for a draft's own date, which counts for nothing until the draft is published. An entry on the site whose draft has
 * another date is on both days.
 */
export function plan(entries) {
  const days = new Map(), undated = [], put = (day, e, how) => { if (!days.has(day)) days.set(day, []); days.get(day).push({ e, how }); };
  for (const e of entries) {
    if (e.trashed) continue;
    const day = dayOf(dateOf(e));
    if (e.onSite === null) { if (day) put(day, e, 'planned'); else undated.push(e); continue; }
    if (day && e.onSite !== 'off') put(day, e, e.onSite);
    const next = e.draftText == null ? null : dayOf(e.draftDate !== undefined ? e.draftDate : readFrontMatter(splitFrontMatter(e.draftText).frontMatter).values.published);
    if (next && (next !== day || e.onSite === 'off')) put(next, e, 'planned');
  }
  const order = (a, b) => byWords(titleOf(a), titleOf(b));
  for (const list of days.values()) list.sort((a, b) => order(a.e, b.e));
  return { days, undated: undated.sort(order) };
}

export function calendarPage({ me, collections, groups, entries, now, month }) {
  const dated = collections.filter(c => c.fields.some(f => f.name === (c.dates ?? 'published'))), { days, undated } = plan(entries.filter(e => dated.some(c => c.name === e.collection)));
  const first = Date.parse(`${month}-01`), [y, m] = month.split('-').map(Number), length = new Date(Date.UTC(y, m, 0)).getUTCDate(), today = iso(now), to = n => iso(Date.UTC(y, m - 1 + n, 1)).slice(0, 7);
  const starts = dated.find(c => c.create), all = Array.from({ length }, (_, i) => first + i * DAY), any = all.some(t => days.has(iso(t)));
  const item = ({ e, how }, day) => html`<li class="${how}"><a href="${at(e)}">${titleOf(e)}</a> <span>${how === 'planned' ? html`<span class="tag ${day < today ? 'warm' : 'quiet'}">${day < today ? 'Planned, and past' : e.onSite && e.onSite !== 'off' ? 'Would move here' : 'Planned'}</span>${e.onSite === null && html` ${marks(e, groups)}`}` : marks(e, groups)}${how === 'scheduled' && e.mayEdit && !e.draft && me.may.includes('publish') && html` <a class="shift" href="/cms/quick/${e.collection}/${e.slug}" aria-label="Change the date of ${titleOf(e)}">Change date</a>`}</span></li>`;
  return shell({ me, collections, groups, active: '/cms/calendar', title: monthName(first), tools: html`<nav class="row" aria-label="Months"><a href="/cms/calendar?month=${to(-1)}">Earlier</a><a href="/cms/calendar">This month</a><a href="/cms/calendar?month=${to(1)}">Later</a></nav>`, body: html`
${!any && html`<p class="note">Nothing is dated this month.</p>`}
<div class="week" aria-hidden="true">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => html`<span>${d}</span>`)}</div>
<ol class="month starts-${(new Date(first).getUTCDay() + 6) % 7}">${all.map(t => { const day = iso(t), list = days.get(day) ?? []; return html`<li class="${[!list.length && 'empty', day === today && 'today'].filter(Boolean).join(' ')}"><h2><time datetime="${day}"><span aria-hidden="true">${new Date(t).getUTCDate()}</span><span class="sr">${longDate(t)}${day === today && ', today'}</span></time>${starts && day >= today && html`<a class="new" href="/cms/new/${starts.name}?on=${day}" aria-label="New ${starts.one.toLowerCase()} for ${longDate(t)}">+</a>`}</h2>${list.length > 0 && html`<ul>${list.map(x => item(x, day))}</ul>`}</li>`; })}</ol>
<p class="note">Dates are in UTC. "Planned" is a draft's own date: it counts only once the draft is published.</p>
${undated.length > 0 && html`<section class="tidy"><h2>Drafts with no date</h2><ul class="lines">${undated.map(e => html`<li><a href="${at(e)}">${titleOf(e)}</a> <span>${marks(e, groups)}</span></li>`)}</ul></section>`}` });
}
