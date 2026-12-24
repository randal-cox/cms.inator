// draft.inator: the Markdown beyond CommonMark and GFM that articles may use (docs/data-contract.md, "The Markdown"),
// as an extension for marked, the renderer the demos use: footnotes ([^1] and "[^1]: …"), superscript (^st^), and
// subscript (H~2~O). Tables and ~~strikethrough~~ are GFM, which marked already has.
//
// The HTML matches Python-Markdown's footnotes extension and pymdown-extensions' caret and tilde, which a Python site
// (KR) uses, so the preview and the site take the same styles:
//   <sup id="fnref:1"><a class="footnote-ref" href="#fn:1">1</a></sup>
//   <div class="footnote"><hr><ol><li id="fn:1"><p>… <a class="footnote-backref" href="#fnref:1">↩</a></p></li></ol></div>
// Plain browser JavaScript. It imports ./code.js (to skip code), so copy both files into the same folder:
// src/editor/markdown-extras.js and src/editor/code.js.
//
//   import { marked } from '…/marked.esm.js';
//   import { markdownExtras } from '…/src/editor/markdown-extras.js';   // and code.js beside it
//   marked.use(markdownExtras(marked));

import { fenceMarks } from './code.js';

const slug = s => String(s).replace(/[^\w-]/g, '-');

/**
 * Lift footnote definitions out of Markdown: a line "[^label]: text", and the lines after it that are indented (by
 * four spaces or a tab, as Python-Markdown wants), blank lines between them kept. Code is left alone.
 * @returns {{ body: string, notes: Map<string, string> }}
 */
export function liftFootnotes(markdown) {
  const lines = markdown.split('\n'), out = [], notes = new Map();
  const fenced = fenceMarks(lines);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenced[i]) { out.push(line); continue; }
    const m = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?(.*)$/.exec(line);
    if (!m) { out.push(line); continue; }
    const text = [m[2]];
    while (i + 1 < lines.length) {
      const next = lines[i + 1];
      if (/^(?: {4}|\t)/.test(next)) { text.push(next.replace(/^(?: {4}|\t)/, '')); i++; continue; }
      if (!next.trim() && i + 2 < lines.length && /^(?: {4}|\t)/.test(lines[i + 2])) { text.push(''); i++; continue; }
      break;
    }
    if (!notes.has(m[1])) notes.set(m[1], text.join('\n'));
  }
  return { body: out.join('\n'), notes };
}

/** The marked extension. `marked` is the instance it's used with (notes are drawn with it). */
export function markdownExtras(marked) {
  let notes = new Map(), order = [], uses = new Map(), depth = 0;
  // Superscript and subscript: no unescaped space inside, as Pandoc has it; "\ " is a space.
  const script = (name, mark, tag) => ({
    name, level: 'inline',
    start: src => { const i = src.indexOf(mark); return i < 0 ? undefined : i; },
    tokenizer(src) {
      const re = mark === '^' ? /^\^((?:\\.|[^\s^\\])+)\^/ : /^~((?:\\.|[^\s~\\])+)~(?!~)/;
      const m = re.exec(src);
      if (!m || (mark === '~' && src[1] === '~')) return undefined;
      const text = m[1].replace(/\\ /g, ' ');
      return { type: name, raw: m[0], text, tokens: this.lexer.inlineTokens(text) };
    },
    renderer(t) { return `<${tag}>${this.parser.parseInline(t.tokens)}</${tag}>`; }
  });
  return {
    extensions: [
      {
        name: 'footnoteRef', level: 'inline',
        start: src => { const i = src.indexOf('[^'); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = /^\[\^([^\]\s]+)\]/.exec(src);
          if (!m || !notes.has(m[1])) return undefined;   // no such note: left as written
          return { type: 'footnoteRef', raw: m[0], label: m[1] };
        },
        renderer(t) {
          if (!order.includes(t.label)) order.push(t.label);
          const n = order.indexOf(t.label) + 1, k = (uses.get(t.label) || 0) + 1;
          uses.set(t.label, k);
          const id = `fnref${k > 1 ? k : ''}:${slug(t.label)}`;
          return `<sup id="${id}"><a class="footnote-ref" href="#fn:${slug(t.label)}">${n}</a></sup>`;
        }
      },
      script('superscript', '^', 'sup'),
      script('subscript', '~', 'sub')
    ],
    hooks: {
      preprocess(markdown) {
        if (depth) return markdown;
        const lifted = liftFootnotes(markdown);
        notes = lifted.notes; order = []; uses = new Map();
        return lifted.body;
      },
      postprocess(html) {
        if (depth || !order.length) return html;
        depth++;
        try {
          const items = [];
          for (let i = 0; i < order.length; i++) {   // a note can refer to another: the list may grow as it's drawn
            const label = order[i], id = slug(label), n = uses.get(label) || 1;
            let body = marked.parse(notes.get(label) || '').trim();
            const back = Array.from({ length: n }, (_, k) =>
              `<a class="footnote-backref" href="#fnref${k ? k + 1 : ''}:${id}" title="Back to the text">&#8617;</a>`).join(' ');
            body = /<\/p>$/.test(body) ? body.replace(/<\/p>$/, `&#160;${back}</p>`) : `${body}<p>${back}</p>`;
            items.push(`<li id="fn:${id}">${body}</li>`);
          }
          return html + `\n<div class="footnote">\n<hr>\n<ol>\n${items.join('\n')}\n</ol>\n</div>\n`;
        } finally { depth--; }
      }
    }
  };
}

