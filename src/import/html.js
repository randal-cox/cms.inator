/* cms.inator: Markdown from the HTML other systems keep their articles in. It reads any HTML, however broken, and never runs or fetches anything.
   What it can't carry over is named in `notes`, for a person. The words come out as words: nothing in them can become a link, a figure, or a mark for some
   readers only. No file or network access; runs anywhere. */
const LATIN = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const NAMED = new Map([...LATIN.map((n, i) => [n, String.fromCharCode(160 + i)]), ...Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', ndash: '–', mdash: '—', hellip: '…', bull: '•', dagger: '†', Dagger: '‡', prime: '′', Prime: '″', lsaquo: '‹', rsaquo: '›', euro: '€', trade: '™', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', lrm: '', rlm: '' })]);
/** Entities as the letters they stand for. One nobody knows stays as it's written. */
export const decode = s => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,30}));/gi, (all, x, d, n) => { if (n) return NAMED.get(n) ?? all; const c = parseInt(x ?? d, x ? 16 : 10); return c < 32 || c > 0x10ffff || (c >= 0xd800 && c < 0xe000) ? ' ' : String.fromCodePoint(c); });

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' ')), RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template']), DEEP = 60;
const BLOCK = new Set('address article aside blockquote center dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul caption iframe video audio object embed script style noscript template textarea title'.split(' '));
const SHUTS = { li: ['li', ['ul', 'ol']], dt: ['dt dd', ['dl']], dd: ['dt dd', ['dl']], tr: ['tr td th', ['table']], td: ['td th', ['tr', 'table']], th: ['td th', ['tr', 'table']], tbody: ['tbody thead tfoot tr td th', ['table']], thead: ['tbody thead tr', ['table']], tfoot: ['tbody thead tr td th', ['table']] };
/** A tree: { tag, attrs, kids } and { text }. */
export function readHtml(html) {
  const root = { tag: '', attrs: {}, kids: [] }, open = [root], top = () => open.at(-1), say = t => { if (t) top().kids.push({ text: decode(t) }); };
  const NAME = /<(\/?)([a-z][^\s/>]{0,60})/iy, ATTR = /[\s/]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y; let at = 0, noEnd = new Set();
  const close = i => { open.length = i; };
  while (at < html.length) {
    const lt = html.indexOf('<', at); if (lt < 0) { say(html.slice(at)); break; }
    if (html.startsWith('<!--', lt)) { say(html.slice(at, lt)); const e = html.indexOf('-->', lt + 4); at = e < 0 ? html.length : e + 3; continue; }
    NAME.lastIndex = lt; const m = NAME.exec(html);
    if (!m) { if (/^<[!?]/.test(html.slice(lt, lt + 2))) { say(html.slice(at, lt)); const e = html.indexOf('>', lt); at = e < 0 ? html.length : e + 1; } else { say(html.slice(at, lt + 1)); at = lt + 1; } continue; }
    say(html.slice(at, lt)); at = NAME.lastIndex; const tag = m[2].toLowerCase(), attrs = {};
    for (;;) { ATTR.lastIndex = at; const a = ATTR.exec(html); if (!a) break; at = ATTR.lastIndex; const k = a[1].toLowerCase(); if (!Object.hasOwn(attrs, k)) attrs[k] = decode(a[2] ?? a[3] ?? a[4] ?? ''); }
    const gt = html.indexOf('>', at); at = gt < 0 ? html.length : gt + 1;
    if (m[1]) { const i = open.findLastIndex(n => n.tag === tag); if (i > 0) close(i); continue; }
    if (SHUTS[tag]) { const [ends, within] = SHUTS[tag]; for (let i = open.length - 1; i > 0 && !within.includes(open[i].tag); i--) if (ends.split(' ').includes(open[i].tag)) close(i); }
    if (BLOCK.has(tag)) { const i = open.findLastIndex(n => n.tag === 'p' || BLOCK.has(n.tag)); if (i > 0 && open[i].tag === 'p') close(i); }
    const node = { tag, attrs, kids: [] }; top().kids.push(node);
    if (RAW.has(tag)) { if (noEnd.has(tag)) continue; const re = new RegExp(`</${tag}`, 'gi'); re.lastIndex = at; const e = re.exec(html); if (!e) { noEnd.add(tag); at = html.length; continue; } const g = html.indexOf('>', e.index); at = g < 0 ? html.length : g + 1; continue; }
    if (!VOID.has(tag) && open.length < DEEP) open.push(node);
  }
  return root;
}
/** Its words alone, on one line. */
export const wordsIn = html => { const read = n => n.text ?? (RAW.has(n.tag) ? '' : (BLOCK.has(n.tag) || n.tag === 'br' ? ' ' : '') + n.kids.map(read).join('') + (BLOCK.has(n.tag) ? ' ' : '')); return read(readHtml(html)).replace(/\s+/g, ' ').trim(); };

