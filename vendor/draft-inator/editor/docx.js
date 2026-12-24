// A Word file (.docx, as Word, Google Docs, and LibreOffice save it) to Markdown for the editor: paragraphs, headings,
// italics and bold, lists, links' text, footnotes, tables, equations as LaTeX ($…$, $$…$$, from Word's maths;
// src/editor/omml.js), and pictures as figures ({figure …}), with their captions where Word marks them as captions.
// What it can't carry (images inside text, text boxes, comments) is counted and named, never dropped silently; a
// caption it can only guess at is named for a person to check, never attached. Plain JavaScript: the browser's
// DecompressionStream unzips, and DOMParser (or one passed in) reads the XML.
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
const andList = a => (a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ', and ' + a[a.length - 1]);
const plural = (n, one, many) => (n === 1 ? one : many);

// A value in a {figure …} tag, quoted as the Figure block writes it (src/blocks/figure.js): whole {…} markers and $…$
// maths kept as they are, " and \ escaped elsewhere, and a lone brace escaped so the tag stays one tag.
function braceEnd(s, i) {
  for (let j = i, depth = 0; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '\n') return -1;
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return -1;
}
function mathEnd(s, i) {
  if (s[i + 1] === '$' || !s[i + 1] || /\s/.test(s[i + 1])) return -1;
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '\n') return -1;
    if (c === '$' && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || '')) return j + 1;
  }
  return -1;
}
export function quoteValue(v) {
  let out = '';
  for (let i = 0; i < v.length;) {
    const c = v[i], e = c === '{' ? braceEnd(v, i) : c === '$' ? mathEnd(v, i) : -1;
    if (e > 0) { out += v.slice(i, e); i = e; continue; }
    out += /["\\{}]/.test(c) ? '\\' + c : c; i++;
  }
  return '"' + out + '"';
}
const tableQuote = v => '"' + String(v).replace(/["\\]/g, '\\$&') + '"';   // as src/editor/tables.js writes
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' };

// A drawing in a run: one picture ({ kind: 'image', id, alt, anchored }), or something else (a text box, a group of
// shapes, a chart), which the editor can't carry as a figure.
function picture(d) {
  const all = name => d.getElementsByTagNameNS('*', name);
  if (all('txbx').length || all('textbox').length) return { kind: 'other' };
  const blips = all('blip');
  if (blips.length !== 1 || all('wgp').length || all('grpSp').length) return { kind: 'other' };
  const holder = kids(d).find(c => local(c) === 'inline' || local(c) === 'anchor');
  const pr = all('docPr')[0];
  return { kind: 'image', id: attr(blips[0], 'embed'), link: attr(blips[0], 'link'), alt: (pr && attr(pr, 'descr') || '').trim(), anchored: !!holder && local(holder) === 'anchor' };
}
// A paragraph's caption, if it is one: Word's Caption style, or a SEQ field (Insert Caption writes both) makes it sure;
// a plain paragraph starting "Figure 3" or "Table 2" only probable. Its number, and its text after "Figure 3.".
const LEAD = /^(\**)\s*(Figure|Fig\.|Fig|Table)\s+(\d+)(\s*[.:–—-])?(\**)(\s*[.:–—-])?\s*/i;
function captionOf(md, { styled, seq }) {
  const m = LEAD.exec(md);
  let rest = null;
  if (m && (m[1] === m[5] || !m[5])) rest = (m[1] && !m[5] ? m[1] : '') + md.slice(m[0].length);
  const seqKind = seq && (/^tab/i.test(seq.id) ? 'table' : /^fig/i.test(seq.id) ? 'figure' : null);
  const textKind = m ? (/^table/i.test(m[2]) ? 'table' : 'figure') : null;
  if (seqKind || styled) {
    const kind = seqKind || textKind || 'figure';
    return { sure: true, kind, number: seq && Number.isFinite(seq.n) ? seq.n : m ? +m[3] : null, rest: rest ?? md };
  }
  if (m && rest !== null) return { sure: false, kind: textKind, number: +m[3], rest };
  return null;
}

/**
 * Markdown from a .docx.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {{ parseXML?: (xml: string) => Document, mediaPath?: (name: string) => string }} [options]  `mediaPath` says
 *   where each picture will live ('image1.png' → '/uploads/paper-image1.png'); the figure tags name that path.
 * @returns {Promise<{ markdown: string, equations: number, notes: string[], review: string[], carried: object,
 *   media: Array<{ path: string, name: string, type: string, bytes: Uint8Array }>,
 *   probable: Array<{ kind: 'figure'|'table', number: number, near?: number[], why: string }> }>}
 *   `notes` is what wasn't carried over; `review` what a person should check (captions only guessed at, no alt text).
 */
export async function docxToMarkdown(bytes, { parseXML = s => new DOMParser().parseFromString(s, 'application/xml'), mediaPath = name => 'media/' + name } = {}) {
  const zip = await unzip(bytes);
  const xml = await zip.read('word/document.xml');
  if (!xml) throw new Error('This isn\'t a Word document (no word/document.xml).');
  const doc = parseXML(new TextDecoder().decode(xml));
  const body = doc.getElementsByTagNameNS('*', 'body')[0] || (doc.documentElement && kid(doc.documentElement, 'body'));
  if (!body) throw new Error('This Word document has no body.');
  const lost = { tables: 0, images: 0, drawings: 0, formats: new Set(), unknownMaths: new Set() };
  // Where each picture is (the relationships: rId7 → media/image1.png), and which styles are Word's Caption style.
  const rels = {};
  const relsXml = await zip.read('word/_rels/document.xml.rels');
  if (relsXml) for (const r of parseXML(new TextDecoder().decode(relsXml)).getElementsByTagNameNS('*', 'Relationship')) rels[attr(r, 'Id')] = { target: attr(r, 'Target'), external: attr(r, 'TargetMode') === 'External' };
  const captionStyles = new Set(['caption']);
  const stylesXml = await zip.read('word/styles.xml');
  if (stylesXml) for (const st of parseXML(new TextDecoder().decode(stylesXml)).getElementsByTagNameNS('*', 'style')) {
    const name = attr(kid(st, 'name'), 'val');
    if (name && name.toLowerCase() === 'caption') captionStyles.add((attr(st, 'styleId') || '').toLowerCase());
  }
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
  let carried = { footnotes: 0, tables: 0, scripts: 0 }, made = { figures: 0, captions: 0, titles: 0, references: 0 };   // made: named only when there are any
  // Word's fields, as a paragraph is read: a SEQ field (a caption's number) is noted; a REF field (a cross-reference to
  // a bookmark, such as a caption's) keeps its text between markers, \u0001n\u0002 … \u0003, until the end, when it
  // becomes {ref fig:n} if the bookmark turned out to be a labelled caption's, and its own text again if not.
  const refs = [];   // { name, text }
  let fieldInfo = null;   // { seq: { id, n } | null } for the paragraph being read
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
  function inline(p, drawings = null) {
    const pieces = [];
    const stack = [];   // complex fields open in this paragraph: { instr, result, ref, seq }
    const info = fieldInfo = { seq: null };
    const fieldText = t => { for (const f of stack) if (f.result) f.text += t; };
    const opened = f => {
      const ref = /^\s*REF\s+(\S+)/i.exec(f.instr), seq = /^\s*SEQ\s+(\S+)/i.exec(f.instr);
      if (ref) { f.ref = refs.push({ name: ref[1], text: '' }) - 1; pieces.push({ raw: `\u0001${f.ref}\u0002` }); }
      if (seq && !info.seq) f.seq = info.seq = { id: seq[1], n: NaN };
    };
    const closed = f => {
      if (f.ref != null) { refs[f.ref].text = f.text; pieces.push({ raw: '\u0003' }); }
      if (f.seq) f.seq.n = parseInt(f.text.replace(/\D+/g, ''), 10);
    };
    const drawing = x => {
      if (drawings) { drawings.push(x); return; }
      if (picture(x).kind === 'image') lost.images++; else lost.drawings++;
    };
    const walk = n => {
      for (const c of kids(n)) {
        const k = local(c);
        if (k === 'r') {
          const pr = kid(c, 'rPr'), i = on(pr && kid(pr, 'i')), b = on(pr && kid(pr, 'b'));
          const va = attr(pr && kid(pr, 'vertAlign'), 'val'), sc = va === 'superscript' ? '^' : va === 'subscript' ? '~' : '';
          let t = '';
          const parts = kids(c).flatMap(x => (local(x) === 'AlternateContent' ? kids(kid(x, 'Choice') || kid(x, 'Fallback') || x) : [x]));
          for (const x of parts) {
            const kk = local(x);
            if (kk === 'fldChar') {
              if (t) { pieces.push({ t, i, b, sc }); t = ''; }
              const type = attr(x, 'fldCharType');
              if (type === 'begin') stack.push({ instr: '', result: false, text: '' });
              else if (type === 'separate' && stack.length) { const f = stack[stack.length - 1]; f.result = true; opened(f); }
              else if (type === 'end' && stack.length) { const f = stack.pop(); if (!f.result) opened(f); closed(f); }
              continue;
            }
            if (kk === 'instrText') { if (stack.length && !stack[stack.length - 1].result) stack[stack.length - 1].instr += x.textContent; continue; }
            if (kk === 't') { t += x.textContent; fieldText(x.textContent); }
            else if (kk === 'tab') t += '\t';
            else if (kk === 'br' || kk === 'cr') t += '\n';
            else if (kk === 'footnoteReference' || kk === 'endnoteReference') {
              if (t) { pieces.push({ t, i, b, sc }); t = ''; }
              const key = (kk === 'footnoteReference' ? 'footnotes:' : 'endnotes:') + attr(x, 'id');
              if (!noteOrder.includes(key)) noteOrder.push(key);
              pieces.push({ raw: `[^${noteOrder.indexOf(key) + 1}]` });
            }
            else if (kk === 'drawing') drawing(x);
            else if (kk === 'pict' || kk === 'object') lost.images++;
          }
          if (t) pieces.push({ t, i, b, sc });
        } else if (k === 'oMath') pieces.push({ raw: maths(c, false) });
        else if (k === 'fldSimple') {
          const f = { instr: attr(c, 'instr') || '', result: true, text: '' };
          stack.push(f); opened(f); walk(c); stack.pop(); closed(f);
        }
        else if (k === 'hyperlink' || k === 'smartTag' || k === 'ins' || k === 'sdt' || k === 'sdtContent') walk(c);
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

  // The body, as items: text (a paragraph's Markdown, with its caption reading if it may be one), tables, and figures.
  const items = [];
  const bookmarks = p => [...p.getElementsByTagNameNS('*', 'bookmarkStart')].map(b => attr(b, 'name'));
  async function figure(pic) {
    const rel = pic.id && rels[pic.id];
    if (!rel || rel.external) { lost.images++; return null; }
    const target = rel.target.replace(/^\/?(word\/)?/, '');
    const data = await zip.read('word/' + target) || await zip.read(rel.target.replace(/^\//, ''));
    const name = target.split('/').pop(), ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase();
    if (!data) { lost.images++; return null; }
    if (!IMAGE_TYPES[ext]) { lost.images++; lost.formats.add((ext || '?').toUpperCase()); return null; }
    const path = mediaPath(name);
    if (!media.some(m => m.path === path)) media.push({ path, name, type: IMAGE_TYPES[ext], bytes: data });
    made.figures++;
    return { kind: 'figure', path, alt: pic.alt, n: made.figures, caption: null, label: null };
  }
  const media = [];
  for (const n of kids(body)) {
    const k = local(n);
    if (k === 'tbl') { const t = table(n); if (t) { carried.tables++; items.push({ kind: 'table', md: t, n: carried.tables }); } else lost.tables++; continue; }
    if (k !== 'p') continue;
    const para = kid(n, 'oMathPara');
    if (para) { items.push({ kind: 'text', md: maths(para, true) }); continue; }
    const shown = displayed(n);
    if (shown) { items.push({ kind: 'text', md: shown }); continue; }
    const pr = kid(n, 'pPr'), style = (attr(pr && kid(pr, 'pStyle'), 'val') || '').toLowerCase();
    const drawings = [];
    const text = inline(n, drawings).replace(/\s+$/, '');
    const seq = fieldInfo.seq;
    // Pictures: a paragraph of nothing but pictures becomes figures; a picture floating beside text (anchored) becomes
    // a figure just before the text; one set inside a line of text can't be a figure, and is named.
    const bare = text.replace(/\u0001\d+\u0002|\u0003/g, ''), alone = !bare.trim();
    for (const d of drawings) {
      const pic = picture(d);
      if (pic.kind !== 'image') { lost.drawings++; continue; }
      if (!alone && !pic.anchored) { lost.images++; continue; }
      const f = await figure(pic);
      if (f) items.push(f);
    }
    // An equation typed as plain text, with its number: say so, since it can't become maths on its own.
    const typedEq = /\(\s*(?:Eq\.?|Equation)\s*(\d+)\s*\)\s*$/i.exec(text);
    if (typedEq && !/\$/.test(text) && !/[A-Za-z]{3,}/.test(text.slice(0, typedEq.index))) asText.push(typedEq[1]);   // no words: a formula
    if (alone) continue;
    const h = /^(heading|berschrift|titre)\s*([1-6])$/.exec(style) || (style === 'title' ? [0, 0, '1'] : null);
    if (h) { items.push({ kind: 'text', md: '#'.repeat(+h[2]) + ' ' + text.replace(/^\*+|\*+$/g, '') }); continue; }
    if (pr && kid(pr, 'numPr')) { items.push({ kind: 'text', md: '- ' + text }); continue; }
    const cap = captionOf(text.replace(/^\s+/, ''), { styled: captionStyles.has(style), seq });
    items.push({ kind: 'text', md: text, cap: cap && { ...cap, bookmarks: bookmarks(n) } });
  }

  // The notes' own text, in the order the article refers to them; a note's paragraphs indented under it.
  const noteBlocks = [];
  let missingNotes = 0;
  for (let k = 0; k < noteOrder.length; k++) {   // a note can refer to another: the list may grow as it's read
    const n = noteXml[noteOrder[k]];
    if (!n) { missingNotes++; noteBlocks.push(`[^${k + 1}]: (This note's text wasn't in the file.)`); continue; }
    const paras = kids(n).filter(p => local(p) === 'p').map(p => inline(p).replace(/^\s+|\s+$/g, '')).filter(Boolean);
    noteBlocks.push(`[^${k + 1}]: ` + (paras.join('\n\n    ') || ' '));
    carried.footnotes++;
  }

  // Captions. A sure one (Caption style, or a SEQ field) goes with the figure or table just before or just after it.
  // Where it sits between two, the one the other caption doesn't take is its own (figure, caption, figure, caption);
  // if that still leaves two, it's only probable. A "Figure 3" paragraph without Word's marks is never attached.
  const probable = [];
  const near = (i, kind) => [i - 1, i + 1].filter(j => items[j]?.kind === kind && !items[j].captioned);
  const take = (it, j) => { items[j].captioned = it; it.taken = items[j]; };
  for (let pass = 0; pass < 2; pass++) {
    let changed = true;
    while (changed) {
      changed = false;
      items.forEach((it, i) => {
        if (!it.cap?.sure || it.taken) return;
        const c = near(i, it.cap.kind);
        if (c.length === 1) { take(it, c[0]); changed = true; }
      });
    }
    if (pass) break;
    // Still two on each side (figure, caption, figure, caption, figure): the document's own habit decides, when every
    // caption left has a figure on one side (all below their figures, or all above).
    for (const kind of ['figure', 'table']) {
      const left = items.map((it, i) => [it, i]).filter(([it, i]) => it.cap?.sure && !it.taken && it.cap.kind === kind && near(i, kind).length);
      const before = left.filter(([, i]) => near(i, kind).includes(i - 1)), after = left.filter(([, i]) => near(i, kind).includes(i + 1));
      // If captions both above and below would fit, Word's own numbers settle it when only one way gives every caption
      // the number of its figure's place (the first figure's caption says 1), with two captions or more to go on.
      const fits = d => (d === -1 ? before : after).length === left.length, numbered = d => left.every(([it, i]) => it.cap.number === items[i + d].n);
      const sides = [-1, 1].filter(fits), settled = sides.length === 2 ? (left.length > 1 ? sides.filter(numbered) : []) : sides;
      const side = settled.length === 1 ? settled[0] : 0;
      if (side) for (const [it, i] of left) if (!items[i + side].captioned) take(it, i + side);
    }
  }
  // Tables are numbered by the editor (every titled table, in order), so Word's number must agree to be dropped.
  let titled = 0;
  for (const it of items) {
    if (it.kind !== 'table' || !it.captioned) continue;
    const cap = it.captioned.cap;
    if (!cap.rest.trim() || (cap.number != null && cap.number !== titled + 1)) {
      it.captioned.taken = null; it.captioned = null;
      probable.push({ kind: 'table', number: cap.number, tableItem: it, why: cap.rest.trim() ? 'its number differs from where the table sits' : 'it has no title after its number' });
      continue;
    }
    titled++;
  }
  const figures = items.filter(x => x.kind === 'figure');
  items.forEach((it, i) => {
    if (!it.cap || it.taken) return;
    const { kind, number, sure } = it.cap;
    // A plain "Figure 3" line may have a title between it and the picture (or table): two paragraphs away counts.
    const by = sure ? near(i, kind) : [i - 2, i - 1, i + 1, i + 2].filter(j => items[j]?.kind === kind && !items[j].captioned
      && !items.slice(Math.min(i, j) + 1, Math.max(i, j)).some(x => x.kind !== 'text'));
    if (!by.length) return;
    if (kind === 'figure') probable.push({ kind, number, near: by.map(j => items[j].n), paths: by.map(j => items[j].path), why: sure ? 'it sits between two figures' : 'it is plain text, not a Word caption' });
    else probable.push({ kind, number, tableItem: items[by[0]], why: sure ? 'it sits between two tables' : 'it is plain text, not a Word caption' });
  });

  // Labels: only for a caption something in the document refers to (a REF field to its bookmark), and only when the
  // editor's own numbering (labelled figures, in order) gives the number Word did; otherwise the reference stays text.
  const targets = new Set(refs.map(r => r.name)), labelOf = {}, unlabelled = [];
  let labelledFigures = 0;
  for (const it of items) {
    if ((it.kind !== 'figure' && it.kind !== 'table') || !it.captioned) continue;
    const cap = it.captioned.cap;
    const pointed = cap.bookmarks.filter(b => targets.has(b));
    if (!pointed.length || cap.number == null) continue;
    const kind = it.kind === 'figure' ? 'fig' : 'tab';
    if (it.kind === 'figure' && cap.number !== labelledFigures + 1) { unlabelled.push(cap.number); continue; }
    if (it.kind === 'figure') labelledFigures++;
    it.label = `${kind}:${cap.number}`;
    for (const b of pointed) labelOf[b] = it.label;
  }
  let refsAsText = 0;
  const resolve = s => s.replace(/\u0001(\d+)\u0002([\s\S]*?)\u0003/g, (m, i, inner) => {
    const r = refs[+i], label = labelOf[r.name];
    if (label) {
      const said = /^\s*(Figure|Fig\.?|Table)\s*(\d+)\s*$/i.exec(r.text);
      if (said && `${/^t/i.test(said[1]) ? 'tab' : 'fig'}:${said[2]}` === label) { made.references++; return `{ref ${label}}`; }
      refsAsText++;
    }
    return inner;
  }).replace(/\u0001\d+\u0002|\u0003/g, '');
  // The table each probable table caption sits by, as it will read, so the caption review can find it again.
  for (const p of probable) if (p.tableItem) { p.table = resolve(p.tableItem.md); delete p.tableItem; }
  const oneLine = s => resolve(s).replace(/\s*\n\s*/g, ' ').replace(/\t/g, ' ').trim();

  const blocks = [];
  for (const it of items) {
    if (it.kind === 'text') { if (!it.taken) blocks.push(resolve(it.md)); continue; }
    if (it.kind === 'table') {
      const cap = it.captioned?.cap;
      if (cap) made.titles++;
      blocks.push(cap ? `{table ${[it.label && 'label:' + it.label, 'title:' + tableQuote(oneLine(cap.rest))].filter(Boolean).join(' | ')}}\n${resolve(it.md)}\n{/table}` : resolve(it.md));
      continue;
    }
    const cap = it.captioned?.cap;
    if (cap) made.captions++;
    // A labelled figure's number is drawn by the editor ("Figure 1."), so it leaves the caption; an unlabelled one keeps
    // its "Figure 1." as written, so nothing is lost.
    const caption = cap && oneLine(it.label ? cap.rest : it.captioned.md);
    blocks.push(`{figure ${/[\s"|{}\\;:]/.test(it.path) ? quoteValue(it.path) : it.path}${it.alt ? ` | alt:${quoteValue(it.alt.replace(/\s+/g, ' '))}` : ''}${caption ? ` | caption:${quoteValue(caption)}` : ''}${it.label ? ` | label:${it.label}` : ''}}`);
  }
  blocks.push(...noteBlocks.map(resolve));
  // Consecutive list items stay one list.
  const markdown = blocks.reduce((out, b, i) => out + (i ? (b.startsWith('- ') && blocks[i - 1].startsWith('- ') ? '\n' : '\n\n') : '') + b, '') + '\n';
  const notes = [], review = [];
  if (missingNotes) notes.push(`${missingNotes} note${missingNotes === 1 ? "'s" : "s'"} text (not in the file)`);
  if (lost.tables) notes.push(`${lost.tables} table${lost.tables === 1 ? '' : 's'} inside another table`);
  if (lost.images) notes.push(`${lost.images} image${plural(lost.images, '', 's')} set inside text or a table${lost.formats.size ? ` or in a format browsers can't show (${[...lost.formats].join(', ')})` : ''} (add ${plural(lost.images, 'it', 'them')} with Figure)`);
  if (lost.drawings) notes.push(`${lost.drawings} text box${plural(lost.drawings, '', 'es')}, chart${plural(lost.drawings, '', 's')}, or grouped drawing${plural(lost.drawings, '', 's')}`);
  if (labelled.length) notes.push(`equation numbers ${labelled.join(', ')} became labels (eq:${labelled[0]}…); where the text says "Eq. ${labelled[0]}", change it to {ref eq:${labelled[0]}} to keep it in step`);
  if (asText.length) notes.push(`equation${asText.length === 1 ? '' : 's'} ${asText.join(', ')} ${asText.length === 1 ? 'is' : 'are'} typed as text, not as Word maths: retype ${asText.length === 1 ? 'it' : 'them'} with Equation`);
  if (lost.unknownMaths.size) notes.push(`maths the editor doesn't know (${[...lost.unknownMaths].join(', ')}) kept as text: check those equations`);
  // What a person should check: captions only guessed at (left as they were), and figures without alt text.
  for (const kind of ['figure', 'table']) {
    const these = probable.filter(p => p.kind === kind);
    if (!these.length) continue;
    const Name = kind === 'figure' ? 'Figure' : 'Table';
    const nums = these.filter(p => p.number != null).map(p => p.number), others = these.length - nums.length;
    const said = andList([nums.length && `${Name}${plural(nums.length, '', 's')} ${andList(nums)}`, others && `${others} other ${kind} caption${plural(others, '', 's')}`].filter(Boolean));
    review.push(`${said} may be ${plural(these.length, `a ${kind}'s caption`, `${kind}s' captions`)}, left as text (${andList([...new Set(these.map(p => p.why.replace(/^it (is |sits )?/, '')))])}): if so, move ${plural(these.length, 'it', 'each')} into ${plural(these.length, 'the', 'its')} ${kind}'s caption with ${Name}`);
  }
  if (unlabelled.length || refsAsText) review.push(`cross-references to ${unlabelled.length ? andList(unlabelled.map(n => 'Figure ' + n)) : 'captions'} were kept as their text${unlabelled.length ? " (the editor would number those figures differently)" : ''}`);
  const noAlt = figures.filter(f => !f.alt).length;
  if (noAlt) review.push(`${noAlt} figure${plural(noAlt, ' has', 's have')} no alt text: describe ${plural(noAlt, 'it', 'them')} with Figure`);
  for (const [k, v] of Object.entries(made)) if (v) carried[k] = v;
  return { markdown, equations, notes, review, carried, media, probable };
}
