/* cms.inator on Cloudflare Workers. A site's own worker is a few lines (demo/worker.js is one):

     import { createWorker } from 'cms-inator/src/server/worker.js';
     import site from './.cms-inator/site.js';                      // written by `cms-inator build --server`
     import { options, works } from './site/cms/host.js';
     export default createWorker({ site, render: options.render, works });

   What it's given to work with (docs/going-live.md says how to set each one up):
     ORIGIN, DB, ASSETS            needed. Without them nothing is served, since the gates couldn't be kept.
     EMAIL and MAIL_FROM           needed, unless the worker passes its own `mailer`.
     GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID, GITHUB_APP_KEY      to edit. Without them the site can only be read.
     GOOGLE_CLIENT_ID and _SECRET, GITHUB_CLIENT_ID and _SECRET     more ways to sign in
     VISITOR_KEY                   needed: a long random secret, which scrambles who asked for a code
     CODES_LIMIT                   a rate limiter, for how many codes one visitor may ask for

     BUILD_HOOK                    a secret address that builds the site when posted to, for scheduled entries

   Its clock (triggers.crons) runs scheduled() every 5 minutes. It clears who asked, and asks for a build if an entry
   has come due since the last one.

   Nothing here may import the simulator, or anything only Node has: test/worker.test.js checks. */
import { createGroups } from '../content/groups.js';
import { createSite } from '../content/site-file.js';
import { readYaml } from '../content/yaml.js';
import { createActivity } from './activity.js';
import { createApp } from './app.js';
import { createContent } from './content.js';
import { createAppToken, createRepository } from './github.js';
import { cloudflareMail } from './mail.js';
import { keyed } from './crypto.js';
import { createNotes } from './notes.js';
import { createSuggestions } from './suggestions.js';
import { createNotices } from './notices.js';
import { createPeople } from './people.js';
import { github, google } from './providers.js';
import { askForBuild, wantsBuild } from './due.js';
import { tidy } from './sign-in.js';
import { createKept, tidyKept } from './kept.js';

/** One visitor, for counting. An IPv6 visitor has a whole /64 to themselves, so that's what's counted. */
export function visitorOf(address) {
  if (!address?.includes(':')) return address ?? 'unknown';
  const [head, tail] = address.split('::').map(s => s.split(':').filter(Boolean)), all = tail === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return all.slice(0, 4).map(p => p.replace(/^0+(?=.)/, '').toLowerCase()).join(':');
}

/** Settings that go together: all of them, or none (null). Some but not all is a mistake worth stopping for. */
function together(env, ...names) {
  const there = names.filter(n => env[n]);
  if (there.length && there.length < names.length) throw new Error(`${names.filter(n => !env[n]).join(' and ')} isn't set, but ${there.join(' and ')} is.`);
  return there.length ? names.map(n => env[n]) : null;
}

/** @param {{ site: object, render?: Function, works?: object[], cite?: Function, mailer?: (env: object) => { send: Function }, publicPolicy?: string, fetch?: typeof fetch, now?: () => number }} o `site`: what the build wrote. */
export function createWorker({ site: built, render = null, works, cite, mailer = null, publicPolicy, fetch: f = (...a) => globalThis.fetch(...a), now = Date.now }) {
  const site = createSite(built.cms, built.config), groups = createGroups(built.groups), index = async () => built.entries, builtAt = Number.isNaN(Date.parse(built.at)) ? null : Date.parse(built.at);
  const settings = built.entries.find(e => e.collection === 'settings'), title = String((settings && readYaml(settings.text).values.title) ?? site.repository.repo);
  const token = {};   // GitHub's, kept between requests. Only the text of it: Workers don't let requests share work under way.

  function start(env, context) {
    const missing = ['ORIGIN', 'DB', 'ASSETS'].filter(n => !env[n]); if (missing.length) throw new Error(`${missing.join(', ')} isn't set.`);
    const mail = together(env, 'EMAIL', 'MAIL_FROM'), withGoogle = together(env, 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'), withGitHub = together(env, 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'), app = together(env, 'GITHUB_APP_ID', 'GITHUB_APP_INSTALLATION_ID', 'GITHUB_APP_KEY');
    if (!mailer && !mail) throw new Error('EMAIL and MAIL_FROM aren\'t set, so nobody could sign in.');
    if (String(env.VISITOR_KEY ?? '').length < 32) throw new Error('VISITOR_KEY isn\'t set, or is shorter than 32 characters.');
    const db = env.DB, origin = env.ORIGIN, post = mailer ? mailer(env) : cloudflareMail({ binding: mail[0], from: mail[1], site: title });
    const later = context?.waitUntil ? p => { context.waitUntil(p); } : undefined;
    const repository = app && createRepository({ ...site.repository, fetch: f, token: createAppToken({ appId: app[0], installationId: app[1], privateKey: app[2], fetch: f, now, cache: token }) });
    const content = repository && createContent({ site, groups, repository, index, builtAt, render, works, cite, origin, now, notes: createNotes({ db, now }), suggestions: createSuggestions({ db, now }), kept: createKept({ db, now }), activity: createActivity({ db, now }), later, notices: createNotices({ db, people: createPeople({ db, groups, now }), mailer: post, origin, now }), authorEmail: id => `${id}@users.noreply.${new URL(origin).hostname}` });
    return createApp({ origin, groups, db, content, now, publicPolicy, assets: env.ASSETS, mailer: post,
      providers: [withGoogle && google({ clientId: withGoogle[0], clientSecret: withGoogle[1], fetch: f, now }), withGitHub && github({ clientId: withGitHub[0], clientSecret: withGitHub[1], fetch: f })].filter(Boolean),
      visitorOf: (request, email) => keyed(env.VISITOR_KEY, visitorOf(request.headers.get('cf-connecting-ip')) + ' ' + email),
      mayAsk: env.CODES_LIMIT ? async request => (await env.CODES_LIMIT.limit({ key: visitorOf(request.headers.get('cf-connecting-ip')) })).success : null });
  }

  return {
    async fetch(request, env, context) {
      let app; try { app = start(env, context); } catch (e) { console.error('cms.inator can\'t start:', e.message); return new Response('This site isn\'t set up yet.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }); }
      // One address for the site: a sign-in at another name for it wouldn't carry over.
      const url = new URL(request.url);
      if (url.origin !== env.ORIGIN) return ['GET', 'HEAD'].includes(request.method) ? new Response(null, { status: 308, headers: { location: env.ORIGIN + url.pathname + url.search } }) : new Response(null, { status: 421 });
      return app.fetch(request);
    },
    async scheduled(event, env) {
      // Each does its work whatever becomes of the other. The time is when the clock meant to run, so running late skips nothing.
      const t = event?.scheduledTime ? Number(event.scheduledTime) : now(), jobs = [(async () => tidy(env.DB, now()))(), (async () => tidyKept(env.DB, now()))()];
      if (env.BUILD_HOOK && wantsBuild({ site, entries: built.entries, builtAt, now: t })) jobs.push(askForBuild(env.BUILD_HOOK, f));
      const failed = (await Promise.allSettled(jobs)).find(j => j.status === 'rejected'); if (failed) throw failed.reason;
    }
  };
}
