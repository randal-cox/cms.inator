/* cms.inator: a copy of an entry to send to someone, as one file. It says which version it is and who it's for, holds its own pictures,
   runs no scripts, and has only what those readers may read. Any browser opens it, and can print it to PDF. */
import { html, trusted } from '../html.js';
import { shell } from './admin.js';
import { longDate } from '../content/words.js';
import { PRINT_BREAKS } from '../content/breaks.js';

const LOOK = `:root { color-scheme: light dark; } body { max-width: 40rem; margin: 3rem auto; padding: 0 1.25rem; font: 1.125rem/1.65 Georgia, serif; } h1 { font-size: 2.2rem; line-height: 1.15; margin: .5rem 0; } h2 { margin: 2em 0 .5em; line-height: 1.25; }
.from, .sub, figcaption, .footnote, .sources, .only > .badge { color: light-dark(#555, #aaa); } .from { font: .85rem/1.5 system-ui, sans-serif; border-top: 1px solid; padding-top: .8rem; } header .from { border: 0; border-bottom: 1px solid; padding: 0 0 .8rem; } footer { margin-top: 4rem; }
img { max-width: 100%; height: auto; } figure { margin: 2em 0; } figcaption { font-size: .9rem; } figcaption small { display: block; } blockquote { margin: 1.5em 0; padding-left: 1.2rem; border-left: 3px solid #999; } pre { white-space: pre-wrap; }
table { border-collapse: collapse; } [align=right] { text-align: right; } [align=center] { text-align: center; } figure.table figcaption { color: inherit; } .under { margin: .5em 0 0; font-size: .9rem; } th, td { text-align: left; vertical-align: top; padding: .4rem 1rem .4rem 0; border-top: 1px solid #999; } sup, sub { line-height: 0; } .only { border-left: 3px solid #b5622b; padding-left: 1.2rem; } .break { display: none; }
@media print { :root { color-scheme: light; } body { margin: 0 auto; font-size: 11pt; } figure, table { break-inside: avoid; } h2 { break-after: avoid; } ${PRINT_BREAKS} }`;
/** A copy stays inert wherever it's opened. */
export const COPY_CSP = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'";

/** The file. `by`: the authors, as the site names them. `body` is already HTML. `from`: { site, address, id, at, state, readers, only, now }. */
export const copyFile = ({ title, subtitle, by, body, from }) => String(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${COPY_CSP}"><meta name="robots" content="noindex"><title>${title}</title><style>${trusted(LOOK)}</style></head>
<body><header>${from.only && html`<p class="from"><strong>${from.only}</strong></p>`}<h1>${title}</h1>${subtitle && html`<p class="sub">${subtitle}</p>`}${by && html`<p class="sub">${by}</p>`}</header>
<main>${body}</main>
<footer class="from"><p>A copy from ${from.site}, made on ${longDate(from.now)}. ${from.state} ${from.readers}</p><p>Version ${from.id}, saved on ${longDate(from.at)}.${from.address && html` <a href="${from.address}">${from.address}</a>`}</p></footer></body></html>
`);

/** Where someone chooses which version, and for whom. `versions`: [{ id, at, by, where }]. `readers`: [{ id, label }] for the chosen one. */
export const exportPage = ({ me, collections, groups, of, slug, title, versions, chosen, readers, error }) => shell({ me, collections, groups, active: `/cms/content/${of.name}`, title: 'Download a copy', error, body: html`
<p><a href="/cms/edit/${of.name}/${slug}">Back to ${title}</a></p>
<p>One file, with its pictures, to email or print. It says which version it is and who it's for. Once you've sent it, the site can't control who reads it. If it isn't something everyone can read on the site, the activity log notes that you took it.</p>
<form method="get" class="address"><label for="v">Version</label><p><select id="v" name="v">${versions.map((v, i) => html`<option value="${v.id}"${v.id === chosen && html` selected`}>${longDate(v.at)}, ${v.by}, ${v.where === 'draft' ? 'draft' : 'on the site'}${i === 0 && ' (current)'}</option>`)}</select> <button>Show who it's for</button></p></form>
${readers.length > 0 && html`<form method="get" class="address"><input type="hidden" name="v" value="${chosen}"><input type="hidden" name="file" value="1">
<fieldset><legend>As read by</legend>${readers.map((r, i) => html`<label class="choice"><input type="radio" name="as" value="${r.id}"${i === 0 && html` checked`}> ${r.label}</label>`)}</fieldset><button class="main">Download</button></form>`}` });
