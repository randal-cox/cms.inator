/* cms.inator: one item of the site's menu, as it's written in the settings: an address on this site ("/tags/"), or
   words and an address ("Shop | https://shop.example/"). */
export const BUILT_IN = [['/articles/', 'Articles'], ['/tags/', 'Tags'], ['/people/', 'People'], ['/search/', 'Search']];

/** @returns {{ label: string | null, to: string } | null}  Null if it isn't one. `label` is null to use the page's own title. */
export function menuItem(text) {
  const m = /^(?:([^|]*[^|\s])\s*\|\s*)?(\S+)$/.exec(String(text).trim());
  return m && /^(\/(?![/\\])[^\\]*|https:\/\/[^/\\]+.*)$/.test(m[2]) && (m[1] || m[2].startsWith('/')) ? { label: m[1]?.trim() ?? null, to: m[2] } : null;
}
