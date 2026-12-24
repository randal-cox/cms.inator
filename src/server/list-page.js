/* cms.inator: the back office's lists of entries: one collection's, or everything. Plain HTML, links, and forms. */
import { html } from '../html.js';
import { PROBLEMS } from '../content/check.js';
import { MAX_AT_ONCE } from './content.js';
import { at, day, marks, shell } from './admin.js';
import { alike } from '../content/alike.js';
import { choose, COLUMNS, dateOf, glimpse, meant, tagsOf, queryOf, STATUS, titleOf } from './listing.js';

const PER_PAGE = 100;
const HIDDEN = ['roles', 'settings'];   // roles and settings have pages of their own
const wordsIn = e => ((e.text ?? '').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/\{[a-z]+ [^}]*\}/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

/** `of`: the collection, or null for everything. `views`: this person's saved lists. `problems`: see choose(). */
export function contentPage({ me, collections, groups, entries, of, ask, result, error, saved = '', views = [], problems = new Map(), gone = [], sent = null }) {
  const here = of ? `/cms/content/${of.name}` : '/cms/all', kinds = of ? [of] : collections.filter(c => !HIDDEN.includes(c.part)), has = f => kinds.some(c => (f === 'tags' ? c.tagged : c.fields.some(x => x.name === (f === 'date' ? c.dates : f))));
  const called = part => collections.find(c => c.part === part), aTag = called('tags')?.one ?? 'Tag', withA = w => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w.toLowerCase()}`;
  const mine = entries.filter(e => kinds.some(c => c.name === e.collection)), bin = ask.status === 'trash', titles = new Map(entries.map(e => [`${e.collection}/${e.slug}`, titleOf(e)]));
  const named = (collection, id) => titles.get(`${collection}/${id}`) ?? id, names = e => [...[].concat(e.values.authors ?? []).map(a => named(called('people')?.name, String(a))), ...tagsOf(e).map(t => named(called('tags')?.name, t))];
  const { shown: found, all, counts, sort } = choose({ entries: mine, ask, problems, called: names }), pages = Math.max(1, Math.ceil(found.length / PER_PAGE)), page = Math.min(pages, Math.max(1, Number.parseInt(ask.page, 10) || 1)), shown = found.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const near = ask.q && !found.length ? meant(mine, ask.q, names) : null;
  const link = more => { const s = queryOf({ ...ask, all: '', page: '', ...more }); return s ? '?' + s : here; };
  // Several at once, for those who may publish. One with a draft waiting can't be ticked: this never publishes a draft.
  const bulk = !!of && me.may.includes('publish') && has('draft'), mayPick = e => bulk && e.sha && !e.draft && e.mayEdit;
  const DO = bin ? [['untrash', 'Take out of the trash']] : [...(has('tags') ? [['tag', `Add ${withA(aTag)}`], ['untag', `Remove ${withA(aTag)}`]] : []), ['unpublish', 'Take off the site'], ['republish', 'Put back on the site'], ['trash', 'Move to trash']];
  const able = bulk ? shown.filter(mayPick) : [], sets = Math.ceil(able.length / MAX_AT_ONCE), nth = Number(ask.all) || 0;
  // What was refused as a whole keeps its ticks, so it can be put right and sent again.
  const ticked = new Set(sent ? able.filter(e => sent.slugs.includes(e.slug)) : nth ? able.slice((nth - 1) * MAX_AT_ONCE, nth * MAX_AT_ONCE) : []);
  const ticks = [...(ticked.size ? [html`<a href="${link({ page: ask.page })}">Tick none</a>`] : []), ...Array.from({ length: sets }, (_, i) => i + 1).filter(i => i !== nth || sent).map(i => html`<a href="${link({ page: ask.page, all: String(i) })}">${sets === 1 ? 'Tick all' : `Tick ${(i - 1) * MAX_AT_ONCE + 1} to ${Math.min(i * MAX_AT_ONCE, able.length)}`}</a>`)];
  const select = (name, label, options, none = 'Any') => html`<label>${label} <select name="${name}">${none && html`<option value="">${none}</option>`}${options.map(([v, l]) => html`<option value="${v}"${ask[name] === v && html` selected`}>${l}</option>`)}</select></label>`;
  const used = f => [...new Set(all.flatMap(e => (f === 'tags' ? tagsOf(e) : [].concat(e.values[f] ?? []).map(String))))].map(v => [v, named(called(f === 'authors' ? 'people' : f)?.name, v)]).sort((a, b) => a[1].localeCompare(b[1]));
  const main = called('articles'), count = id => entries.filter(e => e.collection === main?.name && !e.trashed && tagsOf(e).includes(id)).length;

  // Tags that look like one tag written two ways, each group with the one most used first. Only those this person could combine.
  const whom = e => JSON.stringify([e.visibility, [...e.groups].sort()]), twice = of?.part !== 'tags' || !me.may.includes('publish') || bin ? [] : alike(entries.filter(e => e.collection === of.name && e.onSite === 'published' && e.mayEdit && !e.draft && !e.trashed), titleOf)
    .map(g => g.map(e => [e, count(e.slug)]).sort((a, b) => b[1] - a[1]).map(([e]) => e)).flatMap(([keep, ...rest]) => rest.filter(e => whom(e) === whom(keep)).map(e => [e, keep]));

  const can = { kind: !of, authors: has('authors'), tags: has('tags'), date: has('date'), words: kinds.some(c => c.kind !== 'data'), address: kinds.some(c => c.address) };
  const usual = ['kind', 'authors', 'tags', 'date'], pick = from => Object.keys(COLUMNS).filter(c => can[c] && from.includes(c));
  if (ask.col && String(pick(ask.col)) === String(pick(usual))) ask = { ...ask, col: undefined };   // the form sends them all
  const cols = pick(ask.col ?? usual);
  const cell = { kind: e => collections.find(c => c.name === e.collection)?.one ?? '', authors: e => [].concat(e.values.authors ?? []).map(a => named(called('people')?.name, String(a))).join(', '),
    tags: e => tagsOf(e).map((t, i) => html`${i > 0 && ', '}<a href="${link({ tag: String(t) })}">${named(called('tags')?.name, t)}</a>`), date: e => day(dateOf(e)),
    words: e => (collections.find(c => c.name === e.collection)?.kind === 'data' ? '' : wordsIn(e).toLocaleString('en-GB')), address: e => (e.address ? html`<a href="${e.address}">${e.address}</a>` : '') };

  const tabs = Object.entries({ '': ['All'], ...STATUS }).filter(([k]) => k === '' || k === (ask.status ?? '') || counts[k] > 0 || (k === 'trash' && me.may.includes('edit-others')));
  const reads = [['everyone', 'Everyone'], ['unlisted', 'Anyone with the address'], ...groups.list.map(g => [g.id, `Only ${g.label}`])].filter(([v]) => v === ask.read || mine.some(e => (v === 'everyone' ? e.visibility === 'public' : v === 'unlisted' ? e.visibility === 'unlisted' : e.groups.includes(v))));
  const more = 'read from to problem col'.split(' ').some(k => ask[k]), asked = queryOf(ask, { keep: true }), theirs = views.filter(v => v.list === (of?.name ?? ''));
  const now = theirs.find(v => v.query === asked);
  return shell({ me, collections, groups, active: here, title: of?.label ?? 'Everything', error, tools: !of ? me.may.includes('publish') && html`<a class="main" href="/cms/replace">Find and replace</a>` : of.create && html`<a class="main" href="/cms/new/${of.name}">New ${of.one.toLowerCase()}</a>`, body: html`
