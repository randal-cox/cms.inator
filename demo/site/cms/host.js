// What the demo site tells the entry editor: how it turns Markdown into a page, and the works it can cite.
import { marked } from './marked/marked.esm.js';
import { markdownExtras } from './markdown-extras.js';   // draft.inator's own, copied: footnotes, 1^st^, and H~2~O
import { works } from './work-list.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Raw HTML in the Markdown is shown as text, and links go only to the web, mail, or this site.
marked.use({ gfm: true, renderer: {
  html({ text }) { return esc(text); },
  // marked puts a picture's description in as it's written, so quotes in it could add attributes and tags. A site's own renderer has to escape it too.
  image({ href, title, text }) { return /^(https?:|blob:|(?![a-z][a-z0-9+.-]*:))/i.test(href || '') ? `<img src="${esc(href)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''}>` : esc(text); },
  link({ href, title, tokens }) {
    const inner = this.parser.parseInline(tokens);
    return /^(https?:|mailto:|#|\/|\.{0,2}\/)/i.test(href || '') ? `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}>${inner}</a>` : inner;
  }
} });
marked.use(markdownExtras(marked));
export const options = { render: md => marked.parse(md), blocks: ['citation', 'figure'] };
export { works };
// draft.inator's Cite block looks for the works here.
if (globalThis.window) Object.assign(window, { DRAFT_WORKS: works.map(w => ({ ...w })), DRAFT_TOPICS: [] });
export const scripts = ['/cms/app/draft/blocks/citation.js', '/cms/app/draft/blocks/figure.js'];
