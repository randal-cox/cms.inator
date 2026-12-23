// What the demo site tells the entry editor: how it turns Markdown into a page, and the works it can cite.
import { marked } from './marked/marked.esm.js';
import { works } from './work-list.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Raw HTML in the Markdown is shown as text, and links go only to the web, mail, or this site.
marked.use({ gfm: true, renderer: {
  html({ text }) { return esc(text); },
  link({ href, title, tokens }) {
    const inner = this.parser.parseInline(tokens);
    return /^(https?:|mailto:|#|\/|\.{0,2}\/)/i.test(href || '') ? `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}>${inner}</a>` : inner;
  }
} });
export const options = { render: md => marked.parse(md), blocks: ['citation', 'figure'] };
export { works };
// draft.inator's Cite block looks for the works here.
if (globalThis.window) Object.assign(window, { DRAFT_WORKS: works.map(w => ({ ...w })), DRAFT_TOPICS: [] });
export const scripts = ['/cms/app/draft/blocks/citation.js', '/cms/app/draft/blocks/figure.js'];
