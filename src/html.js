/* cms.inator: HTML from templates whose values are escaped unless they're HTML already. Runs anywhere. */
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const show = v => v instanceof Html ? v.s : Array.isArray(v) ? v.map(show).join('') : v == null || v === false ? '' : String(v).replace(/[&<>"']/g, c => ESC[c]);
/** A template whose values are always escaped, unless they came from this same function. */
export const html = (parts, ...values) => new Html(parts.reduce((out, part, i) => out + show(values[i - 1]) + part));
/** HTML that is already safe: only for what this code, or an escaping Markdown renderer, made. */
export const trusted = s => new Html(s);
