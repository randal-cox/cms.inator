// draft.inator: the File menu, decided by configuration (the `file` option of mountEditor), and the parts of Export
// that don't need a page: which items exist, an export's file name, and the standalone HTML file. Kept apart from
// editor.js so Node can test them (test/file-menu.test.js). Plain browser JavaScript; also runs in Node.
//
// Randal (24 Dec 2026): "Some things in File like Export and Print are not defined in, say, a CMS. So we need a draft
// configuration to take care of deciding what is on the table." See docs/editor.md, "The File menu".

/** The formats Export offers, in menu order. PDF is Print, with "Save as PDF" chosen in the print dialog. */
export const EXPORT_FORMATS = ['markdown', 'html', 'pdf'];

const isFn = v => typeof v === 'function';

/**
 * Which File items exist, from the editor's options. Each item comes back as `false` (absent), `true` (the editor's
 * own), or the host's function (called when chosen). An item turned off is absent, never greyed.
 *
 * - `new`, `open`: only a host function shows them (a host with somewhere to put a new document, or a list of
 *   documents to open). `true` alone shows nothing: the editor has no document list of its own.
 * - `importFile`: on by default (Word, Markdown, or text); `openFiles: false`, the older name, still turns it off.
 * - `importCitations`: on when an importer is given (or `showImport`, greyed until one is); `'disabled'` then means
 *   shown but greyed, as `showImport` always did.
 * - `save`: on when the host passes `save(text)`, or versions are on (Save then makes a saved version); `false` takes
 *   Save out of the menu and leaves ⌘S to the page.
 * - `saveVersion` (Save a named version…), `versions` (Versions…): on when versions are on (the `versions` option);
 *   `false` takes them out. A host function shows them either way and wins (cms.inator opens its own History page).
 * - `settings` (Document settings…): on by default, the editor's own dialog (document-dialog.js); `false` takes it
 *   out; a host function wins.
 * - `export`: the formats, from EXPORT_FORMATS (default: all of them; `false` or `[]` for none). PDF needs Print.
 * - `print`: on by default; `false` leaves printing to the page (and the print stylesheet stays off).
 * - `more`: the host's own items, after Versions…: `[{ label, run(editor) }]`, or `{ label, items: [{ label, run }] }`
 *   for a submenu. Entries without a label and a function are left out.
 *
 * @param {object} o  mountEditor's options.
 * @returns {{ new: false|Function, open: false|Function, importFile: boolean|Function,
 *   importCitations: boolean|'disabled'|Function, save: boolean, saveVersion: boolean|Function,
 *   versions: boolean|Function, settings: boolean|Function, export: string[], print: boolean|Function,
 *   more: Array<{ label, run } | { label, items }> }}
 */
export function resolveFileMenu(o = {}) {
  const f = o.file && typeof o.file === 'object' ? o.file : {};
  const has = k => Object.prototype.hasOwnProperty.call(f, k) && f[k] !== undefined;
  const hostOnly = k => (isFn(f[k]) ? f[k] : false);
  const onOff = (k, dflt) => (has(k) ? (isFn(f[k]) ? f[k] : !!f[k]) : dflt);

  const importFile = onOff('importFile', o.openFiles !== false);
  const citationsDefault = o.importer ? true : o.showImport ? 'disabled' : false;
  let importCitations = citationsDefault;
  if (has('importCitations')) {
    const v = f.importCitations;
    importCitations = isFn(v) ? v : v === false ? false : !o.importer ? (o.showImport || v === true ? 'disabled' : false) : true;
  }
  const versionsOn = o.versions !== undefined && o.versions !== null && o.versions !== false;
  const save = (!!o.save || versionsOn) && (has('save') ? f.save !== false : true);
  const withVersions = k => (isFn(f[k]) ? f[k] : versionsOn && (!has(k) || f[k] !== false));
  const print = onOff('print', true);
  let formats = has('export') ? f.export : EXPORT_FORMATS;
  if (formats === true) formats = EXPORT_FORMATS;
  if (!Array.isArray(formats)) formats = [];
  formats = EXPORT_FORMATS.filter(x => formats.includes(x) && (x !== 'pdf' || print));
  const item = x => x && typeof x.label === 'string' && x.label && isFn(x.run);
  const more = (Array.isArray(f.more) ? f.more : []).map(x => {
    if (item(x)) return { label: x.label, run: x.run };
    const items = x && typeof x.label === 'string' && x.label && Array.isArray(x.items) ? x.items.filter(item).map(y => ({ label: y.label, run: y.run })) : [];
    return items.length ? { label: x.label, items } : null;
  }).filter(Boolean);
  return {
    new: hostOnly('new'), open: hostOnly('open'), importFile, importCitations, save,
    saveVersion: withVersions('saveVersion'), versions: withVersions('versions'), settings: onOff('settings', true),
    export: formats, print, more
  };
}

/**
 * An export's file name: the slug if there is one, else the title, made safe for any file system (letters and
 * numbers, joined by hyphens; accents dropped), else "article".
 */
