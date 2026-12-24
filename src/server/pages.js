/* cms.inator: the account pages, as plain HTML forms. They need no browser JavaScript, so they work with a strict
   Content Security Policy, from the keyboard, and with a screen reader. */

import { html } from '../html.js';
export { html };

export const STYLE = `:root{color-scheme:light dark;--bg:light-dark(#f4f5f3,#121719);--panel:light-dark(#fff,#1b2225);--ink:light-dark(#1a2529,#e8ebe9);--quiet:light-dark(#566367,#a0adb0);--line:light-dark(#dcdfda,#2e393d);--edge:light-dark(#7d898c,#76858a);--soft:light-dark(#e9ebe7,#232c30);--accent:light-dark(#a33d15,#f2a071);--on:light-dark(#fff,#1a120d);--bad:light-dark(#a3201a,#ff9d94)}
html{background:var(--bg);color:var(--ink)}*{box-sizing:border-box}body{font:1rem/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:44rem;margin:0 auto;padding:2rem 1.25rem}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 1rem}h2{font-size:1.15rem;margin:2rem 0 .5rem}a{color:var(--accent)}
label{display:block;font-weight:600;margin:.75rem 0 .25rem}input,button{font:inherit;padding:.55rem .75rem;border:1px solid var(--edge);border-radius:.4rem}
input{width:100%;max-width:24rem;background:var(--panel);color:var(--ink)}button{cursor:pointer;background:var(--panel);color:inherit}button:hover{border-color:var(--accent)}button.main{background:var(--accent);color:var(--on);border-color:transparent;font-weight:600}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}form{margin:.6rem 0}.row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.row form{margin:0}
ul.plain{list-style:none;padding:0}ul.plain>li{padding:.6rem 0;border-top:1px solid var(--line)}.note{color:var(--quiet)}
.error{border-left:4px solid var(--bad);padding:.5rem .75rem;background:var(--soft)}button[aria-pressed=true]{background:var(--accent);color:var(--on)}
:root[data-look=light]{color-scheme:light}:root[data-look=dark]{color-scheme:dark}:root[data-size=large]{font-size:112.5%}:root[data-size=largest]{font-size:131.25%}
a.button{display:inline-block;text-decoration:none;padding:.55rem .75rem;border-radius:.4rem}a.main{background:var(--accent);color:var(--on);font-weight:600}fieldset{border:0;padding:0;margin:0 0 1.5rem}legend{font-weight:600;padding:0;margin-bottom:.3rem}label.choice{font-weight:400;margin:0;padding:.3rem 0}label.choice input{width:auto;display:inline-block;margin:0 .4rem 0 0}
.skip{position:absolute;left:-99rem;z-index:9}.skip:focus{left:1rem;top:1rem;background:var(--panel);padding:.5rem 1rem}.tab:focus{outline:none}
.you{max-width:60rem}.you main{display:grid;grid-template-columns:12rem minmax(0,1fr);gap:3rem}.tabs ul{list-style:none;margin:0 0 1.5rem;padding:0}.tabs p{margin:0 0 .8rem}.tabs li a{display:block;padding:.45rem .75rem;border-left:3px solid transparent;text-decoration:none;color:inherit}.tabs li a:hover{background:var(--soft)}.tabs li [aria-current]{border-color:var(--accent);background:var(--soft);font-weight:600}.tab li.row{justify-content:space-between}
@media(max-width:44rem){.you main{grid-template-columns:1fr;gap:1.25rem}.tabs{border-bottom:1px solid var(--line)}.tabs ul~:is(p,form){display:inline-block;margin:0 1rem .8rem 0}.tab input:not([type=radio],[type=checkbox])+button{margin-top:.5rem}.tabs ul{display:flex;flex-wrap:wrap;margin-bottom:.6rem}.tabs li a{border-left:0;border-bottom:3px solid transparent;padding:.4rem .6rem}}`;

/** The reader's own choice of colours and text size, before the page is drawn. A site without it looks as usual. */
export const LOOK = html`<script src="/theme/look.js"></script>`;

export const page = (title, body, { you = false } = {}) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title><link rel="stylesheet" href="/account/style.css">${LOOK}${you && html`<script type="module" src="/theme/you.js"></script>`}</head>
<body${you && html` class="you"`}>${you ? html`<main>${body}</main>` : html`<main><h1>${title}</h1>${body}</main>`}</body></html>`;

export const problem = error => error && html`<p class="error" role="alert" tabindex="-1" autofocus>${error}</p>`;
export const hidden = (name, value) => html`<input type="hidden" name="${name}" value="${value}">`;

export const signInPage = ({ providers, to, error, closed }) => page('Sign in', html`${problem(error)}
${closed && html`<p>That page is only for some of the people with an account here. Sign in, and if you're one of them you'll go straight to it.</p>`}
<form method="post" action="/account/email">${hidden('to', to)}
<label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" required>
<p><button class="main">Email me a code</button></p></form>
${providers.length ? html`<h2>Or continue with</h2><div class="row">${providers.map(p => html`<form method="post" action="/account/with/${p.id}">${hidden('to', to)}<button>${p.label}</button></form>`)}</div>` : ''}
<p class="note">No password needed. Whichever way you use, you reach the same account.</p>
<p><a href="/">Back to the site</a></p>`);

export const codePage = ({ error, email }) => page('Enter your code', html`${problem(error)}
<p>We've emailed an eight-digit code to ${email ? html`<strong>${email}</strong>` : 'you'}. It works for ten minutes, in this browser.</p>
<form method="post" action="/account/code"><label for="code">Code</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required>
<p><button class="main">Continue</button></p></form><p><a href="/account/sign-in">Start again</a>, if that isn't your address or nothing comes. It could be in your junk mail.</p>`);

/** For someone signed in who may not open a page. It doesn't say which group could, or whether there's anything there. */
export const closedPage = ({ me, to }) => page('You don\'t have access to this page', html`
<p>You're signed in${me.person.name && html` as <strong>${me.person.name}</strong>`}, and this account isn't in a group that can open it. If you think it should be, ask someone who runs the site.</p>
<div class="row"><form method="post" action="/account/sign-out">${hidden('to', to)}<button>Sign in as someone else</button></form></div>
<p><a href="/">Go to the front page</a> or <a href="/you/">your account</a></p>`);

export const closePage = ({ me, error }) => page('Close your account', html`${problem(error)}
<p>This removes your name here, the ways you sign in, your roles, the notes you've written on drafts, the changes you've suggested, the lists you've saved, and the versions kept of what you were writing. It can't be undone. You could make a new account later, but it would start with nothing.</p>
<p>What you wrote for the site stays, with your name in its history, and so does your public page if you have one. Ask someone who runs the site about those.</p>
${me.person.entry && html`<p>Drafts of yours that aren't published stay for others to finish or discard.</p>`}
<form method="post" action="/account/close"><label class="choice"><input type="checkbox" name="sure" value="1" required> Close my account</label><p><button class="main">Close it</button> <a href="/you/access/">Keep it</a></p></form>`);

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