// Marks, while a paragraph is put together. Whether each can be written depends on what ends up beside it.
const KINDS = { strong: ['\uE010', '\uE011', '**'], em: ['\uE012', '\uE013', '*'], del: ['\uE014', '\uE015', '~~'] }, TAGS = { b: 'strong', strong: 'strong', i: 'em', em: 'em', cite: 'em', dfn: 'em', var: 'em', s: 'del', strike: 'del', del: 'del' };
const BREAK = '\uE016', STARRED = '\uE017', CODE = '\uE018', LINK = '\uE019', OURS = /[\uE000-\uE01F]/g, PUNCT = /[\p{P}\p{S}]/u, OPENS = { '\uE010': '\uE011', '\uE012': '\uE013', '\uE014': '\uE015' }, WRITTEN = Object.fromEntries(Object.values(KINDS).flatMap(([a, z, d]) => [[a, d], [z, d]]));
/** Words as Markdown that says just those words. */
const quiet = t => t.replace(/[\\`*[\]<~^$|]/g, '\\$&').replace(/_/g, (c, i, s) => (/[\p{L}\p{N}]/u.test(s[i - 1] ?? '') && /[\p{L}\p{N}]/u.test(s[i + 1] ?? '') ? c : '\\_')).replace(/&(?=#?[a-z0-9]+;)/gi, '\\&').replace(/\]\(/g, ']\\(').replace(/\{(?=[\s/\p{Cf}\p{M}]*[\p{L}\p{N}])/gu, '&#123;').replace(/[{}]/g, '\\$&').replace(/\b(https?|ftp):(?=\/\/)/gi, '$1\\:').replace(/www\./gi, m => `${m.slice(0, -1)}\\.`).replace(/@/g, '\\@');
// An address typed as words becomes a link on the page anyway, so it's written as one, or what keeps its letters plain would end up in it.
const TYPED = /(https?:\/\/[\p{L}\p{N}][\p{L}\p{N}.-]{0,250}(?::\d{1,5})?(?:[/?#][\p{L}\p{N}/?#=&%+.,:@!_~-]{0,2000})?(?<=[\p{L}\p{N}/=_-])|(?<![\w.+-])[a-z0-9][\w.+-]{0,63}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,5}(?<=[a-z0-9])(?![\w@-]))/giu;
const plain = (t, linked) => (linked ? quiet(t.replace(OURS, '')) : t.replace(OURS, '').split(TYPED).map((p, i) => (i % 2 ? `<${p}>` : quiet(p))).join(''));
const starts = l => l.replace(/^(#{1,6}(?=\s|$)|[-+>=](?=.*)|:)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
function finish(s, { flat }) {
  // Two pieces of code side by side need a space between them, whatever marks are there too.
  s = s.replace(/(`[\uE010-\uE015]*)\uE018/g, '$1 ').replaceAll(CODE, '').replace(/!([\uE010-\uE015]*)\uE019/g, '\\!$1').replaceAll(LINK, '');   // or "Look!" and a link make a picture
  // Spaces go outside the marks, and empty marks away.
  for (let was = null; was !== s;) { was = s; s = s.replace(/([\uE010\uE012\uE014])([ \u00a0\uE016]+)/g, '$2$1').replace(/(?<![ \u00a0\uE016])([ \u00a0\uE016]+)([\uE011\uE013\uE015])/g, '$2$1').replace(/\uE010\uE011|\uE012\uE013|\uE014\uE015|\uE011\uE010|\uE013\uE012|\uE015\uE014/g, ''); }
  const c = [...s], pairs = [], open = []; for (let i = 0; i < c.length; i++) if (OPENS[c[i]]) open.push(i); else if (WRITTEN[c[i]]) pairs.push([open.pop(), i, open.length]);
  const mark = x => WRITTEN[x] !== undefined, beside = (i, d) => { let j = i + d; while (mark(c[j]) || c[j] === '') j += d; return c[j] ?? ' '; }, soft = x => /[\s\uE016]/.test(x) || PUNCT.test(x);
  // Where two begin or end at one spot, readers of Markdown disagree about which is which, and leave stray asterisks. Only two that begin and end
  // together are sure. Nor may one hold code with an asterisk or a tilde in it, which some take for the end.
  const at = (i, d) => { let j = i + d; while (c[j] === '') j += d; return j; }, twins = new Set(pairs.map(([a, z]) => `${a} ${z}`));
  const clear = (a, z) => { const l = at(a, -1), r = at(z, 1), i = at(a, 1), e = at(z, -1); return (!mark(c[l]) && !mark(c[r])) || (twins.has(`${l} ${r}`) && !mark(c[i]) && !mark(c[e])); };
  for (const [a, z, deep] of pairs) {
    // One inside another has to stand clear of the words around it, or a reader of Markdown pairs them up wrongly.
    const ok = (!deep || clear(a, z)) && !c.slice(a, z).includes(STARRED) && !(deep && ((PUNCT.test(beside(a, -1)) && PUNCT.test(beside(a, 1))) || (PUNCT.test(beside(z, -1)) && PUNCT.test(beside(z, 1))))) && !(deep && !(soft(beside(a, -1)) && soft(beside(z, 1)))) && (!PUNCT.test(beside(a, 1)) || soft(beside(a, -1))) && (!PUNCT.test(beside(z, -1)) || soft(beside(z, 1))) && !(mark(c[a - 1]) && !OPENS[c[a - 1]]) && !(OPENS[c[z + 1]]) && !(c[a] === KINDS.del[0] && /(?<!\\)~/.test(c.slice(a, z).join('')));
    if (!ok) c[a] = c[z] = '';
  }
  s = c.map(x => WRITTEN[x] ?? x).join('').replace(/ {2,}/g, ' ').replace(/ *\uE016 */g, BREAK).replace(/^[\s\uE016]+|[\s\uE016]+$/g, '');
  return flat ? starts(s.replaceAll(BREAK, ' ')) : s.split(BREAK).map(l => starts(l)).filter((l, i, all) => l || all[i - 1]).join('\\\n');
}