export function exportName({ slug, title } = {}, ext = 'md') {
  const safe = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
  return (safe(slug) || safe(title) || 'article') + '.' + ext;
}

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The standalone HTML file's own styles: the preview's defaults, figures, tables, endnotes, and breaks in print. */
export const EXPORT_CSS = `
:root { color-scheme: light; }
body { margin: 0; background: #fff; color: #1d1b18; }
main { box-sizing: border-box; max-width: 44rem; margin: 0 auto; padding: 2.5rem 1.25rem 3rem; }
.di-article { font: 1.05rem/1.65 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; }
.di-article::after { content: ""; display: block; clear: both; }
.di-article h1 { font-size: 1.9rem; margin: 0 0 .75rem; line-height: 1.15; }
.di-article h2 { font-size: 1.3rem; margin: 1.6rem 0 .5rem; }
.di-article p, .di-article ul, .di-article ol { margin: 0 0 1rem; }
.di-article blockquote { margin: 1rem 0; padding-left: 1rem; border-left: 3px solid #d9d4ca; color: #5d5850; }
.di-article a { color: #7a2e1f; }
.di-article a.cite { text-decoration: none; border-bottom: 1px dotted #7a2e1f; }
.di-article code { font-size: .88em; background: #f3f1ec; padding: .05rem .25rem; border-radius: 3px; }
.di-article pre { overflow: auto; background: #f3f1ec; padding: .75rem; border-radius: 6px; }
.di-article table { border-collapse: collapse; margin: 1rem 0; }
.di-article th, .di-article td { border: 1px solid #d9d4ca; padding: .3rem .6rem; text-align: left; vertical-align: top; }
.di-article caption { caption-side: top; font: .85rem/1.4 system-ui, sans-serif; color: #5d5850; text-align: left; padding-bottom: .3rem; }
.di-article .endnotes { clear: both; margin-top: 2rem; border-top: 1px solid #d9d4ca; padding-top: .75rem; font-size: .92rem; }
.di-article .citation-endnotes { clear: both; margin-top: 2rem; border-top: 1px solid #d9d4ca; padding-top: .75rem; font-size: .92rem; }
.di-article .endnotes h2, .di-article .citation-endnotes h2 { font: 600 1rem/1.3 system-ui, sans-serif; }
.di-article .citation-note-actions { display: inline; margin-left: .3rem; font-size: .85em; }
.di-article .citation-icon svg { width: .9em; height: .9em; vertical-align: -.1em; }
.di-article .unresolved { color: #5d5850; font-style: italic; }
.di-article .fig { margin: 1rem 0 1.25rem; }
.di-article .fig img { display: block; width: 100%; height: auto; border-radius: 3px; }
.di-article .fig figcaption { font: .85rem/1.4 system-ui, sans-serif; color: #5d5850; margin-top: .35rem; }
.di-article .fig.width-third { width: 33.333%; } .di-article .fig.width-half { width: 50%; }
.di-article .fig.width-two-thirds { width: 66.666%; } .di-article .fig.width-full { width: 100%; }
.di-article .fig.align-centre { margin-inline: auto; }
.di-article .fig.align-left.wrap { float: left; margin: .3rem 1.25rem .75rem 0; }
.di-article .fig.align-right.wrap { float: right; margin: .3rem 0 .75rem 1.25rem; }
.di-article .fig.align-right:not(.wrap) { margin-left: auto; }
.di-article .fig.align-full { width: 100%; clear: both; }
.di-article .di-break { height: 0; margin: 0; padding: 0; border: 0; overflow: hidden; visibility: hidden; }
.di-columns { column-gap: 2rem; }
.di-columns-2 { column-count: 2; } .di-columns-3 { column-count: 3; } .di-columns-4 { column-count: 4; }
.di-columns-5 { column-count: 5; } .di-columns-6 { column-count: 6; }
.di-exported { margin-top: 3rem; font: .78rem/1.4 system-ui, sans-serif; color: #5d5850; border-top: 1px solid #d9d4ca; padding-top: .5rem; }
@media print {
  main { max-width: none; padding: 0; }
  .di-article .di-break-page, .di-article .di-break-start-new-page { break-after: page; }
  .di-article .di-break-start-odd { break-after: right; }
  .di-article .di-break-start-even { break-after: left; }
  .di-article .di-break-column { break-after: column; }
  .di-exported, .di-article .citation-note-actions { display: none; }
}
`.trim();

/**
 * The standalone HTML file: the article as the preview draws it, with its own small stylesheet and nothing else (no
 * scripts, nothing fetched but the images left at their addresses). `article` is the preview's HTML, already made safe
 * by the host's renderer, as the preview shows it; `at` is when it was exported (the file says so, in a <meta> and a
 * line at the end, so a copy sent out can be traced back).
 */
export function standaloneHTML({ title = '', article = '', lang = 'en', at = new Date(), articleClass = '' } = {}) {
  const when = at instanceof Date && !isNaN(at) ? at : new Date();
  const iso = when.toISOString();
  const shown = iso.slice(0, 16).replace('T', ' ') + ' UTC';
  const cls = ['di-article', ...String(articleClass || '').split(/\s+/).filter(c => /^[\w-]+$/.test(c) && c !== 'di-article')].join(' ');
  return `<!DOCTYPE html>
<html lang="${esc(lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="draft.inator">
<meta name="dcterms.modified" content="${esc(iso)}">
<title>${esc(title || 'Article')}</title>
<style>
${EXPORT_CSS}
</style>
</head>
<body>
<main>
<article class="${esc(cls)}">
${article}
</article>
<p class="di-exported">Exported from draft.inator, ${esc(shown)}.</p>
</main>
</body>
</html>
`;
}
