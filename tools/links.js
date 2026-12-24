/* cms.inator: do the links to other sites still work? It asks those sites, so it's a command someone runs, and not something the CMS does by
   itself. Only what anyone can read is looked at: a link in a private area can say something by being asked about. */
const OWN = /^(localhost|.*\.(localhost|local|internal|lan|home|test)|[^.:]+)$/i, MOST = 5, AT_ONCE = 8;

/** Whether an address is on someone's own network, where other people's links can't go, and this shouldn't knock. */
function near(host) {
  const h = host.replace(/^\[|\]$/g, ''); if (h.includes(':')) return /^(::1?$|::ffff:|f[cd]|fe[89ab])/i.test(h);
  const [a, b] = /^\d+\.\d+\.\d+\.\d+$/.test(h) ? h.split('.').map(Number) : [];
  return a === undefined ? OWN.test(h.replace(/\.$/, '')) : a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b > 15 && b < 32) || (a === 192 && b === 168) || (a === 100 && b > 63 && b < 128);
}
const plain = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Every link out of a built site's public pages: Map(address → the pages that have it). `files`: [{ path, text }]. */
export function linksOut(files, gates = []) {
  const found = new Map();
  for (const { path, text } of files) {
    if (!path.endsWith('.html') || gates.some(g => (path + '/').startsWith(g))) continue;
    const page = path.replace(/index\.html$/, '');
    for (const [, , , href] of text.matchAll(/<a\s((?:"[^"]*"|'[^']*'|[^'">])*?\s)?href=(["'])(.*?)\2/gi)) {
      const url = URL.parse(plain(href)); if (!url || !/^https?:$/.test(url.protocol)) continue;
      url.hash = ''; if (!found.has(url.href)) found.set(url.href, new Set()); found.get(url.href).add(page);
    }
  }
  return new Map([...found].map(([url, pages]) => [url, [...pages].sort()]));
}

/** What became of one address: { gone }, { moved }, { unsure }, or {} if it's fine. */
async function look(get, first, wait) {
  let url = first, lasting = true;
  for (let i = 0; i <= MOST; i++) {
    if (near(new URL(url).hostname)) return i ? { unsure: 'it leads to a private address' } : { gone: 'only works on one computer or network' };
    let r;
    for (const method of ['HEAD', 'GET']) {   // many sites answer HEAD wrongly, so only a good answer to it counts
      try { r = await get(url, { method, redirect: 'manual', headers: { accept: 'text/html,*/*' }, signal: AbortSignal.timeout(wait) }); await r.body?.cancel(); if (r.status < 400) break; }
      catch (e) { r = null; if (method === 'HEAD') continue; const code = e.cause?.code ?? ''; return code === 'ENOTFOUND' ? { gone: 'there\'s no such site' } : { unsure: e.name === 'TimeoutError' ? 'it took too long' : /CERT|TLS|SSL|ALTNAME/.test(code) ? 'its certificate is no good' : 'it couldn\'t be reached' }; }
    }
    if (r.status >= 300 && r.status < 400) {
      const to = URL.parse(r.headers.get('location') ?? '', url); if (!to || !/^https?:$/.test(to.protocol)) return { unsure: 'it leads nowhere clear' };
      lasting &&= r.status === 301 || r.status === 308; to.hash = ''; url = to.href; continue;
    }
    if (r.status === 404 || r.status === 410) return { gone: `there's no page there (${r.status})` };
    if (r.status >= 400) return { unsure: `it answered ${r.status}` };
    return lasting && url !== first ? { moved: url } : {};
  }
  return { unsure: 'it goes round and round' };
}

/** @returns {Promise<{ problems: string[], notes: string[], asked: number }>}  A problem is a link that surely doesn't work. The rest is worth a look. */
export async function checkLinks({ files, gates = [], get = fetch, wait = 10000 }) {
  const links = linksOut(files, gates), sites = Map.groupBy(links.keys(), u => new URL(u).host), queue = [...sites.values()], found = new Map();
  // Several sites at once, and each site's pages one at a time.
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let list; (list = queue.shift());) for (const u of list) found.set(u, await look(get, u, wait)); }));
  const problems = [], notes = [], where = pages => `on ${pages.slice(0, 3).join(', ')}${pages.length > 3 ? `, and ${pages.length - 3} more` : ''}`;
  for (const [u, pages] of links) { const { gone, moved, unsure } = found.get(u); if (gone) problems.push(`${u}: ${gone}. It's ${where(pages)}`); else if (moved) notes.push(`${u} has moved to ${moved}. It's ${where(pages)}`); else if (unsure) notes.push(`${u}: ${unsure}, so try it yourself. It's ${where(pages)}`); }
  return { problems, notes, asked: links.size };
}