${result && html`<div class="result" role="status" tabindex="-1" autofocus>${result.done.length > 0 && html`<p><strong>${result.did}${result.done.length > 1 && `, ${result.done.length} of them`}:</strong> ${result.done.join(', ')}</p>`}${result.not.length > 0 && html`<p><strong>Not changed:</strong></p><ul>${result.not.map(n => html`<li>${n.title}: ${n.why}</li>`)}</ul>`}</div>`}
${saved && html`<p class="result" role="status" tabindex="-1" autofocus>${saved}</p>`}
${theirs.length > 0 && html`<nav class="views" aria-label="Your views"><span class="note">Your views</span>${theirs.map(v => html`<a href="${here}?${v.query}"${v === now && html` aria-current="page"`}>${v.name}</a>`)}</nav>`}
<nav class="tabs" aria-label="Status">${tabs.map(([k, [l]]) => html`<a href="${link({ status: k })}"${(ask.status ?? '') === k && html` aria-current="page"`}>${l} <span class="n">${counts[k]}</span></a>`)}</nav>
${bin && html`<p>These aren't on the site, and keep their history and their address. Taking one out leaves it off the site until someone puts it back.</p>`}
${twice.length > 0 && html`<div class="result"><p>${twice.length === 1 ? 'These look like the same one' : 'Some of these look like the same one'}, written two ways:</p><ul>${twice.map(([e, keep]) => html`<li>“${titleOf(e)}” and “${titleOf(keep)}”. <a href="/cms/combine/${of.name}/${e.slug}?to=${keep.slug}">Combine “${titleOf(e)}” into “${titleOf(keep)}”</a></li>`)}</ul></div>`}
<form class="filter" role="search">${ask.status && html`<input type="hidden" name="status" value="${ask.status}">`}<label>Find <input type="search" name="q" value="${ask.q ?? ''}"></label>${!of && select('kind', 'Kind', kinds.map(c => [c.name, c.label]))}
${has('tags') && select('tag', aTag, used('tags'))}${has('authors') && select('author', 'Author', used('authors'))}
<label>Sort <select name="sort"><option value="">${ask.q ? 'Best match' : 'Usual'}</option>${[...(has('date') ? [['newest', 'Newest'], ['oldest', 'Oldest']] : []), ['title', 'Title']].map(([v, l]) => html`<option value="${v}"${ask.sort === v && html` selected`}>${l}</option>`)}</select></label><button>Show</button>${asked && html` <a href="${here}">Clear</a>`}
<details class="more"${more && html` open`}><summary>More filters and columns</summary><div class="filter">${reads.length > 1 && select('read', 'Read by', reads)}${has('date') && html`<label>Dated from <input type="date" name="from" value="${ask.from ?? ''}"></label><label>to <input type="date" name="to" value="${ask.to ?? ''}"></label>`}
${select('problem', 'To fix', Object.entries(PROBLEMS).map(([k, [l]]) => [k, l]), 'Anything or nothing')}</div><fieldset class="filter"><legend>Columns</legend>${Object.entries(COLUMNS).filter(([c]) => can[c]).map(([c, l]) => html`<label><input type="checkbox" name="col" value="${c}"${cols.includes(c) && html` checked`}> ${c === 'tags' ? called('tags')?.label ?? l : l}</label>`)}</fieldset></details></form>
<p class="note" role="status">${found.length === all.length ? `${all.length} in all` : `${found.length} of ${all.length}`}${pages > 1 && `. Page ${page} of ${pages}`}${near && html`. Did you mean <a href="${link({ q: near })}">${near}</a>?`}${ask.problem && '. Only what\'s on the site or scheduled, and yours to change, is checked.'}</p>
${shown.length > 0 && html`${bulk && html`<form method="post" id="several" class="filter bulk"><span class="note first">Tick some to change them together.</span><span class="does"><label>With the ticked ones <select name="action" required><option value="">Choose…</option>${DO.map(([v, l]) => html`<option value="${v}"${sent?.action === v && html` selected`}>${l}</option>`)}</select></label>
${!bin && has('tags') && html`<label>${aTag} <select name="tag"><option value="">None</option>${entries.filter(e => e.collection === called('tags')?.name && !e.trashed).map(e => [e.slug, titleOf(e)]).sort((a, b) => a[1].localeCompare(b[1])).map(([v, l]) => html`<option value="${v}"${sent?.tag === v && html` selected`}>${l}</option>`)}</select></label>`}<button>Do it</button></span> ${ticks.map((t, i) => html`${i > 0 && ' '}${t}`)}${sets > 1 && html` <span class="note">Up to ${MAX_AT_ONCE} at a time.</span>`}</form>`}
<div class="scroll" tabindex="0" role="region" aria-label="${of?.label ?? 'Everything'}"><table class="list"><thead><tr>${bulk && html`<th scope="col"><span class="sr">Tick</span></th>`}<th scope="col">Title</th><th scope="col">Status</th>${cols.map(c => html`<th scope="col">${c === 'tags' ? called('tags')?.label ?? COLUMNS[c] : COLUMNS[c]}</th>`)}${of?.part === 'tags' && main && html`<th scope="col">${main.label}</th>`}<th scope="col"><span class="sr">More</span></th></tr></thead>
<tbody>${shown.map(e => { const g = glimpse(e, ask.q), found = ask.problem ? (problems.get(`${e.collection}/${e.slug}`) ?? []).filter(p => PROBLEMS[ask.problem]?.[1].test(p)) : []; return html`<tr>${bulk && html`<td class="pick">${mayPick(e) && html`<input type="checkbox" form="several" name="pick" value="${e.sha} ${e.slug}" aria-label="${titleOf(e)}"${ticked.has(e) && html` checked`}>`}</td>`}<th scope="row"><a href="${at(e)}">${titleOf(e)}</a>${!e.mayEdit && !e.trashed && html` <span class="note">read only</span>`}${g && html`<p class="note">${g.before}<mark>${g.word}</mark>${g.after}</p>`}${found.map(p => html`<p class="note">${p}</p>`)}</th><td>${marks(e, groups)}</td>${cols.map(c => html`<td class="${c}">${cell[c](e)}</td>`)}
${of?.part === 'tags' && main && html`<td><a href="/cms/content/${main.name}?tag=${e.slug}">${count(e.slug)}</a></td>`}<td><a href="/cms/history/${e.collection}/${e.slug}" aria-label="History of ${titleOf(e)}">History</a>${mayPick(e) && e.onSite && !e.trashed && of.part !== 'tags' && html` <a href="/cms/quick/${e.collection}/${e.slug}" aria-label="Quick edit of ${titleOf(e)}">Quick&nbsp;edit</a>`}</td></tr>`; })}</tbody></table></div>
${pages > 1 && html`<nav class="row pages" aria-label="Pages">${page > 1 && html`<a href="${link({ page: page > 2 ? String(page - 1) : '' })}">Previous page</a>`}${page < pages && html`<a href="${link({ page: String(page + 1) })}">Next page</a>`}</nav>`}`}
${now ? html`<form method="post" action="/cms/views" class="filter keep"><input type="hidden" name="remove" value="${now.id}"><input type="hidden" name="list" value="${of?.name ?? ''}"><span>This is your view "${now.name}".</span> <button>Delete the view</button></form>`
    : asked && html`<form method="post" action="/cms/views" class="filter keep"><input type="hidden" name="query" value="${asked}"><input type="hidden" name="list" value="${of?.name ?? ''}"><label>Keep this list as <input name="name" required maxlength="60" autocomplete="off"></label> <button>Save the view</button> <span class="note">Only you see your views.</span></form>`}
${gone.length > 0 && html`<section class="gone"><h2>Deleted on GitHub</h2><p>Their files are gone, but their history isn't. Whoever deleted one may have had a reason, so ask before bringing it back.</p>
<ul>${gone.map(e => html`<li><a href="/cms/history/${e.collection}/${e.slug}">${e.title}</a> <span class="note">by ${e.by}, ${day(e.at)}</span></li>`)}</ul></section>`}` });
}
