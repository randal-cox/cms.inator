/* cms.inator: asking the site for something, from its own pages. Errors carry words for the person to read. */
export async function ask(path, options) {
  let r;
  try { r = await fetch(path, options); } catch { throw new Error('The site couldn\'t be reached. Your work is still here; try again in a moment.'); }
  const body = await r.json().catch(() => ({ error: `The site answered with an error (${r.status}).` }));
  if (r.status === 401) throw new Error('You\'ve been signed out. Sign in again in another tab, then come back and save.');
  if (!r.ok) throw Object.assign(new Error(body.error), { conflict: body.conflict === true });
  return body;
}
