/* cms.inator: the You page: who you are here, tab by tab, each at its own address (/you/roles/). Signed in or not:
   two tabs keep what they hold in this browser only, and never send it anywhere. Plain HTML and forms; only those two
   need browser JavaScript, and they say so without it. */
import { html } from '../html.js';
import { page, problem, hidden } from './pages.js';
import { canGet, KINDS } from './notices.js';
import { KEEP } from './kept.js';
import { MAY, standingOf } from './admin.js';
import { titleOf } from './listing.js';
import { longDate as when } from '../content/words.js';

const TABS = [['', 'Profile'], ['reading', 'Reading & citations'], ['roles', 'Roles'], ['contributing', 'Contributing'], ['suggestions', 'Suggestions'], ['appearance', 'Appearance'], ['emails', 'Emails'], ['access', 'Access']];
/** The tabs that say something about an account, so they need one. */
export const needsAccount = tab => !['reading', 'appearance'].includes(tab);
export const isTab = tab => TABS.some(([t]) => t === tab);
const addressFor = tab => (tab ? `/you/${tab}/` : '/you/');

/** @param {object} o  `me` is null for someone who isn't signed in. The rest is only what the tab needs. */
export function youPage({ tab, me, error, ...o }) {
  const [, label] = TABS.find(([t]) => t === tab), body = VIEWS[tab || 'profile']({ me, ...o });
  return page(label, html`<a class="skip" href="#tab">Skip to the page</a><nav class="tabs" aria-label="You">${me ? html`<p><strong>${me.person.name || 'You'}</strong></p>` : html`<p><a href="/account/sign-in?to=${addressFor(tab)}">Sign in</a></p>`}
<ul>${TABS.filter(([t]) => me || !needsAccount(t)).map(([t, l]) => html`<li><a href="${addressFor(t)}"${t === tab && html` aria-current="page"`}>${l}</a></li>`)}</ul>${me && me.may?.length > 0 && html`<p><a href="/cms/">The CMS</a></p>`}<p><a href="/">Back to the site</a></p>${me && html`<form method="post" action="/account/sign-out"><button>Sign out</button></form>`}</nav>
<div class="tab" id="tab" tabindex="-1"><h1>${label}</h1>${problem(error)}${body}</div>`, { you: true });
}

const STATES = { waiting: 'Waiting', used: 'Taken up, and not on the site yet', published: 'On the site', declined: 'Not used' };