const inBrackets = s => s.replace(/[\s"|{}]+/g, ' ').trim(), quote = s => `"${s.replace(/[{}]/g, c => (c === '{' ? '(' : ')')).replace(/["\\]/g, '\\$&')}"`;
const address = u => u.trim().replace(/[\s<>"'(){}|\\^`$]/g, c => encodeURIComponent(c).replace(/['()]/g, x => '%' + x.charCodeAt(0).toString(16).toUpperCase()));

/**
 * @param {string} html
 * @param {{ paragraphs?: boolean, link?: (href: string) => string, picture?: (src: string, attrs: object) => { src: string, alt?: string } | null }} [o]
 *   `paragraphs`: an empty line starts a paragraph and any other line's end breaks the line, as in WordPress's older editor. `link` and `picture`: where those are now.
 * @returns {{ text: string, notes: string[] }}
 */
export function htmlToMarkdown(html, { paragraphs = false, link = h => h, picture = src => ({ src }) } = {}) {
  const notes = new Set(), later = [];
  const figure = (img, caption = '') => {
    const raw = img.attrs.src || img.attrs['data-src'] || '', at = raw && picture(raw, img.attrs);
    if (!at || !/^(https?:\/\/|\/(?!\/))/i.test(at.src)) { notes.add('a picture whose address can\'t be used'); return ''; }
    const alt = inBrackets(img.attrs.alt || at.alt || '');
    return `{figure ${address(at.src)}${alt ? ` | alt:${quote(alt)}` : ''}${caption ? ` | caption:${quote(caption)}` : ''}}`;
  };
  const words = n => (n.text ?? (RAW.has(n.tag) ? '' : (n.tag === 'br' ? ' ' : '') + n.kids.map(words).join(BLOCK.has(n.tag) ? ' ' : ''))).replace(OURS, ''), said = n => words(n).replace(/\s+/g, ' ').trim();
  // In code, a line's end counts, however it's written.
  const codeIn = n => (n.text ?? (RAW.has(n.tag) ? '' : n.tag === 'br' ? '\n' : n.kids.map(codeIn).join('') + (BLOCK.has(n.tag) ? '\n' : ''))).replace(OURS, '');
  const find = (n, tag, out = []) => { for (const k of n.kids ?? []) if (k.tag === tag) out.push(k); else find(k, tag, out); return out; };
  const outside = n => { const href = n.attrs.src || n.attrs.data || find(n, 'source')[0]?.attrs.src || ''; const to = href.startsWith('//') ? 'https:' + href : href; if (!/^https?:\/\//i.test(to)) { notes.add('something embedded, with no address'); return ''; } notes.add('something embedded, now a link'); return `<${to.replace(/[\s<>\\{}`]/g, encodeURIComponent)}>`; };

  /** What's in a line of text. `on`: the marks it's in already. */
  function inline(kids, on = new Set(), lines = false) {
    let out = '';
    for (const n of kids) {
      if (n.text !== undefined) { const t = n.text.replace(/\r\n?/g, '\n'); out += lines && paragraphs ? t.split('\n').map(l => plain(l.replace(/[ \t\f\v]+/g, ' '), on.has('a'))).join(BREAK) : plain(t.replace(/[ \t\n\f\v]+/g, ' '), on.has('a')); continue; }
      const kind = TAGS[n.tag];
      if (n.tag === 'br') out += BREAK;
      else if (n.tag === 'wbr') continue;
      else if (n.tag === 'img') later.push(figure(n));
      else if (kind) { const inner = inline(n.kids, new Set([...on, kind]), lines); out += on.has(kind) || !inner.trim() ? inner : KINDS[kind][0] + inner + KINDS[kind][1]; }
      else if (['code', 'kbd', 'samp', 'tt'].includes(n.tag)) { const t = said(n); if (t) { const ticks = '`'.repeat(Math.max(0, ...(t.match(/`+/g) ?? []).map(x => x.length)) + 1), pad = /^`|`$/.test(t) ? ' ' : ''; out += CODE + ticks + (/[*~]/.test(t) ? STARRED : '') + pad + t + pad + ticks; } }
      else if (n.tag === 'sup' || n.tag === 'sub') { const t = said(n), d = n.tag === 'sup' ? '^' : '~'; out += /^[\p{L}\p{N}]+$/u.test(t) && !on.has('a') && !find(n, 'a').length && !find(n, 'img').length && !/[\^~]$/.test(out) ? d + t + d : inline(n.kids, on, lines); }
      else if (n.tag === 'a') {
        const inner = inline(n.kids, new Set([...on, 'a']), false), raw = (n.attrs.href ?? '').trim(), to = raw && link(raw);
        if (!to || on.has('a') || !inner.replace(/[\s\uE010-\uE016]/g, '')) { out += inner; continue; }
        if (!/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(to)) { notes.add(/^[a-z][a-z0-9+.-]*:/i.test(to) ? 'a link that isn\'t to the web or an email address' : 'a link with half an address'); out += inner; continue; }
        const [, a, mid, z] = /^( *)([\s\S]*?)( *)$/.exec(inner.replaceAll(BREAK, ' ')); out += `${a}${LINK}[${finish(mid, { flat: true }).replace(/^\\([-+>=:#])/, '$1')}](${address(to)})${z}`;
      }
      else if (['iframe', 'video', 'audio', 'object', 'embed'].includes(n.tag)) later.push(outside(n));
      else if (RAW.has(n.tag)) notes.add(n.tag === 'style' ? 'styling' : n.tag === 'script' ? 'a script' : `a <${n.tag}>`);
      else if (['input', 'select', 'button'].includes(n.tag)) notes.add('a form');
      else if (BLOCK.has(n.tag)) out += ' ' + inline(n.kids, on, false) + ' ';
      else out += inline(n.kids, on, lines);
    }
    return out;
  }
  const line = (kids, flat = false) => finish(inline(kids, new Set(), !flat), { flat }).replaceAll(STARRED, '');

  function list(n, other) {
    const ordered = n.tag === 'ol', items = n.kids.filter(k => k.tag === 'li' || (k.tag && k.kids.length)); let no = Math.min(Math.max(parseInt(n.attrs.start, 10) || (n.attrs.start === '0' ? 0 : 1), 0), 99999999);
    return items.map(li => {
      const head = ordered ? `${no}${other ? ')' : '.'} ` : other ? '* ' : '- ', parts = blocks(li.tag === 'li' ? li.kids : [li], false); if (!parts.length) return null; no++; const pad = ' '.repeat(head.length);
      return head + parts.map((p, i) => (i && /^(?:[-*]|\d+[.)]) /.test(p) ? '\n' : i ? '\n\n' : '') + p).join('').split('\n').map((l, i) => (i && l ? pad + l : l)).join('\n');
    }).filter(x => x !== null).join('\n');
  }
  function table(n) {
    const rows = [], walk = (k, head) => { for (const x of k.kids) if (x.tag === 'tr') { const cells = x.kids.filter(c => c.tag === 'td' || c.tag === 'th'); if (cells.length) rows.push({ cells, head: head || cells.every(c => c.tag === 'th') }); } else if (['thead', 'tbody', 'tfoot'].includes(x.tag)) walk(x, x.tag === 'thead'); }; walk(n, false);
    if (!rows.length) return blocks(n.kids.flatMap(k => k.kids ?? []), false).join('\n\n');
    if (rows.some(r => r.cells.some(c => c.attrs.rowspan > 1 || c.attrs.colspan > 1))) notes.add('a table with merged cells');
    const wide = Math.max(...rows.map(r => r.cells.length)), row = cells => `| ${Array.from({ length: wide }, (_, i) => (cells[i] ? line(cells[i].kids, true).replace(/^\\([-+>=:#])/, '$1').replace(/(?<!\\)\|/g, '\\|') : '')).join(' | ')} |`, head = rows[0].head ? rows.shift() : { cells: [] }, called = n.kids.find(k => k.tag === 'caption');
    return [row(head.cells), `|${' --- |'.repeat(wide)}`, ...rows.map(r => row(r.cells))].join('\n') + (called && said(called) ? `\n\n${line(called.kids)}` : '');
  }
  /** Each of its blocks, as Markdown. `top`: not inside a list or a quotation, where a figure can't be, so those come after. */
  function blocks(kids, top = true) {
    const out = []; let run = [], lists = 0;
    const put = t => { if (t) { out.push(t); } if (top) out.push(...later.splice(0).filter(Boolean)); };
    const flush = () => { const now = run; run = []; if (!now.length) return;
      if (!paragraphs) { const t = line(now); if (t) lists = 0; put(t); return; }
      let part = []; const parts = [part]; for (const k of now) { if (k.text === undefined) { part.push(k); continue; } k.text.replace(/\r\n?/g, '\n').split(/\n[ \t\u00a0]*\n\s*/).forEach((t, i) => { if (i) parts.push(part = []); part.push({ text: t }); }); }
      for (const p of parts) { const t = line(p); if (t) lists = 0; put(t); } };
    const onlyPicture = n => { const pics = find(n, 'img'); return pics.length === 1 && !said(n) ? pics[0] : null; };
    for (const n of kids) {
      if (n.text !== undefined || !(BLOCK.has(n.tag) || n.tag === 'img' || (n.tag === 'a' && onlyPicture(n)))) { run.push(n); continue; }
      flush(); const t = n.tag, before = lists; if (!['ul', 'ol'].includes(t)) lists = 0;
      if (t === 'img' || (t === 'a')) { later.push(figure(t === 'a' ? onlyPicture(n) : n)); put(''); }
      else if (t === 'figure') {
        const pics = find(n, 'img'), cap = find(n, 'figcaption').at(-1), own = find(n, 'table').length || find(n, 'blockquote').length || find(n, 'pre').length || find(n, 'iframe').length;
        if (pics.length && !own) { pics.forEach((p, i) => later.push(figure(p, said(find(n, 'figcaption').find(c => pics.length > 1 && n.kids.some(k => find(k, 'img').includes(p) && find(k, 'figcaption').includes(c))) ?? (i === pics.length - 1 && cap ? cap : { kids: [] }))))); put(''); }
        else { const url = said({ kids: n.kids.filter(k => k !== cap) }); if (!own && /^https?:\/\/\S+$/.test(url)) { notes.add('something embedded, now a link'); put(`<${url.replace(/[<>\\{}`]/g, encodeURIComponent)}>`); if (cap) put(line(cap.kids)); } else for (const b of blocks(n.kids, top)) put(b); }
      }
      else if (/^h[1-6]$/.test(t)) { const h = line(n.kids, true).replace(/^\\([-+>=:])/, '$1').replace(/(?<!\\)(#+)$/, '\\$1'); put(h && `${'#'.repeat(Math.max(2, +t[1]))} ${h}`); }
      else if (t === 'ul' || t === 'ol') { const made = list(n, before % 2 === 1); if (made) { put(made); lists = before + 1; } }
      else if (t === 'dl') for (const k of n.kids) { if (k.tag === 'dt') { const h = line(k.kids, true); put(h && (/[*`[]/.test(h) ? h : `**${h}**`)); } else for (const b of blocks(k.kids ?? [], top)) put(b); }
      else if (t === 'blockquote') { const inner = blocks(n.kids, false).join('\n\n'); put(inner && inner.split('\n').map(l => (l ? '> ' + l : '>')).join('\n')); }
      else if (t === 'pre') { const code = codeIn({ kids: n.kids }).replace(/\r\n?/g, '\n').replace(/^\n|\s+$/g, ''), fence = '`'.repeat(Math.max(2, ...(code.match(/`{3,}/g) ?? []).map(x => x.length)) + 1); put(code.trim() && `${fence}${/\blang(?:uage)?-([a-z0-9+#-]{1,20})/i.exec(`${n.attrs.class ?? ''} ${find(n, 'code')[0]?.attrs.class ?? ''}`)?.[1] ?? ''}\n${code}\n${fence}`); }
      else if (t === 'hr') put('***');
      else if (t === 'table') put(table(n));
      else if (['iframe', 'video', 'audio', 'object', 'embed'].includes(t)) { later.push(outside(n)); put(''); }
      else if (RAW.has(t)) inline([n]);
      else { if (t === 'form') notes.add('a form'); for (const b of blocks(n.kids, top)) put(b); }
    }
    flush();
    return out;
  }
  return { text: blocks(readHtml(html.replace(/\0/g, '')).kids).join('\n\n').trim(), notes: [...notes] };
}
