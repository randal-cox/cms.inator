/* cms.inator: asking the site for something, from its own pages. Errors carry words for the person to read. */
/** Who opened this page. Set once it's known, and sent with every change, so a tab left open never acts as whoever signed in after them. */
let me = null; export const askAs = id => { me = id; };
const LONGEST = 120_000;   // on a bad connection an answer may never come

export async function ask(path, options = {}) {
  let r; const { headers, ...rest } = options, changes = !['GET', 'HEAD'].includes(options.method ?? 'GET');
  try { r = await fetch(path, { signal: AbortSignal.timeout(LONGEST), ...rest, headers: { ...headers, ...(changes && me && { 'x-cms-as': me }) } }); } catch { throw Object.assign(new Error('The site couldn\'t be reached. Your work is still here; try again in a moment.'), { code: 'offline' }); }
  const body = await r.json().catch(() => null), whole = body !== null && typeof body === 'object';
  if (r.status === 401) throw Object.assign(new Error('You\'ve been signed out. Sign in again in another tab, then come back and save.'), { code: 'forbidden' });
  // Some networks answer in the site's place, and an answer can be cut off. Then nobody knows whether it was done.
  if (!whole) throw Object.assign(new Error(r.ok ? 'The site\'s answer didn\'t arrive whole, so it isn\'t certain this was done. Your work is still here; try again.' : `The site answered with an error (${r.status}).`), { code: 'offline' });
  if (!r.ok) throw Object.assign(new Error(body.error ?? `The site answered with an error (${r.status}).`), { conflict: body.conflict === true, code: body.code ?? { 403: 'forbidden', 404: 'not-found' }[r.status] });
  return body;
}
