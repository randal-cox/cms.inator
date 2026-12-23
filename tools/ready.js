/* cms.inator: is a site's wrangler.jsonc safe and filled in? Cloudflare takes it as it is, and one line of it keeps the
   private areas private, so it's worth a look before each deployment. It asks Cloudflare nothing. */

/** JSON with comments and trailing commas, as wrangler reads it. */
export const readJsonc = text => JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? ' ').replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, s) => s ?? ''));

const SECRETS = ['VISITOR_KEY', 'BUILD_HOOK', 'GITHUB_APP_KEY', 'GOOGLE_CLIENT_SECRET', 'GITHUB_CLIENT_SECRET'], INVENTED = /(^|\.)(example|test|invalid|localhost)$|(^|\.)example\.(com|org|net)$/i;

/**
 * @param {string} text  The settings file.
 * @param {{ origin?: string }} o  The address the site was built for, if known.
 * @returns {string[]} what's wrong, in words. Empty when it's ready.
 */
export function checkSettings(text, { origin = null } = {}) {
  let all; try { all = readJsonc(text); } catch (e) { return [`It can't be read: ${e.message}`]; }
  // A named environment has none of the main one's settings, except its files.
  const out = [], named = [['', all], ...Object.entries(all.env ?? {}).map(([k, v]) => [`In "${k}": `, { assets: all.assets, ...v }])];
  for (const [where, s] of named) {
    const say = m => out.push(where + m), vars = s.vars ?? {}, db = (s.d1_databases ?? []).find(d => d.binding === 'DB'), { assets } = s;
    if (!assets?.directory || assets.binding !== 'ASSETS') say('assets needs a directory, and the binding "ASSETS".');
    // Exactly true: a list of paths would leave out whatever nobody thought of.
    if (assets?.run_worker_first !== true) say('assets.run_worker_first must be true. Without it, Cloudflare gives the private areas to anyone.');
    if (!db) say('d1_databases needs one with the binding "DB".');
    else if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(db.database_id ?? '')) say('The database\'s database_id isn\'t filled in. "wrangler d1 create" gives it.');
    let host = null; try { const u = new URL(vars.ORIGIN); if (u.protocol === 'https:' && u.origin === vars.ORIGIN) host = u.hostname; } catch { /* said below */ }
    if (!host) say('vars.ORIGIN must be the site\'s address: https://, the name, and nothing after it.');
    else if (INVENTED.test(host)) say(`vars.ORIGIN is still an example: ${vars.ORIGIN}.`);
    if (host && origin && origin !== vars.ORIGIN) say(`The site was built for ${origin}, but vars.ORIGIN is ${vars.ORIGIN}.`);
    if (!(s.send_email ?? []).some(b => b.name === 'EMAIL')) say('send_email needs one with the name "EMAIL", or nobody can sign in.');
    const from = /^[^@\s]+@([^@\s]+)$/.exec(vars.MAIL_FROM ?? '')?.[1];
    if (!from) say('vars.MAIL_FROM must be the address codes come from.'); else if (INVENTED.test(from)) say(`vars.MAIL_FROM is still an example: ${vars.MAIL_FROM}.`);
    if (!(s.ratelimits ?? []).some(r => r.name === 'CODES_LIMIT')) say('ratelimits has no "CODES_LIMIT", so one visitor could ask for codes without end.');
    if (!(s.triggers?.crons ?? []).includes('*/5 * * * *')) say('triggers.crons needs "*/5 * * * *", or who asked for a code is kept until someone next signs in.');
    for (const k of SECRETS) if (k in vars) say(`${k} is in vars. Anyone who can read this file has it. Take it out, make a new one, and use "wrangler secret put".`);
  }
  return out;
}
