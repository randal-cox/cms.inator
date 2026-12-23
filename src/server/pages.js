/* cms.inator: the account pages, as plain HTML forms. They need no browser JavaScript, so they work with a strict
   Content Security Policy, from the keyboard, and with a screen reader. */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const show = v => v instanceof Html ? v.s : Array.isArray(v) ? v.map(show).join('') : v == null || v === false ? '' : String(v).replace(/[&<>"']/g, c => ESC[c]);
/** A template whose values are always escaped, unless they came from this same function. */
export const html = (parts, ...values) => new Html(parts.reduce((out, part, i) => out + show(values[i - 1]) + part));

export const STYLE = `:root{color-scheme:light dark;--line:#8886;--soft:#8881;--accent:light-dark(#1d5fa8,#8cc0ff);--bad:light-dark(#a3201a,#ff9d94)}
*{box-sizing:border-box}body{font:1rem/1.55 system-ui,sans-serif;max-width:44rem;margin:0 auto;padding:2rem 1.25rem}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 1rem}h2{font-size:1.15rem;margin:2rem 0 .5rem}a{color:var(--accent)}
label{display:block;font-weight:600;margin:.75rem 0 .25rem}input,button{font:inherit;padding:.55rem .75rem;border:1px solid var(--line);border-radius:.4rem}
input{width:100%;max-width:24rem;background:Canvas;color:CanvasText}button{cursor:pointer;background:var(--soft);color:inherit}button.main{background:var(--accent);color:Canvas;border-color:transparent}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}form{margin:.6rem 0}.row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.row form{margin:0}
ul.plain{list-style:none;padding:0}ul.plain>li{padding:.6rem 0;border-top:1px solid var(--line)}.note{color:light-dark(#555,#bbb)}
.error{border-left:4px solid var(--bad);padding:.5rem .75rem;background:var(--soft)}button[aria-pressed=true]{background:var(--accent);color:Canvas}`;

export const page = (title, body) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title><link rel="stylesheet" href="/account/style.css"></head>
<body><main><h1>${title}</h1>${body}</main></body></html>`;

const problem = error => error && html`<p class="error" role="alert">${error}</p>`;
const hidden = (name, value) => html`<input type="hidden" name="${name}" value="${value}">`;

export const signInPage = ({ providers, to, error }) => page('Sign in', html`${problem(error)}
<form method="post" action="/account/email">${hidden('to', to)}
<label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" required>
<p><button class="main">Email me a code</button></p></form>
${providers.length ? html`<h2>Or continue with</h2><div class="row">${providers.map(p => html`<form method="post" action="/account/with/${p.id}">${hidden('to', to)}<button>${p.label}</button></form>`)}</div>` : ''}
<p class="note">No password needed. Whichever way you use, you reach the same account.</p>`);

export const codePage = ({ error }) => page('Enter your code', html`${problem(error)}
<p>We've emailed you an eight-digit code. It works for ten minutes, in this browser.</p>
<form method="post" action="/account/code"><label for="code">Code</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required>
<p><button class="main">Continue</button></p></form><p><a href="/account/sign-in">Start again</a></p>`);

export const accountPage = ({ me, methods, providers, groups, error }) => page('Your account', html`${problem(error)}
<p>${me.person.name ? html`Signed in as <strong>${me.person.name}</strong>.` : 'You\'re signed in. Add your name so others know who you are.'}</p>
<form method="post" action="/account/name"><label for="name">Name</label><input id="name" name="name" autocomplete="name" maxlength="100" value="${me.person.name}" required> <button>Save name</button></form>
<h2>Groups</h2>${me.groups.length ? html`<ul>${me.groups.map(id => { const g = groups.get(id); return html`<li>${g.gate ? html`<a href="${g.gate}">${g.label}</a>` : g.label}</li>`; })}</ul>` : html`<p>You're not in any groups yet.</p>`}
${me.may.includes('open-drafts') && html`<p><a href="/cms/">Write and edit</a></p>`}
${me.may.includes('manage-people') && html`<p><a href="/account/people">Manage people</a></p>`}
<h2>Ways to sign in</h2><ul class="plain">${methods.map(m => html`<li class="row"><span>${m.provider === 'email' ? 'Email' : providers.find(p => p.id === m.provider)?.label ?? m.provider}: ${m.label}</span>
<form method="post" action="/account/remove-method">${hidden('provider', m.provider)}${hidden('subject', m.subject)}<button aria-label="Remove ${m.label}">Remove</button></form></li>`)}</ul>
<form method="post" action="/account/email">${hidden('link', '1')}<label for="email">Add an email address</label><input id="email" name="email" type="email" required> <button>Send a code</button></form>
<div class="row">${providers.map(p => html`<form method="post" action="/account/with/${p.id}">${hidden('link', '1')}<button>Add ${p.label}</button></form>`)}</div>
<h2>Sign out</h2><div class="row"><form method="post" action="/account/sign-out"><button>Sign out</button></form>
<form method="post" action="/account/sign-out">${hidden('everywhere', '1')}<button>Sign out everywhere</button></form></div>`);

export const peoplePage = ({ people, groups, error }) => page('People', html`${problem(error)}
<p>Choose the groups each person is in. A change works at once. Some groups include others; those are listed too.</p>
<ul class="plain">${people.map(p => { const all = groups.expand(p.granted), name = p.name || p.emails[0]; return html`<li><strong>${p.name || '(no name yet)'}</strong> <span class="note">${p.emails.join(', ')}</span>
<div class="row" role="group" aria-label="Groups for ${name}">${groups.list.map(g => { const on = p.granted.includes(g.id); return html`<form method="post" action="/account/people">${hidden('person', p.id)}${hidden('group', g.id)}${hidden('on', on ? '' : '1')}<button aria-pressed="${on}">${g.label}</button></form>`; })}</div>
<form method="post" action="/account/people" class="row">${hidden('person', p.id)}<label for="entry-${p.id}">Their page</label><input id="entry-${p.id}" name="entry" value="${p.entry ?? ''}" placeholder="none"> <button aria-label="Save the page for ${name}">Save</button></form>
<p class="note">Can read: ${all.length ? all.map(id => groups.get(id).label).join(', ') : 'public pages only'}</p></li>`; })}</ul>
<p><a href="/account">Your account</a></p>`);

const titleOf = e => e.values.title ?? e.values.name ?? e.values.label ?? e.slug;
export const cmsPage = ({ me, entries, collections }) => page('Content', html`<p>Signed in as <strong>${me.person.name || 'someone with no name yet'}</strong>. <a href="/account">Your account</a></p>
${collections.map(c => { const mine = entries.filter(e => e.collection === c.name).sort((a, b) => String(titleOf(a)).localeCompare(String(titleOf(b)))); return html`<h2>${c.label}</h2>
${mine.length ? html`<ul class="plain">${mine.map(e => html`<li><a href="/cms/edit/${c.name}/${e.slug}">${titleOf(e)}</a> <span class="note">${[e.draft && 'draft in review', e.visibility === 'unlisted' && 'unlisted', e.visibility === 'groups' && 'restricted', !e.mayEdit && 'read only'].filter(Boolean).join(' · ')}</span></li>`)}</ul>` : html`<p class="note">Nothing here yet.</p>`}
${c.create && html`<p><a href="/cms/new/${c.name}">New ${c.one.toLowerCase()}</a></p>`}`; })}`);

export const editorPage = ({ collection, slug }) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Editing</title>
<link rel="stylesheet" href="/cms/app/draft/editor/editor.css"><link rel="stylesheet" href="/cms/app/editor/entry.css"></head>
<body><main id="cms" data-collection="${collection}" data-slug="${slug}"><p role="status">Opening…</p></main><noscript><p>The editor needs JavaScript.</p></noscript>
<script src="/cms/app/draft/editor/forms.js"></script><script type="module" src="/cms/app/editor/page.js"></script></body></html>`;

export const historyPage = ({ collection, slug }) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>History</title>
<link rel="stylesheet" href="/cms/app/editor/history.css"></head>
<body><main id="cms" data-collection="${collection}" data-slug="${slug}"><p role="status">Opening…</p></main><noscript><p>History needs JavaScript.</p></noscript>
<script type="module" src="/cms/app/editor/history.js"></script></body></html>`;

export const noticePage = (title, text, link) => page(title, html`<p>${text}</p>${link && html`<p><a href="${link.href}">${link.text}</a></p>`}`);
