/* cms.inator: names that look like the same thing written two ways, such as "Boat" and "Boats", or "Night sky" and "night-sky". Plain rules, and
   only ever a suggestion: a person decides. */

const single = w => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && /(?:s|x|z|ch|sh)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w);
/** A name with its case, accents, punctuation, spaces, and plurals taken away. */
export const plainName = name => String(name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(single).join('');

/** The groups of `items` whose names look alike, each of two or more, in the order given. `nameOf(item)` is an item's name. */
export function alike(items, nameOf) {
  const by = new Map();
  for (const i of items) { const k = plainName(nameOf(i)); if (k) by.set(k, [...by.get(k) ?? [], i]); }
  return [...by.values()].filter(g => g.length > 1);
}
