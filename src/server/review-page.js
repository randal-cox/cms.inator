/* cms.inator: the review queue, one draft at a time: what changed, in words, and what to do about it; and a quick edit of the few
   fields that change most. Plain HTML and forms, with no browser JavaScript. What's shown was already narrowed to what this person may see. */
import { splitFrontMatter } from '../content/frontmatter.js';
import { compareFields, compareText } from '../content/compare.js';
import { readFrontMatter, readYaml } from '../content/yaml.js';
import { longDate } from '../content/words.js';
import { html } from '../html.js';
import { at, marks, shell } from './admin.js';
import { titleOf } from './listing.js';

const one = e => `${e.collection}/${encodeURIComponent(e.slug)}`, LONG = 120;
/** The drafts waiting for this person to do something, in the order they were started. */
export const queueOf = (me, entries) => entries.filter(e => e.mayEdit && !e.trashed && (e.draft?.stage === 'review' ? me.may.includes('mark-ready') || me.may.includes('publish') : e.draft?.stage === 'ready' && me.may.includes('publish'))).sort((a, b) => a.draft.number - b.draft.number);

// Said in words as well as colour, for someone who can't see the colour.
const added = t => html`<ins><span class="sr">[added: </span>${t}<span class="sr">]</span></ins>`, removed = t => html`<del><span class="sr">[removed: </span>${t}<span class="sr">]</span></del>`;
const words = list => list.map(w => (w.kind === 'same' ? w.text : w.kind === 'added' ? added(w.text) : removed(w.text)));
function changedText(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].kind !== 'same') { out.push(html`<p>${parts[i].words ? words(parts[i].words) : parts[i].kind === 'added' ? added(parts[i].text) : removed(parts[i].text)}</p>`); continue; }
    let end = i; while (parts[end + 1]?.kind === 'same') end++;
    const run = parts.slice(i, end + 1).map(p => html`<p>${p.text}</p>`); i = end;
    out.push(run.length > 2 ? html`<details><summary>${run.length} paragraphs unchanged</summary>${run}</details>` : html`${run}`);
  }
  return out;
}
/** What a draft changes: its fields, then its text. All of it, for one that has never been on the site. */
function changesOf(of, before, after, named) {
  const split = t => (of.kind === 'data' ? { fm: readYaml(t), body: '' } : (({ frontMatter, body }) => ({ fm: readFrontMatter(frontMatter), body }))(splitFrontMatter(t)));
  const a = split(before ?? ''), b = split(after), { changes, unread } = compareFields(a.fm, b.fm), text = compareText(a.body, b.body);
  const say = (f, v) => (v == null || v === '' || (Array.isArray(v) && !v.length) ? '' : [].concat(v).map(x => (f?.widget === 'relation' ? named(f.collection, String(x)) : x === true ? 'yes' : x === false ? 'no' : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', '));
  const rows = changes.map(c => { const f = of.fields.find(x => x.name === c.name), was = say(f, c.before), is = say(f, c.after); return html`<dt>${f?.label ?? c.name}</dt><dd>${before === null ? is || 'nothing' : was && is && was.length + is.length > LONG ? changedText(compareText(was, is)) : html`${was && removed(was)} ${is && added(is)}`}</dd>`; });
  return html`${rows.length > 0 && html`<dl>${rows}</dl>`}${unread.length > 0 && html`<p class="note">Too complex to compare here: ${unread.join(', ')}. Its history shows the file itself.</p>`}
${before === null ? written(b.body) : text.some(p => p.kind !== 'same') ? changedText(text) : of.kind !== 'data' && html`<p class="note">The text itself is the same.</p>`}`;
}

/** The text of something new, to read through: its headings as headings, and everything else as it's written. With code in it, all of it is. */
const written = body => { const code = /^ {0,3}(```|~~~)/m.test(body); return body.split(/\n[ \t]*\n/).map(p => p.trim()).filter(Boolean).map(p => { const [, h] = (!code && /^#{1,6}[ \t]+(\S[^\n]*)$/.exec(p)) || []; return h ? html`<h3>${h}</h3>` : html`<p>${p}</p>`; }); };

const DID = { approve: ['Approved', e => e.draft?.stage === 'ready'], return: ['Sent back', e => e.draft?.stage === 'draft'], publish: ['Published', e => !e.draft && e.onSite !== null] };
/**
 * `now`: the entry being looked at, from the queue, and `seen`: what open() gives for it. Both null when there's nothing left.
 * `did` and `was`: what was done to the one before, said only if it still holds.
 */
export function reviewPage({ me, collections, groups, entries, queue, now, seen, did, was, error, note = '' }) {
  const i = queue.indexOf(now), of = now && collections.find(c => c.name === now.collection), named = (c, s) => { const e = entries.find(x => x.collection === c && x.slug === s); return e ? titleOf(e) : s; };
  const last = entries.find(e => `${e.collection}/${e.slug}` === was), done = !error && last && Object.hasOwn(DID, did ?? '') && DID[did][1](last) && html`<p class="result" role="status" tabindex="-1" autofocus>${DID[did][0]}: <a href="${at(last)}">${titleOf(last)}</a></p>`;
  const can = a => seen?.actions.includes(a), to = e => `/cms/review/${one(e)}`, saved = seen?.notes?.filter(n => n.text) ?? [];
  return shell({ me, collections, groups, active: '/cms/review', title: now ? titleOf(now) : 'Review', error, tools: now && html`<nav class="row" aria-label="Waiting">${i > 0 && html`<a href="${to(queue[i - 1])}">Previous</a>`}<span class="note">${i + 1} of ${queue.length} waiting</span>${i < queue.length - 1 && html`<a href="${to(queue[i + 1])}">Next</a>`}</nav>`, body: html`${done}
${!now ? html`<p>Nothing is waiting for you.</p><p><a href="/cms/">Go to the dashboard</a></p>` : html`<p class="row"><span>${of.one}</span> <span>${marks(now, groups)}</span></p>
<p class="row"><a href="${at(now)}">Open in the editor</a>${seen.preview && html` <a href="/cms/preview/${one(now)}" target="_blank">Preview<span class="sr">, in a new tab</span></a>`} <a href="/cms/history/${one(now)}">History</a></p>
${saved.length > 0 && html`<section class="tidy"><h2>Notes</h2>${saved.map(n => html`<p><strong>${n.by ?? 'Someone who has left'}</strong> <span class="note">${longDate(n.at)}</span><br>${n.text}</p>`)}</section>`}
<h2>${now.onSite === null ? 'What it says' : 'What would change'}</h2><div class="changes" tabindex="0" role="region" aria-label="What would change">${changesOf(of, now.onSite === null ? null : now.text, seen.text, named)}</div>
<form method="post" class="decide" action="${to(now)}">${html`<input type="hidden" name="sha" value="${seen.sha}">`}${seen.mayNote && html`<label for="note">A note: needed if you're sending it back, and welcome if you're approving it</label><textarea id="note" name="note" rows="3" maxlength="2000">${note}</textarea>`}
<div class="row">${can('publish') && html`<button name="action" value="publish" class="main">Publish</button>`}${can('approve') && html`<button name="action" value="approve"${!can('publish') && html` class="main"`}>Approve</button>`}${can('return') && html`<button name="action" value="return">Send back</button>`}</div></form>`}` });
}

/** A few fields of something on the site, changed and published in one go. `fields`: what quick() says can be. */
export const quickPage = ({ me, collections, groups, entry, title, fields, error, sent = null }) => shell({ me, collections, groups, active: `/cms/content/${entry.collection}`, title: `Change ${title}`, error, body: html`
<p>This is published as soon as you save it. For anything else, <a href="${at(entry)}">open it in the editor</a>.</p>
<form method="post" class="address quick">${html`<input type="hidden" name="sha" value="${entry.sha}">`}${fields.map(f => { const v = sent ? sent.getAll(f.name).map(String) : [].concat(f.value ?? []).map(String);
    return f.choices ? html`<fieldset><legend>${f.label}</legend><div class="filter">${f.choices.map(c => html`<label><input type="checkbox" name="${f.name}" value="${c.slug}"${v.includes(c.slug) && html` checked`}> ${c.title}</label>`)}</div></fieldset>`
      : html`<p><label for="q-${f.name}">${f.label}</label> <input id="q-${f.name}" name="${f.name}" value="${v[0] ?? ''}" required${f.date && /^(\d{4}-\d\d-\d\d)?$/.test(v[0] ?? '') && html` type="date"`}>${f.date && html` <span class="note">In UTC. A day to come takes it off the site until then.</span>`}</p>`; })}
<div class="row"><button class="main">Save and publish</button> <a href="/cms/content/${entry.collection}">Cancel</a></div></form>` });
