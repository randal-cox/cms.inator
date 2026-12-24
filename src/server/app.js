/* cms.inator: the site's front door. One function from a request to a response, using only what Cloudflare Workers,
   Pages Functions, and Node share, so the same code runs in all three.

     const app = createApp({ origin, groups, db, mailer, providers, assets });
     const response = await app.fetch(request);

   Everything outside is passed in: `db` (D1), `mailer`, `providers` (see sign-in.js), and `assets.fetch(request)`, which
   serves the built site. Every page request goes through the gate here; a host must not serve gated files any other way
   (on Workers that means run_worker_first). */
import { canonicalPath } from '../content/groups.js';
import { LASTING } from '../content/figure.js';
import { SaveConflict } from './github.js';
import { createPeople, Refused, SESSION_MS } from './people.js';
import { createSignIn, FLOW_MS } from './sign-in.js';
import { createActivity } from './activity.js';
import { COPY_CSP, exportPage } from './export.js';
import { calendarPage, monthOf } from './calendar.js';
import { contentPage } from './list-page.js';
import { MAX_AT_ONCE } from './content.js';
import { askOf, titleOf } from './listing.js';
import { queueOf, quickPage, reviewPage } from './review-page.js';
import { createViews } from './views.js';
import { createKept } from './kept.js';
import * as pages from './pages.js';
import * as admin from './admin.js';
import { canGet, KINDS } from './notices.js';
import { isTab, needsAccount, youPage } from './you.js';

const cookies = request => Object.fromEntries((request.headers.get('cookie') ?? '').split(';').map(c => c.trim().split('=')).filter(c => c.length === 2));

// The site's own pages: its own scripts and styles only, and pictures from anywhere on the web, since an entry may show one.
export const PUBLIC_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; media-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

/**
 * `publicPolicy`: the Content Security Policy for the site's own pages, or null to leave them as `assets` gives them.
 * `mayAsk(request)`: whether this visitor may ask for another code yet, where the host can count.
 * `visitorOf(request, email)`: a mark for this visitor asking about this address, that can't be turned back into either.
 */
/** What the People page sends as a byline when the page is still to be made. No address can have a colon in it. */
export const NEW_PAGE = ':new';

