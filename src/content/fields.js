/* cms.inator: what's wrong in an entry's fields, against what its collection says they are. The form keeps to that by itself, but files can also be
   changed by hand, and a collection can change after its entries were written. It only points things out. Runs anywhere. */

import { readDate } from './dates.js';

/** Widgets the form knows: the ones it edits, and ones it leaves as written. */
export const WIDGETS = ['string', 'text', 'markdown', 'number', 'boolean', 'datetime', 'date', 'select', 'relation', 'list', 'image', 'file', 'hidden'], KEPT = ['object', 'code', 'map', 'color', 'uuid', 'compute', 'keyvalue', 'richtext'];
const KEYS = {
  collection: 'name label label_singular description icon folder files file create delete hide publish extension format fields slug path identifier_field summary preview_path preview_path_date_field sortable_fields view_filters view_groups filter media_folder public_folder media_library editor nested meta i18n limit divider yaml_quote thumbnail frontmatter_delimiter',
  field: 'name label label_singular widget required hint comment preview pattern i18n default options multiple dropdown_threshold min max step value_type value_field display_fields search_fields collection file filters fields field types typeKey type time_format date_format format picker_utc media_folder public_folder media_library accept choose_url modes buttons editor_components minimal linked_images sanitize_preview prefix suffix before_input after_input readonly condition allow_add allow_remove allow_reorder add_to_top collapsed minimize_collapsed summary thumbnail root key_label value_label default_language allow_language_selection output_code_only keys code_mirror_config decimals geometry_type allowInput enableAlpha read_only value slug_length prefix_length use_b32_encoding'
};
/** Is one word a slip away from the other? */
function near(a, b) {
  let row = [...b, ''].map((_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length] <= (Math.min(a.length, b.length) > 4 ? 2 : 1);
}
/** Settings that look like a slip for one we know, in words. One that looks like nothing we know may be Sveltia's own, and is let be. */
export const misspelt = (o, what) => { const known = KEYS[what].split(' '); return Object.keys(o).filter(k => !known.includes(k)).flatMap(k => { const meant = known.find(x => !(x in o) && near(k.toLowerCase(), x)); return meant ? [`"${k}" isn't a setting. Is it meant to be "${meant}"?`] : []; }); };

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
    if (['date', 'datetime'].includes(widget)) for (const x of each) if (readDate(x) === null) out.push(`${label}: "${x.slice(0, 40)}" can't be read as a date, so readers don't see it. Write it as 2026-12-24.`);
    if (widget === 'select') { const may = (f.options ?? []).map(o => String(o?.value ?? o)); for (const x of each) if (!may.includes(x)) out.push(`${label} has "${x}", which isn't one of its choices: ${may.slice(0, 8).join(', ')}${may.length > 8 ? ', and more' : ''}.`); }
    if (has && widget === 'relation' && (f.value_field ?? '{{slug}}') === '{{slug}}') for (const x of each) if (!has(f.collection, x)) out.push(`${label} names "${x}", which isn't there.`);
  }
  return out;
}
