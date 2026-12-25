/* cms.inator: reads the YAML that configuration files are written in (a site's cms.yml, Sveltia's config.yml): nested
   maps and lists, [flow] and {flow: maps}, quoted and plain values, | and > text, comments. Reading only; content is
   edited with yaml.js, which keeps every byte it doesn't change.

   A small, strict part of YAML. Anything else (anchors, tags, a value running on to the next line, a key given twice)
   is an error naming the line, never a guess. Runs in browsers, Workers, and Node. */
import { readScalar, splitComment } from './yaml.js';

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#&*!|>%@`[\]{},-][^#]*?|-[^\s#][^#]*?)[ \t]*:(?=[ \t]|$)(.*)$/;

export function parseYaml(text) {
  const raw = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const fail = (n, message) => { throw new Error(`Line ${n + 1}: ${message}`); };
  const rows = [];
  let open = 0, within = null;   // how many [ or { are open from the lines above, and how far in a | or > text has to be, if we're in one
  raw.forEach((line, n) => {
    if (within !== null && line.trim() && line.match(/^ */)[0].length <= within) within = null;
    const [body, , after] = splitComment(line, within === null ? open : 0);
    if (within === null) { open = after; if (!open && /(^|[ \t])[|>][-+]?$/.test(body)) { const lead = body.match(/^ *(?:- +)*/)[0]; within = /^[|>]/.test(body.slice(lead.length)) ? lead.lastIndexOf('-') : lead.length; } }
    if (!body.trim() || (rows.length === 0 && body === '---')) return;
    const indent = body.match(/^ */)[0].length;
    rows.push({ n, indent, text: body.slice(indent) });
  });
  let i = 0;
  const peek = () => rows[i];

  function set(map, key, value, n) {
    if (key === '__proto__') fail(n, 'that name can\'t be used.');
    if (Object.hasOwn(map, key)) fail(n, `"${key}" is given twice.`);
    map[key] = value;
  }
  const keyText = k => /^["']/.test(k) ? readScalar(k).value : k;
  function scalar(s, n) { const v = readScalar(s); if (!v) fail(n, `can't read ${s.trim().slice(0, 40)}`); return v.value; }

  // [a, {b: c}], from position p in s. Returns [value, position after it].
  function flow(s, p, n) {
    const skip = () => { while (/\s/.test(s[p] ?? '')) p++; };
    const quoted = () => { const q = s[p], from = p++; while (p < s.length && !(s[p] === q && !(q === "'" && s[p + 1] === "'"))) p += (s[p] === '\\' && q === '"') || (q === "'" && s[p] === "'") ? 2 : 1; p++; return s.slice(from, p); };
    const plain = inMap => { const from = p; while (p < s.length && !/[,[\]{}]/.test(s[p]) && !(inMap && s[p] === ':' && /^(?:[\s,}]|$)/.test(s[p + 1] ?? ''))) p++; return s.slice(from, p).trim(); };
    const value = () => {
      skip();
      if (s[p] === '[' || s[p] === '{') { const [v, after] = flow(s, p, n); p = after; return v; }
      const t = s[p] === '"' || s[p] === "'" ? quoted() : plain(false);
      return scalar(t, n);
    };
    const isMap = s[p] === '{', end = isMap ? '}' : ']', out = isMap ? {} : [];
    p++;
    for (;;) {
      skip();
      if (s[p] === end) return [out, p + 1];
      if (p >= s.length) fail(n, `a ${isMap ? '{' : '['} isn't closed.`);
      if (isMap) {
        const k = s[p] === '"' || s[p] === "'" ? quoted() : plain(true);
        skip();
        if (!k || s[p] !== ':') fail(n, 'expected "name: value" inside { }.');
        p++; skip();
        set(out, keyText(k), s[p] === ',' || s[p] === '}' ? null : value(), n);
      } else {
        if (s[p] === ',') fail(n, 'an empty item in a list.');
        out.push(value());
      }
      skip();
      if (s[p] === ',') p++; else if (p < s.length && s[p] !== end) fail(n, `expected , or ${end}`);
    }
  }

  // What follows "key:" or "- " on its own line. `indent` is that line's.
  function inline(s, n, indent) {
    s = s.trim();
    const block = /^([|>])([-+]?)$/.exec(s);
    if (block) {
      const lines = []; let m = n + 1, depth = null;
      for (; m < raw.length; m++) {
        const lead = raw[m].match(/^ */)[0].length;
        if (!raw[m].trim()) { lines.push(''); continue; }
        if (lead <= indent) break;
        depth ??= lead;
        if (lead < depth) fail(m, 'indented less than the text above it.');
        lines.push(raw[m].slice(depth));
      }
      while (i < rows.length && rows[i].n < m) i++;
      let trailing = 0; while (lines.length && lines.at(-1) === '') { lines.pop(); trailing++; }
      const joined = block[1] === '|' ? lines.join('\n') : lines.join('\n').replace(/([^\n])\n(?!\n|[ \t])/g, '$1 ').replace(/\n\n/g, '\n');
      return joined + (!lines.length || block[2] === '-' ? '' : block[2] === '+' ? '\n'.repeat(trailing + 1) : '\n');
    }
    if (/^[[{]/.test(s)) {
      for (;;) {
        let r; try { r = flow(s, 0, n); } catch (e) { if (/isn't closed/.test(e.message) && peek() && (peek().indent > indent || (peek().indent === indent && /^[\]}]/.test(peek().text)))) { s += ' ' + rows[i++].text; continue; } throw e; }
        if (s.slice(r[1]).trim()) fail(n, `unexpected text after ${s[r[1] - 1]}`);
        return r[0];
      }
    }
    if (peek() && peek().indent > indent) fail(peek().n, 'a value can\'t run on to the next line. Use | or > for long text.');
    return scalar(s, n);
  }
  const isItem = row => /^-(\s|$)/.test(row.text);

  function node(indent) { return isItem(peek()) ? list(indent) : map(indent); }
  function list(indent) {
    const out = [];
    while (peek() && peek().indent === indent && isItem(peek())) {
      const row = peek(), rest = row.text.slice(1), inner = rest.trimStart();
      if (!inner) { i++; out.push(peek() && peek().indent > indent ? node(peek().indent) : null); continue; }
      if (KEY.test(inner) && !/^[[{]/.test(inner) || /^-\s/.test(inner)) {   // "- name: x": a map that starts on this line
        rows[i] = { n: row.n, indent: indent + 1 + rest.length - inner.length, text: inner };
        out.push(node(rows[i].indent)); continue;
      }
      i++; out.push(inline(inner, row.n, indent));
    }
    if (peek() && peek().indent > indent) fail(peek().n, 'it doesn\'t line up with the lines above it. Give it the same number of spaces in front.');
    return out;
  }
  function map(indent) {
    const out = {};
    while (peek() && peek().indent === indent && !isItem(peek())) {
      const row = peek(), m = KEY.exec(row.text);
      if (!m) fail(row.n, 'expected "name: value".');
      i++;
      let value;
      if (m[2].trim()) value = inline(m[2], row.n, indent);
      else if (peek() && (peek().indent > indent || (peek().indent === indent && isItem(peek())))) value = node(peek().indent);
      else value = null;
      set(out, keyText(m[1]), value, row.n);
    }
    if (peek() && peek().indent > indent) fail(peek().n, 'it doesn\'t line up with the lines above it. Give it the same number of spaces in front.');
    return out;
  }

  if (!rows.length) return null;
  const tab = raw.findIndex(l => /^ *\t+ *[^\s#]/.test(l));
  if (tab >= 0 && rows.some(r => r.n === tab)) fail(tab, 'indented with a tab. Use spaces.');
  if (rows.length === 1 && !isItem(rows[0]) && !KEY.test(rows[0].text)) { i = 1; return inline(rows[0].text, rows[0].n, -1); }
  const out = /^[[{]/.test(rows[0].text) ? (i = 1, inline(rows[0].text, rows[0].n, -1)) : node(rows[0].indent);
  if (peek()) fail(peek().n, 'indented differently from the lines above.');
  return out;
}
