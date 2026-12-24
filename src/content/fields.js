/* cms.inator: what's wrong in an entry's fields, against what its collection says they are. The form keeps to that by itself, but files can also be
   changed by hand, and a collection can change after its entries were written. It only points things out. Runs anywhere. */

/** Widgets the form knows: the ones it edits, and ones it leaves as written. */
export const WIDGETS = ['string', 'text', 'markdown', 'number', 'boolean', 'datetime', 'date', 'select', 'relation', 'list', 'image', 'file', 'hidden'], KEPT = ['object', 'code', 'map', 'color', 'uuid', 'compute', 'keyvalue', 'richtext'];
const empty = v => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/**
 * @param {{ collection: object, entry: object, has?: (collection: string, slug: string) => boolean }} o  `has`: whether there's such an entry. Left out, nobody asks.
 * @returns {string[]}  Each in words.
 */
export function wrongFields({ collection, entry, has = null }) {
  const out = [];
  for (const f of collection.fields) {
    const widget = f?.widget ?? 'string', v = entry.values[f?.name], label = f?.label ?? f?.name;
    if (!f?.name || (f.name === 'body' && widget === 'markdown') || entry.unreadable?.includes(f.name) || !WIDGETS.includes(widget) || ['hidden', 'boolean'].includes(widget)) continue;
    if (empty(v)) { if (f.required !== false) out.push(`${label} is empty, and has to be filled in.`); continue; }
    const each = [].concat(v).filter(x => x !== null && typeof x !== 'object').map(String);
    if (widget === 'select') { const may = (f.options ?? []).map(o => String(o?.value ?? o)); for (const x of each) if (!may.includes(x)) out.push(`${label} has "${x}", which isn't one of its choices: ${may.slice(0, 8).join(', ')}${may.length > 8 ? ', and more' : ''}.`); }
    if (has && widget === 'relation' && (f.value_field ?? '{{slug}}') === '{{slug}}') for (const x of each) if (!has(f.collection, x)) out.push(`${label} names "${x}", which isn't there.`);
  }
  return out;
}
