/* cms.inator: the back office's pages: the dashboard, lists of content, people, roles, and activity. Plain HTML, links,
   and forms, with no browser JavaScript. What's shown was already narrowed to what this person may see. */
import { html } from '../html.js';
import { PERMISSIONS } from '../content/groups.js';
import { MAX_AT_ONCE } from './content.js';
import { LOOK } from './pages.js';

export const MAY = { 'open-drafts': 'Write drafts', 'edit-others': 'Edit others\' work', 'mark-ready': 'Approve', publish: 'Publish', 'manage-people': 'Manage people, roles, and settings' };
export const titleOf = e => String(e.values.title ?? e.values.name ?? e.values.label ?? e.slug);
const day = v => { const t = typeof v === 'number' ? v : Date.parse(String(v ?? '')); return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
const hidden = (name, value) => html`<input type="hidden" name="${name}" value="${value}">`;
const at = e => `/cms/edit/${e.collection}/${e.slug}`;

export function shell({ me, collections, groups, active, title, tools, body, error }) {
  const link = (to, label) => html`<li><a href="${to}"${active === to && html` aria-current="page"`}>${label}</a></li>`, admin = me.may.includes('manage-people');
  const plain = collections.filter(c => !['groups', 'settings'].includes(c.name));
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<link rel="stylesheet" href="/account/admin.css">${LOOK}</head><body><nav class="side" aria-label="CMS"><a class="home" href="/">View the site</a>
<ul>${link('/cms/', 'Dashboard')}</ul>${plain.length > 0 && html`<h2>Content</h2><ul>${plain.map(c => link(`/cms/content/${c.name}`, c.label))}${link('/cms/media', 'Pictures')}</ul>`}
${admin && html`<h2>Running it</h2><ul>${link('/account/people', 'People')}${collections.some(c => c.name === 'groups') && link('/cms/roles', 'Roles')}${collections.length > 0 && link('/cms/activity', 'Activity')}${collections.some(c => c.name === 'settings') && link('/cms/edit/settings/site', 'Settings')}</ul>`}
<p class="me"><a href="/you/">${me.person.name || 'Your account'}</a><span>${me.groups.length ? me.granted.map(g => groups.get(g)?.label ?? g).join(', ') : 'No role yet'}</span></p></nav>
<main><header><h1>${title}</h1>${tools}</header>${error && html`<p class="error" role="alert">${error}</p>`}${body}</main></body></html>`;
}

/** Where an entry stands: [word, tone]. */
export function standingOf(e) {
  if (e.trashed) return ['In the trash', 'quiet'];
  if (e.onSite === null) return { draft: ['Draft', 'quiet'], review: ['In review', 'warm'], ready: ['Approved', 'good'] }[e.draft?.stage ?? 'draft'];
  return { published: ['Published', 'good'], scheduled: [`Scheduled for ${day(e.values.published)}`, 'cool'], off: ['Off the site', 'quiet'] }[e.onSite];
}
const tag = ([word, tone]) => html`<span class="tag ${tone}">${word}</span>`;
const marks = (e, groups) => html`${tag(standingOf(e))}${e.onSite && e.draft && html` ${tag([{ draft: 'Changes drafted', review: 'Changes in review', ready: 'Changes approved' }[e.draft.stage], 'warm'])}`}${e.visibility === 'unlisted' && html` ${tag(['Unlisted', 'cool'])}`}${e.visibility === 'groups' && html` ${tag([`Only ${e.groups.map(g => groups.get(g)?.label ?? g).join(', ') || 'nobody'}`, 'lock'])}`}`;

export function dashboard({ me, collections, groups, entries, now }) {
  const can = p => me.may.includes(p), articles = entries.filter(e => e.collection === 'articles').length ? entries.filter(e => e.collection === 'articles') : entries;
  const waiting = entries.filter(e => e.draft && e.draft.stage !== 'draft' && e.mayEdit), mine = entries.filter(e => e.draft && e.mine), soon = entries.filter(e => e.onSite === 'scheduled');
  const latest = articles.filter(e => e.onSite === 'published' && e.values.published).sort((a, b) => Date.parse(b.values.published) - Date.parse(a.values.published)).slice(0, 5);
  const rows = (list, none) => list.length ? html`<ul class="lines">${list.map(e => html`<li><a href="${at(e)}">${titleOf(e)}</a> <span>${marks(e, groups)}</span>${e.note && html`<p class="said"><strong>${e.note.by}${{ return: ' sent it back', submit: ' asked for a review', approve: ' approved it' }[e.note.action] ?? ''}:</strong> ${e.note.text.length > 160 ? e.note.text.slice(0, 157) + '…' : e.note.text}</p>`}</li>`)}</ul>` : html`<p class="note">${none}</p>`;
  const n = (label, count, to) => html`<li><a href="${to}"><strong>${count}</strong> ${label}</a></li>`, first = collections.find(c => c.name === 'articles') ?? collections[0], to = q => `/cms/content/${first?.name}${q}`;
  return shell({ me, collections, groups, active: '/cms/', title: `Hello${me.person.name ? `, ${me.person.name.split(' ')[0]}` : ''}`, tools: first?.create && html`<a class="main" href="/cms/new/${first.name}">New ${first.one.toLowerCase()}</a>`, body: html`
${!me.person.name && html`<p class="error">Add your name on <a href="/you/">your profile</a>, so your edits carry it.</p>`}
<ul class="counts">${n('published', articles.filter(e => e.onSite === 'published').length, to('?status=published'))}${n('in review', articles.filter(e => e.draft?.stage === 'review').length, to('?status=review'))}${n('drafts', articles.filter(e => e.draft?.stage === 'draft').length, to('?status=draft'))}${n('scheduled', articles.filter(e => e.onSite === 'scheduled').length, to('?status=scheduled'))}</ul>
<div class="panels">${(can('edit-others') || can('mark-ready')) && html`<section><h2>Waiting for you</h2>${rows(waiting, 'Nothing is waiting for review.')}</section>`}
<section><h2>Your work in progress</h2>${rows(mine, 'No drafts. A good day to start one.')}</section>
<section><h2>Coming up</h2>${rows(soon, 'Nothing is scheduled.')}</section><section><h2>Latest on the site</h2>${rows(latest, 'Nothing is published yet.')}</section></div>` });
}

export function contentPage({ me, collections, groups, entries, of, ask, result, error }) {
  const every = entries.filter(e => e.collection === of.name), bin = ask.status === 'trash', trashed = every.filter(e => e.trashed).length, all = every.filter(e => e.trashed === bin), has = f => of.fields.some(x => x.name === f), flat = s => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const named = (collection, id) => { const e = entries.find(x => x.collection === collection && x.slug === id); return e ? titleOf(e) : id; };
  const holds = (e, f, v) => [].concat(e.values[f] ?? []).map(String).includes(v), dated = has('published'), words = flat(ask.q ?? '').split(/\s+/).filter(Boolean);
  const STATUS = { published: ['Published', e => e.onSite === 'published'], scheduled: ['Scheduled', e => e.onSite === 'scheduled'], off: ['Off the site', e => e.onSite === 'off'], draft: ['Drafts', e => e.draft?.stage === 'draft'], review: ['In review', e => e.draft?.stage === 'review'], ready: ['Approved', e => e.draft?.stage === 'ready'], restricted: ['Restricted', e => e.visibility === 'groups'], mine: ['Mine', e => e.mine], ...((trashed > 0 || bin) && { trash: [`Trash (${trashed})`, () => true] }) };
  const test = Object.hasOwn(STATUS, ask.status ?? '') ? STATUS[ask.status][1] : () => true;
  const shown = all.filter(e => test(e) && (!ask.tag || holds(e, 'tags', ask.tag)) && (!ask.author || holds(e, 'authors', ask.author)) && words.every(w => flat(titleOf(e) + ' ' + e.slug + ' ' + (e.values.excerpt ?? e.values.summary ?? '')).includes(w)));
  const sort = ask.sort ?? (dated ? 'newest' : 'title'), when = e => Date.parse(e.values.published ?? '') || (e.onSite === null ? Infinity : 0);
  shown.sort((a, b) => (sort === 'title' ? 0 : (when(b) === when(a) ? 0 : when(b) > when(a) ? 1 : -1) * (sort === 'oldest' ? -1 : 1)) || titleOf(a).localeCompare(titleOf(b)));
  // Several at once, for those who may publish. One with a draft waiting can't be ticked: this never publishes a draft.
  const bulk = me.may.includes('publish') && has('draft'), mayPick = e => bulk && e.sha && !e.draft && e.mayEdit, link = more => '?' + new URLSearchParams(Object.entries({ ...ask, ...more }).filter(([, v]) => v));
  const DO = bin ? [['untrash', 'Take out of the trash']] : [...(has('tags') ? [['tag', 'Add a tag'], ['untag', 'Remove a tag']] : []), ['unpublish', 'Take off the site'], ['republish', 'Put back on the site'], ['trash', 'Move to trash']];
  const ticked = new Set(ask.all ? shown.filter(mayPick).slice(0, MAX_AT_ONCE) : []);
  const select = (name, label, options) => html`<label>${label} <select name="${name}"><option value="">Any</option>${options.map(([v, l]) => html`<option value="${v}"${ask[name] === v && html` selected`}>${l}</option>`)}</select></label>`;
  const used = f => [...new Set(all.flatMap(e => [].concat(e.values[f] ?? []).map(String)))].map(v => [v, named(f === 'authors' ? 'people' : f, v)]).sort((a, b) => a[1].localeCompare(b[1]));
  const count = id => entries.filter(e => e.collection === 'articles' && holds(e, 'tags', id)).length;
  return shell({ me, collections, groups, active: `/cms/content/${of.name}`, title: of.label, error, tools: of.create && html`<a class="main" href="/cms/new/${of.name}">New ${of.one.toLowerCase()}</a>`, body: html`
${result && html`<div class="result" role="status">${result.done.length > 0 && html`<p><strong>${result.done.length === 1 ? 'Done' : `${result.done.length} done`}:</strong> ${result.done.join(', ')}</p>`}${result.not.length > 0 && html`<p><strong>Not changed:</strong></p><ul>${result.not.map(n => html`<li>${n.title}: ${n.why}</li>`)}</ul>`}</div>`}
${bin && html`<p>These aren't on the site, and keep their history and their address. Taking one out leaves it off the site until someone puts it back.</p>`}
<form class="filter" role="search"><label>Find <input type="search" name="q" value="${ask.q ?? ''}"></label>${select('status', 'Status', Object.entries(STATUS).map(([k, [l]]) => [k, l]))}
${has('tags') && select('tag', 'Tag', used('tags'))}${has('authors') && select('author', 'Author', used('authors'))}
<label>Sort <select name="sort">${[...(dated ? [['newest', 'Newest'], ['oldest', 'Oldest']] : []), ['title', 'Title']].map(([v, l]) => html`<option value="${v}"${sort === v && html` selected`}>${l}</option>`)}</select></label><button>Show</button>${Object.values(ask).some(Boolean) && html` <a href="/cms/content/${of.name}">Clear</a>`}</form>
<p class="note" role="status">${shown.length === all.length ? `${all.length} in all` : `${shown.length} of ${all.length}`}</p>
${shown.length > 0 && html`${bulk && html`<form method="post" id="several" class="filter bulk"><label>With the ticked ones <select name="action"><option value="">Choose…</option>${DO.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
${!bin && has('tags') && html`<label>Tag <select name="tag"><option value="">None</option>${entries.filter(e => e.collection === 'tags' && !e.trashed).map(e => [e.slug, titleOf(e)]).sort((a, b) => a[1].localeCompare(b[1])).map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>`}<button>Do it</button> ${ask.all ? html`<a href="${link({ all: '' })}">Tick none</a>` : html`<a href="${link({ all: '1' })}">${shown.filter(mayPick).length > MAX_AT_ONCE ? `Tick the first ${MAX_AT_ONCE}` : 'Tick all'}</a>`}</form>`}
<div class="scroll"><table><thead><tr>${bulk && html`<th scope="col"><span class="sr">Tick</span></th>`}<th scope="col">Title</th><th scope="col">Status</th>${has('authors') && html`<th scope="col">Authors</th>`}${has('tags') && html`<th scope="col">Tags</th>`}${dated && html`<th scope="col">Date</th>`}${of.name === 'tags' && html`<th scope="col">Articles</th>`}<th scope="col"><span class="sr">History</span></th></tr></thead>
<tbody>${shown.map(e => html`<tr>${bulk && html`<td class="pick">${mayPick(e) && html`<input type="checkbox" form="several" name="pick" value="${e.sha} ${e.slug}" aria-label="${titleOf(e)}"${ticked.has(e) && html` checked`}>`}</td>`}<th scope="row"><a href="${at(e)}">${titleOf(e)}</a>${!e.mayEdit && !e.trashed && html` <span class="note">read only</span>`}</th><td>${marks(e, groups)}</td>${has('authors') && html`<td>${[].concat(e.values.authors ?? []).map(a => named('people', String(a))).join(', ')}</td>`}
${has('tags') && html`<td>${[].concat(e.values.tags ?? []).map((t, i) => html`${i > 0 && ', '}<a href="?tag=${t}">${named('tags', String(t))}</a>`)}</td>`}${dated && html`<td class="date">${day(e.values.published)}</td>`}${of.name === 'tags' && html`<td><a href="/cms/content/articles?tag=${e.slug}">${count(e.slug)}</a></td>`}<td><a href="/cms/history/${e.collection}/${e.slug}" aria-label="History of ${titleOf(e)}">History</a></td></tr>`)}</tbody></table></div>`}` });
}

export const renamePage = ({ me, collections, groups, of, entry, to, others = [], problem, error }) => { const [before, after] = of.address.split('{slug}'); return shell({ me, collections, groups, active: `/cms/content/${of.name}`, title: 'Change the address', error, body: html`
<p><a href="/cms/edit/${of.name}/${entry.slug}">Back to the ${of.one.toLowerCase()}</a></p>
${problem ? '' : html`<form method="post" class="address"><input type="hidden" name="sha" value="${entry.sha}"><label for="to">New address</label><p>${before}<input id="to" name="to" value="${to}" required maxlength="200" autocomplete="off" spellcheck="false">${after}</p>
<p class="note">Small letters, numbers, and hyphens. The old address, ${before}${entry.slug}${after}, sends readers to the new one, so links to it still work. This changes the site straight away.</p>
${others.length > 0 && html`<p>${others.length === 1 ? 'One other entry uses it, and changes' : `${others.length} other entries use it, and change`} in the same step:</p><ul>${others.map(o => html`<li><a href="${at(o)}">${o.title}</a></li>`)}</ul>`}<button>Change it</button></form>`}` }); };

export function mediaPage({ me, collections, groups, pictures, ask, error, removed }) {
  const tidy = ask.show === 'unused' && ['edit-others', 'publish'].every(p => me.may.includes(p));
  const figures = p => p.uses.map(u => u.figure).filter(Boolean), flat = s => s.toLowerCase();
  const SHOW = { unused: ['Not used anywhere', p => !p.uses.length], alt: ['Missing alt text', p => figures(p).some(f => !f.alt)], credit: ['Missing a credit', p => figures(p).some(f => !f.credit)], draft: ['Only in a draft', p => p.draft] };
  const test = Object.hasOwn(SHOW, ask.show ?? '') ? SHOW[ask.show][1] : () => true, q = flat(ask.q ?? '').trim();
  const shown = pictures.filter(p => test(p) && (!q || flat([p.label, p.name, ...p.uses.map(u => u.title), ...figures(p).flatMap(f => Object.values(f))].join(' ')).includes(q)));
  return shell({ me, collections, groups, active: '/cms/media', title: 'Pictures', error, body: html`${removed > 0 && html`<p class="result" role="status">${removed === 1 ? 'One picture deleted' : `${removed} pictures deleted`}.</p>`}
<p>Every picture in the entries you can open. To add one, use <strong>Figure</strong> in an entry's text, or its <strong>Cover</strong> field. Where a photo was taken is removed.</p>
<form class="filter" role="search"><label>Find <input type="search" name="q" value="${ask.q ?? ''}"></label><label>Show <select name="show"><option value="">All</option>${Object.entries(SHOW).map(([k, [l]]) => html`<option value="${k}"${ask.show === k && html` selected`}>${l}</option>`)}</select></label><button>Show</button>${(q || ask.show) && html` <a href="/cms/media">Clear</a>`}</form>
<p class="note" role="status">${shown.length === pictures.length ? `${pictures.length} in all` : `${shown.length} of ${pictures.length}`}</p>
${tidy && shown.length > 0 && html`<form method="post" id="tidy" class="tidy"><p>Tick the ones to delete, up to 20 at a time. The site's history keeps them, and bringing back an old version of an entry brings back its pictures.</p><label><input type="checkbox" name="sure" value="1" required> Yes, delete the ticked ones</label> <button>Delete</button></form>`}
<ul class="pictures">${shown.map(p => { const f = figures(p)[0]; return html`<li><a class="shot" href="${p.url}"><img src="${p.url}" alt="${f?.alt || p.label}" loading="lazy"></a><div><h2>${tidy ? html`<label><input type="checkbox" name="pick" value="${p.name}" form="tidy"> ${p.label}</label>` : p.label}</h2>
<p class="note">${[p.dimensions && `${p.dimensions.width} × ${p.dimensions.height}`, p.size && `${Math.max(1, Math.round(p.size / 1024))} KB`, f?.credit, f?.licence].filter(Boolean).join(' · ')}</p>
<p>${p.draft && tag(['Only in a draft', 'warm'])} ${figures(p).some(f => !f.alt) && tag(['No alt text', 'lock'])} ${figures(p).some(f => !f.credit) && tag(['No credit', 'lock'])}</p>
<p class="note">${p.uses.length ? html`Used in ${p.uses.map((u, i) => html`${i > 0 && ', '}<a href="${at(u)}">${u.title}</a>`)}` : 'Not used anywhere, so it isn\'t on the site'}</p></div></li>`; })}</ul>` });
}

export function rolesPage({ me, collections, groups, entries, people }) {
  const can = (g, p) => (g.may.includes(p) ? 'Yes' : groups.permissions([g.id]).includes(p) ? 'Included' : ''), drafts = entries.filter(e => e.collection === 'groups' && e.draft);
  return shell({ me, collections, groups, active: '/cms/roles', title: 'Roles', tools: html`<a class="main" href="/cms/new/groups">New role</a>`, body: html`
<p>What each role may do in the CMS, and which private area it opens. A role can include others, and then has everything they have. Changes work as soon as they're published.</p>
${drafts.length > 0 && html`<p class="error">Changed, but not published yet: ${drafts.map((e, i) => html`${i > 0 && ', '}<a href="${at(e)}">${titleOf(e)}</a>`)}</p>`}
<div class="scroll"><table class="matrix"><thead><tr><th scope="col">Role</th>${PERMISSIONS.map(p => html`<th scope="col">${MAY[p]}</th>`)}<th scope="col">Private area</th><th scope="col">People</th></tr></thead>
<tbody>${groups.list.map(g => { const inIt = people.filter(p => p.granted.includes(g.id)); return html`<tr><th scope="row"><a href="/cms/edit/groups/${g.id}">${g.label}</a><p class="note">${g.description}</p>${g.includes.length > 0 && html`<p class="note">Includes ${g.includes.map(i => groups.get(i).label).join(', ')}</p>`}</th>
${PERMISSIONS.map(p => { const c = can(g, p); return html`<td class="${c.toLowerCase()}">${c ? html`<span aria-hidden="true">✓</span> ${c === 'Included' ? html`<small>included</small>` : html`<span class="sr">Yes</span>`}` : html`<span class="sr">No</span>`}</td>`; })}
<td>${g.gate ? html`<a href="${g.gate}">${g.gate}</a>` : html`<span class="note">none</span>`}</td><td>${inIt.length ? inIt.map(p => p.name || p.emails[0]).join(', ') : html`<span class="note">nobody</span>`}</td></tr>`; })}</tbody></table></div>
<h2>On a single article</h2><p>Each entry can narrow or widen this for itself: <strong>Who can read it</strong> keeps it for a role, and <strong>Also edited by</strong> lets a person or a role change it. Both are in the editor.</p>` });
}

/** One person: what they may do, which private areas open for them, and what they can read, open, and change. */
export function personPage({ me, collections, groups, who, entries, error }) {
  const name = who.person.name || who.emails[0], yes = (v, word = 'Yes') => (v ? html`<td class="yes"><span aria-hidden="true">✓</span> ${word}</td>` : html`<td><span class="note">No</span></td>`);
  const kept = entries.filter(e => e.visibility === 'groups'), rest = entries.filter(e => e.visibility !== 'groups'), theirs = rest.filter(e => e.edit), all = who.may.includes('edit-others'), draws = who.may.includes('open-drafts');
  const why = e => { const g = e.groups.filter(id => who.groups.includes(id)).map(id => groups.get(id).label); return e.read || e.open ? (g.length ? `In ${g.join(' and ')}` : who.may.includes('manage-people') && e.open ? 'Manages people' : 'Wrote it, or named as an editor') : `Only for ${e.groups.map(id => groups.get(id)?.label ?? id).join(', ')}`; };
  return shell({ me, collections, groups, active: '/account/people', title: name, error, body: html`
<p><a href="/account/people">Everyone</a> · <span class="note">${who.emails.join(', ')}</span></p>
<div class="panels"><section><h2>Roles</h2>${who.granted.length ? html`<p>${who.granted.map(g => groups.get(g)?.label ?? g).join(', ')}</p>` : html`<p class="note">None. They can read what's public.</p>`}
<h2>May</h2>${who.may.length ? html`<ul>${who.may.map(p => html`<li>${MAY[p]}</li>`)}</ul>` : html`<p class="note">Nothing in the CMS.</p>`}</section>
<section><h2>Private areas</h2>${groups.list.some(g => g.gate) ? html`<ul>${groups.list.filter(g => g.gate).map(g => html`<li>${g.label}: ${groups.mayRead(g.gate, who.granted) ? html`<strong>open</strong>` : html`<span class="note">closed</span>`}</li>`)}</ul>` : html`<p class="note">This site has none.</p>`}
<h2>Can change</h2>${all ? html`<p>Anyone's work, except where a list needs another permission.</p>` : theirs.length ? html`<ul>${theirs.map(e => html`<li><a href="${at(e)}">${titleOf(e)}</a></li>`)}</ul>` : html`<p class="note">${draws ? 'Nothing yet.' : 'Nothing.'}</p>`}</section></div>
<h2 class="over">Restricted entries</h2>${kept.length ? html`<div class="scroll"><table class="matrix"><thead><tr><th scope="col">Entry</th><th scope="col">Read on the site</th><th scope="col">Open in the CMS</th><th scope="col">Change</th><th scope="col">Why</th></tr></thead>
<tbody>${kept.map(e => html`<tr><th scope="row"><a href="${at(e)}">${titleOf(e)}</a></th>${e.read === null ? html`<td><span class="note">Not on the site</span></td>` : yes(e.read)}${yes(e.open)}${yes(e.edit)}<td class="note">${why(e)}</td></tr>`)}</tbody></table></div>` : html`<p class="note">There are none. Everything on the site is public.</p>`}
${who.person.id === me.person.id ? html`<p class="note">This is you. To close your account, use <a href="/you/access/">your You page</a>.</p>` : html`<details class="add"><summary>Remove ${name}</summary><p>This signs them out everywhere, and removes their name, ways to sign in, roles, and notes. It can't be undone. What they wrote stays, with their name in its history, and so does their public page. They could make a new account, but it would have no roles.</p>
<form method="post" action="/account/people/${who.person.id}"><label><input type="checkbox" name="sure" value="1" required> Yes, remove ${name}</label> <button>Remove</button></form></details>`}` });
}

export const peoplePage = ({ me, collections, people, groups, error }) => shell({ me, collections, groups, active: '/account/people', title: 'People', error, body: html`
<details class="add"${error && html` open`}><summary>Add someone</summary><form method="post" action="/account/people" class="filter"><label>Name <input name="name" required maxlength="100"></label><label>Email <input name="email" type="email" required></label>
<label>Role <select name="group"><option value="">None yet</option>${groups.list.map(g => html`<option value="${g.id}">${g.label}</option>`)}</select></label><button>Add</button></form><p class="note">They sign in with that address, and find their role waiting. No email is sent.</p></details>
<p>Choose a name to see exactly what that person can read and change. Choose each person's roles here. A change works at once. Some roles include others; those are listed too.</p>
<ul class="people">${people.map(p => { const all = groups.expand(p.granted), name = p.name || p.emails[0], may = groups.permissions(p.granted); return html`<li><h2><a href="/account/people/${p.id}">${p.name || '(no name yet)'}</a> <span class="note">${p.emails.join(', ')}</span></h2>
<div class="row" role="group" aria-label="Roles for ${name}">${groups.list.map(g => { const on = p.granted.includes(g.id); return html`<form method="post" action="/account/people">${hidden('person', p.id)}${hidden('group', g.id)}${hidden('on', on ? '' : '1')}<button aria-pressed="${on}">${g.label}</button></form>`; })}</div>
<p class="note">Can read: ${all.length ? all.map(id => groups.get(id).label).join(', ') : 'public pages only'}${may.length > 0 && html`. May: ${may.map(m => MAY[m].toLowerCase()).join(', ')}`}</p>
<form method="post" action="/account/people" class="row">${hidden('person', p.id)}<label for="entry-${p.id}">Their byline</label><input id="entry-${p.id}" name="entry" value="${p.entry ?? ''}" placeholder="none"> <button aria-label="Save the byline for ${name}">Save</button></form></li>`; })}</ul>` });

const DID = { grant: ['gave', 'the role'], revoke: ['removed', 'from the role'], 'set-entry': ['linked', 'to the byline'], 'add-method': ['added for', 'the sign-in'], 'remove-method': ['removed for', 'the sign-in'], 'add-person': ['added', ''], 'remove-person': ['removed', ''], 'close-account': ['closed', ''] };
const WORK = { start: 'started a draft of', submit: 'asked for a review of', approve: 'approved', return: 'sent back', publish: 'published', discard: 'discarded the draft of', unpublish: 'took off the site', republish: 'put back on the site', trash: 'moved to the trash', untrash: 'took out of the trash', rename: 'changed the address of', tag: 'tagged', untag: 'took a tag off', 'delete-picture': 'deleted the picture' };
const workOf = (l, titles) => html`${WORK[l.action] ?? l.action} ${l.collection ? html`<a href="${at(l)}">${titles.get(`${l.collection}/${l.slug}`) ?? l.slug}</a>` : html`<strong>${l.slug}</strong>`}${l.detail && html` (${l.action === 'rename' ? 'it was' : 'the tag'} <strong>${l.detail}</strong>)`}`;
const whoDid = l => l.actor || (l.setup ? 'Setup' : l.actor_here ? 'Someone with no name yet' : 'Someone since removed');
export const activityPage = ({ me, collections, groups, log, more, show, page, titles = new Map() }) => shell({ me, collections, groups, active: '/cms/activity', title: 'Activity', body: html`<p>What's been done here, newest first. Each entry's history has its text at every step. Changes made on GitHub itself are there, not here.</p>
<form class="filter"><label>Show <select name="show">${[['', 'Everything'], ['content', 'Content'], ['people', 'People and roles']].map(([v, l]) => html`<option value="${v}"${show === v && html` selected`}>${l}</option>`)}</select></label><button>Show</button></form>
<div class="scroll"><table><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr></thead><tbody>${log.map(l => { if (l.kind === 'content') return html`<tr><td class="date"><time datetime="${new Date(l.at).toISOString()}">${new Date(l.at).toISOString().slice(0, 16).replace('T', ' ')} UTC</time></td><td>${whoDid(l)}</td><td>${workOf(l, titles)}</td></tr>`; const [verb, what] = DID[l.action] ?? [l.action, '']; return html`<tr><td class="date"><time datetime="${new Date(l.at).toISOString()}">${new Date(l.at).toISOString().slice(0, 16).replace('T', ' ')} UTC</time></td><td>${whoDid(l)}</td><td>${verb} ${l.action === 'close-account' ? 'their own account' : l.person || (l.person_here ? 'someone with no name yet' : 'someone since removed')} ${l.detail || !what ? what : l.person_here ? 'to no byline' : 'to a byline, or to none'} ${l.detail && html`<strong>${groups.get(l.detail)?.label ?? l.detail}</strong>`}</td></tr>`; })}</tbody></table></div>
${!log.length && html`<p class="note">Nothing yet.</p>`}<p>${page > 1 && html`<a href="?show=${show}&page=${page - 1}">Newer</a> `}${more && html`<a href="?show=${show}&page=${page + 1}">Older</a>`}</p>` });

export const STYLE = `:root{color-scheme:light dark;--bg:light-dark(#f4f5f3,#121719);--panel:light-dark(#fff,#1b2225);--ink:light-dark(#1a2529,#e8ebe9);--soft:light-dark(#566367,#a0adb0);--line:light-dark(#dcdfda,#2e393d);--accent:light-dark(#a33d15,#f2a071);--side:#12303d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:.95rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:grid;grid-template-columns:14rem minmax(0,1fr);min-height:100vh}
a{color:var(--accent)}:focus-visible{outline:3px solid var(--accent);outline-offset:2px}h1{font-size:1.6rem;margin:0}h2{font-size:1rem;margin:0 0 .6rem}
.side{background:var(--side);color:#dfe8ea;padding:1.25rem 0;display:flex;flex-direction:column}.side a{color:inherit;text-decoration:none;display:block;padding:.42rem 1.25rem}.side ul{list-style:none;margin:0;padding:0}.side h2{font-size:.72rem;letter-spacing:.09em;text-transform:uppercase;color:#9db4bc;padding:0 1.25rem;margin:1.4rem 0 .3rem}.side a:hover{background:#ffffff14}.side a[aria-current]{background:#ffffff1f;font-weight:600;box-shadow:inset 3px 0 #f2a071}.side .home{color:#9db4bc;margin-bottom:.6rem}.side .me{margin:auto 0 0;padding-top:2rem}.side .me span{display:block;padding:0 1.25rem;color:#9db4bc;font-size:.82rem}
main{padding:1.75rem 2rem 4rem;max-width:80rem;width:100%}header{display:flex;flex-wrap:wrap;gap:1rem;justify-content:space-between;align-items:center;margin-bottom:1.4rem}
button,input,select{font:inherit;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:.4rem .7rem}button{cursor:pointer}button:hover{border-color:var(--accent)}a.main{background:var(--accent);color:light-dark(#fff,#1a120d);text-decoration:none;font-weight:600;border-radius:6px;padding:.5rem 1rem}button[aria-pressed=true]{background:var(--accent);color:light-dark(#fff,#1a120d);border-color:transparent;font-weight:600}
.note,small{color:var(--soft);font-size:.85rem;font-weight:400;margin:.2rem 0}.error{border-left:4px solid var(--accent);background:var(--panel);padding:.6rem .9rem}
.counts{list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:1rem;padding:0;margin:0 0 1.5rem}.counts a{display:block;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:1rem 1.2rem;text-decoration:none;color:var(--soft)}.counts a:hover{border-color:var(--accent)}.counts strong{display:block;font-size:2rem;line-height:1.1;color:var(--ink);font-weight:650}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(21rem,1fr));gap:1rem}.panels section,.people>li,.add{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:1.1rem 1.25rem}.lines{list-style:none;margin:0;padding:0}.lines li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.2rem 1rem;padding:.5rem 0;border-top:1px solid var(--line)}.lines a{font-weight:600;text-decoration:none}.lines a:hover{text-decoration:underline}
.tag{display:inline-block;font-size:.76rem;font-weight:600;border-radius:99px;padding:.1rem .6rem;white-space:nowrap;background:var(--line)}.good{background:light-dark(#d9eedd,#1d4428);color:light-dark(#17512a,#bfeccb)}.warm{background:light-dark(#fce6c4,#50390f);color:light-dark(#6b4100,#ffdc9c)}.cool{background:light-dark(#dae8f5,#1c3b55);color:light-dark(#1b4670,#bfdcf7)}.lock{background:light-dark(#ebdff3,#40284f);color:light-dark(#542a70,#e2c6f3)}
.filter{display:flex;flex-wrap:wrap;gap:.6rem 1rem;align-items:center}.filter label{color:var(--soft);font-size:.85rem}.filter select,.filter input{font-size:.95rem;color:var(--ink);margin-left:.25rem;max-width:12rem}
.scroll{overflow-x:auto;background:var(--panel);border:1px solid var(--line);border-radius:10px;margin:0 0 1.5rem}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.65rem .9rem;vertical-align:top;border-top:1px solid var(--line)}thead th{border:0;font-size:.78rem;color:var(--soft);vertical-align:bottom}tbody th{font-weight:600;min-width:13rem}tbody th a{text-decoration:none}tbody th a:hover{text-decoration:underline}.date{white-space:nowrap;color:var(--soft)}.matrix td:is(.yes,.included){color:light-dark(#17512a,#bfeccb);font-weight:700}.matrix .included{opacity:.75}
.people{list-style:none;padding:0;display:grid;gap:1rem}.row{display:flex;flex-wrap:wrap;gap:.4rem;align-items:center}.row form{margin:0}.people .row{margin:.5rem 0}.add{margin-bottom:1rem}.add summary{cursor:pointer;font-weight:600}.add form{margin-top:.8rem}
.pictures{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(15rem,1fr));gap:1rem}.pictures li{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}.pictures img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:var(--line)}.pictures li>div{padding:.8rem 1rem}.pictures h2{margin:0}.pictures h2::first-letter{text-transform:uppercase}.pictures p{margin:.3rem 0}
:root[data-look=light]{color-scheme:light}:root[data-look=dark]{color-scheme:dark}:root[data-size=large]{font-size:112.5%}:root[data-size=largest]{font-size:131.25%}
.tidy{border:1px solid var(--line);border-radius:8px;padding:.75rem 1rem;margin:0 0 1rem}
.over{margin-top:1.5rem}
.said{flex-basis:100%;margin:0;font-size:.88rem;color:var(--soft)}
.result{background:var(--panel);border:1px solid var(--line);border-left:4px solid light-dark(#1d6b3a,#7fca97);border-radius:6px;padding:.6rem 1rem;margin-bottom:1rem}.result p,.result ul{margin:.2rem 0}.bulk{margin:0 0 .8rem}.pick{width:1%;padding-right:0}.address label{font-weight:600}.address input[name=to]{min-width:min(24rem,60vw)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(max-width:48rem){body{grid-template-columns:1fr;grid-template-rows:auto 1fr}.side ul{display:flex;flex-wrap:wrap}.side a{padding:.35rem 1rem}.side h2{margin:.5rem 0 0;padding:0 1rem}.side .me{padding-top:.5rem}main{padding:1.25rem 1rem 3rem}}`;
