// A small stand-in for a browser: keeps cookies, says where forms came from, and follows redirects when asked.
import { simulateSite } from '../src/sim/site.js';

export const ORIGIN = 'http://localhost:4330';
export const GROUPS = {
  members: { label: 'Members', gate: '/members/' },
  curators: { label: 'Curators', gate: '/curators/', includes: ['members'], may: ['mark-ready'] },
  admins: { label: 'Admins', gate: '/admins/', includes: ['curators'], may: ['manage-people'] }
};

export function newSite(o = {}) {
  const clock = { now: Date.UTC(2026, 11, 23) }, served = [];
  const assets = { fetch: async r => { served.push(new URL(r.url).pathname); return new Response('FILE ' + new URL(r.url).pathname, { headers: { 'cache-control': 'public, max-age=3600' } }); } };
  return Object.assign(simulateSite({ origin: ORIGIN, groups: GROUPS, assets, now: () => clock.now, ...o }), { clock, served });
}

export function newBrowser(site) {
  const jar = new Map();
  async function send(path, { method = 'GET', form, json, headers = {} } = {}) {
    const response = await site.fetch(new Request(new URL(path, ORIGIN), {
      method, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...((form || json) && { origin: ORIGIN }), ...headers }, ...(form && { body: new URLSearchParams(form) }), ...(json && { body: JSON.stringify(json) })
    }));
    for (const c of response.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v); }
    return { status: response.status, headers: response.headers, to: response.headers.get('location')?.replace(ORIGIN, ''), text: await response.text() };
  }
  const b = {
    jar, get: (path, o) => send(path, o), post: (path, form = {}, o) => send(path, { method: 'POST', form, ...o }),
    put: (path, json, headers) => send(path, { method: 'PUT', json, headers }),
    whoami: async () => JSON.parse((await send('/account/whoami')).text),
    async signIn(email, to = '/') { await b.post('/account/email', { email, to }); return b.post('/account/code', { code: site.mail.last(email) }); },
    /** Go through a provider as `email`; gives the response to coming back. */
    async with(id, email, { form = {}, subject } = {}) { const r = await b.post(`/account/with/${id}`, form); return b.get(site[id].answer(r.headers.get('location'), email, subject)); }
  };
  return b;
}
