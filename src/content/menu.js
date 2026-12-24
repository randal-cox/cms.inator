/* cms.inator: one item of the site's menu, as it's written in the settings: an address on this site ("/tags/"), or
   words and an address ("Shop | https://shop.example/"). */
const USUAL = { articles: ['/articles/', 'Articles'], tags: ['/tags/', 'Tags'], people: ['/people/', 'People'], series: ['/series/', 'Series'] };

/**
 * What a collection's pages are like: 'articles', 'tags', 'people', 'pages', or 'series', whatever the site calls it, or "+" and its name for a
 * kind of the site's own. `collections`: all of the site's.
 */
export const kindOf = (c, collections) => (['articles', 'tags', 'people'].includes(c.part) ? c.part : ['settings', 'pages', 'series'].includes(c.name) || (c.name in USUAL && !collections.some(x => x.part === c.name)) ? c.name : `+${c.name}`);

/** Where the list of a collection's pages goes: what its address has before {slug}. Null if that's the front page, or not a place. */
const listAt = c => /^(\/(?:[^/{}]+\/)+)\{slug\}\/?$/.exec(c?.address ?? '')?.[1] ?? null;

/** The site's lists, as [address, name, kind], in the order a menu has them. One a site has nothing in for everyone to see isn't built. */
export function listsOf(collections) {
  const usual = kind => { const c = collections.find(x => kindOf(x, collections) === kind), [to, label] = USUAL[kind], at = listAt(c) ?? to; return [at, c && (kind !== 'people' || at !== to) ? c.label : label, kind]; };
  // Two kinds with one place for their lists share a site's address, so only the first has a list.
  const seen = new Set();
  return [usual('articles'), usual('tags'), usual('people'), ['/search/', 'Search', 'search'], ...(collections.some(c => c.name === 'series') ? [usual('series')] : []),
    ...collections.filter(c => listAt(c) && kindOf(c, collections).startsWith('+')).map(c => [listAt(c), c.label, kindOf(c, collections)])].filter(([to]) => !seen.has(to) && seen.add(to));
}

/** @returns {{ label: string | null, to: string } | null}  Null if it isn't one. `label` is null to use the page's own title. */
export function menuItem(text) {
  const m = /^(?:([^|]*[^|\s])\s*\|\s*)?(\S+)$/.exec(String(text).trim());
  return m && /^(\/(?![/\\])[^\\]*|https:\/\/[^/\\]+.*)$/.test(m[2]) && (m[1] || m[2].startsWith('/')) ? { label: m[1]?.trim() ?? null, to: m[2] } : null;
}
