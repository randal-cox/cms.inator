// A Word file (.docx, as Word, Google Docs, and LibreOffice save it) to Markdown for the editor: paragraphs, headings,
// italics and bold, lists, links' text, and equations as LaTeX ($…$, $$…$$, from Word's maths; src/editor/omml.js).
// What it can't carry (footnotes, tables, images, comments) is counted and named, never dropped silently. Plain
// JavaScript: the browser's DecompressionStream unzips, and DOMParser (or one passed in) reads the XML.
import { ommlToLatex, tidyLatex, text as symbolsToLatex } from './omml.js';

/** The files in a zip, by name, as bytes (stored or deflated entries; enough for Office files). */
export async function unzip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This isn\'t a Word file (no zip directory found).');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('This Word file is damaged (bad zip directory).');
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    files[name] = { method, size, offset };
    p += 46 + nameLen + extraLen + commentLen;
  }
  const read = async name => {
    const f = files[name]; if (!f) return null;
    const start = f.offset + 30 + dv.getUint16(f.offset + 26, true) + dv.getUint16(f.offset + 28, true);
    const raw = b.subarray(start, start + f.size);
    if (f.method === 0) return raw;
    if (f.method !== 8) throw new Error(`This Word file uses a compression the editor can't read (${f.method}).`);
    const out = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    return new Uint8Array(out);
  };
  return { names: Object.keys(files), read };
}

