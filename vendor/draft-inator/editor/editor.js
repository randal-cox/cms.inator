/* draft.inator: the article editor. Markdown with draft.inator's blocks (Cite, Figure) and a live preview, mounted
   into any element: a whole window, or a box inside the site's own page so its menus stay in view.

     import { mountEditor } from '/admin/draft-inator/editor/editor.js';
     mountEditor(document.querySelector('#edit-here'), {
       text: markdown,                       // the page's Markdown
       render: md => html,                   // the site's Markdown renderer (escape raw HTML in it)
       save: async text => 'Pull request opened',   // optional: where Save sends the text
     });

   With `fields` (or `collection`), the editor takes the whole file: front matter in a Details panel drawn from the
   collection's fields, the body in the text box; `save` and `text` then carry the whole file. Without them (or with
   `bodyOnly: true`), body-only mode: the text box holds the whole text given, and nothing is split off.

   For hosts: `header` (an element shown above the text), and on the returned editor on('change' | 'provenance', fn),
   off(), insert(text, { at }), and flush(). See docs/editor.md, "API for hosts".

   Load src/editor/forms.js, the works list, and the blocks (src/blocks/*.js) first, as classic scripts. Plain
   browser JavaScript, no dependencies, no inline handlers, so it runs under a strict Content Security Policy. */
import { findMath, refText, mathHTML } from './crossref.js';
import { splitFrontMatter } from './frontmatter.js';
import { drawDetails, checkDetails } from './details.js';
import { tidySource } from './tidy.js';
import { createEmitter, changeFeed, inputSource, insertedRange, provenance, detailsFields, HOST_EVENTS } from './host.js';
import { findTables, tableAt, TABLE_LABEL, pastedTable, tableSummary } from './tables.js';
import { findBreaks, breakChip, breakInsert, breakHTML, columnsOpen, COLUMNS_CLOSE, openBreak, KINDS as BREAK_KINDS } from './breaks.js';
import { resolveFileMenu, exportName, standaloneHTML } from './file-menu.js';
import { resolveVersions, createBrowserVersions, autoVersions, versionSender, setAsideKept, troubleText, inWhere, planRestore, whenLabel, countWords } from './versions.js';
import { createVersionsPanel } from './versions-panel.js';
import { createMergeModel, createMergeView, MERGE_WORDS } from './merge-view.js';
import { asSettings, describeDocument, siteLayers, readDocumentSettings, writeDocumentSettings, documentChanges, documentNames, captionSeparator } from './document.js';
import { openDocumentSettings } from './document-dialog.js';
import { codeFinder, codeRanges, numberDocument } from './numbering.js';

const LAYOUTS = [
  { id: 'split', label: 'Side by side' },
  { id: 'stacked', label: 'Stacked' },
  { id: 'write', label: 'Write only' },
  { id: 'preview', label: 'Preview only' }
];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') n.textContent = v;
    else if (k === 'class') n.className = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const kid of [].concat(kids)) if (kid) n.append(kid);
  return n;
}

// Blocks found in Markdown: figures (lines of their own) and citations, outside code. A block that isn't loaded (or
// isn't enabled) is skipped, and its tags stay as text.
function findBlocks(text, cite, figure) {
  const inCode = codeFinder(text);
  const found = [];
  if (figure) for (const m of text.matchAll(new RegExp(figure.pattern.source, 'gm'))) if (!inCode(m.index)) found.push({ kind: 'figure', start: m.index, end: m.index + m[0].length, match: m });
  if (cite) for (const m of text.matchAll(new RegExp(cite.pattern.source, 'g'))) if (!inCode(m.index)) found.push({ kind: 'citation', start: m.index, end: m.index + m[0].length, match: m });
  found.inCode = inCode;
  return found.sort((x, y) => x.start - y.start);
}

// The blocks the page loaded, limited to `allowed` (ids such as ['citation']) when given.
function enabledBlocks(allowed) {
  const all = (window.DraftForms && window.DraftForms.components) || {};
  const on = id => all[id] && (!allowed || allowed.includes(id)) ? all[id] : null;
  return { cite: on('citation'), figure: on('figure') };
}

/**
 * Whether a page body is written in HTML rather than Markdown (most of its text is inside HTML elements). The editor
 * edits Markdown; an HTML body would show its tags as text in the preview, so a site may prefer not to offer it.
 * @param {string} body
 * @returns {'markdown' | 'html'}
 */
export function bodyKind(body) {
  let text = '', at = 0;
  for (const [a, z] of codeRanges(body)) { text += body.slice(at, a); at = z; }
  text = (text + body.slice(at)).trim();
  if (!text) return 'markdown';
  const inTags = (text.match(/<(p|div|ul|ol|li|section|table|h[1-6]|blockquote|figure)\b[^>]*>[\s\S]*?<\/\1>/gi) || []).join('').length;
  return inTags / text.length > 0.5 ? 'html' : 'markdown';
}

/**
 * The article as readers see it: Markdown through the site's renderer, with figures laid out as their tags say and
 * citations shown by their notes, plus a list of the works cited (at {cite endnote}, or at the end).
 * @param {string} text  Markdown with draft.inator blocks.
 * @param {object} [options]
 * @param {(markdown: string) => string} [options.render]  The site's Markdown renderer (it must escape raw HTML).
 * @param {string[]} [options.blocks]  Only these blocks (ids, such as ['citation']); default: every block loaded.
 * @param {(path: string) => string | null} [options.imageURL]  Where to load an image from; null if it isn't
 *   available (shown as a note, not a broken image). Default: the path itself.
 * @param {object} [options.document]  The document's settings (resolveDocument's result, document.js): how equations
 *   are numbered and what figures, tables, and equations are called. Default: the built-in settings. `refNames`, when
 *   given, wins over its words.
 * @returns {{ html: string, title: string, words: number, citations: number, figures: number }}
 */