const VIEWS = {
  profile: ({ me, byline }) => html`<p>${me.person.name ? html`Signed in as <strong>${me.person.name}</strong>.` : 'You\'re signed in. Add your name so others know who you are.'}</p>
<form method="post" action="/account/name"><label for="name">Name</label><input id="name" name="name" autocomplete="name" maxlength="100" value="${me.person.name}" required> <button>Save name</button></form>
<p class="note">${me.may.includes('open-drafts') ? 'Your edits carry' : 'Changes you suggest carry'} this name. Your email address isn't shown to readers or other writers, only to the people who run the site.</p>
${byline && html`<h2>Your page</h2><p>${byline.address ? html`<a href="${byline.address}">${byline.title}</a>` : byline.title}${byline.edit && html` · <a href="${byline.edit}">Edit it</a>`}</p>`}`,

  roles: ({ me, groups }) => html`${me.groups.length ? html`<ul class="plain">${me.groups.map(id => { const g = groups.get(id), through = me.granted.includes(id) ? [] : me.granted.filter(x => groups.expand([x]).includes(id)); return html`<li><strong>${g.label}</strong>${through.length > 0 && html` <span class="note">through ${through.map(x => groups.get(x).label).join(', ')}</span>`}<br>${g.description}${g.gate && html` <a href="${g.gate}">Open its private area</a>`}</li>`; })}</ul>` : html`<p>You're not in any groups yet.</p>`}
<h2>What you can do</h2>${me.may.length ? html`<ul>${me.may.map(p => html`<li>${MAY[p]}</li>`)}</ul>` : html`<p>Read everything that's public${me.groups.length > 0 && ', and the private areas above'}.</p>`}
<p class="note">To change this, ask someone who runs the site.</p>${me.may.includes('manage-people') && html`<p><a href="/account/people">Manage people</a></p>`}`,

  contributing: ({ me, mine }) => {
    if (!me.may.includes('open-drafts')) return html`<p>You don't write for the site yet. If you'd like to, ask someone who runs it.</p>`;
    const rows = list => html`<ul class="plain">${list.map(e => html`<li><a href="/cms/edit/${e.collection}/${e.slug}">${titleOf(e)}</a> <span class="note">${standingOf(e)[0]}${e.onSite && e.draft && ', with changes not published yet'}</span></li>`)}</ul>`;
    const open = mine.filter(e => e.draft), done = mine.filter(e => !e.draft);
    return html`<p class="row"><a class="button main" href="/cms/">Write and edit</a></p>${!me.person.entry && !me.may.includes('edit-others') && html`<p class="error">Your account isn't linked to a byline yet, so you can't start anything new. Ask someone who runs the site.</p>`}
<h2>Under way</h2>${open.length ? rows(open) : html`<p>No drafts.</p>`}<h2>Yours</h2>${done.length ? rows(done) : html`<p>Nothing yet.</p>`}`;
  },

  suggestions: ({ suggested }) => html`<p>Changes you've suggested to pages here. The people who can edit the page see them, with your name. To suggest one, select some words on a page and press "Suggest an edit".</p>
${suggested.length ? html`<ul class="plain">${suggested.map(s => html`<li><p>${s.page ? html`<a href="${s.page.address}">${s.page.title}</a>` : 'A page you can\'t open now'} <strong>${s.state === 'declined' && s.text === s.quote ? 'Answered' : STATES[s.state]}</strong> <span class="note">${when(s.at)}</span></p>
<p>${s.text === s.quote ? s.quote : html`<del>${s.quote}</del> ${s.text && html`<ins>${s.text}</ins>`}`}</p>${s.why && html`<p class="note">You said: ${s.why}</p>`}${s.reply && html`<p>Their answer: ${s.reply}</p>`}
${s.state === 'waiting' && html`<form method="post" action="/account/withdraw">${hidden('id', String(s.id))}<button aria-label="Take back: ${s.quote.slice(0, 60)}">Take it back</button></form>`}</li>`)}</ul>` : html`<p>None yet.</p>`}`,

  reading: () => html`<h2>Saved for later</h2><p>Articles you've saved for later. The list is kept in this browser only: it isn't sent to us, and it won't be on your other devices.</p>
<ul class="plain" id="saved"></ul><p id="saved-note" role="status"></p><p><button type="button" id="saved-clear" hidden>Clear the list</button></p><noscript><p>Saving articles needs JavaScript.</p></noscript>
<h2>Citations</h2><p>Sources and articles you've kept while reading, in alphabetical order. These stay in this browser too.</p>
<ul class="plain" id="kept"></ul><p id="kept-note" role="status"></p><p class="row" id="kept-tools" hidden><button type="button" id="kept-copy">Copy all</button> <button type="button" id="kept-text">Download as text</button> <button type="button" id="kept-bibtex">Download articles as BibTeX</button> <button type="button" id="kept-clear">Clear the citations</button></p>`,

  appearance: () => html`<p>How the site looks to you. Kept in this browser only.</p><form id="look">
<fieldset><legend>Colours</legend>${[['', 'As this device is set'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => html`<label class="choice"><input type="radio" name="look" value="${v}"> ${l}</label>`)}</fieldset>
<fieldset><legend>Text size</legend>${[['', 'Usual'], ['large', 'Larger'], ['largest', 'Largest']].map(([v, l]) => html`<label class="choice"><input type="radio" name="size" value="${v}"> ${l}</label>`)}</fieldset></form><noscript><p>These need JavaScript.</p></noscript>`,

  emails: ({ me, off, emails, saved }) => {
    const kinds = Object.entries(KINDS).filter(([k]) => canGet(me, k));
    if (!kinds.length) return html`<p>We only email you codes for signing in.</p>`;
    return html`<p>Besides codes for signing in, we can email you about drafts. These go to <strong>${emails[0]}</strong>.</p>${saved && html`<p role="status"><strong>Saved.</strong></p>`}
<form method="post" action="/account/emails"><fieldset><legend>Email me about</legend>${kinds.map(([k, [label, about]]) => html`${hidden('shown', k)}<label class="choice"><input type="checkbox" name="on" value="${k}"${!off.includes(k) && html` checked`} aria-describedby="about-${k}"> ${label}</label><p class="note" id="about-${k}">${about}</p>`)}</fieldset><button>Save</button></form>
<p class="note">They have a draft's title and who did what, never its text. If only some people may read it, they leave out the title too.</p>`;
  },

  access: ({ me, methods, providers, sessions, kept = 0 }) => html`<h2>Ways to sign in</h2><ul class="plain">${methods.map(m => html`<li class="row"><span>${m.provider === 'email' ? 'Email' : providers.find(p => p.id === m.provider)?.label ?? m.provider}: ${m.label}</span>
${m.provider === 'email' && methods.filter(x => x.provider === 'email').length === 1 ? html`<span class="note">Your way back in, so it stays</span>` : html`<form method="post" action="/account/remove-method">${hidden('provider', m.provider)}${hidden('subject', m.subject)}<button aria-label="Remove ${m.label}">Remove</button></form>`}</li>`)}</ul>
<form method="post" action="/account/email">${hidden('link', '1')}${hidden('to', '/you/access/')}<label for="email">Add an email address</label><input id="email" name="email" type="email" required> <button>Send a code</button></form>
<div class="row">${providers.map(p => html`<form method="post" action="/account/with/${p.id}">${hidden('link', '1')}${hidden('to', '/you/access/')}<button>Add ${p.label}</button></form>`)}</div>
<h2>Where you're signed in</h2><ul class="plain">${sessions.map(s => html`<li>${s.here ? html`<strong>This browser</strong>` : 'Another browser'}, since ${when(s.created_at)}. <span class="note">Ends ${when(s.expires_at)}.</span></li>`)}</ul>
<form method="post" action="/account/sign-out">${hidden('everywhere', '1')}<button>Sign out everywhere</button></form>
<h2>What we keep about you</h2><p>Your name, the ways you sign in, your roles and when they changed, where you're signed in, the notes you've written on drafts, the changes you've suggested, the lists you've saved, which emails you've turned off, and what you've published or changed here. <a href="/you/data.json" download="about-me.json">Download it all</a>, or <a href="/account/close">close your account</a>.</p>
${(me.may.includes('open-drafts') || kept > 0) && html`<h2>Versions of what you write</h2><p>While you work on an article, versions of its text are kept on this site, even before you save. In the CMS, only you can see them, under File, then Versions. The automatic ones go after ${KEEP.auto} days, and the ones made when you save after ${KEEP.other}. One you've named stays until you delete it.${kept > 0 && html` You have ${kept} now; the download lists them, without their text.`}</p>`}
${kept > 0 && html`<form method="post" action="/account/forget-versions"><label><input type="checkbox" name="sure" value="1" required> Delete all of them, for good. What you've saved to an article isn't touched.</label> <button>Delete my versions</button></form>`}`
};