const local = n => (n.localName || n.nodeName || '').replace(/^.*:/, '');
const kids = n => [...(n.childNodes || [])].filter(c => c.nodeType === 1);
const kid = (n, name) => kids(n).find(c => local(c) === name);
const attr = (n, name) => { for (const a of n?.attributes || []) if ((a.localName || a.name).replace(/^.*:/, '') === name) return a.value; return null; };
const on = e => !!e && !['0', 'false', 'off'].includes(attr(e, 'val') ?? 'true');
const escapeMd = s => s.replace(/([\\*_`$[\]^~])/g, '\\$1');
// Superscript and subscript as Pandoc writes them (^st^, H~2~O): no unescaped spaces inside.
const script = (mark, core) => mark + core.replace(/ /g, '\\ ') + mark;

/**
 * Markdown from a .docx.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {{ parseXML?: (xml: string) => Document }} [options]
 * @returns {Promise<{ markdown: string, equations: number, notes: string[] }>}
 */
export async function docxToMarkdown(bytes, { parseXML = s => new DOMParser().parseFromString(s, 'application/xml') } = {}) {
  const zip = await unzip(bytes);
  const xml = await zip.read('word/document.xml');
  if (!xml) throw new Error('This isn\'t a Word document (no word/document.xml).');
  const doc = parseXML(new TextDecoder().decode(xml));
  const body = doc.getElementsByTagNameNS('*', 'body')[0] || (doc.documentElement && kid(doc.documentElement, 'body'));
  if (!body) throw new Error('This Word document has no body.');
  const lost = { tables: 0, images: 0, unknownMaths: new Set() };
  // Footnotes and endnotes become Markdown footnotes ([^1] in the text, "[^1]: …" at the end), numbered in the order
  // the text first refers to them.
  const noteXml = {};
  for (const kind of ['footnotes', 'endnotes']) {
    const x = await zip.read(`word/${kind}.xml`);
    if (!x) continue;
    for (const n of parseXML(new TextDecoder().decode(x)).getElementsByTagNameNS('*', kind.slice(0, -1))) {
      const type = attr(n, 'type');
      if (!type || type === 'normal') noteXml[kind + ':' + attr(n, 'id')] = n;
    }
  }
  const noteOrder = [];   // keys ('footnotes:2'), in the order referred to
  let carried = { footnotes: 0, tables: 0, scripts: 0 };
  let equations = 0;

  const maths = (m, display) => {
    const unknown = [];
    const tex = tidyLatex(ommlToLatex(m, unknown));
    unknown.forEach(u => lost.unknownMaths.add(u));
    equations++;
    return display ? `$$ ${tex} $$` : `$${tex}$`;
  };
  // An equation set on a line of its own the way Google Docs (and many Word users) do it: maths inside an ordinary
  // paragraph, perhaps with part of the formula typed as text ("C ≥ 1-"), tabs to centre it, and its number typed
  // at the end ("(Eq 3)"). Such a paragraph becomes one displayed equation, its number a label ({#eq:3}). A paragraph
  // with words in it (three letters or more outside the maths) is prose, and its maths stays inline.
  function displayed(p) {
    const parts = [];
    for (const c of kids(p)) {
      if (local(c) === 'oMath') parts.push({ math: c });
      else if (local(c) === 'r') parts.push({ text: kids(c).map(x => (local(x) === 't' ? x.textContent : local(x) === 'tab' ? ' ' : '')).join('') });
      else if (local(c) !== 'pPr' && local(c) !== 'bookmarkStart' && local(c) !== 'bookmarkEnd') return null;
    }
    if (!parts.some(x => x.math)) return null;
    let words = parts.filter(x => x.text != null).map(x => x.text).join('');
    const tag = /\(\s*(?:Eq\.?|Equation)\s*(\d+)\s*\)\s*$/i.exec(words);
    if (tag) words = words.slice(0, tag.index);
    if (/[A-Za-z]{3,}/.test(words) || words.trim().length > 24) return null;
    // The number's own text run(s) are dropped; everything else, text and maths, in order.
    let tagLeft = tag ? tag[0].length : 0;
    for (let i = parts.length - 1; i >= 0 && tagLeft > 0; i--) {
      if (parts[i].text == null) break;
      const cut = Math.min(tagLeft, parts[i].text.length);
      parts[i].text = parts[i].text.slice(0, parts[i].text.length - cut); tagLeft -= cut;
    }
    const unknown = [];
    const tex = tidyLatex(parts.map(x => (x.math ? ommlToLatex(x.math, unknown) : symbolsToLatex(x.text))).join(' '));
    unknown.forEach(u => lost.unknownMaths.add(u));
    equations++;
    if (tag) labelled.push(tag[1]);
    return `$$ ${tex} $$` + (tag ? ` {#eq:${tag[1]}}` : '');
  }
  const labelled = [], asText = [];
  // A run's text, with its emphasis. Adjacent runs with the same emphasis are joined first, so "*a**b*" can't happen.
  function inline(p) {
    const pieces = [];
    const walk = n => {
      for (const c of kids(n)) {
        const k = local(c);
        if (k === 'r') {
          const pr = kid(c, 'rPr'), i = on(pr && kid(pr, 'i')), b = on(pr && kid(pr, 'b'));
          const va = attr(pr && kid(pr, 'vertAlign'), 'val'), sc = va === 'superscript' ? '^' : va === 'subscript' ? '~' : '';
          let t = '';
          for (const x of kids(c)) {
            const kk = local(x);
            if (kk === 't') t += x.textContent;
            else if (kk === 'tab') t += '\t';
            else if (kk === 'br' || kk === 'cr') t += '\n';
            else if (kk === 'footnoteReference' || kk === 'endnoteReference') {
              if (t) { pieces.push({ t, i, b, sc }); t = ''; }
              const key = (kk === 'footnoteReference' ? 'footnotes:' : 'endnotes:') + attr(x, 'id');
              if (!noteOrder.includes(key)) noteOrder.push(key);
              pieces.push({ raw: `[^${noteOrder.indexOf(key) + 1}]` });
            }
            else if (kk === 'drawing' || kk === 'pict' || kk === 'object') lost.images++;
          }
          if (t) pieces.push({ t, i, b, sc });
        } else if (k === 'oMath') pieces.push({ raw: maths(c, false) });
        else if (k === 'hyperlink' || k === 'smartTag' || k === 'ins' || k === 'sdt' || k === 'sdtContent' || k === 'fldSimple') walk(c);
      }
    };
    walk(p);
    const merged = [];
    for (const x of pieces) {
      const last = merged[merged.length - 1];
      if (last && !x.raw && !last.raw && last.i === x.i && last.b === x.b && last.sc === x.sc) last.t += x.t; else merged.push({ ...x });
    }
    return merged.map(x => {
      if (x.raw) return x.raw;
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(x.t), core = escapeMd(m[2]);
      if (!core) return x.t;
      const mark = x.b && x.i ? '***' : x.b ? '**' : x.i ? '*' : '';
      if (x.sc) carried.scripts++;
      const inner = x.sc ? script(x.sc, core) : core;
      return m[1] + mark + inner + mark + m[3];
    }).join('');
  }

  // A table, as a Markdown (GFM) table: its first row the header, each cell's paragraphs on one line, a merged cell
  // repeated as empty cells. A table inside a table can't be written that way: it's counted instead.
  function table(t) {
    if (t.getElementsByTagNameNS('*', 'tbl').length) return null;
    const rows = kids(t).filter(r => local(r) === 'tr').map(r => {
      const cells = [];
      for (const c of kids(r).filter(c => local(c) === 'tc')) {
        const pr = kid(c, 'tcPr'), span = Number(attr(pr && kid(pr, 'gridSpan'), 'val')) || 1;
        const vm = pr && kid(pr, 'vMerge'), cont = vm && attr(vm, 'val') !== 'restart';
        const text = cont ? '' : kids(c).filter(p => local(p) === 'p').map(p => inline(p).replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
        cells.push(text.replace(/\|/g, '\\|'));
        for (let k = 1; k < span; k++) cells.push('');
      }
      return cells;
    }).filter(r => r.length);
    if (!rows.length) return null;
    const width = Math.max(...rows.map(r => r.length));
    const line = r => '| ' + [...r, ...Array(width - r.length).fill('')].map(c => c || ' ').join(' | ') + ' |';
    return [line(rows[0]), '|' + Array(width).fill(' --- ').join('|') + '|', ...rows.slice(1).map(line)].join('\n');
  }

  const blocks = [];
  for (const n of kids(body)) {
    const k = local(n);
    if (k === 'tbl') { const t = table(n); if (t) { blocks.push(t); carried.tables++; } else lost.tables++; continue; }
    if (k !== 'p') continue;
    const para = kid(n, 'oMathPara');
    if (para) { blocks.push(maths(para, true)); continue; }
    const shown = displayed(n);
    if (shown) { blocks.push(shown); continue; }
    const pr = kid(n, 'pPr'), style = (attr(pr && kid(pr, 'pStyle'), 'val') || '').toLowerCase();
    const text = inline(n).replace(/\s+$/, '');
    // An equation typed as plain text, with its number: say so, since it can't become maths on its own.
    const typedEq = /\(\s*(?:Eq\.?|Equation)\s*(\d+)\s*\)\s*$/i.exec(text);
    if (typedEq && !/\$/.test(text) && !/[A-Za-z]{3,}/.test(text.slice(0, typedEq.index))) asText.push(typedEq[1]);   // no words: a formula
    if (!text.trim()) continue;
    const h = /^(heading|berschrift|titre)\s*([1-6])$/.exec(style) || (style === 'title' ? [0, 0, '1'] : null);
    if (h) { blocks.push('#'.repeat(+h[2]) + ' ' + text.replace(/^\*+|\*+$/g, '')); continue; }
    if (pr && kid(pr, 'numPr')) { blocks.push('- ' + text); continue; }
    blocks.push(text);
  }
  // The notes' own text, in the order the article refers to them; a note's paragraphs indented under it.
  let missingNotes = 0;
  for (let k = 0; k < noteOrder.length; k++) {   // a note can refer to another: the list may grow as it's read
    const n = noteXml[noteOrder[k]];
    if (!n) { missingNotes++; blocks.push(`[^${k + 1}]: (This note's text wasn't in the file.)`); continue; }
    const paras = kids(n).filter(p => local(p) === 'p').map(p => inline(p).replace(/^\s+|\s+$/g, '')).filter(Boolean);
    blocks.push(`[^${k + 1}]: ` + (paras.join('\n\n    ') || ' '));
    carried.footnotes++;
  }
  // Consecutive list items stay one list.
  const markdown = blocks.reduce((out, b, i) => out + (i ? (b.startsWith('- ') && blocks[i - 1].startsWith('- ') ? '\n' : '\n\n') : '') + b, '') + '\n';
  const notes = [];
  if (missingNotes) notes.push(`${missingNotes} note${missingNotes === 1 ? "'s" : "s'"} text (not in the file)`);
  if (lost.tables) notes.push(`${lost.tables} table${lost.tables === 1 ? '' : 's'} inside another table`);
  if (lost.images) notes.push(`${lost.images} image${lost.images === 1 ? '' : 's'} (add ${lost.images === 1 ? 'it' : 'them'} with Figure)`);
  if (labelled.length) notes.push(`equation numbers ${labelled.join(', ')} became labels (eq:${labelled[0]}…); where the text says "Eq. ${labelled[0]}", change it to {ref eq:${labelled[0]}} to keep it in step`);
  if (asText.length) notes.push(`equation${asText.length === 1 ? '' : 's'} ${asText.join(', ')} ${asText.length === 1 ? 'is' : 'are'} typed as text, not as Word maths: retype ${asText.length === 1 ? 'it' : 'them'} with Equation`);
  if (lost.unknownMaths.size) notes.push(`maths the editor doesn't know (${[...lost.unknownMaths].join(', ')}) kept as text: check those equations`);
  return { markdown, equations, notes, carried };
}