export function renderArticle(text, options = {}) {
  const { cite, figure } = enabledBlocks(options.blocks);
  const WORKS = Object.fromEntries((window.DRAFT_WORKS || []).map(w => [w.id, w]));
  const imageURL = options.imageURL || (p => p);
  const compiler = options.citations?.compileHTML && options.citations.cache ? options.citations : null;
  // Citations inside a figure's caption belong to the figure: they're drawn with its caption, not again after it.
  const all = findBlocks(text, cite, figure), cited = [], parts = [];
  const figures = all.filter(b => b.kind === 'figure');
  // Wrapped tables ({table …} … {/table}): their opening and closing lines frame the table; anything found inside
  // those two lines (a citation in a caption) belongs to them.
  const wrappedTables = findTables(text).filter(t => t.options && !all.inCode(t.start));
  // Every number (equations, figures, and tables) comes from numberDocument (numbering.js), as a server's or a
  // build's does, so the preview and they can't drift apart.
  const settings = asSettings(options.document);
  const names = { ...documentNames(settings), ...(options.refNames || {}) }, after = captionSeparator(settings);
  const numbered = numberDocument(text, settings, { figure: figure ? figure.pattern : null, cite: cite ? cite.pattern : null, names });
  const tableFrames = wrappedTables.flatMap(t => {
    const openEnd = text.indexOf('\n', t.start), closeStart = text.lastIndexOf('\n', t.end - 1) + 1;
    return [{ kind: 'table-open', start: t.start, end: openEnd, options: t.options, number: numbered.byStart.get(t.start) }, { kind: 'table-close', start: closeStart, end: t.end, options: t.options }];
  });
  const inFrame = (a, z) => tableFrames.some(f => a >= f.start && z <= f.end);
  const blocks = all.filter(b => (b.kind === 'figure' || !figures.some(f => b.start >= f.start && b.end <= f.end)) && !inFrame(b.start, b.end));
  blocks.inCode = all.inCode;
  // Maths and cross-references ({ref eq:n}), outside code and outside other blocks; then numbers for every label.
  const inBlock = (a, z) => blocks.some(b => a < b.end && z > b.start);
  const maths = findMath(text, blocks.inCode).filter(m => !inBlock(m.start, m.end) && !inFrame(m.start, m.end));
  // Breaks ({break page}, a line of its own) outside code and outside other blocks.
  const breaks = findBreaks(text, blocks.inCode).filter(p => !inBlock(p.start, p.end) && !inFrame(p.start, p.end));
  const found = [...blocks, ...maths, ...tableFrames, ...breaks].sort((x, y) => x.start - y.start);
  found.inCode = blocks.inCode;
  for (const b of blocks) if (b.kind === 'figure') b.data = figure.fromBlock(b.match);
  const { numbers, byStart: eqNumbers } = numbered;
  const crossref = [...numbered.diagnostics];
  const hold = html => `DRAFTPH${parts.push(html) - 1}X`;
  let out = '', last = 0, columns = false;
  // A caption's own citations, maths, and references, drawn the same way as the article's.
  const inline = s => {
    const marks = [];
    if (cite) for (const m of s.matchAll(new RegExp(cite.pattern.source, 'g'))) marks.push({ kind: 'citation', start: m.index, end: m.index + m[0].length, match: m });
    for (const m of findMath(s, () => false)) if (m.kind !== 'math' || !m.display) if (!marks.some(x => m.start < x.end && m.end > x.start)) marks.push(m);
    marks.sort((x, y) => x.start - y.start);
    // A figure's value holds \{ and \} for braces that are text, not a marker (figure.js): they show as braces.
    const text = t => esc(t.replace(/\\([{}])/g, '$1'));
    let o = '', at = 0;
    for (const m of marks) { o += text(s.slice(at, m.start)) + draw(m); at = m.end; }
    return o + text(s.slice(at));
  };
  function draw(b) {
    if (b.kind === 'math') {
      const r = mathHTML(b, options.math || null, { number: b.label ? numbers.get(b.label) : b.display ? eqNumbers.get(b.start) : undefined, macros: options.mathMacros });
      if (r.error) crossref.push({ code: 'math-error', at: b.start, message: `Maths that doesn't parse: ${r.error}` });
      return r.html;
    }
    if (b.kind === 'ref') {
      const said = refText(b.label, numbers, names);
      if (!said) crossref.push({ code: 'ref-missing', label: b.label, at: b.start, message: `{ref ${b.label}} points to a label that doesn't exist.` });
      return said ? `<a class="di-ref" href="#${esc(b.label)}">${esc(said)}</a>`
        : `<span class="di-ref-missing" title="No ${esc(b.label)} in this article">${esc(`{ref ${b.label}}`)}</span>`;
    }
    const data = cite.fromBlock(b.match);
    data.items.forEach(it => { if (it.work && !cited.includes(it.work)) cited.push(it.work); });
    // With citation.inator's compiler, the marker itself is kept (safe from Markdown) for the compiler to format.
    return compiler ? esc(b.match[0]) : `<a class="cite" href="#di-ref-${esc(data.items[0]?.work)}">${esc(cite.toPreview(data))}</a>`;
  }
  for (const b of found) {
    out += text.slice(last, b.start);
    if (b.kind === 'figure') {
      const d = b.data, n = d.label && numbers.get(d.label);
      const cls = ['fig', d.align && 'align-' + d.align, d.width && 'width-' + d.width, d.wrap && 'wrap'].filter(Boolean).join(' ');
      const credit = [d.credit, d.licence].filter(Boolean).join(', ');
      const name = n ? `<span class="di-fig-number">${esc(refText(d.label, numbers, names) + after)}</span> ` : '';
      const cap = d.caption || credit || name ? `<figcaption>${name}${d.caption ? inline(d.caption) : ''}${credit ? ` <small>${esc(credit)}</small>` : ''}</figcaption>` : '';
      const url = d.src ? imageURL(d.src) : null;
      const img = !d.src ? '' : url ? `<img src="${esc(url)}" alt="${esc(d.alt)}">`
        : `<div class="di-missing" role="img" aria-label="${esc(d.alt)}">${esc(d.src)} isn't in this browser. Uploads stay in the browser they were made in.</div>`;
      out += hold(`<figure class="${cls}"${n ? ` id="${esc(d.label)}"` : ''}>${img}${cap}</figure>`);
    } else if (b.kind === 'table-open') {
      // A table's number and title go above it, as papers set them ("Table 1. Themes"); its caption, the explanation,
      // under it. Numbered on its own (Table 1, apart from figures).
      const d = b.options, n = b.number, id = n && TABLE_LABEL.test(d.label) && numbers.get(d.label) === n ? d.label : '';
      const name = n ? `<span class="di-fig-number">${esc(names.tab(n) + after)}</span>` : '';
      const cls = ['di-table', d.style && 'style-' + d.style.replace(/[^a-z-]/g, '')].filter(Boolean).join(' ');
      const head = d.title || name ? `<figcaption class="di-table-title">${name}${name && d.title ? ' ' : ''}${d.title ? inline(d.title) : ''}</figcaption>` : '';
      out += '\n\n' + hold(`<figure class="${cls}"${id ? ` id="${esc(id)}"` : ''}>${head}`) + '\n\n';
    } else if (b.kind === 'table-close') {
      out += '\n\n' + hold(`${b.options.caption ? `<p class="di-table-caption">${inline(b.options.caption)}</p>` : ''}</figure>`) + '\n\n';
    } else if (b.kind === 'break') {
      // Each piece its own paragraph. A section break ends the columns of the section before it; one with columns:N
      // puts what follows, up to the next section break or the end, in a wrapper with N columns.
      const section = b.type === 'section', ends = section && columns, starts = section && b.columns > 1;
      out += '\n\n' + (ends ? hold(COLUMNS_CLOSE) + '\n\n' : '') + hold(breakHTML(b)) + '\n\n' + (starts ? hold(columnsOpen(b.columns)) + '\n\n' : '');
      if (section) columns = starts;
    }
    else out += hold(draw(b));
    last = b.end;
  }
  out += text.slice(last);
  if (columns) out += '\n\n' + hold(COLUMNS_CLOSE);
  let placed = false;
  const kw = window.DRAFT_CITATION?.keyword || window.DRAFT_CITATION_KEYWORD || 'cite';
  out = out.replace(new RegExp(`\\{${kw} endnote(?:[\\s|][^}\\n]*)?\\}`, 'g'), (m, at) => (found.inCode(at) ? m : (placed = true, compiler ? hold(esc(m)) : 'DRAFTENDNOTES')));
  const endnotes = cited.length ? `<section class="endnotes"><h2>Works cited</h2><ol>${cited.map(id => { const w = WORKS[id];
    return `<li id="di-ref-${esc(id)}">${esc(w?.note || id)}${w?.title ? `. <cite>${esc(w.title)}</cite>.` : ' <span class="unresolved">(not yet found)</span>'}</li>`; }).join('')}</ol></section>` : '';
  const md = options.render || (m => m.split(/\n{2,}/).map(p => `<p>${esc(p)}</p>`).join(''));
  if (compiler && !placed && cited.length) out += '\n\n' + hold(`{${kw} endnote}`);
  let html = md(out + (compiler || placed || !cited.length ? '' : '\n\nDRAFTENDNOTES'))
    .replace(/<p>DRAFTENDNOTES<\/p>|DRAFTENDNOTES/g, endnotes)
    .replace(/<p>DRAFTPH(\d+)X<\/p>/g, (m, n) => parts[n]).replace(/DRAFTPH(\d+)X/g, (m, n) => parts[n]);
  let formatted = false, diagnostics = [];
  if (compiler) {
    try {
      const r = compiler.compileHTML(html, compiler.cache, { citationStyle: compiler.citationStyle || 'chicago-author-date', citationKeyword: kw, namespace: 'di-preview' });
      // Each citation's reference on hover, as on the site (whose inspector panel isn't loaded in the preview).
      html = options.hoverTitles === false ? r.html
        : r.html.replace(/(<a class="citation-cite"[^>]*?) data-ci-bibliography="([^"]*)"/g, (m, a, bib) => (/ title="/.test(a) ? m : `${a} title="${bib}" data-ci-bibliography="${bib}"`));
      formatted = true; diagnostics = r.diagnostics || [];
    } catch (e) {
      // The compiler stopped: show the notes instead, and say why, rather than a blank preview.
      return { ...renderArticle(text, { ...options, citations: null }), compileError: e.message };
    }
  }
  const h1 = text.match(/^#\s+(.+)$/m);
  const prose = found.filter(b => b.kind !== 'ref').reduceRight((t, b) => t.slice(0, b.start) + t.slice(b.end), text).replace(/[#>*_`[\]()-]/g, ' ');
  return { html, title: h1 ? h1[1] : '', words: (prose.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length,
    citations: found.filter(b => b.kind === 'citation').length, figures: found.filter(b => b.kind === 'figure').length,
    equations: maths.filter(m => m.kind === 'math' && m.display).length, crossref, formatted, diagnostics };
}

/**
 * What to do with a draft kept in this browser when the editor opens. The page's own text always loads; a kept draft
 * that differs is offered, never applied unasked.
 * @param {string} given  The page's text as the site gave it now.
 * @param {{ text: string, base?: string, at?: number } | null} kept  The kept draft: its text, the text it started
 *   from, and when it was kept.
 * @returns {'none' | 'same' | 'offer' | 'offer-changed'}  Nothing kept; kept but identical (forget it); offer it;
 *   offer it, warning that the page has changed since the draft began.
 */
export function recoveryChoice(given, kept) {
  if (!kept || typeof kept.text !== 'string') return 'none';
  if (kept.text === given) return 'same';
  return kept.base === undefined || kept.base === given ? 'offer' : 'offer-changed';
}

/**
 * @param {HTMLElement} root  Where the editor goes. It fills the element; give it a height (or `fullWindow`).
 * @param {object} options
 * @param {string | (() => Promise<string>)} options.text  The Markdown to edit.
 * @param {(markdown: string) => string} [options.render]  Markdown to HTML for the preview. Without it the preview
 *   shows paragraphs of plain text.
 * @param {(text: string) => Promise<string | void>} [options.save]  Adds a Save button; the returned text is shown.
 * @param {() => void} [options.done]  Adds a Done button (to leave the editor).
 * @param {() => Promise<string>} [options.reset]  Adds a Reset button that loads this text.
 * @param {string} [options.label]  What the box says it is ("Editing").
 * @param {string | null} [options.storageKey]  Keep the draft and settings in this browser under this name.
 * @param {Array<{label, path, url?}>} [options.images]  Images a figure can use; `url` if the path isn't servable.
 * @param {string} [options.publicFolder]  Where uploads are written (default `/uploads`).
 * @param {string} [options.previewClass]  The site's own class for article text, so the preview looks like the site.
 * @param {boolean} [options.fullWindow]  Fill the window instead of a box.
 * @param {string[]} [options.blocks]  Only these blocks (such as ['citation']); default: every block the page loaded.
 * @param {Array<object>} [options.fields]  The page's collection fields (Sveltia's format). With them, `text` is the
 *   whole file, and its front matter is edited in a Details panel; without, `text` is the body alone, as before.
 * @param {string} [options.collection]  Or: a collection name to find in `window.DRAFT_COLLECTIONS`.
 * @param {string} [options.slug]  The page's slug, so it isn't listed among its collection's other entries.
 * @param {boolean} [options.bodyOnly]  Body-only mode, whatever `fields` or `collection` say: the text box holds the
 *   whole text given, front matter and all, and nothing is split off or rewritten (for a host that owns front matter).
 * @param {HTMLElement} [options.header]  The host's own element, shown above the toolbar and text (above Details).
 * @param {Record<string, Array<object>>} [options.entries]  Entries for relation fields, by collection
 *   (default `window.DRAFT_ENTRIES`).
 * @param {{ katex: object, macros?: object, refNames?: object }} [options.math]  LaTeX maths ($…$, $$…$$ {#eq:…}) drawn by
 *   KaTeX (vendor/katex/katex.mjs) as MathML, with the site's macros; numbered equations and figures, and {ref …}
 *   worded by refNames (default "Eq. 3", "Figure 2"). Without it, maths shows as its source.
 * @param {{ compileHTML: Function, cache: object, citationStyle?: string }} [options.citations]  Formatted citations
 *   and endnotes in the preview: citation.inator's browser compiler (citation-compiler.mjs) and the site's citation
 *   cache. Without it the preview shows each work's note.
 * @param {boolean} [options.showImport]  Show the Import citations button even without an importer (disabled).
 * @param {(text: string) => Array<object>} [options.zones]  The host's audience zones (docs/merging.md, section 3a):
 *   merges and their audience check use them, so words never change who can read them without a person deciding.
 * @param {(name: string) => string} [options.zoneLabel]  A zone's readers in words, for the merge view ("members only").
 * @param {{ fetch?: Function, accepted?: Function, extraItems?: Function, onExtraItem?: Function }} [options.merge]
 *   Merging when a Save is refused with `conflict`, or a newer version arrives (docs/editor.md, "Merging").
 * @param {object} [options.importer]  Turns on Import citations: { process, describe?, siteCache?, recordId?,
 *   onRecords? } (see src/editor/importer.js). `process` is citation.inator's processImportRequest.
 */
export function mountEditor(root, options = {}) {
  const F = window.DraftForms;
  if (!F) throw new Error('Load src/editor/forms.js (and the blocks) before mounting the editor.');
  const o = { label: 'Editing', publicFolder: '/uploads', storageKey: null, ...options };
  // Only the blocks the page loaded (and, if `blocks` is given, allowed) appear: no button, no form, tags left as text.
  const { cite, figure } = enabledBlocks(o.blocks);
  F.publicFolder = o.publicFolder;
  // How a citation reads, in cite.inator's own words, for the Cite block's examples ("Bell (1992)").
  F.citeExample = o.citations?.compileHTML && o.citations.cache ? marker => {
    try {
      const r = o.citations.compileHTML(`<p>${marker}</p>`, o.citations.cache, { citationStyle: o.citations.citationStyle || 'chicago-author-date',
        citationKeyword: window.DRAFT_CITATION?.keyword || window.DRAFT_CITATION_KEYWORD || 'cite', namespace: 'di-example' });
      const t = document.createElement('template'); t.innerHTML = r.html;
      const p = t.content.querySelector('p'); if (!p) return null;
      p.querySelectorAll('sup, .citation-note').forEach(n => n.remove());
      return p.textContent.trim() || null;
    } catch { return null; }
  } : null;
  for (const img of o.images || []) {
    if (!F.imageSources.some(s => s.path === img.path)) F.imageSources.push({ label: img.label, path: img.path });
    if (img.url) F.assets[img.path] = img.url;
  }
  const fields = detailsFields(o, window.DRAFT_COLLECTIONS || []);   // null: body-only mode
  const collection = fields && o.collection && (window.DRAFT_COLLECTIONS || []).find(c => c.name === o.collection);
  const entries = o.entries || window.DRAFT_ENTRIES || {};
  const SAMPLES = new Set((o.images || []).map(i => i.path));

  const store = {
    get(k) { if (!o.storageKey) return null; try { return localStorage.getItem(o.storageKey + ':' + k); } catch { return null; } },
    set(k, v) { if (!o.storageKey) return false; try { localStorage.setItem(o.storageKey + ':' + k, v); return true; } catch { return false; } }
  };

  // ---------- Build the editor ----------
  root.classList.add('di-editor');
  if (o.fullWindow) root.classList.add('di-full');
  root.textContent = '';
  const title = el('span', { class: 'di-title', text: '' });
  // The menu bar: File, View, Insert, and Format hold everything; the two rows of buttons under it are shortcuts to the
  // ones used most. It sits just above those buttons, not in the head, so it stays with them.
  const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
  const keyName = k => k && (MAC ? '⌘' : 'Ctrl+') + k;
  // Small line icons (no fonts, no images; drawn with currentColor so they follow the theme).
  const SVG = 'http://www.w3.org/2000/svg';
  const ICONS = {
    link: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
    ul: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    ol: 'M10 6h10M10 12h10M10 18h10M4 5l1.5-1V9M3.5 14.5c.5-1 2.5-1 2.5.3 0 1-2.5 2-2.5 3.2H6',
    quote: 'M5 10c0-3 2-5 4-5M5 10v4h4v-4H5zM14 10c0-3 2-5 4-5M14 10v4h4v-4h-4z',
    code: 'M9 8l-4 4 4 4M15 8l4 4-4 4',
    citation: 'M6 6h5v5c0 3-2 5-5 6M14 6h5v5c0 3-2 5-5 6',
    figure: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15.5 9.5h.01',
    equation: 'M17 5H7l6 7-6 7h10',
    reference: 'M7 4v16M17 4v16M4 9h16M4 15h16',
    table: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
    footnote: 'M5 18h9M5 13h14M16 4v5M14.5 5l1.5-1',
    edit: 'M4 20h4l10-10-4-4L4 16v4zM13 7l4 4',
    import: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14',
    rule: 'M4 12h16',
    codeblock: 'M4 5h16v14H4zM9 10l-2 2 2 2M15 10l2 2-2 2',
    open: 'M4 6h6l2 2h8v11H4z',
    save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
    export: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v6h14v-6',
    print: 'M7 9V4h10v5M7 17H5v-7h14v7h-2M7 14h10v6H7z',
    break: 'M5 4v5h14V4M5 20v-5h14v5M3 12h2M8 12h2M14 12h2M19 12h2',
    'break-page': 'M5 4v5h14V4M5 20v-5h14v5M3 12h2M8 12h2M14 12h2M19 12h2',
    'break-column': 'M5 4h5v16H5zM14 4h5v16h-5zM12 3v2M12 8v2M12 14v2M12 19v2',
    'break-section': 'M4 4h16v5H4zM4 15h7v5H4zM13 15h7v5h-7zM3 12h2M8 12h2M14 12h2M19 12h2'
  };
  const icon = name => { const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'di-icon');
    const path = document.createElementNS(SVG, 'path'); path.setAttribute('d', ICONS[name]); svg.append(path); return svg; };
  // A menu item, with the same icon (or letter) as its button, where it has one: the menus and the buttons look alike.
  const GLYPHS = { h1: 'H1', heading: 'H2', h3: 'H3', bold: 'B', italic: 'I', strike: 'S', sup: 'x²', sub: 'x₂' };
  const mark = cmd => GLYPHS[cmd] ? el('span', { class: 'di-mi-icon di-glyph ' + ({ bold: 'di-b', italic: 'di-i', strike: 'di-s' }[cmd] || ''), text: GLYPHS[cmd], 'aria-hidden': 'true' })
    : ICONS[cmd] ? (i => (i.setAttribute('class', 'di-icon di-mi-icon'), i))(icon(cmd)) : null;
  const mi = (cmd, label, { key, kind = 'menuitem', extra = {} } = {}) => el('button', { type: 'button', role: kind, 'data-cmd': cmd, ...(kind !== 'menuitem' && { 'aria-checked': 'false' }), ...extra },
    [kind === 'menuitem' && mark(cmd), el('span', { text: label }), key && el('kbd', { class: 'di-key', text: keyName(key), 'aria-hidden': 'true' })].filter(Boolean));
  const sep = () => el('div', { role: 'separator' });
  // No separator at either end of a menu, or two together, whichever items a host turned off.
  const tidySeparators = list => list.filter((x, i) => x.getAttribute('role') !== 'separator' ||
    (i > 0 && list.slice(0, i).some(y => y.getAttribute('role') !== 'separator') && list[i - 1].getAttribute('role') !== 'separator' &&
      list.slice(i + 1).some(y => y.getAttribute('role') !== 'separator')));
  const layoutItems = LAYOUTS.map(l => mi('layout', l.label, { kind: 'menuitemradio', extra: { 'data-layout': l.id } }));
  const tidyItem = o.tidy?.codemirror && mi('tidy', 'Tidy: markers as chips', { kind: 'menuitemcheckbox' });
  const toolbarItem = mi('toolbar', 'Toolbar buttons', { kind: 'menuitemcheckbox' });
  // Only shown once the Grammarly extension is seen in this browser (it marks the page): no setting for what isn't there.
  const grammarlyItem = mi('grammarly', 'Grammarly', { kind: 'menuitemcheckbox', extra: { hidden: true } });
  // A submenu: a menu item that opens a menu beside it (View → Arrangement, Insert → Break).
  const subs = [];
  const submenu = (label, items, iconName) => {
    const item = el('button', { type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', class: 'di-has-sub' },
      [iconName && mark(iconName), el('span', { text: label }), el('span', { class: 'di-key', 'aria-hidden': 'true', text: '▸' })].filter(Boolean));
    const menu = el('div', { class: 'di-menu di-submenu', role: 'menu', 'aria-label': label, hidden: true }, items);
    subs.push({ item, menu, items });
    return el('div', { class: 'di-subwrap' }, [item, menu]);
  };
  // Arrangement: the ways to lay out the panes, one chosen. Break: a page, column, or section break, each its own line.
  const arrangeSub = submenu('Arrangement', layoutItems);
  const breakSub = submenu('Break', BREAK_KINDS.map(k => mi('break-' + k.id, k.label)), 'break');
  // Edit the block at the cursor: for the text as written; with Tidy on, a chip is clicked instead, so it hides.
  const editItem = mi('edit', 'Edit the block at the cursor', { key: 'E' });
  // File, decided by the host (the `file` option; file-menu.js): an item turned off is absent, not greyed.
  const FILE = resolveFileMenu(o);
  // Versions (versions.js): off unless the host passes `versions` (its own store, or options for this browser's).
  const VERS = resolveVersions(o);
  const vstore = !VERS.on ? null : VERS.store || createBrowserVersions(VERS.browser);
  const EXPORT_LABELS = { markdown: 'Markdown (.md)', html: 'HTML (.html)', pdf: 'PDF (by printing)…' };
  const exportSub = FILE.export.length && submenu('Export', FILE.export.map(x => mi('export-' + x, EXPORT_LABELS[x])), 'export');
  const MENUS = [
    ['File', [FILE.new && mi('file-new', 'New'), FILE.open && mi('file-open', 'Open…'),
      FILE.importFile && mi('open', 'Import a file…'),
      FILE.importCitations && mi('import', 'Import citations…', { extra: { disabled: FILE.importCitations === 'disabled' } }), sep(),
      FILE.save && mi('save', 'Save', { key: 'S' }), FILE.saveVersion && mi('save-version', 'Save a named version…'),
      FILE.versions && mi('versions', 'Versions…'), o.reset && mi('reset', 'Start again from the sample'), sep(),
      ...FILE.more.map((x, i) => (x.items ? submenu(x.label, x.items.map((y, j) => mi(`more-${i}-${j}`, y.label))) : mi('more-' + i, x.label))), sep(),
      FILE.settings && mi('settings', 'Document settings…'), sep(),
      exportSub, FILE.print && mi('print', 'Print…', { key: 'P' })]],
    ['View', [arrangeSub, sep(), tidyItem, toolbarItem, grammarlyItem, sep(), mi('plain', 'Plain: just the text'), mi('proofread', 'Proofread: just the prose')]],
    ['Insert', [o.math?.katex && mi('equation', 'Equation…', { key: 'M' }), figure && mi('figure', 'Figure…'), mi('table', 'Table'), sep(),
      mi('footnote', 'Footnote'), cite && mi('citation', 'Citation…'), o.math?.katex && mi('reference', 'Cross-reference…'), sep(),
      mi('rule', 'Horizontal rule'), breakSub,
      sep(), editItem]],
    ['Format', [mi('h1', 'Heading 1'), mi('heading', 'Heading 2'), mi('h3', 'Heading 3'), sep(),
      mi('bold', 'Bold', { key: 'B' }), mi('italic', 'Italic', { key: 'I' }), mi('strike', 'Strikethrough'), mi('sup', 'Superscript'), mi('sub', 'Subscript'), sep(),
      mi('link', 'Link', { key: 'K' }), mi('code', 'Code'), mi('codeblock', 'Code block'), mi('quote', 'Quote'), mi('ul', 'Bulleted list'), mi('ol', 'Numbered list')]]
  ].map(([name, list]) => [name, tidySeparators(list.filter(Boolean))]).filter(([, list]) => list.length);
  const menubar = el('div', { class: 'di-menubar', role: 'menubar', 'aria-label': 'Editor' });
  const menus = MENUS.map(([name, list], k) => {
    const button = el('button', { type: 'button', class: 'di-menu-button', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', tabindex: k ? '-1' : '0', text: name });
    const panel = el('div', { class: 'di-menu', role: 'menu', 'aria-label': name, hidden: true }, list);
    menubar.append(el('div', { class: 'di-view' }, [button, panel]));
    return { name, button, panel };
  });
  const head = el('div', { class: 'di-head' }, [
    el('span', { class: 'di-label', text: o.label }), title, el('span', { class: 'di-spacer' })
  ]);
  // Reset (a host's "start again", such as the demo's sample) is in the File menu, not the head: the head keeps Save.
  const resetButton = null;
  const doneButton = o.done && el('button', { type: 'button', class: 'di-quiet', text: 'Done' });
  // The head's Save follows File → Save: a host with its own Save (covering its fields too) passes file: { save: false },
  // and gets neither the button nor the menu item nor ⌘S; it can call editor.saveVersion() after its own save.
  const saveButton = FILE.save && el('button', { type: 'button', class: 'di-primary', text: 'Save' });
  head.append(...[resetButton, doneButton, saveButton].filter(Boolean));

  // The tooltip (title) may say more; the spoken name is the visible text, except for one-letter buttons (`name`).
  const tb = (cmd, text, label, extra = {}) => el('button', { type: 'button', 'data-cmd': cmd, title: label, ...extra }, typeof text === 'string' ? [document.createTextNode(text)] : text);
  const ib = (cmd, label, { glyph, key, show = false, extra = {} } = {}) => tb(cmd, [glyph ? el('span', { class: 'di-glyph', text: glyph }) : icon(cmd), show && el('span', { class: 'di-tb-label', text: label })].filter(Boolean),
    label + (key ? ` (${keyName(key)})` : ''), { 'aria-label': label, ...extra });
  const editButton = tb('edit', [icon('edit'), el('span', { class: 'di-tb-label', text: 'Edit' })], 'Put the cursor in a citation, figure, equation, reference, or break (' + keyName('E') + ')', { disabled: true });
  const formatRow = el('div', { class: 'di-toolbar di-row-format', role: 'toolbar', 'aria-label': 'Formatting' }, [
    el('div', { class: 'di-group' }, [ib('heading', 'Heading', { glyph: 'H' }), ib('bold', 'Bold', { glyph: 'B', key: 'B', extra: { class: 'di-b' } }),
      ib('italic', 'Italic', { glyph: 'I', key: 'I', extra: { class: 'di-i' } }), ib('strike', 'Strikethrough', { glyph: 'S', extra: { class: 'di-s' } }),
      ib('sup', 'Superscript', { glyph: 'x²' }), ib('sub', 'Subscript', { glyph: 'x₂' })]),
    el('div', { class: 'di-group' }, [ib('link', 'Link', { key: 'K' }), ib('code', 'Code')]),
    el('div', { class: 'di-group' }, [ib('ul', 'Bulleted list'), ib('ol', 'Numbered list'), ib('quote', 'Quote')])
  ]);
  const insertRow = el('div', { class: 'di-toolbar di-row-insert di-blocks', role: 'toolbar', 'aria-label': 'Insert' }, [
    // Three groups (Randal): the numbered things (equation, figure, table); the things that point elsewhere (footnote,
    // citation, cross-reference); and layout (a rule, a page break: Insert → Break has column and section breaks).
    el('div', { class: 'di-group' }, [o.math?.katex && ib('equation', 'Equation', { show: true, key: 'M' }), figure && ib('figure', 'Figure', { show: true }),
      ib('table', 'Table', { show: true })].filter(Boolean)),
    el('div', { class: 'di-group' }, [ib('footnote', 'Footnote', { show: true }), cite && ib('citation', 'Citation', { show: true }),
      o.math?.katex && ib('reference', 'Cross-ref', { show: true })].filter(Boolean)),
    el('div', { class: 'di-group' }, [ib('rule', 'Horizontal rule'), ib('break-page', 'Page break (Insert, then Break, has column and section breaks)')]),
    el('div', { class: 'di-group' }, [editButton])
  ]);
  // Opening a file and importing citations are in File only: things done now and then, not shortcuts.
  const toolbar = el('div', { class: 'di-toolbars' }, [menubar, formatRow, insertRow]);
  // The text pane: a plain text box, or, when the site gives CodeMirror (o.tidy.codemirror), Tidy view: the same text
  // with citations, figures, and maths shown as chips you click to edit (tidy.js). Either way the text is the article.
  const tidyChips = text => chipsIn(text);
  const source = o.tidy?.codemirror
    ? tidySource(o.tidy.codemirror, { label: 'The article, in Markdown', chips: tidyChips, open: at => openChip(at),
      tidy: store.get('tidy') !== '0' })
    : el('textarea', { class: 'di-source', spellcheck: 'true', 'aria-label': 'The article, in Markdown' });
  const sourceBox = source.element || source;
  const sourceFocused = () => (source.tidy ? source.focused : document.activeElement === source);
  // The text pane's focus ring (di-ring) only when the keyboard brought focus there: Tab, Enter on a menu item, Escape
  // from a dialog. After a click, or a menu item chosen with the mouse (Start again, a dialog's Close), focus still goes
  // to the text, but without the ring: a text box matches :focus-visible on every focus, so it flashed on and then off
  // again when the next menu took focus (Randal, 24 Dec 2026: "briefly highlights the editor window").
  let keyed = false;
  document.addEventListener('keydown', () => { keyed = true; }, true);
  document.addEventListener('pointerdown', () => { keyed = false; }, true);
  document.addEventListener('mousedown', () => { keyed = false; }, true);
  sourceBox.addEventListener('focusin', () => sourceBox.classList.toggle('di-ring', keyed));
  sourceBox.addEventListener('focusout', e => { if (!e.relatedTarget || !sourceBox.contains(e.relatedTarget)) sourceBox.classList.remove('di-ring'); });
  const preview = el('article', { class: ['di-article', o.previewClass].filter(Boolean).join(' '), 'aria-label': 'Preview' });
  const readPane = el('div', { class: 'di-pane di-read' }, [preview]);
  const note = el('p', { class: 'di-note', text: 'Citations here show each work\'s note. Give the editor the site\'s citation records (the citations option) to see them formatted, with endnotes.' });
  readPane.append(note);
  const panes = el('div', { class: 'di-panes' }, [el('div', { class: 'di-pane di-write' }, [sourceBox]), readPane]);
  // Save a named version…, and Rename in the Versions panel: a small dialog for a name.
  const nTitle = el('h2', { text: 'Save a named version' }), nInput = el('input', { type: 'text', id: 'di-version-name-' + Math.random().toString(36).slice(2, 8), maxlength: '200', autocomplete: 'off' });
  const nHint = el('p', { class: 'di-hint', text: 'Such as “sent to Christopher” or “before the reviewers’ changes”. Pruning never removes a named version.' });
  const nError = el('p', { class: 'di-error', role: 'alert' });
  const nCancel = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' }), nSave = el('button', { type: 'submit', class: 'di-primary', text: 'Save' });
  const nForm = el('form', { method: 'dialog' }, [nTitle, el('label', { for: nInput.id, text: 'Name' }), nInput, nHint, nError, el('div', { class: 'di-actions' }, [nCancel, nSave])]);
  const nameDialog = VERS.on && el('dialog', { class: 'di-dialog di-name-dialog', 'aria-labelledby': '' }, [nForm]);
  if (nameDialog) { nTitle.id = nInput.id + '-t'; nameDialog.setAttribute('aria-labelledby', nTitle.id); }
  const counts = el('span'), saved = el('span'), live = el('span', { class: 'di-sr', role: 'status', 'aria-live': 'polite' });
  // A small working sign: the preview catching up with a long article, or a file being brought in.
  const updating = el('span', { class: 'di-busy-note', hidden: true }, [el('span', { class: 'di-spinner', 'aria-hidden': 'true' }), document.createTextNode('Updating the preview…')]);
  // A setting that changes what you see is never silent: Grammarly on shows here (it's off by default).
  const grammarlyNote = el('span', { class: 'di-note-on', text: 'Grammarly on', hidden: true });
  // After a Save makes a version: Name it, in place (the proposal's "Version saved, 14:02 · Name it").
  const nameIt = el('button', { type: 'button', class: 'di-link-button', text: 'Name it', hidden: true });
  const status = el('div', { class: 'di-status' }, [counts, updating, grammarlyNote, saved, nameIt, live]);
  const exitPlain = el('button', { type: 'button', class: 'di-exit-plain', text: 'Leave plain (Esc)', hidden: true });
  const recoverText = el('span'), recoverButton = el('button', { type: 'button', class: 'di-primary', text: 'Restore them' });
  const discardButton = el('button', { type: 'button', class: 'di-quiet', text: 'Discard' });
  const recover = el('div', { class: 'di-recover', role: 'region', 'aria-label': 'Unsaved changes', hidden: true },
    [recoverText, el('span', { class: 'di-recover-actions' }, [recoverButton, discardButton])]);

  // Citations typed by hand (not yet markers): a banner that can't be missed, and Save waits (importer.handTyped).
  // 'block' (Save waits; Save without importing is the way out), 'require' (Save waits, no way out: the site forbids
  // saving citations typed by hand), 'warn' (the banner only), or 'off'.
  const typedPolicy = o.importer ? (o.importer.handTyped || 'block') : 'off';
  const typedHolds = typedPolicy === 'block' || typedPolicy === 'require';
  const typedText = el('span', { class: 'di-typed-text' });
  const typedReview = el('button', { type: 'button', class: 'di-primary', text: 'Import citations' });
  const typedAnyway = el('button', { type: 'button', class: 'di-quiet', text: 'Save without importing', hidden: true });
  const typedBar = el('div', { class: 'di-typed', role: 'region', 'aria-label': 'Citations typed by hand', hidden: true },
    [el('span', { class: 'di-typed-icon', 'aria-hidden': 'true', text: '!' }), typedText, el('span', { class: 'di-typed-actions' }, [typedReview, typedAnyway])]);

  // What an import did, where a sighted writer sees it, with Undo (a phone has no Ctrl+Z).
  const doneText = el('span');
  const doneUndo = el('button', { type: 'button', class: 'di-quiet', text: 'Undo' });
  const doneClose = el('button', { type: 'button', class: 'di-quiet di-done-close', 'aria-label': 'Dismiss', text: '×' });
  // After a Word file whose captions were only probable: the To check dialog, reopened from here while any are left.
  const doneReview = el('button', { type: 'button', class: 'di-primary di-done-review', hidden: true });
  // After cells were pasted as a table, Text (in the box by the cursor) puts back what was copied instead.
  const doneBar = el('div', { class: 'di-done', role: 'region', 'aria-label': 'Import result', hidden: true }, [doneText, el('span', { class: 'di-typed-actions' }, [doneReview, doneUndo, doneClose])]);
  // A newer version saved elsewhere while the writer has changes of their own: offered, never forced (docs/merging.md).
  const offerText = el('span');
  const offerCompare = el('button', { type: 'button', class: 'di-quiet', text: 'Compare' });
  const offerBring = el('button', { type: 'button', class: 'di-primary', text: 'Bring in their changes' });
  const offerLater = el('button', { type: 'button', class: 'di-quiet', text: 'Not now' });
  const offerBar = el('div', { class: 'di-done di-offer', role: 'region', 'aria-label': 'A newer version', hidden: true }, [offerText, el('span', { class: 'di-typed-actions' }, [offerCompare, offerBring, offerLater])]);
  let pastedAs = null;   // { at, inserted, original }: the table just pasted, for Text in the paste box
  const doneMode = () => {};   // the bar is for imports and files only (a paste asks in a box by the cursor)

  const dTitle = el('h2', { text: 'Citation' }), dFields = el('div'), dOut = el('output', { class: 'di-code' });
  const dError = el('p', { class: 'di-error', role: 'alert' });
  const dCancel = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' }), dSave = el('button', { type: 'submit', class: 'di-primary', text: 'Insert' });
  const dForm = el('form', { method: 'dialog' }, [dTitle, dFields, el('h3', { text: 'What it writes' }), dOut, dError, el('div', { class: 'di-actions' }, [dCancel, dSave])]);
  const dialog = el('dialog', { class: 'di-dialog' }, [dForm]);
  dialog.setAttribute('aria-label', 'Block');
  const detailsHost = el('div', { class: 'di-details-body' });
  // Open, except on a narrow screen, where the text comes first and Details is a tap away.
  // The page's details (title, authors, dates, …): closed until wanted, with the title and a few facts on its one line.
  const detailsPeek = el('span', { class: 'di-details-peek' });
  const details = fields && el('details', { class: 'di-details' }, [el('summary', {}, [el('span', { text: 'Details' }), detailsPeek]), detailsHost]);
  // The host's own fields (options.header), where the Details panel goes, above it if both are given.
  const header = o.header && el('div', { class: 'di-host-header' }, [o.header]);
  root.append(...[head, recover, typedBar, doneBar, offerBar, header, details, toolbar, panes, status, exitPlain, dialog, nameDialog].filter(Boolean));

  const announce = msg => { live.textContent = ''; setTimeout(() => { live.textContent = msg; }, 30); };

  // ---------- The whole file: front matter (the Details panel) and body (the text box) ----------
  // Without `fields` there is no front matter here: the text box holds everything given, as before 0.5.
  let frontMatter = '', panel = null;
  const whole = () => frontMatter + source.value;

  // ---------- Events for hosts (src/editor/host.js) ----------
  const EVENTS = HOST_EVENTS;
  const events = createEmitter();
  const feed = changeFeed(payload => events.emit('change', payload), { read: whole });
  let cause = null;      // why the text is changing, while the editor changes it (null: the writer, typing)
  let arriving = null;   // a paste or drop on its way in: { kind, before, hint, detail }
  // New words from elsewhere: a 'provenance' event, with `range` (in the text box) moved to count in the whole text.
  function arrived(kind, range, detail) {
    if (!events.has('provenance')) return;
    const off = frontMatter.length;
    events.emit('provenance', provenance(kind, whole(), { start: off + range.start, end: off + range.end }, detail));
  }
  // Take a whole file: draw its front matter into the panel; return the body for the text box.
  function load(text) {
    if (!fields) return text;
    const parts = splitFrontMatter(text);
    frontMatter = parts.frontMatter;
    drawPanel();
    return parts.body;
  }
  // The Details panel keeps its own copy of the front matter: drawn again whenever something else changes it.
  function drawPanel() {
    panel = drawDetails(detailsHost, { fields, frontMatter, entries, images: o.images || [], collection: collection?.name || o.collection || null, slug: o.slug || null,
      change: fm => { frontMatter = fm; changed('details'); peekDetails(); } });
    peekDetails();
  }

  // ---------- Document settings (document.js): built-in, then the site and collection, then the article ----------
  // The article's own settings are the front matter's `document:` key when the editor holds the whole file, or, for a
  // body-only host, its `document` option; given both, the front matter wins, key by key. While the dialog is open, its
  // draft stands in for the article's layer, so the preview follows each change.
  const docLayers = siteLayers({ global: window.DRAFT_DOCUMENT, defaults: o.documentDefaults, collection: o.collection || null });
  let hostDoc = o.document && typeof o.document === 'object' ? structuredClone(o.document) : undefined;
  let docDraft = null, warnedBoth = false;
  const docTarget = fields ? 'article' : 'host';
  const NO_ARTICLE = { value: undefined, readable: true, kept: [] };
  function docState() {
    const article = fields ? readDocumentSettings(frontMatter) : NO_ARTICLE;
    const layers = { ...docLayers, host: hostDoc, article: article.value };
    if (docDraft) layers[docTarget] = docDraft.value;
    if (!warnedBoth && hostDoc && article.value) { warnedBoth = true; console.info('draft.inator: the page has document settings in its front matter and from the document option; the front matter wins, key by key.'); }
    return { ...describeDocument(layers), layers, article };
  }
  const docSettings = () => docState().settings;
  // The settings changed, not the text: the preview, and Tidy view's chips ("Eq. 2.1"), are drawn again.
  function settingsShown(now) { if (source.tidy && typeof source.refresh === 'function') source.refresh(); if (now) render(); else renderSoon(); }
  const docNames = settings => ({ ...documentNames(settings), ...(o.math?.refNames || {}) });
  // Save in the dialog: only what changed, in the front matter (one 'change', source 'document') or kept for the host;
  // either way a 'document' event with the changed keys (null: back to the inherited value).
  function saveDocument(next) {
    docDraft = null;
    const before = fields ? readDocumentSettings(frontMatter).value : hostDoc;
    const { changes, paths } = documentChanges(before, next);
    if (!paths.length) { settingsShown(true); return; }
    if (fields) {
      let fm;
      try { fm = writeDocumentSettings(frontMatter, before, next); }   // throws, changing nothing, if it can't
      catch (e) { docDraft = { value: next }; throw e; }               // the dialog stays open, its draft still shown
      frontMatter = fm;
      drawPanel();
      changed('document');
      settingsShown(true);
    } else {
      hostDoc = next === undefined ? undefined : structuredClone(next);
      settingsShown(true);
    }
    const nulls = v => (v === undefined ? null : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, nulls(x)])) : v);
    const kept = fields ? readDocumentSettings(frontMatter).value : hostDoc;
    events.emit('document', { changes: nulls(changes), paths, document: kept === undefined ? {} : structuredClone(kept), settings: docSettings() });
  }
  function openDocDialog() {
    if (docDraft) return;
    const listening = events.has('document');
    // The button says what it does: Save when the editor writes the front matter itself; in body-only mode it only
    // hands the settings to the host, which stores them with its own Save, so Apply (or the host's own words).
    const applyLabel = String(o.documentDialog?.applyLabel || '').trim() || (fields ? 'Save' : 'Apply');
    openDocumentSettings({ el, root, target: docTarget, refNames: o.math?.refNames, applyLabel,
      where: fields ? `${applyLabel} keeps them in this page’s front matter, under document:, with the page.`
        : listening ? `${applyLabel} gives them to the site, which keeps them with this page when the page is saved.`
          : 'This site doesn’t keep document settings yet: they last until the page is closed.',
      state: () => { const d = docDraft; docDraft = null; const st = docState(); docDraft = d; return st; },
      preview: value => { docDraft = { value }; settingsShown(false); },
      save: value => saveDocument(value),
      cancel: () => { docDraft = null; settingsShown(true); },
      announce, focus: () => source.focus() });
  }

  function peekDetails() { if (panel) detailsPeek.textContent = panel.peek(); }

  // ---------- Blocks in the text, and the preview ----------
  const blocks = text => findBlocks(text, cite, figure);
  // Every number in the text, as the preview (and a server, or a site's build) numbers it.
  const numberText = (text, settings, names) => numberDocument(text, settings, { figure: figure ? figure.pattern : null, cite: cite ? cite.pattern : null, names });

  // ---------- Tidy view: what each chip shows ----------
  // A citation in cite.inator's own words when the editor has the site's records ((Bell 1992, 94)), else as the Cite
  // block outlines it; a figure by its caption; maths drawn. Maths with a mistake stays as written, so it can be seen.
  const chipWords = new Map();
  const TABLE_CHIP_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS.table}"/></svg>`;
  const plain = t => String(t || '').replace(/\{(?:[^{}]|\{[^{}]*\})*\}/g, '').replace(/\$[^$]*\$/g, '…').replace(/\s+/g, ' ').trim();
  function chipsIn(text) {
    if (!text) return [];
    const out = [], found = blocks(text);
    for (const b of found) {
      if (b.kind === 'citation') {
        const raw = b.match[0];
        // cite.inator's words when it knows the work (kept, since compiling is the slow part); otherwise the
        // marker's own, from its note, never "Unresolved".
        let words = chipWords.get(raw);
        if (!words) {
          words = F.citeExample && F.citeExample(raw.replace(/\s+/g, ' '));
          if (!words || /unresolved/i.test(words) || /[{}]/.test(words)) words = null;
          if (words) { if (chipWords.size > 2000) chipWords.clear(); chipWords.set(raw, words); }
          else { try { words = cite.toPreview(cite.fromBlock(b.match)); } catch { words = 'Citation'; } }
        }
        out.push({ from: b.start, to: b.end, kind: 'citation', text: words, title: `Citation ${words}. Click, or press Enter just before it, to edit.` });
      }
    }
    // Every table is one chip (wrapped or bare): its icon, "Table 1", its title, and its headings or size. The table
    // editor opens it.
    const tables = findTables(text).filter(t => !found.inCode(t.start));
    const inBlock = (a, z) => found.some(b => a < b.end && z > b.start) || tables.some(t => a >= t.start && z <= t.end);
    const maths = findMath(text, found.inCode).filter(m => !inBlock(m.start, m.end));
    for (const p of findBreaks(text, found.inCode)) if (!inBlock(p.start, p.end)) out.push(breakChip(p));
    // References ({ref eq:depth}) read as the preview numbers them: "Eq. 1". One that points nowhere stays as written.
    // Numbered exactly as the preview numbers them (numberDocument, numbering.js).
    const settings = docSettings(), names = docNames(settings);
    const { numbers, byStart } = numberText(text, settings, names);
    // A table is a card: its number and title, the first few rows drawn small, and the first line of its caption.
    for (const t of tables) {
      const n = byStart.get(t.start), d = tableSummary(t.table, t.options, n, plain, settings.words.tab);
      out.push({ from: t.start, to: t.end, kind: 'table', block: true, html: tableCard(t, d),
        title: `${d.description}${t.options?.caption ? '; caption: ' + plain(t.options.caption).replace(/[.\s]+$/, '') : ''}. Click, or press Enter just before it, to edit.` });
    }
    // A figure is a card too: a thumbnail of its image (as the preview finds it), "Figure 1" when it's numbered, and
    // its caption.
    for (const b of found) {
      if (b.kind !== 'figure') continue;
      let d = {}; try { d = figure.fromBlock(b.match); } catch { /* shown by its path */ }
      const n = d.label && numbers.get(d.label), name = n ? refText(d.label, numbers, names) : '';
      const what = plain(d.caption) || plain(d.alt) || d.src || 'image';
      out.push({ from: b.start, to: b.end, kind: 'figure', block: true, html: figureCard(d, name, what),
        title: `${name || 'Figure'}: ${what}${d.alt && plain(d.alt) !== what ? `; image: ${plain(d.alt)}` : ''}. Click, or press Enter just before it, to edit.` });
    }
    for (const m of maths) {
      if (m.kind !== 'ref') continue;
      const words = refText(m.label, numbers, names);
      if (words) out.push({ from: m.start, to: m.end, kind: 'ref', text: words, title: `${words}, a reference to ${m.label}. Click, or press Enter just before it, to go to it or change it.` });
    }
    if (o.math?.katex) {
      for (const m of maths) {
        if (m.kind !== 'math') continue;
        const r = mathHTML(m, o.math.katex, { macros: o.math.macros });
        if (r.error) continue;
        out.push({ from: m.start, to: m.end, kind: m.display ? 'display' : 'math', html: r.html.replace(/<\/?(?:div|p)\b[^>]*>/g, ''),
          title: `Equation ${m.tex}. Click, or press Enter just before it, to edit.` });
      }
    }
    return out.sort((a, b) => a.from - b.from).filter((c, i, all) => i === 0 || c.from >= all[i - 1].to);
  }
  // A table card's insides: what tidy.js draws in the card (it is hidden from screen readers, who hear the title).
  const CARD_ROWS = 3, CARD_COLS = 6;
  const cut = (x, n) => (x.length > n ? x.slice(0, n - 1).trimEnd() + '…' : x);
  const cellText = c => cut(plain(String(c).replace(/\\\|/g, '|')).replace(/(\*\*|__|[*_`])/g, ''), 24);
  function tableCard(t, d) {
    const cols = Math.min(t.table.header.length, CARD_COLS), shown = t.table.rows.slice(0, CARD_ROWS);
    const align = c => (t.table.align[c] ? ` class="di-al-${t.table.align[c]}"` : '');
    const tr = (cells, tag) => `<tr>${cells.slice(0, cols).map((c, i) => `<${tag}${align(i)}>${esc(cellText(c))}</${tag}>`).join('')}`
      + `${t.table.header.length > cols ? `<${tag} class="di-card-more">…</${tag}>` : ''}</tr>`;
    const more = t.table.rows.length - shown.length;
    const caption = t.options?.caption ? plain(t.options.caption) : '';
    return `<div class="di-card-head">${TABLE_CHIP_ICON}<b>${esc(d.name)}${d.title ? '.' : ''}</b>${d.title ? ` <span>${esc(d.title)}</span>` : ''}<small>${esc(d.size)}</small></div>`
      + `<table class="di-card-grid"><thead>${tr(t.table.header, 'th')}</thead><tbody>${shown.map(r => tr(r, 'td')).join('')}</tbody></table>`
      + (more > 0 ? `<div class="di-card-rows">+ ${more} more row${more === 1 ? '' : 's'}</div>` : '')
      + (caption ? `<div class="di-card-caption">${esc(caption)}</div>` : '');
  }
  function figureCard(d, name, what) {
    const url = d.src ? imageURL(d.src) : null;
    const thumb = url ? `<img class="di-card-thumb" src="${esc(url)}" alt="">`
      : `<span class="di-card-thumb di-card-nothumb">${esc(d.src ? 'Not in this browser' : 'No image')}</span>`;
    return `${thumb}<div class="di-card-text"><div class="di-card-head">${name ? `<b>${esc(name)}.</b> ` : '<b>Figure</b> '}</div>`
      + `<div class="di-card-figcap">${esc(what)}</div>${d.src ? `<div class="di-card-path">${esc(d.src)}</div>` : ''}</div>`;
  }
  // A chip was chosen: put the cursor in it and open its form.
  function openChip(at) {
    const brk = breakAt(at);
    if (brk && brk.start === at) { source.setSelectionRange(at, at); editBreak(brk); return; }
    const ref = findMath(source.value).find(m => m.kind === 'ref' && m.start === at);
    if (ref) { openReference(ref); return; }
    if (findTables(source.value).some(t => t.start === at)) { source.setSelectionRange(at, at); COMMANDS.table(); return; }
    source.setSelectionRange(at + 1, at + 1);
    COMMANDS.edit();
  }

  // ---------- References: go to what one points at, or point it elsewhere ----------
  // Everything a reference can point at, in order, with the number the preview gives it: labelled equations and
  // figures. Labels, never numbers, are what's written (Eq. 3 is worked out each time).
  function referenceTargets(text) {
    const found = blocks(text), inBlock = (a, z) => found.some(b => a < b.end && z > b.start);
    const eqs = findMath(text, found.inCode).filter(m => m.kind === 'math' && m.label && !inBlock(m.start, m.end));
    const figs = found.filter(b => b.kind === 'figure').map(b => { try { const d = figure.fromBlock(b.match); return { start: b.start, end: b.end, label: d.label, what: plain(d.caption) || plain(d.alt) || d.src }; } catch { return {}; } }).filter(f => f.label);
    const settings = docSettings(), names = docNames(settings);
    const { numbers } = numberText(text, settings, names);
    return [...eqs.map(m => ({ start: m.start, end: m.end, label: m.label, tex: m.tex, display: m.display })), ...figs]
      .sort((x, y) => x.start - y.start).map(t => ({ ...t, words: refText(t.label, numbers, names) || t.label }));
  }
  // The chooser: pick a target, then Go to it, or Change the reference to it. With no reference (ref = null) it
  // inserts one at the cursor instead.
  function openReference(ref) {
    const targets = referenceTargets(source.value);
    if (!targets.length) { announce('There are no labelled equations or figures to refer to yet. Give one a label first.'); return; }
    let chosen = targets.find(t => ref && t.label === ref.label) || targets[0];
    const list = el('div', { class: 'di-ref-list', role: 'radiogroup', 'aria-label': 'Equations and figures' });
    for (const t of targets) {
      const id = 'di-ref-' + Math.random().toString(36).slice(2);
      const radio = el('input', { type: 'radio', name: 'di-ref', id, value: t.label });
      radio.checked = t === chosen;
      radio.addEventListener('change', () => { chosen = t; sync(); });
      const shown = el('span', { class: 'di-ref-what' });
      if (t.tex != null && o.math?.katex) { const r = mathHTML({ tex: t.tex, display: false }, o.math.katex, { macros: o.math.macros }); shown.innerHTML = r.html; }
      else shown.textContent = t.what || '';
      list.append(el('label', { for: id, class: 'di-ref-option' }, [radio, el('strong', { text: t.words }), shown, el('code', { text: t.label })]));
    }
    const goB = el('button', { type: 'button', class: 'di-quiet', text: 'Go to it' });
    const changeB = el('button', { type: 'button', class: 'di-primary', text: ref ? 'Change to this' : 'Insert' });
    const cancelB = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
    const title = ref ? `A reference to ${targets.find(t => t.label === ref.label)?.words || ref.label}` : 'Insert a cross-reference';
    const ask = el('dialog', { class: 'di-dialog di-ask di-ref-dialog', 'aria-labelledby': 'di-ref-title' }, [
      el('h2', { id: 'di-ref-title', text: title }),
      el('p', { text: ref ? 'Go to what it refers to, or choose another equation or figure for it to refer to.' : 'Choose the equation or figure to refer to. It reads as its number, and renumbers itself.' }),
      list, el('div', { class: 'di-actions' }, [cancelB, ...(ref ? [goB] : []), changeB])]);
    function sync() {
      const same = ref && chosen.label === ref.label;
      if (!ref) return;
      // Nothing to change while the chosen one is the one it refers to: looks unavailable, still says why.
      if (same) { changeB.setAttribute('aria-disabled', 'true'); changeB.title = 'It already refers to this'; }
      else { changeB.removeAttribute('aria-disabled'); changeB.removeAttribute('title'); }
    }
    sync();
    const close = () => { ask.close(); ask.remove(); };
    cancelB.addEventListener('click', () => { close(); source.focus(); });
    ask.addEventListener('cancel', e => { e.preventDefault(); close(); source.focus(); });
    goB.addEventListener('click', () => {
      close(); source.focus(); source.setSelectionRange(chosen.start, chosen.start);
      announce(`At ${chosen.words}.`);
    });
    changeB.addEventListener('click', () => {
      if (changeB.getAttribute('aria-disabled') === 'true') { announce('It already refers to this. Choose another, or Go to it.'); return; }
      close();
      const text = `{ref ${chosen.label}}`;
      if (ref) replaceAs('block', ref.start, ref.end, text, null, { block: 'reference' });
      else replaceAs('block', source.selectionStart, source.selectionEnd, text, null, { block: 'reference' });
      announce(ref ? `Now refers to ${chosen.words}.` : `Reference to ${chosen.words} inserted.`);
    });
    root.append(ask); ask.showModal();
    (list.querySelector('input:checked') || list.querySelector('input')).focus();
  }
  const blockAt = (text, at) => blocks(text).find(b => at >= b.start && at <= b.end);
  // An upload lives only in the browser it was made in; elsewhere renderArticle says so instead of a broken image.
  const imageURL = p => F.assets[p] || (SAMPLES.has(p) || !p.startsWith(o.publicFolder + '/') || !o.storageKey ? p : null);
  // A long paper takes a while to draw (a 30,000-character article with citations and equations, about a second or
  // two), so the preview catches up just after typing pauses, with a quiet cue; a short one is drawn at once.
  let renderTimer = null, renderCost = 0;
  const rendered = [];   // waiting for the preview to catch up (opening a file)
  const caughtUp = (limit = 8000) => (preview.classList.contains('di-updating') ? new Promise(r => { rendered.push(r); setTimeout(r, limit); }) : Promise.resolve());
  function renderSoon() {
    clearTimeout(renderTimer);
    if (renderCost < 60 && source.value.length < 12000) { render(); return; }
    preview.classList.add('di-updating'); preview.setAttribute('aria-busy', 'true'); updating.hidden = false;
    renderTimer = setTimeout(render, Math.min(900, 150 + renderCost / 2));
  }
  function render() {
    clearTimeout(renderTimer);
    const started = performance.now();
    // cite.inator's citation panel, as on the site, when the host has loaded it (citation-inspector.mjs and .css);
    // otherwise each citation's reference shows as a plain tooltip.
    const inspector = !!(o.citations && window.customElements?.get('citation-inspector'));
    const r = renderArticle(source.value, { render: o.render, imageURL, blocks: o.blocks, citations: o.citations, hoverTitles: !inspector,
      math: o.math?.katex || null, mathMacros: o.math?.macros, refNames: o.math?.refNames, document: docSettings() });
    if (inspector && r.formatted) {
      const panel = document.createElement('citation-inspector');
      for (const [k, v] of Object.entries({ 'panel-title': 'Citation details', 'panel-icon': 'none', 'access-settings': 'off', 'access-layout': 'flat', activation: 'hover', ...(o.citations.inspectorAttributes || {}) })) panel.setAttribute(k, v);
      panel.innerHTML = r.html;
      preview.replaceChildren(panel);
      try { panel.cache = o.citations.cache; } catch { /* the panel is a nicety: the formatted citations stand without it */ }
    } else preview.innerHTML = r.html;
    note.hidden = r.formatted;
    if (r.compileError) { note.hidden = false; note.textContent = 'Citations show each work\'s note: the citation compiler stopped (' + r.compileError + ').'; }
    title.textContent = (panel && typeof panel.values().title === 'string' && panel.values().title) || r.title;
    // Unresolved placeholders stay visible until someone finishes them (opens each and chooses its work).
    const kw = window.DRAFT_CITATION?.keyword || 'cite';
    // cite.inator 0.6 placeholders are {cite pending-… | cue:"…" | comment:"…"}; 0.5.1's carried unresolved:.
    const unresolved = (source.value.match(new RegExp(`\\{\\s*${kw}\\s+(?:local:)?pending-[^}]*\\}|\\{\\s*${kw}\\s[^}]*\\bunresolved:`, 'g')) || []).length;
    // Maths that doesn't parse, references to missing labels, and labels used twice: counted, and listed on hover.
    const fix = r.crossref || [];
    const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
    counts.textContent = `${n(r.words, 'word')} · ${n(r.citations, 'citation')} · ${n(r.figures, 'figure')}` + (r.equations ? ` · ${n(r.equations, 'equation')}` : '') +
      (unresolved ? ` · ${unresolved} unresolved` : '') + (fix.length ? ` · ${fix.length} to fix` : '');
    counts.title = fix.map(d => d.message).join('\n');
    counts.classList.toggle('di-counts-warn', unresolved > 0 || fix.length > 0);
    preview.classList.remove('di-updating'); preview.removeAttribute('aria-busy'); updating.hidden = true;
    renderCost = performance.now() - started;
    for (const done of rendered.splice(0)) done();
    if (sourceFocused()) followCaret();
  }

  // ---------- Editing text ----------
  // execCommand keeps the browser's undo history; setRangeText is the fallback.
  function replace(start, end, text, select) {
    source.focus();
    source.setSelectionRange(start, end);
    if (source.tidy || !document.execCommand || !document.execCommand('insertText', false, text)) {
      source.setRangeText(text, start, end, 'end');
      source.dispatchEvent(new Event('input'));
    }
    if (select) source.setSelectionRange(start + select[0], start + select[1]);
  }
  // A change the editor makes for a reason (a block form, a file, Import, insert(), Restore): the 'change' event names
  // `why`, and with `detail` the new words get a 'provenance' event of that kind. Returns where they are in the text box.
  function replaceAs(why, start, end, text, select, detail) {
    feed.flush();   // typing still waiting is reported as typing, first
    // A big change (Import a file, Import citations, Reset, a large paste) gets a version just before and just after.
    const big = auto && (BIG_CHANGES[why] || (why === 'paste' && auto?.isBig(text))) ? whole() : null;
    const tail = source.value.length - end, was = cause;
    cause = why;
    try { replace(start, end, text, select); } finally { cause = was; }
    const range = { start, end: source.value.length - tail };
    if (detail) arrived(why, range, detail);
    if (big != null) aroundBig(BIG_CHANGES[why] || 'paste', big);
    return range;
  }
  function wrap(before, after, placeholder) {
    const { selectionStart: a, selectionEnd: b, value } = source;
    const inner = value.slice(a, b) || placeholder;
    replace(a, b, before + inner + after, [before.length, before.length + inner.length]);
  }
  function prefixLines(prefix) {
    const v = source.value, a = v.lastIndexOf('\n', source.selectionStart - 1) + 1;
    let b = v.indexOf('\n', source.selectionEnd); if (b < 0) b = v.length;
    const p = i => (typeof prefix === 'function' ? prefix(i) : prefix), lines = v.slice(a, b).split('\n');
    const all = lines.every((l, i) => l.startsWith(p(i)));
    const next = lines.map((l, i) => (all ? l.slice(p(i).length) : p(i) + l)).join('\n');
    replace(a, b, next, [0, next.length]);
  }
  function addImportedWorks(works, records) {
    window.DRAFT_CITATION?.addWorks(works);
    // New works join the records the preview compiles with, so their citations are formatted at once.
    if (o.citations?.cache && records?.length) {
      const have = new Set(o.citations.cache.records.map(r => r.id));
      o.citations.cache = { ...o.citations.cache, records: [...o.citations.cache.records, ...records.filter(r => !have.has(r.id))] };
      chipWords.clear();
    }
    if (source.tidy) source.refresh();   // their chips now read as citations
    render();
  }
  // Replace the article with an opened file, or put it in at the cursor? Resolves 'replace', 'insert', or null.
  function askHow(name, equations) {
    return new Promise(resolve => {
      const replaceB = el('button', { type: 'button', class: 'di-primary', text: 'Replace the article' });
      const insertB = el('button', { type: 'button', class: 'di-quiet', text: 'Insert at the cursor' });
      const cancelB = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
      const ask = el('dialog', { class: 'di-dialog di-ask', 'aria-labelledby': 'di-ask-title' }, [
        el('h2', { id: 'di-ask-title', text: `Bring in ${name}` }),
        el('p', { text: `It's ready${equations ? `, with ${equations} equation${equations === 1 ? '' : 's'}` : ''}. Replace this article with it, or put it in where the cursor is? Either way, Undo takes it out again.` }),
        el('div', { class: 'di-actions' }, [cancelB, insertB, replaceB])]);
      const done = v => { ask.close(); ask.remove(); resolve(v); };
      replaceB.addEventListener('click', () => done('replace'));
      insertB.addEventListener('click', () => done('insert'));
      cancelB.addEventListener('click', () => done(null));
      ask.addEventListener('cancel', e => { e.preventDefault(); done(null); });
      root.append(ask); ask.showModal(); replaceB.focus();
    });
  }
  const COMMANDS = {
    bold: () => wrap('**', '**', 'bold text'),
    italic: () => wrap('*', '*', 'italic text'),
    code: () => wrap('`', '`', 'code'),
    link: () => { const { selectionStart: a, selectionEnd: b, value } = source; const t = value.slice(a, b) || 'link text';
      replace(a, b, `[${t}](https://)`, [t.length + 3, t.length + 11]); },
    heading: () => prefixLines('## '),
    h1: () => prefixLines('# '),
    h3: () => prefixLines('### '),
    strike: () => wrap('~~', '~~', 'struck text'),
    sup: () => wrap('^', '^', 'sup'),
    sub: () => wrap('~', '~', 'sub'),
    codeblock: () => { const { selectionStart: a, selectionEnd: b, value } = source; const t = value.slice(a, b) || 'code';
      const pre = a && value[a - 1] !== '\n' ? '\n\n' : '', md = pre + '```\n' + t + '\n```\n';
      replace(a, b, md, [pre.length + 4, pre.length + 4 + t.length]); },
    rule: () => { const a = source.selectionStart, v = source.value; const md = (a && v[a - 1] !== '\n' ? '\n\n' : '') + '---\n\n'; replace(a, source.selectionEnd, md, [md.length, md.length]); },
    // Breaks for print and PDF, each its own paragraph at the cursor (Insert → Break; not shortcut buttons).
    ...Object.fromEntries(BREAK_KINDS.map(k => ['break-' + k.id, () => {
      const a = source.selectionStart, b = source.selectionEnd, p = breakInsert(source.value, a, b, `{break ${k.id}}`);
      replaceAs('block', a, b, p.text, [p.caret, p.caret], { block: 'break' }); announce(`${k.label} inserted. ${k.hint}${source.tidyOn ? ' Click its chip to change it.' : ''}`);
    }])),
    // The table editor: a grid, opened on the table the cursor is in, or for a new one.
    table: async () => {
      const { openTable } = await import('./table-dialog.js');
      openTable({ el, root, getText: () => source.value, getSelection: () => [source.selectionStart, source.selectionEnd], replace: (a, b, t, s) => replaceAs('block', a, b, t, s, { block: 'table' }), announce, focus: () => source.focus() });
    },
    // A footnote: [^n] at the cursor and its line at the end of the article, as one undoable step; the cursor goes to the note.
    footnote: () => {
      // After the selection, never in place of it (a footnote marks words; it doesn't replace them).
      const v = source.value, a = source.selectionEnd, b = a;
      const n = Math.max(0, ...[...v.matchAll(/\[\^(\d+)\]/g)].map(m => +m[1])) + 1;
      const rest = v.slice(b).replace(/\s*$/, ''), md = `[^${n}]` + rest + `\n\n[^${n}]: `;
      replace(a, v.length, md, [md.length, md.length]);
      announce(`Footnote ${n}: type the note.`);
    },
    ul: () => prefixLines('- '),
    ol: () => prefixLines(i => `${i + 1}. `),
    quote: () => prefixLines('> '),
    citation: () => openBlock('citation'),
    figure: () => openBlock('figure'),
    equation: async () => {
      const { openEquation } = await import('./equation.js');
      openEquation({ el, root, getText: () => source.value, getSelection: () => [source.selectionStart, source.selectionEnd],
        replace: (a, b, t, s) => replaceAs('block', a, b, t, s, { block: 'equation' }), announce, focus: () => source.focus() }, o.math);
    },
    // A Word file (or Markdown, or text) comes in at the cursor, as one undoable step; an empty article is replaced.
    // Its typed citations then show in the banner, ready for Import citations.
    open: () => {
      const pick = el('input', { type: 'file', accept: '.docx,.md,.markdown,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain', hidden: true });
      pick.addEventListener('change', async () => {
        const file = pick.files[0]; pick.remove();
        if (!file) return;
        doneMode(false); doneText.textContent = `Bringing in ${file.name}…`; doneBar.hidden = false; doneBar.classList.add('di-busy'); announce(doneText.textContent);
        const shownAt = performance.now();
        await new Promise(r => setTimeout(r, 30));   // let the message show before the work starts
        let markdown, notes = [], equations = 0, carried = {}, review = [], media = [], probable = [];
        try {
          if (/\.docx$/i.test(file.name)) {
            const { docxToMarkdown } = await import('./docx.js');
            // Its pictures are kept like uploads, named after the file so two papers' image1.png can't meet.
            const stem = file.name.replace(/\.docx$/i, '').toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'word';
            const mediaPath = name => `${o.publicFolder}/${stem}-${name.replace(/[^\w.-]+/g, '-')}`;
            ({ markdown, notes, equations, carried = {}, review = [], media = [], probable = [] } = await docxToMarkdown(await file.arrayBuffer(), { mediaPath }));
          } else if (/\.(md|markdown|txt)$/i.test(file.name) || /^text\//.test(file.type)) markdown = await file.text();
          else throw new Error('The editor opens Word (.docx), Markdown, and text files.');
        } catch (e) { doneBar.classList.remove('di-busy'); doneMode(false); doneText.textContent = `${file.name} couldn't be opened: ${e.message}`; doneBar.hidden = false; announce(doneText.textContent); return; }
        doneBar.classList.remove('di-busy');   // waiting on the writer's choice, not on work
        const empty = !source.value.trim();
        // An article with text in it: ask whether the file replaces it or goes in at the cursor.
        const how = empty ? 'replace' : await askHow(file.name, equations);
        if (!how) { doneText.textContent = `${file.name} wasn't brought in.`; announce(doneText.textContent); return; }
        doneBar.classList.add('di-busy');
        const all = how === 'replace';
        const at = all ? 0 : source.selectionStart, end = all ? source.value.length : source.selectionEnd;
        // Its own paragraphs: a blank line before and after, unless the article already has one there.
        doneText.textContent = `Bringing in ${file.name}…`;
        const before = source.value.slice(0, at), after = source.value.slice(end);
        markdown = markdown.replace(/\n+$/, '');
        // Its footnotes are numbered from 1: past the article's own, so two [^1]s can't meet.
        const taken = Math.max(0, ...[...(before + after).matchAll(/\[\^(\d+)\]/g)].map(m => +m[1]));
        if (taken) markdown = markdown.replace(/\[\^(\d+)\]/g, (m, n) => `[^${+n + taken}]`);
        if (before && !/\n\n$/.test(before)) markdown = (/\n$/.test(before) ? '\n' : '\n\n') + markdown;
        markdown += after ? (/^\n\n/.test(after) ? '' : /^\n/.test(after) ? '\n' : '\n\n') : '\n';
        for (const m of media) {
          const picture = new File([m.bytes], m.path.split('/').pop(), { type: m.type });
          F.assets[m.path] = URL.createObjectURL(picture);
          if (!F.imageSources.some(s => s.path === m.path)) F.imageSources.push({ label: `${m.name} (from ${file.name})`, path: m.path });
          F.onUpload?.(m.path, picture);
        }
        replaceAs('open-file', at, end, markdown, [0, 0], { name: file.name, how });
        // The work isn't done until the preview shows it; and long enough to be seen either way (a sign that flashes for
        // a few milliseconds reads as a glitch, not as work).
        await caughtUp();
        await new Promise(r => setTimeout(r, Math.max(0, 350 - (performance.now() - shownAt))));
        doneBar.classList.remove('di-busy');
        const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
        const came = [equations && count(equations, 'equation'), carried.footnotes && count(carried.footnotes, 'footnote'),
          carried.tables && count(carried.tables, 'table') + (carried.titles ? ` (${carried.titles} with ${carried.titles === 1 ? 'its title' : 'titles'})` : ''),
          carried.figures && count(carried.figures, 'figure') + (carried.captions ? ` (${carried.captions} with ${carried.captions === 1 ? 'its caption' : 'captions'})` : ''),
          carried.references && count(carried.references, 'cross-reference')].filter(Boolean);
        doneText.textContent = `${file.name} brought in${came.length ? `, with ${came.join(', ')}` : ''}.` +
          (notes.length ? ` Not carried over: ${notes.join('; ')}.` : '') + (review.length ? ` To check: ${review.join('; ')}.` : '') + ' Undo takes it out again.';
        doneBar.hidden = false; announce(doneText.textContent); checkTyped();
        // Captions only guessed at: a person confirms each one (nothing is attached without a click).
        captions = probable.length ? { seed: (await import('./caption-review.js')).seedFrom(probable), left: new Set() } : null;
        if (await reviewCount()) openReview();
      });
      root.append(pick); pick.click();
    },
    edit: () => {
      const at = source.selectionStart, b = blockAt(source.value, at);
      if (b) { openBlock(b.kind, b); return; }
      if (mathAt()) { COMMANDS.equation(); return; }
      if (tableAt(source.value, at)) { COMMANDS.table(); return; }
      const brk = breakAt(at);
      if (brk) { editBreak(brk); return; }
      const ref = findMath(source.value).find(m => m.kind === 'ref' && at >= m.start && at <= m.end);
      if (ref) openReference(ref);
    },
    reference: () => openReference(null),
    tidy: () => setTidy(!source.tidyOn),
    toolbar: () => setToolbar(root.classList.contains('di-no-toolbar')),
    plain: () => setPlain(true),
    // Prose only, for Grammarly: markers, maths, and links kept safe (proofread.js). Done writes back as one Undo step.
    proofread: async () => {
      const { openProofread } = await import('./proofread.js');
      openProofread({ el, root, text: source.value, at: source.selectionStart, chips: chipsIn(source.value), getText: () => source.value,
        replace: (a, b, t, sel) => replaceAs('proofread', a, b, t, sel, {}), announce, focus: () => source.focus() });
    },
    grammarly: () => setGrammarly(grammarlyItem.getAttribute('aria-checked') !== 'true'),
    import: async () => {
      typed.reviewed = true;
      const { openImport } = await import('./importer.js');
      openImport({ el, root, getText: () => source.value, replace: (a, b, t, s) => replaceAs('import', a, b, t, s, { citations: 'converted' }), announce, focus: () => source.focus(), memory: importMemory,
        recheck: () => checkTyped(),
        // Citations the writer chose to leave as typed count as permission to save with them.
        leftAsTyped: n => { typed.acceptedLeft = n; },
        report: msg => { doneMode(false); doneText.textContent = msg; doneBar.hidden = false; },
        addWorks: addImportedWorks }, o.importer);
    }
  };
  toolbar.addEventListener('click', e => { if (e.target.closest('.di-menubar')) return; const b = e.target.closest('button[data-cmd]'); if (b && !b.disabled && COMMANDS[b.dataset.cmd]) COMMANDS[b.dataset.cmd](); });
  // The break on the cursor's line (outside code and other blocks): the Edit button and Ctrl+E open the Break dialog.
  function breakAt(at) {
    const v = source.value, found = blocks(v), inBlock = (a, z) => found.some(b => a < b.end && z > b.start);
    return findBreaks(v, found.inCode).find(p => at >= p.start && at <= p.end && !inBlock(p.start, p.end)) || null;
  }
  const editBreak = brk => openBreak({ el, root, getText: () => source.value, replace: (a, b, t, s) => replaceAs('block', a, b, t, s, { block: 'break' }), announce, focus: () => source.focus() }, brk);
  // Maths the cursor is in (with the maths option): the Edit button and Ctrl+E open it in the Equation dialog.
  const mathAt = () => o.math?.katex && findMath(source.value).find(m => m.kind === 'math' && source.selectionStart >= m.start && source.selectionStart <= m.end);
  function updateEditButton() {
    const at = source.selectionStart, b = blockAt(source.value, at), m = !b && mathAt();
    const r = !b && !m && findMath(source.value).find(x => x.kind === 'ref' && at >= x.start && at <= x.end);
    const t = !b && !m && !r && tableAt(source.value, at);
    const k = !b && !m && !r && !t && breakAt(at);
    editButton.disabled = !b && !m && !r && !t && !k;
    editButton.querySelector('.di-tb-label').textContent = b ? `Edit ${b.kind}` : m ? 'Edit equation' : r ? 'Edit reference' : t ? 'Edit table' : k ? 'Edit break' : 'Edit';
    // With Tidy on, every block is a chip or card you click (tables and breaks included), so Edit stays hidden there;
    // Ctrl+E still opens what the cursor is beside.
    const hide = !!source.tidyOn;
    editButton.hidden = hide;
    if (editItem) { editItem.hidden = hide; editItem.previousElementSibling.hidden = hide; }
  }

  // ---------- The block dialog ----------
  let editing = null;
  function openBlock(kind, range = null) {
    const component = kind === 'citation' ? cite : figure;
    const data = range ? component.fromBlock(range.match) : kind === 'citation' ? { items: [{}] } : {};
    editing = { kind, range: range && { start: range.start, end: range.end, raw: range.match[0] }, data };
    dTitle.textContent = (range ? 'Edit ' : 'Insert a ') + kind;
    dSave.textContent = range ? 'Save' : 'Insert';
    dError.textContent = '';
    // Save stays unavailable until the form would write something different (Insert is always available).
    const show = () => {
      const out = component.toBlock(editing.data);
      dOut.textContent = out;
      const same = !!range && out === editing.opened;
      if (same) { dSave.setAttribute('aria-disabled', 'true'); dSave.title = 'Nothing changed yet'; }
      else { dSave.removeAttribute('aria-disabled'); dSave.removeAttribute('title'); }
    };
    editing.opened = component.toBlock(data);
    F.drawForm(component, dFields, editing.data, show);
    show();
    dialog.showModal();
    const first = dFields.querySelector('select, input:not([type=hidden]):not(.visually-hidden)');
    if (first) first.focus();
  }
  function problem(kind, d) {
    if (kind === 'citation' && d.items?.some(it => F.pendingChecks(it, cite.bound).length)) return 'Some things are marked to check: choose Keep or Clear for each.';
    if (kind === 'citation') return d.items?.some(it => it.work) ? '' : 'Choose a work to cite.';
    if (!d.src) return 'Choose or upload an image.';
    if (!d.alt) return 'Add alt text: what the image shows, for people who can\'t see it.';
    return '';
  }
  dForm.addEventListener('submit', e => {
    e.preventDefault();
    const { kind, range, data } = editing, component = kind === 'citation' ? cite : figure;
    if (dSave.getAttribute('aria-disabled') === 'true') { dError.textContent = 'Nothing changed yet.'; return; }
    const p = problem(kind, data);
    if (p) { dError.textContent = p; return; }
    let text = component.toBlock(data);
    dialog.close();
    if (range) {
      if (source.value.slice(range.start, range.end) !== range.raw) { announce('The text changed while the form was open; nothing was saved.'); return; }
      replaceAs('block', range.start, range.end, text, null, { block: kind });
    } else {
      const at = source.selectionStart, v = source.value;
      if (kind === 'figure') {   // a figure is a line of its own
        const lineStart = v.lastIndexOf('\n', at - 1) + 1;
        text = (at > lineStart ? '\n\n' : (lineStart > 0 && v[lineStart - 2] !== '\n' ? '\n' : '')) + text + '\n\n';
      }
      replaceAs('block', at, source.selectionEnd, text, null, { block: kind });
    }
    announce(`${kind[0].toUpperCase() + kind.slice(1)} ${range ? 'saved' : 'inserted'}.`);
  });
  dCancel.addEventListener('click', () => { dialog.close(); source.focus(); });

  // ---------- The menus' settings ----------
  function setLayout(id, quiet) {
    root.dataset.layout = id;
    for (const item of layoutItems) item.setAttribute('aria-checked', String(item.dataset.layout === id));
    store.set('layout', id);
    if (!quiet) announce(`Layout: ${LAYOUTS.find(l => l.id === id).label}.`);
  }
  function setToolbar(on, quiet) {
    root.classList.toggle('di-no-toolbar', !on);
    toolbarItem.setAttribute('aria-checked', String(on));
    store.set('toolbar', on ? '1' : '0');
    if (!quiet) announce(on ? 'Toolbar buttons shown.' : 'Toolbar buttons hidden; the menus stay.');
  }
  function setTidy(on, quiet) {
    if (!source.tidy) return;
    source.setTidy(on);
    tidyItem.setAttribute('aria-checked', String(on));
    updateEditButton();
    store.set('tidy', on ? '1' : '0');
    if (!quiet) announce(on ? 'Tidy: citations, figures, and maths shown as chips. Click one, or press Enter just before it, to edit.' : 'Markers shown as written.');
  }
  function setGrammarly(on, quiet) {
    const box = source.tidy ? source.view.contentDOM : source;
    for (const a of ['data-gramm', 'data-gramm_editor', 'data-enable-grammarly']) {
      if (on) box.removeAttribute(a); else box.setAttribute(a, 'false');
    }
    grammarlyItem.setAttribute('aria-checked', String(on));
    grammarlyNote.hidden = !on || !grammarlyNote.dataset.here;
    store.set('grammarly', on ? '1' : '0');
    if (!quiet) announce(on ? 'Grammarly may check the text. It reads markers and maths as mistakes; ignore those.' : 'Grammarly is off in the text.');
  }
  function setPlain(on) {
    root.classList.toggle('di-plain', on);
    exitPlain.hidden = !on;
    source.focus();
    announce(on ? 'Plain: just the text. Press Escape to leave.' : 'Left plain.');
  }
  // A menu bar as WAI-ARIA describes it: Left and Right move between menus (and keep one open), Down or Enter opens,
  // Up and Down move inside, Escape closes and returns to its name, Tab leaves.
  let openIndex = -1;
  const itemsOf = m => [...m.panel.querySelectorAll(':scope > [role^=menuitem], :scope > .di-subwrap > [role^=menuitem]')].filter(x => !x.disabled && !x.hidden);
  function openMenu(k, focusLast) {
    closeMenu(false);
    const m = menus[k]; openIndex = k;
    m.panel.hidden = false; m.button.setAttribute('aria-expanded', 'true');
    const list = itemsOf(m), checked = list.find(x => x.getAttribute('aria-checked') === 'true' && x.dataset.layout);
    (focusLast ? list[list.length - 1] : checked || list[0])?.focus();
  }
  function closeMenu(refocus) {
    closeSub(null);
    if (openIndex < 0) return;
    const m = menus[openIndex]; openIndex = -1;
    m.panel.hidden = true; m.button.setAttribute('aria-expanded', 'false');
    if (refocus) m.button.focus();
  }
  const moveTo = (k, open) => { const n = menus.length, t = (k + n) % n;
    menus.forEach((m, x) => m.button.setAttribute('tabindex', x === t ? '0' : '-1'));
    if (open) openMenu(t); else { closeMenu(false); menus[t].button.focus(); } };
  menus.forEach((m, k) => {
    m.button.addEventListener('click', () => (openIndex === k ? closeMenu(false) : openMenu(k)));
    m.button.addEventListener('mouseenter', () => { if (openIndex >= 0 && openIndex !== k) openMenu(k); });
    m.button.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMenu(k); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); openMenu(k, true); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); moveTo(k + (e.key === 'ArrowRight' ? 1 : -1), false); }
    });
    m.panel.addEventListener('keydown', e => {
      const sub = subs.find(x => x.item === e.target);
      if (sub && (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSub(sub, true); return; }
      const list = itemsOf(m), i = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); moveTo(k + (e.key === 'ArrowRight' ? 1 : -1), true); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); list[e.key === 'Home' ? 0 : list.length - 1].focus(); }
      else if (e.key === 'Tab') closeMenu(false);
    });
    m.panel.addEventListener('click', e => {
      const item = e.target.closest('[role^=menuitem]');
      if (!item || item.disabled) return;
      const sub = subs.find(x => x.item === item);
      if (sub) { sub.menu.hidden ? openSub(sub, true) : closeSub(sub, true); return; }
      closeMenu(true);
      if (item.dataset.layout) setLayout(item.dataset.layout);
      else if (COMMANDS[item.dataset.cmd]) COMMANDS[item.dataset.cmd]();
    });
  });
  // A submenu (Arrangement, Break): Right, Enter, or a click opens it; Up and Down move; Left or Escape goes back.
  function openSub(sub, focus) {
    for (const x of subs) if (x !== sub) closeSub(x, false);
    sub.menu.hidden = false; sub.item.setAttribute('aria-expanded', 'true');
    if (focus) (sub.items.find(x => x.getAttribute('aria-checked') === 'true') || sub.items[0]).focus();
  }
  function closeSub(sub, refocus) {
    if (!sub) { for (const x of subs) closeSub(x, false); return; }
    if (sub.menu.hidden) return;
    sub.menu.hidden = true; sub.item.setAttribute('aria-expanded', 'false');
    if (refocus) sub.item.focus();
  }
  for (const sub of subs) {
    sub.menu.addEventListener('keydown', e => {
      const list = sub.items, i = list.indexOf(document.activeElement), n = list.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); list[(i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus(); }
      else if (e.key === 'ArrowLeft' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSub(sub, true); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); list[e.key === 'Home' ? 0 : n - 1].focus(); }
    });
    sub.item.parentElement.addEventListener('mouseenter', () => openSub(sub, false));
    sub.item.parentElement.addEventListener('mouseleave', () => closeSub(sub, false));
  }
  // Grammarly marks the page when its extension is installed (an attribute on <body>, or its own elements). Until it
  // does, there is no Grammarly setting to show.
  const grammarlyHere = () => document.body && (document.body.hasAttribute('data-gr-ext-installed') || document.body.hasAttribute('data-new-gr-c-s-check-loaded') ||
    document.querySelector('grammarly-desktop-integration, grammarly-extension, grammarly-popups'));
  const showGrammarly = () => { grammarlyItem.hidden = false; grammarlyNote.dataset.here = '1'; grammarlyNote.hidden = grammarlyItem.getAttribute('aria-checked') !== 'true'; };
  if (grammarlyHere()) showGrammarly();
  else if (typeof MutationObserver === 'function' && document.body) {
    const watch = new MutationObserver(() => { if (grammarlyHere()) { showGrammarly(); watch.disconnect(); } });
    watch.observe(document.body, { attributes: true, childList: true });
    watch.observe(document.documentElement, { childList: true });
  }
  document.addEventListener('click', e => { if (openIndex >= 0 && !e.target.closest('.di-menubar')) closeMenu(false); });
  exitPlain.addEventListener('click', () => setPlain(false));

  // ---------- Keys ----------
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && root.classList.contains('di-plain') && !dialog.open) { e.preventDefault(); setPlain(false); }
  });
  source.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const cmd = { b: 'bold', i: 'italic', k: 'link', e: 'edit', ...(o.math?.katex && { m: 'equation' }) }[e.key.toLowerCase()];
    if (cmd) { e.preventDefault(); COMMANDS[cmd](); }
  });

  // ---------- Save, Done, Reset ----------
  let saving = false;
  // Save: the host's save (o.save), if any, and, with versions on, a saved version (after the host's save succeeds).
  // Without o.save, Save makes a saved version only. A refused or failed Save still leaves an automatic version.
  async function doSave() {
    if ((!o.save && !VERS.on) || saving) return;
    let refused = null;   // a conflict: the newer version is merged once Save has finished
    feed.flush();   // a host hears the last typing before the save
    const text = whole();
    if (o.save && text === base) {
      saved.textContent = 'Nothing to save: no changes since it was opened or saved.';
      announce(saved.textContent); return;
    }
    if (!o.save && text === base) {
      saved.textContent = 'Nothing to save: no changes since it was opened.'; nameIt.hidden = true; announce(saved.textContent); return;
    }
    if (!o.save && latest.text === text && latest.info && latest.info.kind !== 'auto') {
      saved.textContent = `No changes since the version ${latest.info.kind === 'saved' ? 'saved' : 'kept'} at ${hhmm(latest.info.at)}.`; nameIt.hidden = true; announce(saved.textContent); return;
    }
    saving = true; if (saveButton) saveButton.disabled = true; saved.textContent = 'Saving…'; nameIt.hidden = true;
    try {
      await checkTyped();
      if (typedHolds && typed.count && !typed.override) {
        typedBar.hidden = false; typedReview.focus();
        throw new Error(`${typed.count} citation${typed.count === 1 ? ' is' : 's are'} typed by hand. Import ${typed.count === 1 ? 'it' : 'them'}` + (typedPolicy === 'require' ? ' first: this site doesn\'t save citations typed by hand.' : ', or choose Save without importing.'));
      }
      if (panel) {
        const problems = checkDetails(fields, panel.values());
        if (problems.length) {
          details.open = true; panel.show(problems);
          throw new Error(problems.length === 1 ? problems[0].message : `${problems.length} details need attention: ${problems.map(p => p.label).join(', ')}.`);
        }
      }
      const msg = o.save ? await o.save(text) : null;
      if (o.save) { base = text; forgetDraft(); }   // saved: the kept copy has done its job
      showSaveBlocked();
      let words = msg || 'Saved';
      if (VERS.on) {
        try {
          const r = await makeVersion({ text, kind: 'saved', reason: 'save' });
          const here = vstore.where === 'this browser' ? ' in this browser' : '';
          words = o.save ? `${msg || 'Saved'} · version saved${here}` : `Version saved${here}, ${hhmm(r.version.at)}`;
          nameIt.dataset.id = r.version.id; nameIt.hidden = typeof vstore.rename !== 'function';
        } catch (e) {
          if (!o.save && isConflict(e)) throw e;   // with versions alone, the version is the Save
          words = (o.save ? (msg || 'Saved') + ' · ' : '') + versionTrouble(e);
        }
      }
      saved.textContent = words; announce(saved.textContent); showSaveBlocked();
      lastMerge = null;
    }
    catch (error) {
      saved.textContent = 'Not saved: ' + (error?.message || error);
      if (VERS.on) autoVersion('save', text);   // refusing never risks the text
      if (isConflict(error)) refused = error;
      else if (error?.code === 'forbidden' || error?.code === 'not-found') saved.textContent = noMergeWords(error.code);
      announce(saved.textContent);
    }
    finally { saving = false; if (saveButton) saveButton.disabled = false; }
    if (refused) await mergeAfterRefusal(refused, text);
  }
  if (saveButton) saveButton.addEventListener('click', doSave);

  // ---------- File: Save, Export, Print, and the host's own items ----------
  // A host's function is called with the editor (what mountEditor returns), after any typing still waiting is sent.
  const hostItem = fn => () => { feed.flush(); fn(api); };
  // A file to download: a Blob and a temporary link (no data: address, no new window; fine under a strict CSP).
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = el('a', { href: url, download: name, hidden: true });
    root.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    saved.textContent = `Exported ${name}`; announce(saved.textContent);
  }
  const docTitle = () => title.textContent.trim();
  // The preview's article for a file of its own: cite.inator's panel unwrapped, the editor's marks and busy states
  // dropped, and images that only this page can see (uploads not yet saved, the site's sample images) put in the file.
  async function articleForExport() {
    if (preview.classList.contains('di-updating')) render();   // a long article's preview may be waiting for typing to pause
    const copy = preview.cloneNode(true);
    const inspector = copy.querySelector(':scope > citation-inspector');
    if (inspector) inspector.replaceWith(...inspector.childNodes);
    copy.querySelectorAll('.di-here').forEach(n => n.classList.remove('di-here'));
    copy.querySelectorAll('[aria-busy]').forEach(n => n.removeAttribute('aria-busy'));
    await Promise.all([...copy.querySelectorAll('img[src]')].map(async img => {
      let url;
      try { url = new URL(img.getAttribute('src'), document.baseURI); } catch { return; }
      if (url.protocol !== 'blob:' && url.origin !== location.origin) { img.setAttribute('src', url.href); return; }   // left at its address
      try {
        const blob = await (await fetch(url.href)).blob();
        if (!/^image\//.test(blob.type) || blob.size > 8e6) { img.setAttribute('src', url.href); return; }
        img.setAttribute('src', await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); }));
      } catch { img.setAttribute('src', url.href); }
    }));
    return copy.innerHTML;
  }
  const exportAs = {
    markdown: () => { feed.flush(); download(exportName({ slug: o.slug, title: docTitle() }, 'md'), whole(), 'text/markdown;charset=utf-8'); },
    html: async () => {
      feed.flush();
      const html = standaloneHTML({ title: docTitle(), article: await articleForExport(), lang: document.documentElement.lang || 'en', articleClass: o.previewClass });
      download(exportName({ slug: o.slug, title: docTitle() }, 'html'), html, 'text/html;charset=utf-8');
    },
    pdf: () => printArticle()
  };
  function printArticle() {
    if (typeof FILE.print === 'function') { hostItem(FILE.print)(); return; }
    if (preview.classList.contains('di-updating')) render();
    markPrintPath();
    window.print();
  }
  Object.assign(COMMANDS, {
    save: doSave,
    print: printArticle,
    ...Object.fromEntries(FILE.export.map(x => ['export-' + x, exportAs[x]])),
    ...Object.fromEntries([['file-new', FILE.new], ['file-open', FILE.open], ['save-version', FILE.saveVersion], ['versions', FILE.versions],
      ['settings', FILE.settings]].filter(([, fn]) => typeof fn === 'function').map(([k, fn]) => [k, hostItem(fn)]))
  });
  if (FILE.saveVersion === true) COMMANDS['save-version'] = () => askName({ title: 'Save a named version', action: 'Save' });
  if (FILE.versions === true) COMMANDS.versions = () => openVersions();
  FILE.more.forEach((x, i) => { if (x.items) x.items.forEach((y, j) => { COMMANDS[`more-${i}-${j}`] = hostItem(y.run); }); else COMMANDS['more-' + i] = hostItem(x.run); });
  if (FILE.settings === true) COMMANDS.settings = () => openDocDialog();
  if (typeof FILE.importFile === 'function') COMMANDS.open = hostItem(FILE.importFile);
  if (typeof FILE.importCitations === 'function') COMMANDS.import = hostItem(FILE.importCitations);
  // Printing the page prints the article alone, as the preview draws it (even in Write only), with breaks honoured:
  // everything on the way from <html> to the preview is marked, and in print everything beside that path is hidden
  // (editor.css, "Print"). ⌘P stays the browser's; this works for it too, and for print previews that fire no event.
  function markPrintPath() {
    if (FILE.print !== true) return;
    document.querySelectorAll('.di-print-path').forEach(n => { if (!n.contains(preview)) n.classList.remove('di-print-path'); });
    // A site that has hidden the editor (or the part of its page holding it) prints its own page.
    const shown = root.isConnected && !root.closest('[hidden]') && root.getClientRects().length > 0;
    for (let n = preview.parentElement; n; n = n.parentElement) n.classList.toggle('di-print-path', shown);
    preview.classList.add('di-print-target');
  }
  markPrintPath();
  if (FILE.print === true) window.addEventListener('beforeprint', () => { if (preview.classList.contains('di-updating')) render(); markPrintPath(); });
  // ⌘S (Ctrl+S) anywhere in the editor: Save, when File has Save; otherwise the key is left to the page and browser.
  // Heard on the document, so it also works from the editor's dialogs and panels, and with nothing focused (after a
  // click on blank space); a press in another editor or field on the page is left to it.
  if (FILE.save) document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.key || '').toLowerCase() !== 's') return;
    const path = e.composedPath ? e.composedPath() : [];
    const ours = path.includes(root) || path.some(n => n instanceof Element && n.matches?.('dialog.di-dialog, .di-versions, .di-tab-pop'));
    const nobody = e.target === document.body || e.target === document.documentElement;
    if (!ours && !(nobody && document.querySelectorAll('.di-editor').length === 1)) return;
    e.preventDefault();
    doSave();
  });
  if (doneButton) doneButton.addEventListener('click', () => { feed.flush(); o.done(whole()); });
  COMMANDS.reset = async () => {
    const text = await o.reset();
    base = text;
    replaceAs('reset', 0, source.value.length, load(text));
    source.setSelectionRange(0, 0); source.scrollTop = 0;
    announce('Back to the sample article.');
  };

  // ---------- Keep the preview with the writing ----------
  // The preview shows the paragraph being written: where the cursor is (clicked, typed, or moved), centred, or, when
  // the text is scrolled, the paragraph at the top of the text. Paragraphs are matched by their words, and equations
  // and figures by their order, so a long article with tall equations, figures, and endnotes stays in step.
  const words = t => (t.replace(/\{[^}]*\}|\$\$[\s\S]*?\$\$|\$[^$\n]*\$|<[^>]+>|\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  function previewTarget(at) {
    const text = source.value;
    const start = Math.max(0, text.lastIndexOf('\n\n', at - 1) + 2), stop = text.indexOf('\n\n', at);
    const block = text.slice(start, stop < 0 ? text.length : stop);
    const nth = (re, sel) => { const n = (text.slice(0, start).match(re) || []).length; return preview.querySelectorAll(sel)[n] || null; };
    if (/^\s*\$\$/.test(block)) return nth(/(^|\n)\s*\$\$[\s\S]*?\$\$/g, '.di-equation');
    if (/^\s*\{figure\b/.test(block)) return nth(/(^|\n)\s*\{figure\b/g, 'figure');
    const want = words(block).slice(0, 8);
    if (!want.length) return null;
    // The element whose words start the same way; among several, the one nearest where it would be by position.
    const els = [...preview.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote, figcaption, td, dt, dd')];
    const fits = els.filter(e => { const w = words(e.textContent); return want.slice(0, 4).every((x, i) => w[i] === x); });
    if (!fits.length) return null;
    const guess = (at / Math.max(1, text.length)) * preview.scrollHeight;
    return fits.sort((x, y) => Math.abs(x.offsetTop - guess) - Math.abs(y.offsetTop - guess))[0];
  }
  let followTimer, followQuietUntil = 0, caretMovedAt = 0, previewQuietUntil = 0;
  function follow(at, where) {
    const l = root.dataset.layout;
    if (l === 'write' || l === 'preview') return;
    const t = previewTarget(at);
    if (!t) return;
    const pane = readPane.getBoundingClientRect(), r = t.getBoundingClientRect();
    if (where === 'center' && r.top >= pane.top + 24 && r.bottom <= pane.bottom - 24) return;   // already in view: leave it
    const offset = where === 'center' ? (pane.height - Math.min(r.height, pane.height)) / 2 : 16;
    followQuietUntil = Date.now() + 400; previewQuietUntil = Date.now() + 250;
    readPane.scrollTop += r.top - pane.top - offset;
    if (where === 'center') { t.classList.remove('di-here'); void t.offsetWidth; t.classList.add('di-here'); }
  }
  const followCaret = () => { caretMovedAt = Date.now(); clearTimeout(followTimer); followTimer = setTimeout(() => follow(source.selectionStart, 'center'), 120); };
  // The cursor moved by clicking or by moving keys: follow it. Typing is followed once the preview has caught up
  // (render), so a keystroke doesn't search the preview.
  const MOVES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']);
  source.addEventListener('mousedown', followCaret);
  source.addEventListener('click', followCaret);
  source.addEventListener('keyup', e => { if (MOVES.has(e.key) || e.ctrlKey || e.metaKey) followCaret(); });
  source.addEventListener('input', () => { caretMovedAt = Date.now(); });

  // Where each paragraph of the text sits, measured in a hidden copy of the text pane laid out the same way (same
  // width, font, and wrapping), so scrolling maps to the right paragraph even when long lines wrap.
  let layoutCache = null;
  const mirror = el('div', { class: 'di-mirror', 'aria-hidden': 'true' });
  function paragraphs() {
    const text = source.value, width = source.clientWidth;
    if (layoutCache && layoutCache.text === text && layoutCache.width === width) return layoutCache.list;
    if (source.tidy) {   // CodeMirror knows where each line sits
      const starts = [0]; for (const m of text.matchAll(/\n[ \t]*\n+/g)) starts.push(m.index + m[0].length);
      return starts.map(at => ({ at, y: source.topOf(at) }));
    }
    const cs = getComputedStyle(source);
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'borderRightWidth', 'tabSize', 'boxSizing']) mirror.style[k] = cs[k];
    mirror.style.width = source.offsetWidth + 'px';
    if (!mirror.isConnected) root.append(mirror);
    const starts = [0]; for (const m of text.matchAll(/\n[ \t]*\n+/g)) starts.push(m.index + m[0].length);
    const frag = document.createDocumentFragment(), marks = [];
    starts.forEach((at, i) => { const mark = el('span'); marks.push(mark); frag.append(mark, document.createTextNode(text.slice(at, starts[i + 1] ?? text.length))); });
    mirror.replaceChildren(frag);
    const top0 = marks[0].offsetTop;
    const list = starts.map((at, i) => ({ at, y: marks[i].offsetTop - top0 }));
    mirror.replaceChildren();
    layoutCache = { text, width, list };
    return list;
  }
  source.addEventListener('scroll', () => {
    // Scrolling the cursor into view (after a click, typing, or a jump) is the cursor's doing: it's followed already.
    if (Date.now() < followQuietUntil || Date.now() - caretMovedAt < 500 || sourceFocused() && source.selectionStart !== source.selectionEnd) return;
    clearTimeout(followTimer);
    followTimer = setTimeout(() => {
      if (source.scrollTop <= 0) { previewQuietUntil = Date.now() + 250; readPane.scrollTop = 0; return; }
      // The paragraph at the top of the text.
      const list = paragraphs();
      let top = list[0];
      for (const p of list) { if (p.y <= source.scrollTop + 4) top = p; else break; }
      follow(top.at + 1, 'top');
    }, 60);
  });
  // And the other way: scrolling the preview brings the same paragraph to the top of the text.
  let previewTimer;
  readPane.addEventListener('scroll', () => {
    if (Date.now() < previewQuietUntil) return;
    const l = root.dataset.layout;
    if (l === 'write' || l === 'preview') return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (readPane.scrollTop <= 0) { followQuietUntil = Date.now() + 400; source.scrollTop = 0; return; }
      const paneTop = readPane.getBoundingClientRect().top;
      const blocks = [...preview.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote, figure, .di-equation')];
      const first = blocks.find(b => b.getBoundingClientRect().bottom > paneTop + 8);
      if (!first) return;
      const list = paragraphs(), text = source.value;
      let at = null;
      const nth = (sel, re) => { const i = [...preview.querySelectorAll(sel)].indexOf(first); const m = [...text.matchAll(re)][i]; return m ? m.index : null; };
      if (first.matches('.di-equation')) at = nth('.di-equation', /(^|\n)[ \t]*\$\$[\s\S]*?\$\$/g);
      else if (first.matches('figure')) at = nth('figure', /(^|\n)[ \t]*\{figure\b/g);
      else {
        const want = words(first.textContent).slice(0, 4);
        if (want.length) {
          const guess = (readPane.scrollTop / Math.max(1, readPane.scrollHeight)) * text.length;
          const hits = list.filter((p, i) => { const w = words(text.slice(p.at, list[i + 1]?.at ?? text.length)); return want.every((x, k) => w[k] === x); });
          if (hits.length) at = hits.sort((x, y) => Math.abs(x.at - guess) - Math.abs(y.at - guess))[0].at;
        }
      }
      if (at == null) return;
      let target = list[0];
      for (const p of list) { if (p.at <= at + 1) target = p; else break; }
      followQuietUntil = Date.now() + 400;
      source.scrollTop = Math.max(0, target.y - 8);
    }, 60);
  });

  // ---------- Uploads kept in this browser ----------
  F.onUpload = (path, file) => {
    if (!o.storageKey) return;
    if (file.size > 1_500_000) { announce('Uploaded. This image is too big to keep after you reload.'); return; }
    const reader = new FileReader();
    reader.onload = () => { if (!store.set('asset:' + path, reader.result)) announce('Uploaded, but it won\'t be kept after you reload.'); };
    reader.readAsDataURL(file);
  };
  function restoreUploads(text) {
    for (const m of text.matchAll(/\{figure "?([^"|}\s]+)/g)) {
      const kept = store.get('asset:' + m[1]);
      if (kept && kept.startsWith('data:image/')) {
        F.assets[m[1]] = kept;
        if (!F.imageSources.some(s => s.path === m[1])) F.imageSources.push({ label: m[1].split('/').pop() + ' (uploaded)', path: m[1] });
      }
    }
  }

  // ---------- Drafts kept in this browser ----------
  // Kept as { text, base, at }: the writer's text, the page text it started from, and when. On opening, the page's
  // own text always loads and a kept draft that differs is offered (recoveryChoice), never applied unasked, so a
  // newer save by someone else is never hidden. Saving forgets the kept draft.
  let base = '';
  const readDraft = () => {
    const raw = store.get('draft');
    if (raw) { try { return JSON.parse(raw); } catch { return null; } }
    const old = store.get('text');   // drafts kept by 0.3.0, as plain text
    return old == null ? null : { text: old };
  };
  const keepDraft = text => store.set('draft', JSON.stringify({ text, base, at: Date.now() }));
  const forgetDraft = () => { if (o.storageKey) try { localStorage.removeItem(o.storageKey + ':draft'); localStorage.removeItem(o.storageKey + ':text'); } catch {} };
  let settingAside = null;   // Set aside, once asked (setAsideKept): told when its version is sent or given up
  function offerDraft(kept, changed) {
    const when = kept.at ? new Date(kept.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'an earlier visit';
    recoverText.textContent = `You have changes kept in this browser from ${when}.` +
      (changed ? ' The page has changed since you made them, so restoring them would replace the newer version.' : '');
    recover.hidden = false;
    recover.classList.toggle('di-recover-changed', changed);
    const done = msg => { recover.hidden = true; announce(msg); source.focus(); };
    recoverButton.onclick = () => { restoreUploads(kept.text); const before = whole(); replaceAs('restore', 0, source.value.length, load(kept.text)); if (VERS.on) aroundBig('restore', before); done(fields ? 'Your kept changes are back. Reload the page to see it as it was.' : 'Your kept changes are back. Undo returns to the page as it was.'); };
    // With versions on, Discard becomes Set aside: the kept copy becomes a version instead of vanishing.
    discardButton.textContent = VERS.on ? 'Set aside' : 'Discard';
    discardButton.onclick = () => {
      if (!VERS.on) { forgetDraft(); done('Kept changes discarded.'); return; }
      if (settingAside) return;   // already asked: the banner says so
      // It answers at once and never waits silently behind an earlier version (setAsideKept, versions.js).
      const label = recoverText.textContent;
      settingAside = setAsideKept({
        add: () => makeVersion({ text: kept.text, kind: 'set-aside', reason: 'recovered' }),
        // Only the kept copy itself: a newer recovery copy (written as the writer goes on) stays.
        forget: () => { if (readDraft()?.text === kept.text) forgetDraft(); },
        busy: msg => { recoverText.textContent = msg; for (const b of [recoverButton, discardButton]) b.disabled = true; announce(msg); },
        done: (msg, r) => {
          for (const b of [recoverButton, discardButton]) b.disabled = false;
          recoverText.textContent = label;
          if (r.ok !== true) saved.textContent = msg;
          done(msg);
        },
        say: msg => { saved.textContent = msg; announce(msg); },
        trouble: versionTrouble,
        kept: `Set aside as a version${FILE.versions === true ? ': File, then Versions…, has it' : ''}.`
      });
    };
    announce(recoverText.textContent);
  }

  // ---------- Citations typed by hand ----------
  const typed = { count: 0, examples: [], reviewed: false, override: false, acceptedLeft: 0 };
  const importMemory = new Map();   // the writer's choices in the import review, kept while the page is open
  doneUndo.addEventListener('click', () => {
    const wasCaption = captionStep;
    undoStep();
    if (wasCaption) { changed(); reviewCount(); announce('Caption undone: it is text again.'); return; }
    doneBar.hidden = true; changed(); checkTyped(); announce('Import undone.');
  });
  doneReview.addEventListener('click', () => openReview());
  source.addEventListener('input', () => { captionStep = false; clearTimeout(reviewTimer); if (captions) reviewTimer = setTimeout(reviewCount, 400); });
  doneClose.addEventListener('click', () => { doneBar.hidden = true; source.focus(); });
  let typedTimer;
  // ---------- Probable captions (src/editor/caption-review.js) ----------
  let captions = null, captionStep = false, reviewTimer = null;   // captions: { seed, left } from the last Word import
  const undoStep = () => { source.focus(); if (source.tidy) source.undo(); else document.execCommand && document.execCommand('undo'); };
  // How many are still in the text; the bar's button says so, and goes once none are left.
  async function reviewCount() {
    const figure = window.DRAFT_FIGURE;
    if (!captions || !figure) { doneReview.hidden = true; return 0; }
    const { proposeCaptions } = await import('./caption-review.js');
    const n = proposeCaptions(source.value, { seed: captions.seed, figure, left: captions.left }).length;
    doneReview.textContent = `Review ${n} caption${n === 1 ? '' : 's'}`;
    doneReview.hidden = !n;
    return n;
  }
  async function openReview() {
    if (!captions || !window.DRAFT_FIGURE) return;
    const { openCaptionReview } = await import('./caption-review.js');
    openCaptionReview({ el, root, figure: window.DRAFT_FIGURE, seed: captions.seed, left: captions.left, imageURL, announce,
      getText: () => source.value,
      replace: (a, b, t, detail) => { replaceAs('block', a, b, t, null, detail); captionStep = true; },
      undo: () => { undoStep(); captionStep = false; },
      focus: () => source.focus(),
      changed: () => { reviewCount(); } });
  }

  async function checkTyped() {
    if (typedPolicy === 'off') return;
    const { findHandTyped } = await import('./importer.js');
    const found = findHandTyped(source.value, o.importer.process);
    if (found.count > typed.count && found.count > typed.acceptedLeft) typed.override = false;   // new ones aren't covered
    Object.assign(typed, found);
    if (typed.acceptedLeft && typed.count <= typed.acceptedLeft) typed.override = true;
    if (typedPolicy === 'require') typed.override = false;   // leaving some as typed in an import doesn't count either
    const n = typed.count;
    typedBar.hidden = !n;
    if (!n) { showSaveBlocked(); return; }
    const one = n === 1, ex = typed.examples;
    const list = ex.length > 2 ? ex.slice(0, -1).join(', ') + ', and ' + ex[ex.length - 1] : ex.join(' and ');
    typedText.textContent = (one ? `1 citation is typed by hand: ${list}. It isn't linked to a work, so readers won't get a real citation or endnote.`
      : `${n} citations are typed by hand, such as ${list}. They aren't linked to works, so readers won't get real citations or endnotes.`) +
      (!typedHolds ? ` Import ${one ? 'it' : 'them'} to fix this.` : typed.override ? ` You chose to save without importing ${one ? 'it' : 'them'}.` : ` Import ${one ? 'it' : 'them'} before saving.`);
    typedAnyway.hidden = typedPolicy !== 'block' || typed.override;   // never offered under 'require'
    showSaveBlocked();
  }
  // While Save would refuse (nothing changed, or citations to import first), it looks unavailable, but stays
  // focusable so pressing it still says why.
  function showSaveBlocked() {
    if (!saveButton) return;
    const blocked = typedHolds && typed.count > 0 && !typed.override;
    let sinceVersion = false;   // (latest is set up further down; before then there is no version to compare with)
    try { sinceVersion = !o.save && VERS.on && latest.text === whole() && !!latest.info && latest.info.kind !== 'auto'; } catch { sinceVersion = false; }
    // Nothing to save: unchanged since it was opened (or the host's last save), or since the last saved version.
    if (((o.save || VERS.on) && whole() === base) || sinceVersion) { saveButton.setAttribute('aria-disabled', 'true'); saveButton.title = 'No changes to save'; }
    else if (blocked) { saveButton.setAttribute('aria-disabled', 'true'); saveButton.title = 'Import the citations typed by hand first'; }
    else {
      saveButton.removeAttribute('aria-disabled'); saveButton.removeAttribute('title');
      if (/^Not saved: .*typed by hand/.test(saved.textContent)) saved.textContent = '';   // no stale refusal beside a working Save
    }
  }
  // Looking for typed citations reads the whole article; in a long one, wait for a real pause, then use idle time.
  const checkTypedSoon = () => {
    clearTimeout(typedTimer);
    const long = source.value.length > 12000;
    typedTimer = setTimeout(() => (long && window.requestIdleCallback ? requestIdleCallback(() => checkTyped(), { timeout: 2000 }) : checkTyped()), long ? 1500 : 600);
  };
  typedReview.addEventListener('click', () => COMMANDS.import());
  // Save without importing: each typed citation cite.inator can hold becomes an unresolved placeholder, a flagged
  // citation that keeps the words typed and is finished later (cite.inator 0.5.1). One undoable step, reported with
  // Undo. Any it can't hold (those with an entry in the typed reference list) stay as plain text.
  typedAnyway.addEventListener('click', async () => {
    const { planUnresolved } = await import('./importer.js');
    let r = null;
    try { r = planUnresolved(source.value, o.importer.process, { siteCache: o.importer.siteCache, ...(o.importer.recordId && { recordId: o.importer.recordId }) }); } catch { r = null; }
    if (r?.plan) {
      source.focus();
      replaceAs('import', r.plan.start, r.plan.end, r.plan.text, [0, 0], { citations: 'unresolved' });
      addImportedWorks(r.records.map(rec => ({ id: rec.id, note: rec.unresolvedText || rec.original || rec.id, title: '' })), r.records);
      o.importer.onRecords?.(r.records, r.cache);
    }
    const kept = r?.kept || 0, left = r ? r.left : typed.count;
    if (left) { typed.override = true; typed.acceptedLeft = left; }
    await checkTyped();
    const msg = [kept && `${kept} kept as unresolved citation${kept === 1 ? '' : 's'}, flagged to finish later`,
      left && `${left} left as plain text, because ${left === 1 ? 'its work is' : 'their works are'} in your reference list (Import citations links ${left === 1 ? 'it' : 'them'})`].filter(Boolean).join('; ') + '.';
    doneMode(false); doneText.textContent = msg[0].toUpperCase() + msg.slice(1); doneBar.hidden = false;
    announce(doneText.textContent);
    (saveButton || source).focus();
  });
  // Pasting is when hand-typed citations usually arrive: say so at once.
  // Cells pasted from a spreadsheet (Excel, Google Sheets, Numbers) become a Markdown table, as its own paragraph.
  // Not inside a code block. A small box by the cursor then asks: Table (the default) or Text, the cells as copied.
  sourceBox.addEventListener('paste', e => {
    const original = e.clipboardData?.getData('text/plain');
    const md = pastedTable(original);
    if (!md) return;
    const start = source.selectionStart, end = source.selectionEnd, v = source.value;
    if (((v.slice(0, start).match(/^(```|~~~)/gm) || []).length % 2) === 1) return;
    e.preventDefault(); e.stopPropagation();
    const before = v.slice(0, start), after = v.slice(end);
    const pre = !before || /\n\n$/.test(before) ? '' : /\n$/.test(before) ? '\n' : '\n\n';
    const post = !after ? '\n' : /^\n\n/.test(after) ? '' : /^\n/.test(after) ? '\n' : '\n\n';
    replaceAs('paste', start, end, pre + md + post, null, { types: [...(e.clipboardData?.types || [])], as: 'table' });
    const n = md.split('\n').length - 2, cols = (md.split('\n')[0].match(/ \| /g) || []).length + 1;
    pastedAs = { at: start, inserted: pre + md + post, original: original.replace(/\r\n?/g, '\n') };
    askPaste(start, `${n} row${n === 1 ? '' : 's'}, ${cols} columns`);
  }, true);
  // A small box by the cursor, right after a spreadsheet paste: keep it as a table (the default: Enter, Escape, or a
  // click anywhere else), or have the text as copied. It takes the focus, as a dialog does, and gives it back.
  const pasteTable = el('button', { type: 'button', class: 'di-primary', text: 'Table' });
  const pasteText = el('button', { type: 'button', class: 'di-quiet', text: 'Text' });
  const pasteWhat = el('span', { class: 'di-paste-what' });
  const pasteAsk = el('div', { class: 'di-paste-ask', role: 'dialog', 'aria-label': 'Paste as', hidden: true },
    [el('span', { text: 'Paste as' }), pasteTable, pasteText, pasteWhat]);
  root.append(pasteAsk);
  function askPaste(at, size) {
    pasteWhat.textContent = size;
    pasteAsk.hidden = false;
    // Just under the cursor in Tidy view; in the plain text box (no position for the cursor), at its top left.
    const box = root.getBoundingClientRect();
    let c = null;
    try { c = source.tidy ? source.view.coordsAtPos(Math.min(at + 1, source.value.length)) : null; } catch { c = null; }
    const pane = sourceBox.getBoundingClientRect();
    const x = c ? c.left : pane.left + 16, y = c ? c.bottom + 6 : pane.top + 16;
    pasteAsk.style.left = Math.max(8, Math.min(x - box.left, box.width - pasteAsk.offsetWidth - 8)) + 'px';
    pasteAsk.style.top = Math.max(8, y - box.top) + 'px';
    pasteTable.focus();
    announce(`Pasted as a table, ${size}. Press Enter to keep the table, or choose Text for the cells as copied.`);
  }
  function closePaste(focus = true) { if (pasteAsk.hidden) return; pasteAsk.hidden = true; if (focus) source.focus(); }
  pasteTable.addEventListener('click', () => { closePaste(); announce(`Kept as a table. ${source.tidyOn ? 'Click it' : 'Edit (' + keyName('E') + ')'} adds a title, number, and caption.`); });
  pasteText.addEventListener('click', () => { closePaste(); keepAsText(); });
  pasteAsk.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePaste(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); (document.activeElement === pasteTable ? pasteText : pasteTable).focus(); }
    else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === pasteTable ? pasteText : pasteTable).focus(); }
  });
  document.addEventListener('mousedown', e => { if (!pasteAsk.hidden && !pasteAsk.contains(e.target)) closePaste(false); });
  // Text: the table just pasted becomes what was copied, as one step (Undo brings the table back). Only while
  // the table is as it was pasted; once it has been changed, the bar says so.
  function keepAsText() {
    const p = pastedAs, v = source.value;
    if (!p) return;
    let at = v.slice(p.at, p.at + p.inserted.length) === p.inserted ? p.at : v.indexOf(p.inserted);
    if (at >= 0 && v.indexOf(p.inserted, at + 1) >= 0 && at !== p.at) at = -1;   // two the same, and moved: unsure which
    if (at < 0) { announce('The table has changed since it was pasted, so it stays a table.'); return; }
    replaceAs('paste', at, at + p.inserted.length, p.original, null, { types: ['text/plain'], as: 'text' });
    pastedAs = null;
    announce('Kept as text: the cells as copied, separated by tabs.');
  }
  source.addEventListener('paste', () => setTimeout(async () => { const before = typed.count; await checkTyped();
    if (typed.count > before) announce(`${typed.count - before} citation${typed.count - before === 1 ? '' : 's'} typed by hand pasted in. Review and import them.`); }, 0));

  // ---------- Versions (versions.js, versions-panel.js; docs/versions-and-save.md) ----------
  // Automatic versions after a pause, every few minutes while typing, on leaving, and around big changes; Save makes a
  // saved one; Restore keeps the current text first and is one Undo step. One add at a time, in order.
  const BIG_CHANGES = { 'open-file': 'open-file', import: 'import', reset: 'replace', merge: 'merge' };
  const hhmm = iso => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  let lastWhole = '', firstChange = true, auto = null, versionsPanel = null, panelTimer = null;
  const where = () => vstore?.where || 'the store';
  const versionTrouble = e => troubleText(e, where());
  // One add at a time, the newest version this window knows (sender.latest), the outbox (in memory: this tab only),
  // and the pause after `forbidden` (versions.js, versionSender).
  const sender = !VERS.on ? null : versionSender({
    store: vstore, getText: () => whole(), sitting: () => auto?.sitting() ?? null,
    onAdded(r, entry) {
      if (entry.fields.kind === 'set-aside') settingAside?.sent();
      if (r.moved) auto?.made(entry.fields.text);
      if (!r.unchanged) events.emit('version', r.version);
      if (r.newer && r.moved) { const m = `A newer version was saved elsewhere at ${hhmm(r.newer.at)}: File, then Versions…, compares them.`; saved.textContent = m; versionsPanel?.say(m); }
      if (r.full) saved.textContent = `Versions are near the room allowed ${inWhere(where())}: older automatic ones are being removed.`;
      if (versionsPanel?.isOpen) versionsPanel.refresh();
    },
    onPause(e) {
      saved.textContent = versionTrouble(e) + ' Automatic versions have stopped for now, so the text isn’t sent again every few minutes. Save still tries; they start again once a Save gets through, or when you come back to the page.';
      announce(saved.textContent);
    },
    onElsewhere(info) {
      const m = `A newer version was saved elsewhere at ${hhmm(info.at)}: File, then Versions…, compares them.`;
      saved.textContent = m; versionsPanel?.say(m);
      newerArrived(info);
    },
    // A version waiting in this tab was given up (refused for good, or still failing after several tries): said once.
    onGiveUp(e, entry) {
      if (entry.fields.kind === 'set-aside') { settingAside?.gaveUp(e); return; }
      const why = e?.code === 'full' ? `there’s no room left ${inWhere(where())}.` : String(e?.message || e).replace(/[.!?]$/, '') + '.';
      saved.textContent = `The version from ${hhmm(entry.at)} couldn’t be kept ${inWhere(where())}, and won’t be tried again: ${why}`;
      if (o.storageKey) saved.textContent += ' The text is still in the page, and in this browser’s recovery copy.';
      announce(saved.textContent); versionsPanel?.say(saved.textContent);
    }
  });
  const latest = sender ? sender.latest : { id: null, text: null, info: null };   // the newest version this window knows
  /** Add a version (fields as the store's add takes them). Resolves to the store's answer. */
  const makeVersion = fields => sender.add(fields);
  /** An automatic version, quietly: the status line says so; trouble is said, never thrown. */
  function autoVersion(reason, text = whole()) {
    return makeVersion({ text, kind: 'auto', reason }).then(r => {
      if (r.skipped) return null;   // stopped after `forbidden`: said once already
      if (!r.unchanged && !saving && r.moved) saved.textContent = `Version kept, ${hhmm(r.version.at)}`;
      return r;
    }, e => {
      if (e?.code !== 'forbidden') saved.textContent = versionTrouble(e);   // forbidden: onPause said it
      return null;
    });
  }
  if (VERS.on) globalThis.addEventListener?.('online', () => { sender.retry(); });
  /** Versions just before (the text given) and just after a big change. */
  function aroundBig(reason, before) {
    if (!VERS.on) return;
    autoVersion(reason, before);
    autoVersion(reason, whole());
  }
  function versionsChanged(before) {
    // Coming back: the first change of a sitting keeps the text as it was, if that isn't the newest version.
    if (firstChange) { firstChange = false; if (before !== latest.text) autoVersion('sitting', before); }
    auto.changed(before);
    if (versionsPanel?.isOpen) { clearTimeout(panelTimer); panelTimer = setTimeout(() => versionsPanel.textChanged(), 600); }
    if (!nameIt.hidden && !saving) nameIt.hidden = true;
  }
  // Leaving: the recovery copy is written at once (localStorage finishes while a tab closes); a version is tried too.
  function leaving() {
    feed.flush();
    if (o.storageKey && whole() !== base) { clearTimeout(timer); keepDraft(whole()); }
    auto?.leave();
  }
  if (VERS.on) {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leaving(); });
    window.addEventListener('pagehide', leaving);
  }
  // Restore: keep the current text as a version first, replace the text as one Undo step, then a restored version.
  // A host's own restore(id) (cms.inator: whole files) replaces all of that.
  async function restoreVersion(info) {
    feed.flush();
    if (typeof vstore.restore === 'function') {
      await vstore.restore(info.id, { text: whole() });
      saved.textContent = `Restored the version of ${whenLabel(info.at)}`; announce(saved.textContent);
      return;
    }
    const chosen = await vstore.read(info.id);
    await sender.settled();   // the newest version as this window knows it
    const steps = planRestore({ current: whole(), latest: latest.text != null ? { id: latest.id, text: latest.text } : null, chosen });
    for (const st of steps) {
      if (st.add) { await makeVersion(st.add); continue; }
      restoreUploads(chosen.text);
      replaceAs('restore', 0, source.value.length, load(st.replace.text));
    }
    saved.textContent = `Restored the version of ${whenLabel(info.at)} · ` + (fields ? 'the version made just before has what you had' : 'Undo puts back what you had');
    announce(saved.textContent);
  }
  // The name dialog: Save a named version…, Rename (in the panel), and Name it (after Save).
  let nameJob = null;
  function askName({ title: heading, action, value = '', job = null }) {
    nTitle.textContent = heading; nSave.textContent = action; nInput.value = value; nError.textContent = '';
    nameJob = job;
    if (!nameDialog.open) nameDialog.showModal();
    nInput.focus(); nInput.select();
  }
  if (nameDialog) {
    nCancel.addEventListener('click', () => nameDialog.close());
    nameDialog.addEventListener('close', () => { if (versionsPanel?.isOpen && nameJob) versionsPanel.element.querySelector('.di-v-detail h3')?.focus(); else source.focus(); nameJob = null; });
    nForm.addEventListener('submit', async e => {
      e.preventDefault();
      const name = nInput.value.trim();
      if (!name && !nameJob) { nError.textContent = 'Give it a name, or choose Cancel.'; nInput.focus(); return; }
      nSave.disabled = true;
      try {
        if (nameJob) {
          const v = await vstore.rename(nameJob.id, name);
          versionsPanel?.refresh();
          saved.textContent = name ? `Named “${v.name}”.` : 'Name removed.'; nameIt.hidden = true;
        } else {
          feed.flush();
          const r = await makeVersion({ text: whole(), kind: 'saved', reason: 'save', name });
          saved.textContent = `Version “${name}” saved${vstore.where === 'this browser' ? ' in this browser' : ''}, ${hhmm(r.version.at)}`;
          if (vstore.where === 'this browser') globalThis.navigator?.storage?.persist?.().catch?.(() => {});   // ask to keep this site's storage
        }
        announce(saved.textContent);
        nameDialog.close();
      } catch (err) { nError.textContent = err?.code ? versionTrouble(err) : 'Not saved: ' + (err?.message || err); }
      finally { nSave.disabled = false; }
    });
    nameIt.addEventListener('click', () => askName({ title: 'Name this version', action: 'Name it', job: { id: nameIt.dataset.id } }));
  }
  async function openVersions() {
    if (!versionsPanel) {
      versionsPanel = createVersionsPanel({
        store: vstore, getText: whole, restore: restoreVersion, announce, undoChanges: undoVersionChanges,
        rename: v => askName({ title: 'Rename this version', action: 'Rename', value: v.name || '', job: { id: v.id } }),
        onClose: () => { root.classList.remove('di-versions-open'); source.focus(); }
      });
      panes.append(versionsPanel.element);
    }
    if (mergeView?.isOpen) { mergeView.say('Finish or leave the merge first.'); return; }
    root.classList.add('di-versions-open');
    if (root.classList.contains('di-plain')) setPlain(false);
    await versionsPanel.open();
  }
  // At opening: what the newest version is, and a kept copy from a tab that closed becomes a version if it isn't one.
  async function startVersions(given, kept) {
    auto = autoVersions({ read: whole, make: (reason, text) => { autoVersion(reason, text); }, timing: VERS.timing });
    auto.baseline(given);
    lastWhole = whole();
    sender.start().catch(e => { saved.textContent = versionTrouble(e); });
    // A version added elsewhere (another tab; a body-only host's own, for its details): the newest this window knows
    // moves to it when it holds this window's text, and the panel shows it.
    vstore.subscribe?.(info => { sender.heard(info); if (versionsPanel?.isOpen) versionsPanel.refresh(); });
    if (kept && kept.text !== given) autoVersion('recovered', kept.text);
  }

  // ---------- Merging (merge.js, merge-view.js; docs/merging.md) ----------
  // Three ways in: a Save refused with `conflict`; a newer version heard through `subscribe` while the writer has
  // changes of their own (offered); and Undo this version's changes in the Versions panel. Each opens the merge view
  // in the preview's place. The writer's text stays as it is until Accept, which replaces it as one Undo step (with a
  // version just before and just after, reason `merge`). A clean merge is shown too, collapsed, for one click.
  let mergeView = null, mergeCtx = null, lastMerge = null, remergeTimer = null, offered = null;
  const isConflict = e => e?.code === 'conflict' || e?.name === 'SaveConflict';
  const keptWhere = () => (VERS.on ? ` A version of it is kept ${inWhere(where())}.` : o.storageKey ? ' The recovery copy in this browser has it.' : '');
  function noMergeWords(code, message) {
    if (code === 'forbidden') return 'This entry can’t be saved here any more: you no longer have access. Your text is kept.' + keptWhere();
    if (code === 'not-found') return 'This entry can’t be saved here any more: it was deleted or moved. Your text is kept.' + keptWhere();
    return `This can’t be merged here${message ? ': ' + String(message).replace(/[.!?]$/, '') : ''}. Your text is kept.` + keptWhere();
  }
  function noMerge(code, message) {
    if (o.storageKey) keepDraft(whole());
    saved.textContent = noMergeWords(code, message); announce(saved.textContent);
  }
  const versionLabel = v => (v ? `the version saved ${v.at ? 'at ' + hhmm(v.at) : 'since'}${v.actor?.name ? ' by ' + v.actor.name : ''}` : 'the newer version');
  const hostExtras = (trigger, extra) => {
    if (Array.isArray(extra)) return extra;
    try { const x = o.merge?.extraItems?.({ trigger, editor: api }); return Array.isArray(x) ? x : []; } catch { return []; }
  };
  const REVERT_WORDS = { mine: 'Now', theirs: 'Before that version', base: 'That version', keepMine: 'Keep it as it is now', takeTheirs: 'Put back what was before',
    keepBoth: 'Keep both', keepBase: 'Keep that version’s words', minePlace: 'Where it is now', theirPlace: 'Where it was before', bothPlaces: 'Both places' };

  /** Open the merge view. ctx: { trigger: 'save' | 'newer' | 'revert' | 'host', base, theirs, title, intro, version, extraItems, done }. */
  function openMergeView(ctx, previous = null) {
    feed.flush();
    if (versionsPanel?.isOpen) versionsPanel.close();
    if (root.classList.contains('di-plain')) setPlain(false);
    offerBar.hidden = true;
    mergeView?.element.remove();
    mergeCtx = ctx;
    const model = createMergeModel({ base: ctx.base, mine: whole(), theirs: ctx.theirs, zones: o.zones, extraItems: ctx.extraItems, previous });
    mergeView = createMergeView({
      model, title: ctx.title, intro: ctx.intro, words: ctx.trigger === 'revert' ? REVERT_WORDS : MERGE_WORDS, zoneLabel: o.zoneLabel,
      acceptLabel: ctx.trigger === 'revert' ? 'Undo its changes' : 'Accept the merge',
      onExtraItem: (id, choice) => o.merge?.onExtraItem?.(id, choice, mergeApi),
      onAccept: text => acceptMerge(text),
      onLeave: () => leaveMerge()
    });
    panes.append(mergeView.element);
    root.classList.add('di-merge-open');
    mergeView.open();
  }
  function closeMergeView() {
    clearTimeout(remergeTimer);
    mergeView?.close();
    root.classList.remove('di-merge-open');
  }
  function leaveMerge() {
    const ctx = mergeCtx;
    closeMergeView(); mergeCtx = null;
    saved.textContent = ctx?.trigger === 'save' ? 'Not saved: the merge was left. Your text is as it was; Save again to merge.' : 'The merge was left: your text is as it was.';
    announce(saved.textContent); source.focus();
    ctx?.done?.({ accepted: false, text: whole() });
  }
  async function acceptMerge(text) {
    const ctx = mergeCtx, model = mergeView.model, before = whole();
    // A host checks the final text too (docs/merging.md, section 3a); the view's gate already did, with confirmations.
    if (text !== before) replaceAs('merge', 0, source.value.length, load(text));
    closeMergeView(); mergeCtx = null;
    source.focus();
    const changedText = text !== before;
    saved.textContent = (ctx.trigger === 'revert' ? 'That version’s changes are undone' : 'Merged') + (changedText ? ' · Undo puts back your text as it was' : ' · your text didn’t change');
    announce(saved.textContent);
    if (ctx.version && VERS.on && ctx.trigger !== 'revert') sender.adopt(ctx.version, ctx.theirs);
    if (ctx.trigger === 'save' || ctx.trigger === 'newer') {
      if (ctx.trigger === 'save') base = ctx.theirs;   // the next Save is against the version just merged
      try { o.merge?.accepted?.({ trigger: ctx.trigger, text, base: ctx.base, theirs: ctx.theirs, version: ctx.version || null }); } catch (e) { console.error('draft.inator: merge.accepted failed', e); }
    }
    ctx.done?.({ accepted: true, text });
    if (ctx.trigger === 'save') { lastMerge = model; await doSave(); }
  }
  // The writer's text, or theirs, changed while the view is open: merged again, decisions carried over where the
  // conflict is unchanged; one whose conflict changed is asked again, with a note.
  function remerge(message) {
    if (!mergeView?.isOpen || !mergeCtx) return;
    const next = createMergeModel({ base: mergeCtx.base, mine: whole(), theirs: mergeCtx.theirs, zones: o.zones, extraItems: mergeView.model.extras(), previous: mergeView.model });
    mergeView.setModel(next, message);
  }
  async function mergeAfterRefusal(error, text) {
    let got = null;
    try {
      if (typeof o.merge?.fetch === 'function') got = await o.merge.fetch({ reason: 'save', error, base, text, editor: api });
      else if (error?.newer?.id && vstore) {
        got = { base: latest.text ?? base, theirs: (await vstore.read(error.newer.id)).text, version: error.newer };
      } else return;   // nothing to merge with: the message stands
    } catch (e) {
      if (e?.code === 'forbidden' || e?.code === 'not-found') noMerge(e.code);
      else { saved.textContent = `Not saved, and the newer version couldn’t be read: ${e?.message || e}. Your text is kept.` + keptWhere(); announce(saved.textContent); }
      return;
    }
    if (!got || typeof got.theirs !== 'string') { noMerge(got?.code, got?.message); return; }
    const version = got.version || error?.newer || null;
    openMergeView({
      trigger: 'save', base: typeof got.base === 'string' ? got.base : base, theirs: got.theirs, version, extraItems: hostExtras('save', got.extraItems),
      title: `Merge: your text and ${got.label || versionLabel(version)}`,
      intro: (lastMerge ? 'Someone saved again while you merged, so your Save was refused once more. Only what changed since comes back. ' : 'Your Save was refused: a newer version was saved since you opened this. ') +
        'Bring in its changes, then Accept the merge: Save runs again.'
    }, lastMerge);
  }
  // A newer version heard through `subscribe` (another tab, person, or the host), not this window's text.
  async function newerArrived(info) {
    if (!info?.id) return;
    let theirs;
    try { theirs = (await vstore.read(info.id)).text; } catch { return; }
    if (mergeView?.isOpen && mergeCtx && (mergeCtx.trigger === 'newer' || (mergeCtx.trigger === 'save' && !o.merge?.fetch))) {
      mergeCtx.theirs = theirs; mergeCtx.version = info;
      remerge(`${info.actor?.name || 'Someone'} saved again: merged again, keeping your decisions where nothing changed.`);
      return;
    }
    if (mergeView?.isOpen) return;
    let got = { base, theirs, version: info };
    if (typeof o.merge?.fetch === 'function') {
      try { got = await o.merge.fetch({ reason: 'newer', version: info, base, text: whole(), editor: api }); } catch { return; }
      if (!got || typeof got.theirs !== 'string') return;
    }
    const mergeBase = typeof got.base === 'string' ? got.base : base;
    if (whole() === mergeBase || whole() === got.theirs) return;   // no changes of the writer's own to merge with
    offered = { info, base: mergeBase, theirs: got.theirs, label: got.label, extraItems: got.extraItems };
    offerText.textContent = `${info.actor?.name || 'Someone'} saved a newer version${info.at ? ' at ' + hhmm(info.at) : ''}, and you have changes of your own.`;
    offerCompare.hidden = FILE.versions !== true;
    offerBar.hidden = false;
    announce(offerText.textContent + ' Bring in their changes, or not now.');
  }
  offerBring.addEventListener('click', () => {
    const x = offered;
    if (!x) return;
    offered = null;
    openMergeView({
      trigger: 'newer', base: x.base, theirs: x.theirs, version: x.info, extraItems: hostExtras('newer', x.extraItems),
      title: `Merge: your text and ${x.label || versionLabel(x.info)}`,
      intro: 'A newer version was saved while you were writing. Bring in its changes, or leave the merge to keep your text as it is.'
    });
  });
  offerLater.addEventListener('click', () => { offerBar.hidden = true; offered = null; source.focus(); });
  offerCompare.addEventListener('click', async () => { const x = offered; if (!x) return; await openVersions(); versionsPanel?.show(x.info.id); });
  // Undo one version's changes (the Versions panel): revert(before, after, current) is merge3(after, current, before).
  function undoVersionChanges({ info, before, after }) {
    openMergeView({
      trigger: 'revert', base: after, theirs: before, version: info, extraItems: hostExtras('revert'),
      title: `Undo the changes of the version of ${whenLabel(info.at)}`,
      intro: 'This takes out what that version changed and keeps everything written since. Where something written since touches the same words, you decide.'
    });
  }
  // For a host: view.updateExtraItem, while the view is open.
  const mergeApi = {
    get isOpen() { return !!mergeView?.isOpen; },
    updateExtraItem(id, patch) { return mergeView?.isOpen ? mergeView.updateExtraItem(id, patch) : false; },
    leave() { if (mergeView?.isOpen) leaveMerge(); }
  };

  // ---------- Start ----------
  let timer;
  let editTimer;
  // `e`: the text pane's 'input' event, or why it changed ('details').
  function changed(e) {
    const input = e && typeof e === 'object' && e.type === 'input';
    feed.changed(typeof e === 'string' ? e : cause || (input ? inputSource(e.inputType) : 'typing'));
    const before = lastWhole; lastWhole = whole();
    if (arriving && input) {   // a paste or drop has landed: where did its words go?
      const a = arriving; arriving = null;
      if (inputSource(e.inputType) === a.kind) {
        const r = insertedRange(a.before, source.value, a.hint);
        arrived(a.kind, r, a.detail);
        if (auto && auto.isBig(source.value.slice(r.start, r.end))) aroundBig('paste', before);
      }
    }
    if (auto) versionsChanged(before);
    if (mergeView?.isOpen) { clearTimeout(remergeTimer); remergeTimer = setTimeout(() => remerge('Your text changed: merged again, keeping your decisions where nothing changed.'), 600); }
    renderSoon(); clearTimeout(editTimer); editTimer = setTimeout(updateEditButton, 120); checkTypedSoon(); showSaveBlocked();
    if (!o.storageKey) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (whole() === base) { forgetDraft(); saved.textContent = ''; return; }
      saved.textContent = keepDraft(whole()) ? 'Draft kept in this browser' : 'Draft not kept: browser storage is off';
    }, 400);
  }
  source.addEventListener('input', changed);
  // Words from elsewhere, by paste or drop: note the text before they land (these run first, even in Tidy view), and
  // the clipboard's types, never its contents beyond what is put in. A drag within the text is a move, not new words.
  let dragFromHere = false;
  source.addEventListener('dragstart', () => { dragFromHere = true; });
  source.addEventListener('dragend', () => { dragFromHere = false; });
  for (const kind of ['paste', 'drop']) source.addEventListener(kind, e => {
    feed.flush();
    if (kind === 'drop' && dragFromHere) { arriving = null; return; }
    const data = kind === 'paste' ? e.clipboardData : e.dataTransfer;
    arriving = { kind, before: source.value, hint: kind === 'paste' ? source.selectionStart : undefined, detail: { types: data ? [...data.types] : [] } };
  });
  for (const ev of ['click', 'keyup', 'select']) source.addEventListener(ev, () => { clearTimeout(editTimer); editTimer = setTimeout(updateEditButton, 120); });

  const ready = (async () => {
    const given = typeof o.text === 'function' ? await o.text() : o.text || '';
    base = given;
    source.value = load(given);
    feed.baseline(whole());   // loading isn't a change
    restoreUploads(given);
    setLayout(store.get('layout') || o.layout || 'split', true);
    setToolbar(store.get('toolbar') !== '0', true);
    if (source.tidy) setTidy(store.get('tidy') !== '0', true);
    setGrammarly(store.get('grammarly') === '1', true);
    let kept = readDraft();
    // A body kept before the panel was turned on would replace the front matter with nothing: never offered.
    if (fields && kept?.text != null && splitFrontMatter(given).frontMatter && !splitFrontMatter(kept.text).frontMatter) kept = null;
    const choice = recoveryChoice(given, kept);
    if (VERS.on) startVersions(given, choice === 'offer' || choice === 'offer-changed' ? kept : null);
    if (choice === 'same') forgetDraft();
    if (choice === 'offer' || choice === 'offer-changed') offerDraft(kept, choice === 'offer-changed');
    render(); updateEditButton(); showSaveBlocked();
    await checkTyped();
  })();

  const api = {
    ready,
    get text() { return whole(); },
    /** Citations still typed by hand: { count, examples }. */
    get handTyped() { return { count: typed.count, examples: typed.examples.slice() }; },
    set text(v) { feed.flush(); const before = whole(); base = v; source.value = load(v); lastWhole = whole(); render(); updateEditButton(); showSaveBlocked(); feed.changed('api'); if (VERS.on && before !== lastWhole) aroundBig('replace', before); },
    focus() { source.focus(); },
    setLayout,
    /**
     * Listen for 'change' ({ text, source }) or 'provenance' ({ kind, range, text, detail }). Returns a function that
     * stops listening. See docs/editor.md, "API for hosts".
     */
    on(type, fn) {
      if (!EVENTS.includes(type)) throw new TypeError(`No '${type}' event: the editor has ${EVENTS.slice(0, -1).map(t => `'${t}'`).join(', ')}, and '${EVENTS[EVENTS.length - 1]}'.`);
      return events.on(type, fn);
    },
    off(type, fn) { events.off(type, fn); },
    /**
     * Put text in at the cursor (replacing the selection), or at `at` (an offset in `text`), as one undoable step.
     * Returns where it is in `text`: { start, end }.
     */
    insert(value, { at } = {}) {
      const off = frontMatter.length, length = source.value.length;
      let a = source.selectionStart, b = source.selectionEnd;
      if (at != null) {
        if (!Number.isInteger(at) || at < off || at > off + length) throw new RangeError(`insert(): \`at\` must be a whole number from ${off} to ${off + length} (the body).`);
        a = b = at - off;
      }
      const r = replaceAs('insert', a, b, String(value ?? ''), null, {});
      return { start: off + r.start, end: off + r.end };
    },
    /** Send typing still waiting for its pause as a 'change' now (before a host's own save). */
    flush() { feed.flush(); },
    /**
     * Make a saved version now (before publishing, say), with a name if given: saveVersion('sent out') or
     * saveVersion({ name }). Resolves to its VersionInfo. Doesn't call the host's save. Throws when versions are off.
     */
    async saveVersion(arg) {
      if (!VERS.on) throw new Error('Versions are off: pass the versions option to mountEditor.');
      await ready;
      feed.flush();
      const name = typeof arg === 'string' ? arg : arg?.name;
      return (await makeVersion({ text: whole(), kind: 'saved', reason: 'save', ...(name ? { name: String(name) } : {}) })).version;
    },
    /**
     * The article's own document settings: the front matter's `document:` key with the Details panel, else what the
     * host passed as `document` (and the writer changed since). Setting it (a body-only host loading another entry)
     * redraws the preview; it isn't a 'document' event.
     */
    get document() { const v = fields ? readDocumentSettings(frontMatter).value : hostDoc; return v === undefined ? {} : structuredClone(v); },
    set document(v) { hostDoc = v && typeof v === 'object' ? structuredClone(v) : undefined; settingsShown(true); },
    /** The settings the page ends up with (built-in, site, collection, and article, resolved): document.js. */
    get documentSettings() { return docSettings(); },
    /** Open File → Document settings… (when the editor's own dialog is on). */
    openDocumentSettings() { if (FILE.settings === true) openDocDialog(); else if (typeof FILE.settings === 'function') hostItem(FILE.settings)(); },
    /**
     * Open the merge view on a newer text of your own (cms.inator: its draft branch moved on): `base` (default: the
     * text as loaded or last saved), `theirs`, and optionally `label`, `extraItems`. Resolves when the writer accepts
     * ({ accepted: true, text }) or leaves ({ accepted: false }). Nothing is saved: call your own save after.
     */
    openMerge({ base: from, theirs, label, extraItems } = {}) {
      if (typeof theirs !== 'string') throw new TypeError('openMerge({ theirs }): theirs must be a string.');
      return new Promise(done => openMergeView({ trigger: 'host', base: typeof from === 'string' ? from : base, theirs, extraItems: hostExtras('host', extraItems), done,
        title: `Merge: your text and ${label || 'the newer version'}`, intro: 'Bring in the newer version’s changes, or leave the merge to keep your text as it is.' }));
    },
    /** The merge view, while open: { isOpen, updateExtraItem(id, { chosen, resolved, summary }), leave() }. */
    get mergeView() { return mergeApi; },
    /** The versions store (the host's, or this browser's, with clear()), or null when versions are off. */
    get versions() { return vstore; },
    /** Open the Versions panel (when versions are on and the host hasn't its own Versions page). */
    openVersions() { if (FILE.versions === true) return openVersions(); if (typeof FILE.versions === 'function') return hostItem(FILE.versions)(); }
  };
  return api;
}