export function createApp({ origin, groups, db, mailer, providers = [], assets, content = null, now = Date.now, publicPolicy = PUBLIC_CSP, mayAsk = null, visitorOf = null }) {
  const site = new URL(origin), local = ['localhost', '127.0.0.1'].includes(site.hostname);
  if (site.origin !== origin) throw new Error('`origin` must be only the site\'s address, such as https://example.org.');
  if (site.protocol !== 'https:' && !local) throw new Error('The site must use https.');
  // __Host- makes the browser refuse the cookie unless it's Secure and this host's alone. Not possible on http://localhost.
  const secure = site.protocol === 'https:', SESSION = secure ? '__Host-session' : 'session', FLOW = secure ? '__Host-flow' : 'flow';
  const cookie = (name, value, ms) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ms / 1000)}${secure ? '; Secure' : ''}`;

  const people = createPeople({ db, groups, now }), activity = createActivity({ db, now }), views = createViews({ db, now }), kept = createKept({ db, now });
  const signIn = createSignIn({ db, people, mailer, providers, now, redirectUri: id => `${origin}/account/back/${id}` });

  const CSP = `default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${providers.map(p => p.origin).join(' ')}`.trim();
  // The editor draws pictures the writer is adding, and nothing from any other site.
  const EDITOR_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
  // A draft in the site's design: the site's own pictures and styles, and no script but the one for its colours.
  const PREVIEW_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };
  const respond = (body, status = 200, type = 'text/html; charset=utf-8', csp = CSP) => new Response(String(body), { status, headers: { ...headers, 'content-type': type, 'content-security-policy': csp } });
  const redirect = (to, ...set) => { const h = new Headers({ ...headers, location: new URL(to, origin).href }); set.forEach(c => h.append('set-cookie', c)); return new Response(null, { status: 303, headers: h }); };

  /** Where to go after signing in: an address on this site, or the account page. Always sent whole, so "//evil" can't leave. */
  function returnTo(text) {
    try { const u = new URL(String(text || '/account').slice(0, 1000), origin); if (u.origin === origin && /^https?:$/.test(u.protocol)) return origin + u.pathname + u.search; } catch { /* not an address */ }
    return origin + '/account';
  }

  async function account(request, path) {
    const jar = cookies(request), url = new URL(request.url), route = `${request.method === 'HEAD' ? 'GET' : request.method} ${path}`;
    const token = jar[SESSION], flow = jar[FLOW];
    if (route === 'GET /account/style.css') return respond(pages.STYLE, 200, 'text/css; charset=utf-8');
    if (route === 'GET /account/admin.css') return respond(admin.STYLE, 200, 'text/css; charset=utf-8');
    const me = await people.whoami(token);
    const signInPage = (error, to, status) => {
      // Said of every address in a private area, whether or not there's a page at it.
      const back = returnTo(to), at = canonicalPath(new URL(back).pathname), closed = at !== null && (groups.gatesFor(at).length > 0 || /^\/(cms|account\/people)(\/|$)/.test(at));
      return respond(pages.signInPage({ providers, to: back, error, closed }), status);
    };
    const codePage = async (error, status) => respond(pages.codePage({ error, email: await signIn.sentTo(flow) }), status);
    const peoplePage = async (error, status, form = null) => respond(admin.peoplePage({ me, collections: content?.collections(me) ?? [], people: await people.list(), groups, error, bylines: await content?.bylines(me) ?? null, did: Object.fromEntries(['did', 'who', 'group'].map(k => [k, form ? '' : url.searchParams.get(k) ?? ''])), form, origin }), status);
    const personPage = async (id, error, status) => {
      const who = await people.get(id); if (!who) return notFound();
      return respond(admin.personPage({ me, collections: content?.collections(me) ?? [], groups, who, entries: content ? await content.reach(me, who) : [], error }), status);
    };
    // A new session for every sign-in; the one this browser had is ended, not left behind.
    const enter = async ({ person, returnTo: to, via }) => {
      if (token) await people.endSession(token);
      return redirect(to, cookie(SESSION, await people.startSession(person, via), SESSION_MS), cookie(FLOW, '', 0));
    };
    // A form's own address isn't a page, so come back to the one it's on.
    const needSignIn = () => redirect('/account/sign-in?to=' + encodeURIComponent(request.method !== 'POST' ? path : path.startsWith('/account/people') ? '/account/people' : ({ '/account/name': '/you/', '/account/emails': '/you/emails/', '/account/forget-versions': '/you/access/', '/account/withdraw': '/you/suggestions/' }[path] ?? '/you/access/')));

    if (request.method === 'POST') {
      // Browsers always say where a form was sent from. Another site's form, or no answer, is refused.
      if (request.headers.get('origin') !== origin) return respond(pages.noticePage('Not allowed', 'That request didn\'t come from this site.'), 403);
      let form; try { form = await request.formData(); } catch { throw new Refused('That form couldn\'t be read.'); }
      const link = !!form.get('link');
      if (link && !me) return needSignIn();

      if (path === '/account/email') {
        try { if (mayAsk && !await mayAsk(request)) throw new Refused('That\'s a lot of codes. Wait a minute, then try again.', 429);
          return redirect('/account/code', cookie(FLOW, await signIn.startEmail({ email: form.get('email'), returnTo: returnTo(form.get('to')), linkPerson: link ? me.person.id : null, visitor: visitorOf && (email => visitorOf(request, email)) }), FLOW_MS)); }
        catch (e) { if (!(e instanceof Refused)) throw e; return link ? you({ me, token, tab: 'access', error: e.message, status: e.status }) : signInPage(e.message, form.get('to'), e.status); }
      }
      if (path === '/account/code') {
        try { return await enter(await signIn.finishEmail({ flow, code: form.get('code'), current: me?.person.id })); }
        catch (e) { if (!(e instanceof Refused)) throw e; return codePage(e.message, e.status); }
      }
      const start = /^\/account\/with\/([a-z]+)$/.exec(path);
      if (start) {
        if (mayAsk && !await mayAsk(request)) { const e = 'That\'s a lot of tries. Wait a minute, then try again.'; return link ? you({ me, token, tab: 'access', error: e, status: 429 }) : signInPage(e, form.get('to'), 429); }
        const r = await signIn.startProvider({ id: start[1], returnTo: returnTo(form.get('to')), linkPerson: link ? me.person.id : null });
        return redirect(r.url, cookie(FLOW, r.flow, FLOW_MS));
      }
      if (path === '/account/sign-out') {
        if (me && form.get('everywhere')) await people.endAllSessions(me.person.id);
        else if (token) await people.endSession(token);
        const to = form.get('to'); return redirect('/account/sign-in' + (to ? '?to=' + encodeURIComponent(returnTo(to).slice(origin.length)) : ''), cookie(SESSION, '', 0));
      }
      if (!me) return needSignIn();
      try {
        if (path === '/account/name') { await people.rename(me.person.id, form.get('name')); return redirect('/you/'); }
        if (path === '/account/remove-method') { await people.unlink(me.person.id, String(form.get('provider')), String(form.get('subject')), token); return redirect('/you/access/'); }
      } catch (e) { if (!(e instanceof Refused)) throw e; return you({ me, token, tab: path === '/account/name' ? '' : 'access', error: e.message, status: e.status }); }
      if (path === '/account/forget-versions') { if (form.get('sure')) await kept.clear(me.person.id); return redirect('/you/access/'); }
      if (path === '/account/withdraw') { await content?.withdraw(me, Number(form.get('id'))); return redirect('/you/suggestions/'); }
      if (path === '/account/emails') {
        // Only the ones the page showed: a box that wasn't there isn't one they cleared.
        const shown = form.getAll('shown').filter(k => Object.hasOwn(KINDS, k) && canGet(me, k)), on = form.getAll('on');
        await people.setNotices(me.person.id, Object.fromEntries(shown.map(k => [k, on.includes(k)])));
        return redirect('/you/emails/?saved=1');
      }
      if (path === '/account/close') {
        try {
          if (!form.get('sure')) throw new Refused('Tick the box to say you\'re sure.');
          await people.remove({ actor: me.person.id, person: me.person.id });
          return redirect('/account/closed', cookie(SESSION, '', 0));
        } catch (e) { if (!(e instanceof Refused)) throw e; return respond(pages.closePage({ me, error: e.message }), e.status); }
      }
      const gone = /^\/account\/people\/(p_[0-9a-f]+)$/.exec(path);
      if (gone) {
        if (!me.may.includes('manage-people')) return forbidden(me);
        try {
          if (gone[1] === me.person.id) throw new Refused('Close your own account from your You page.');
          if (!form.get('sure')) throw new Refused('Tick the box to say you\'re sure.');
          await people.remove({ actor: me.person.id, person: gone[1] });
          return redirect('/account/people');
        } catch (e) { if (!(e instanceof Refused)) throw e; return e.status === 404 ? notFound() : personPage(gone[1], e.message, e.status); }
      }
      if (path === '/account/people') {
        if (!me.may.includes('manage-people')) return forbidden(me);
        try {
          const actor = me.person.id, group = String(form.get('group') ?? ''), said = (did, who, more = {}) => redirect('/account/people?' + new URLSearchParams({ did, who, ...more }));
          let who = String(form.get('person') ?? ''), entry = form.has('entry') ? String(form.get('entry') ?? '').trim() : null;
          if (entry !== null && entry !== NEW_PAGE && entry && entry !== (await people.get(who))?.person.entry && !(await content?.bylines(me) ?? []).some(b => b.slug === entry)) throw new Refused('There\'s no such page. Choose one from the list, or make a new one.');
          if (form.has('email')) {
            who = await people.add({ actor, email: form.get('email'), name: form.get('name'), group });
            // They're here by now, so a page that can't be made mustn't say they aren't.
            try { if (entry) await people.setEntry({ actor, person: who, entry: entry === NEW_PAGE ? await content.newByline(me, form.get('name')) : entry }); }
            catch (e) { if (!(e instanceof Refused || e instanceof SaveConflict)) console.error('cms.inator: someone was added, but not their page:', e?.message); return peoplePage(`They're added, but without a byline. ${e instanceof Refused ? e.message : 'Their page couldn\'t be made.'} Try again beside their name.`, e.status ?? 500); }
            return said('add', who);
          }
          if (entry !== null) {
            const was = await people.get(who); if (!was) throw new Refused('There\'s no such person.', 404);
            if (entry === NEW_PAGE && !was.person.name) throw new Refused('They haven\'t given a name yet, so their page can\'t be made.');
            await people.setEntry({ actor, person: who, entry: entry === NEW_PAGE ? await content.newByline(me, was.person.name) : entry }); return said('byline', who);
          }
          // Two changes one click shouldn't make: letting someone run the whole site, and giving that up.
          const runs = groups.permissions([group]).includes('manage-people'), on = !!form.get('on'), leaves = !on && who === actor && !groups.permissions(me.granted.filter(g => g !== group)).includes('manage-people');
          if (!form.get('sure') && (on ? runs : leaves)) {
            const them = await people.get(who); if (them && groups.get(group)) return respond(admin.surePage({ me, collections: content?.collections(me) ?? [], groups, them, group: groups.get(group), on }));
          }
          await people.setGrant({ actor, person: who, group, on });
          return leaves ? redirect('/you/roles/') : said(on ? 'in' : 'out', who, { group });
        }
        catch (e) { if (!(e instanceof Refused)) throw e; return peoplePage(e.message, e.status, form.has('email') ? form : null); }
      }
      return notFound();
    }

    if (route === 'GET /account/whoami') return respond(JSON.stringify(me && { person: me.person, groups: me.groups, may: me.may, gates: groups.list.filter(g => g.gate && groups.mayRead(g.gate, me.granted)).map(g => g.gate) }), 200, 'application/json; charset=utf-8');
    if (route === 'GET /account/sign-in') return signInPage(null, url.searchParams.get('to'));
    if (route === 'GET /account/code') return codePage();
    const back = /^GET \/account\/back\/([a-z]+)$/.exec(route);
    if (back) {
      const r = await signIn.finishProvider({ id: back[1], flow, state: url.searchParams.get('state'), code: url.searchParams.get('code'), current: me?.person.id, visitor: visitorOf && (email => visitorOf(request, email)) });
      return r.flow ? redirect('/account/code', cookie(FLOW, r.flow, FLOW_MS)) : enter(r);
    }
    if (route === 'GET /account' || route === 'GET /account/') return redirect('/you/');
    if (route === 'GET /account/closed') return respond(pages.noticePage('Your account is closed', 'What we kept about you has been removed. You can still read everything that\'s public.', { href: '/', text: 'Go to the front page' }));
    if (route === 'GET /account/close') return me ? respond(pages.closePage({ me })) : needSignIn();
    const one = /^GET \/account\/people\/(p_[0-9a-f]+)$/.exec(route);
    if (one) return !me ? needSignIn() : me.may.includes('manage-people') ? personPage(one[1]) : forbidden(me, path);
    if (route === 'GET /account/people') return !me ? needSignIn() : me.may.includes('manage-people') ? peoplePage() : forbidden(me, path);
    return notFound();
  }

  /** The You page. Signed in or not; the tabs about an account ask for one. */
  async function you({ me, token, tab, error, status, saved = false }) {
    const o = { tab, me, error, groups, providers };
    if (me && tab === '' && me.person.entry && content) o.byline = await content.byline(me);
    if (me && tab === 'contributing') o.mine = content && me.may.includes('open-drafts') ? (await content.list(me)).filter(e => e.mine && !e.trashed && !['roles', 'settings'].includes(content.collections(me).find(c => c.name === e.collection)?.part)) : [];
    if (me && tab === 'suggestions') o.suggested = content ? await content.suggested(me) : [];
    if (me && tab === 'emails') Object.assign(o, { saved, off: await people.noticesOff(me.person.id), emails: (await people.get(me.person.id)).emails });
    if (me && tab === 'access') Object.assign(o, { methods: await people.methods(me.person.id), sessions: await people.sessions(me.person.id, token), kept: await kept.count(me.person.id) });
    return respond(youPage(o), status);
  }
  async function youAt(request, path) {
    const token = cookies(request)[SESSION], me = await people.whoami(token), tab = /^\/you(?:\/(?:([a-z]+)\/?)?)?$/.exec(path)?.[1] ?? '';
    const ask = () => redirect('/account/sign-in?to=' + encodeURIComponent(path));
    if (path === '/you/data.json') return me ? respond(JSON.stringify(await people.about(me.person.id, token), null, 2), 200, 'application/json; charset=utf-8') : ask();
    if ((tab === '' && !/^\/you\/?$/.test(path)) || !isTab(tab)) return notFound();
    if (!path.endsWith('/')) return redirect(path + '/');
    return !me && needsAccount(tab) ? ask() : you({ me, token, tab, saved: new URL(request.url).searchParams.has('saved') });
  }

  /** The CMS's own requests, in JSON: GET and PUT /cms/api/entry/<collection>/<slug>. */
  async function api(request, path) {
    const json = (body, status = 200) => respond(JSON.stringify(body), status, 'application/json; charset=utf-8');
    if (path !== '/cms/api/site' && !path.startsWith('/cms/api/entry/')) return json({ error: 'There\'s nothing at this address.' }, 404);
    const m = /^\/cms\/api\/entry\/([^/]+)\/([^/]+)(?:\/(history|credit|check|uses|act|note|suggest|decline|version\/([0-9a-f]{40})))?$/.exec(path);
    const own = /^\/cms\/api\/entry\/([^/]+)\/([^/]+)\/kept(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if (!m && !own && path !== '/cms/api/site') return json({ error: 'There\'s nothing at this address.' }, 404);
    const me = await people.whoami(cookies(request)[SESSION]);
    if (!me) return json({ error: 'Sign in first.' }, 401);
    // A page left open says who opened it, so what it sends is never done in the name of whoever signed in here since.
    const as = request.headers.get('x-cms-as'); if (as && as !== me.person.id && request.method !== 'GET') return json({ error: 'Someone else has signed in on this browser since you opened this page. Your work is still here: sign in as yourself in another tab, then try again.' }, 403);
    try {
      if (own) {
        const [, name, slug, id] = own;
        if (request.method === 'GET') { const asked = new URL(request.url).searchParams; return json(id ? await content.ownVersion(me, name, slug, id) : await content.ownList(me, name, slug, { before: asked.get('before'), limit: asked.get('limit') ?? 50 })); }
        if (request.method !== 'POST') return json({ error: 'Not allowed.' }, 405);
        if (request.headers.get('origin') !== origin) return json({ error: 'That request didn\'t come from this site.' }, 403);
        const sent = await request.json().catch(() => null) ?? {}; return json(id ? await content.ownChange(me, name, slug, id, sent) : await content.ownAdd(me, name, slug, sent));
      }
      if (!m) return request.method === 'GET' ? json(await content.describe(me)) : json({ error: 'Not allowed.' }, 405);
      if (m[3] && !['act', 'note', 'suggest', 'decline'].includes(m[3])) return request.method !== 'GET' ? json({ error: 'Not allowed.' }, 405) : json(m[4] ? await content.version(me, m[1], m[2], m[4]) : await content[m[3]](me, m[1], m[2]));
      if (request.method === 'GET' && !m[3]) return json(await content.open(me, m[1], m[2], { apart: true }));
      if (request.method !== (m[3] ? 'POST' : 'PUT')) return json({ error: 'Not allowed.' }, 405);
      if (request.headers.get('origin') !== origin) return json({ error: 'That request didn\'t come from this site.' }, 403);
      let sent; try { sent = await request.json(); } catch { sent = null; }
      return json(await content[m[3] ?? 'save'](me, m[1], m[2], sent ?? {}));
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message, ...(e.code && { code: e.code }) }, e.status);
      if (e instanceof SaveConflict) return json({ error: e.message, conflict: true }, 409);
      throw e;
    }
  }

  /** A picture, for people working on an entry that uses it. The public site has its own copies. */
  async function pictureFor(request, m) {
    const me = await people.whoami(cookies(request)[SESSION]);
    if (!me?.may.includes('open-drafts')) return notFound();
    try {
      const { bytes, type } = await content.picture(me, m[1], m[2], m[3]);
      return new Response(bytes, { headers: { ...headers, 'cache-control': 'private, max-age=300', 'content-type': type, 'content-security-policy': "default-src 'none'" } });
    } catch (e) { if (e instanceof Refused) return notFound(); throw e; }
  }

  const changedOf = (entries, of, slug) => { const e = slug && of && entries.find(e => e.collection === of.name && e.slug === slug && e.onSite !== null); return e ? `“${titleOf(e)}” is saved.` : ''; };

  /** The CMS's pages: the list of entries, and the editor, which is drawn in the browser. */
  async function cms(request, path) {
    const me = await people.whoami(cookies(request)[SESSION]);
    if (!me) return redirect('/account/sign-in?to=' + encodeURIComponent(encodeURI(path)));
    if (!me.may.includes('open-drafts')) return forbidden(me, request.method === 'GET' ? path : '/');
    const collections = content.collections(me), url = new URL(request.url), shown = async (more = {}) => ({ me, collections, groups, now: now(), ...more, entries: more.entries ?? await content.list(me) });
    if (path === '/cms' || path === '/cms/') return respond(admin.dashboard(await shown({ entries: (await content.list(me)).filter(e => !e.trashed) })));
    const list = /^\/cms\/content\/([^/]+)$/.exec(path), of = list && collections.find(c => c.name === list[1]);
    const sent = request.method === 'POST' ? await request.formData().catch(() => { throw new Refused('That form couldn\'t be read.'); }) : null;
    if (path === '/cms/media') {
      let error = null, removed = 0, status = 200;
      if (sent) try {
        if (!sent.get('sure')) throw new Refused('Tick the box to say you\'re sure.');
        ({ removed } = await content.removePictures(me, sent.getAll('pick').map(String)));
      } catch (e) { if (!(e instanceof Refused || e instanceof SaveConflict)) throw e; error = e.message; status = e.status ?? 409; }
      return respond(admin.mediaPage({ me, collections, groups, pictures: await content.media(me), ask: Object.fromEntries(url.searchParams), error, removed }), status, undefined, CSP + "; img-src 'self'");
    }
    const pictured = /^\/cms\/picture\/(.+)$/.exec(path);
    if (pictured) {
      const words = sent && Object.fromEntries(LASTING.map(k => [k, String(sent.get(k) ?? '')])); let error = null, did = null, status = 200;
      try {
        if (sent) try { did = await content.reword(me, pictured[1], words, sent.getAll('pick').map(p => { const [sha, id] = String(p).split(/ (.*)/s); return { sha, id }; })); }
        catch (e) { if (!(e instanceof Refused) || e.status === 404) throw e; error = e.message; status = e.status ?? 400; }
        const picture = await content.pictured(me, pictured[1]).catch(e => { if (did) return null; throw e; });
        if (!picture) return respond(pages.noticePage('That was done', 'What\'s said of the picture is changed, but its page couldn\'t be shown again.', { href: '/cms/media', text: 'Back to the pictures' }));
        return respond(admin.picturePage({ me, collections, groups, picture, from: Math.max(0, parseInt(url.searchParams.get('from'), 10) || 0), sent: error ? { words, picks: sent.getAll('pick').map(p => String(p).split(/ (.*)/s)[1]) } : null, did, error, most: MAX_AT_ONCE }), status, undefined, CSP + "; img-src 'self'");
      } catch (e) { if (!(e instanceof Refused)) throw e; return e.status === 404 ? notFound() : respond(pages.noticePage('Not now', e.message, { href: '/cms/media', text: 'Back to the pictures' }), e.status ?? 400); }
    }
    if (path === '/cms/views') {
      const name = String(sent.get('list') ?? ''), to = name ? `/cms/content/${name}` : '/cms/all';
      if (name && !collections.some(c => c.name === name)) return notFound();
      if (sent.get('remove')) { await views.remove(me.person.id, sent.get('remove')); return redirect(to + '?kept=no'); }
      try { const v = await views.save(me.person.id, { name: sent.get('name'), list: name, query: sent.get('query') }); return redirect(`${to}?${v.query}&kept=yes`); }
      catch (e) { if (!(e instanceof Refused)) throw e; return respond(pages.noticePage('Not saved', e.message, { href: to, text: 'Back to the list' }), e.status); }
    }
    if (of || path === '/cms/all') {
      const ask = askOf(url.searchParams); let result = null, error = null, kept = null;
      if (sent) {
        const asked = { action: String(sent.get('action') ?? ''), tag: String(sent.get('tag') ?? ''), picks: sent.getAll('pick').map(p => { const [sha, slug] = String(p).split(/ (.*)/s); return { sha, slug }; }) };
        try { result = await content.several(me, of.name, asked); delete ask.all; }
        catch (e) { if (!(e instanceof Refused)) throw e; error = e.message; kept = { ...asked, slugs: asked.picks.map(p => p.slug) }; }
      }
      const entries = await content.list(me);
      return respond(contentPage(await shown({ of, entries, result, error, sent: kept, ask, gone: of && ask.status === 'trash' ? await content.deleted(me, of.name) : [], views: await views.list(me.person.id),
        saved: { yes: 'Saved. It\'s at the top of this list from now on.', no: 'The view is deleted. What was in it isn\'t touched.' }[url.searchParams.get('kept')] ?? changedOf(entries, of, url.searchParams.get('changed')),
        ...(ask.problem && { problems: new Map((await content.unfinished(me)).map(e => [`${e.collection}/${e.slug}`, e.found])) }) })), error ? 400 : 200);
    }
    if (path === '/cms/replace') {
      if (!me.may.includes('publish')) return forbidden(me);
      const from = sent ?? url.searchParams, asked = { find: String(from.get('find') ?? '').slice(0, 1000), put: String(from.get('put') ?? '').slice(0, 1000), any: !!from.get('any'), part: !!from.get('part') }; let did = null, found = null, error = null, status = 200;
      const tried = async act => { try { return await act(); } catch (e) { if (!(e instanceof Refused)) throw e; error = e.message; status = e.status ?? 400; return null; } };
      if (sent) did = await tried(() => content.replaceAll(me, asked, sent.getAll('pick').map(p => { const [sha, id] = String(p).split(/ (.*)/s); return { sha, id }; })));
      if (asked.find || asked.put) { const said = error; found = await tried(() => content.replacing(me, asked)); error = said ?? error; }
      return respond(admin.replacePage({ me, collections, groups, asked, found, did, error, most: MAX_AT_ONCE }), status);
    }
    const waits = /^\/cms\/review(?:\/([^/]+)\/([^/]+))?$/.exec(path);
    if (waits) {
      const entries = await content.list(me), queue = queueOf(me, entries), [, name, slug] = waits, now = name ? queue.find(e => e.collection === name && e.slug === slug) : queue[0], next = queue[queue.indexOf(now) + 1] ?? queue.find(e => e !== now);
      const show = async (error = null, status = 200) => respond(reviewPage({ me, collections, groups, entries, queue, now: now ?? null, seen: now ? await content.open(me, now.collection, now.slug) : null, did: url.searchParams.get('did'), was: url.searchParams.get('was'), error, note: String(sent?.get('note') ?? '') }), status);
      if (name && !now) return sent ? respond(pages.noticePage('Not waiting any more', 'Someone has dealt with this since you opened it.', { href: '/cms/review', text: 'See what\'s waiting' }), 409) : redirect('/cms/review');
      if (!sent) return show();
      const action = String(sent.get('action')); if (!now || !['approve', 'return', 'publish'].includes(action)) return show('Choose what to do with it.', 400);
      if (action === 'return' && !String(sent.get('note') ?? '').trim()) return show('Say in the note what needs changing, so whoever wrote it knows why it came back.', 400);
      try { if (action === 'publish' && String(sent.get('note') ?? '').trim()) throw new Refused('A note goes with approving something or sending it back. Clear it to publish.'); await content.act(me, name, slug, { action, sha: String(sent.get('sha')), ...(action !== 'publish' && { note: String(sent.get('note') ?? '') }) }); }
      catch (e) { if (!(e instanceof Refused || e instanceof SaveConflict)) throw e; return show(e instanceof SaveConflict ? 'Someone saved this since you opened it. What\'s below is how it is now, so read it again first.' : e.message, e.status ?? 409); }
      return redirect(`/cms/review${next ? `/${next.collection}/${encodeURIComponent(next.slug)}` : ''}?${new URLSearchParams({ did: action, was: `${name}/${slug}` })}`);
    }
    const quick = /^\/cms\/quick\/([^/]+)\/([^/]+)$/.exec(path);
    if (quick) {
      const [, name, slug] = quick, back = { href: `/cms/content/${name}`, text: 'Back to the list' };
      let error = null, status = 200;
      try {
        if (sent) try { await content.quickly(me, name, slug, sent); return redirect(`/cms/content/${name}?changed=${encodeURIComponent(slug)}`); }
        catch (e) { if (!(e instanceof Refused || e instanceof SaveConflict)) throw e; error = e instanceof SaveConflict ? 'Someone changed this since you opened it. Look again, then save.' : e.message; status = e.status ?? 409; }
        return respond(quickPage({ me, collections, groups, ...await content.quick(me, name, slug), error, sent: status === 400 ? sent : null }), status);
      } catch (e) { if (!(e instanceof Refused)) throw e; return e.status === 404 ? notFound() : respond(pages.noticePage('Not now', e.message, back), e.status); }
    }
    if (path === '/cms/calendar') return respond(calendarPage(await shown({ month: monthOf(url.searchParams.get('month'), now()) })));
    if (path === '/cms/to-fix') return respond(admin.toFixPage({ me, collections, groups, list: await content.unfinished(me) }));
    const looking = /^\/cms\/preview\/([^/]+)\/([^/]+)$/.exec(path);
    if (looking) {
      try { return respond(await content.preview(me, looking[1], looking[2], { as: url.searchParams.get('as') }), 200, undefined, PREVIEW_CSP); }
      catch (e) { if (!(e instanceof Refused)) throw e; return respond(pages.noticePage('No preview', e.message, { href: '/cms/', text: 'Go to the dashboard' }), e.status); }
    }
    const taking = /^\/cms\/export\/([^/]+)\/([^/]+)$/.exec(path);
    if (taking) {
      const [, name, slug] = taking, q = url.searchParams;
      try {
        if (!q.get('file')) return respond(exportPage({ me, collections, groups, ...await content.exporting(me, name, slug, q.get('v')) }));
        const file = await content.exported(me, name, slug, { id: q.get('v'), as: q.get('as') ?? '' }), res = respond(file.body, 200, undefined, COPY_CSP + '; sandbox');
        res.headers.set('content-disposition', `attachment; filename="${file.name.replace(/[^\w.-]/g, '_')}"`); return res;
      } catch (e) { if (!(e instanceof Refused)) throw e; return respond(pages.noticePage('No copy', e.message, { href: '/cms/', text: 'Go to the dashboard' }), e.status); }
    }
    const moving = /^\/cms\/rename\/([^/]+)\/([^/]+)$/.exec(path);
    if (moving) {
      const [, name, slug] = moving, to = String(sent?.get('to') ?? slug).trim();
      try {
        const entry = await content.open(me, name, slug);
        if (!entry.actions.includes('rename')) return respond(pages.noticePage('This address can\'t change now', 'An entry has to be on the site, with no draft waiting, and you need to be able to publish it.', { href: `/cms/edit/${name}/${encodeURIComponent(slug)}`, text: 'Back to it' }), 409);
        let error = null;
        if (sent) try { await content.act(me, name, slug, { action: 'rename', sha: String(sent.get('sha')), to }); return redirect(`/cms/edit/${name}/${encodeURIComponent(to)}`); }
        catch (e) { if (!(e instanceof Refused || e instanceof SaveConflict)) throw e; error = e.message; }
        const { others, problem } = await content.renaming(me, name, slug);
        return respond(admin.renamePage({ me, collections, groups, of: collections.find(c => c.name === name), entry, to, others, problem, error: error ?? problem }), error ? 400 : 200);
      } catch (e) { if (e instanceof Refused && e.status === 404) return notFound(); throw e; }
    }
    const combining = /^\/cms\/combine\/([^/]+)\/([^/]+)$/.exec(path);
    if (combining) {
      const [, name, slug] = combining, to = String(sent?.get('to') ?? new URL(request.url).searchParams.get('to') ?? '').trim();
      try {
        const entry = await content.open(me, name, slug);
        if (!entry.actions.includes('combine')) return respond(pages.noticePage('This can\'t be combined now', 'It has to be on the site, with no draft waiting, and you need to be able to publish it.', { href: `/cms/edit/${name}/${encodeURIComponent(slug)}`, text: 'Back to it' }), 409);
        let error = null;
        if (sent) try { await content.act(me, name, slug, { action: 'combine', sha: String(sent.get('sha')), to }); return redirect(`/cms/edit/${name}/${encodeURIComponent(to)}`); }
        catch (e) { if (!(e instanceof Refused || e instanceof SaveConflict)) throw e; error = e.message; }
        const { problem, ...about } = await content.combining(me, name, slug);
        return respond(admin.combinePage({ me, collections, groups, of: collections.find(c => c.name === name), entry, to, ...about, problem, error: error ?? problem }), error ? 400 : 200);
      } catch (e) { if (e instanceof Refused && e.status === 404) return notFound(); throw e; }
    }
    if (path === '/cms/roles' || path === '/cms/activity') {
      if (!me.may.includes('manage-people')) return forbidden(me);
      const looks = { show: ['people', 'content'].find(s => s === url.searchParams.get('show')) ?? '', page: Math.min(1000, Math.max(1, Number.parseInt(url.searchParams.get('page'), 10) || 1)) };
      return respond(path === '/cms/roles' ? admin.rolesPage(await shown({ people: await people.list() })) : admin.activityPage({ me, collections, groups, ...await activity.list(looks), ...looks, titles: new Map((await content.list(me)).map(e => [`${e.collection}/${e.slug}`, String(e.values.title ?? e.values.name ?? e.slug)])) }));
    }
    const m = /^\/cms\/(?:(?:edit|(history))\/([^/]+)\/([^/]+)|new\/([^/]+))$/.exec(path), name = m && (m[2] ?? m[4]);
    if (!m || !content.collections(me).some(c => c.name === name)) return notFound();
    return respond((m[1] ? pages.historyPage : pages.editorPage)({ collection: name, slug: m[3] ?? '' }), 200, undefined, EDITOR_CSP);
  }

  const notFound = () => respond(pages.noticePage('Page not found', 'There\'s nothing at this address.', { href: '/', text: 'Go to the front page' }), 404);
  /** `to`: the page they asked for, to try again as someone else. Left out for a form, which has no page to go back to. */
  const forbidden = (me, to = '/') => respond(pages.closedPage({ me, to }), 403)

  /** One of the site's own files, with what a browser should and shouldn't let it do. A policy it already has is kept. */
  function guarded(file, more = {}) {
    const h = new Headers(file.headers), type = h.get('content-type') ?? '';
    for (const [k, v] of Object.entries(more)) h.set(k, v);
    h.set('x-content-type-options', 'nosniff'); if (!h.has('referrer-policy')) h.set('referrer-policy', 'strict-origin-when-cross-origin');
    const policy = type.startsWith('text/html') ? publicPolicy : type.startsWith('image/svg') ? "default-src 'none'; style-src 'unsafe-inline'; sandbox" : null;
    if (policy && !h.has('content-security-policy')) h.set('content-security-policy', policy);
    return new Response(file.body, { status: file.status, headers: h });
  }

  async function handle(request) {
    const url = new URL(request.url), path = canonicalPath(url.pathname);
    if (path === null) return respond(pages.noticePage('Bad address', 'This address can\'t be read.'), 400);
    if (/^\/account(\/|$)/i.test(path)) return account(request, path);
    if (/^\/you(\/|$)/.test(path) && (request.method === 'GET' || request.method === 'HEAD')) return youAt(request, path);
    if (content && path.startsWith('/cms/api/')) return api(request, path);
    const drawn = content && request.method === 'GET' && /^\/cms\/media\/([^/]+)\/([^/]+)\/(.+)$/.exec(path);
    if (drawn) return pictureFor(request, drawn);
    if (content && request.method === 'POST' && /^\/cms\/((media|views|replace)$|(content|rename|combine|review|quick|picture)\/)/.test(path)) return request.headers.get('origin') === origin ? cms(request, path) : respond(pages.noticePage('Not allowed', 'That request didn\'t come from this site.'), 403);
    if (content && /^\/cms(\/|\/(edit|new|history|content|rename|combine|preview|export|review|quick|picture)\/.*|\/(roles|review|activity|media|to-fix|replace|calendar|all))?$/.test(path) && request.method === 'GET') return cms(request, path);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { ...headers, allow: 'GET, HEAD' } });

    const gates = groups.gatesFor(path);
    if (!gates.length) return guarded(await assets.fetch(new Request(new URL(encodeURI(path) + url.search, origin), request)));
    const me = await people.whoami(cookies(request)[SESSION]);
    if (!me) return redirect('/account/sign-in?to=' + encodeURIComponent(url.pathname + url.search));
    if (!groups.mayRead(path, me.granted)) return forbidden(me, url.pathname + url.search);
    // Ask for the canonical address, so the file served is the one that was checked, and never let it be cached.
    const file = await assets.fetch(new Request(new URL(encodeURI(path) + url.search, origin), request));
    return guarded(file, { 'cache-control': 'private, no-store' });
  }

  return {
    people,
    async fetch(request) {
      try { return await handle(request); }
      catch (error) {
        if (error instanceof Refused) return respond(pages.noticePage('That didn\'t work', error.message, { href: '/account/sign-in', text: 'Sign in' }), error.status);
        console.error('cms.inator:', error?.stack ?? error);   // the cause is for the log, never the page
        return respond(pages.noticePage('Something went wrong', 'Please try again in a moment.'), 500);
      }
    }
  };
}
