/* draft.inator: the Figure block. In the text editor, a "Figure" block places an image with its alt text, caption,
   credit, licence, and source, and how it sits on the page (alignment, width, wrap). It writes one line:
     {figure /uploads/mask.jpg | alt:"A carved mask" | caption:"Mask, 1910" | credit:"Ann Cox" | licence:"CC BY 4.0" |
      source:"https://example.org/mask" | align:right | width:half | wrap:yes}
   The image's provenance (credit, licence, source) lives in the tag, so it shows in every diff; the host's build
   renders the tag and can collect the provenance from it (draft-inator figures). Any option the form doesn't show is
   kept as it was, where it was. The grammar is citation.inator's marker notation, as in the Cite block. */
(function () {
  if (!window.CMS) return;
  var ALIGN = ['left', 'right', 'centre', 'wide', 'full'];
  var WIDTH = ['third', 'half', 'two-thirds', 'full'];
  var TEXT = ['alt', 'caption', 'credit', 'licence', 'source'];
  var SHOWN = TEXT.concat(['align', 'width', 'wrap', 'label']);
  // A label names the figure for cross-references ({ref fig:depth} reads "Figure 2"); numbers are never written.
  var LABEL = /^[a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*$/;
  // A figure is a block: a line of its own (the m flag tells Sveltia so). Braces may nest two deep inside it: a
  // citation, or maths such as \frac{a}{b}, in a caption. Any other brace is escaped.
  var PATTERN = /^\{figure ((?:[^{}\\\n]|\\.|\{(?:[^{}\\\n]|\\.|\{(?:[^{}\\\n]|\\.)*\})*\})*)\}$/m;

  // A value may hold whole markers and maths, kept exactly as written (Randal, 26 Nov 2026): a caption such as
  //   caption:"Sample size against $p$ {cite guest-2006 | cue:"Guest et al. 2006"}"
  // Inside balanced {…} and inside $…$ maths nothing is an escape, and quotes and pipes don't end anything. Elsewhere
  // a backslash escapes the next character (citation.inator's notation; as in the Cite block). A brace that isn't part
  // of a whole marker is written escaped, \{ or \}, or the tag's own pattern would no longer find the figure.
  function braceEnd(s, i, deep) {   // s[i] is "{": the index after its matching "}", or -1 (unbalanced, across a line,
    for (var j = i, depth = 0; j < s.length; j++) {   // or, with `deep`, nested more than that)
      var c = s[j];
      if (c === '\\') { j++; continue; }
      if (c === '\n') return -1;
      if (c === '{' && ++depth > (deep || Infinity)) return -1;
      else if (c === '}' && --depth === 0) return j + 1;
    }
    return -1;
  }
  function mathEnd(s, i) {    // s[i] is "$": the index after the closing "$" (Pandoc's rule, so "$5 and $10" isn't maths)
    if (s[i + 1] === '$' || !s[i + 1] || /\s/.test(s[i + 1])) return -1;
    for (var j = i + 1; j < s.length; j++) {
      var c = s[j];
      if (c === '\\') { j++; continue; }
      if (c === '\n') return -1;
      if (c === '$' && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || '')) return j + 1;
    }
    return -1;
  }
  // Walk a value: each({ raw: text kept as is } | { esc: an escaped character, as written } | { ch: one character }
  // | { lit: a backslash that is text, written "\\" before a brace in the form }). `escapes`: true for a value as the
  // tag writes it (a backslash escapes anything); 'form' for a value as the form holds it, where a backslash is text
  // except before a brace: there, as usual, "\{" is a literal brace and "\\" a backslash ("\\{cite x}" is a backslash
  // and a marker, "\\\{" a backslash and a literal brace). `deep`: markers nested deeper aren't whole.
  function walk(s, escapes, each, deep) {
    for (var i = 0; i < s.length;) {
      var c = s[i];
      if (c === '\\' && escapes === 'form') {
        for (var k = 0; s[i + k] === '\\';) k++;
        if (/[{}]/.test(s[i + k] || '')) {
          for (var p = 0; p < k >> 1; p++) each({ lit: '\\\\' });
          i += k & ~1;
          if (k & 1) { each({ esc: s.slice(i, i + 2) }); i += 2; }
        } else for (; k > 0; k--, i++) each({ ch: '\\' });
        continue;
      }
      var e = c === '{' ? braceEnd(s, i, deep) : c === '$' ? mathEnd(s, i) : -1;
      if (e > 0) { each({ raw: s.slice(i, e) }); i = e; }
      else if (escapes === true && c === '\\' && i + 1 < s.length) { each({ esc: s.slice(i, i + 2) }); i += 2; }
      else { each({ ch: c }); i++; }
    }
  }
  function split(s, sep) {
    var out = [], cur = '', q = false;
    walk(s, true, function (t) {
      if (t.raw || t.esc) { cur += t.raw || t.esc; return; }
      if (t.ch === '"') q = !q;
      if (t.ch === sep && !q) { out.push(cur); cur = ''; return; }
      cur += t.ch;
    });
    out.push(cur);
    return out.map(function (x) { return x.trim(); });
  }
  // Read a value into the form. Escapes are undone, except an escaped brace that would then make a whole marker with
  // another brace ("the set \{a, b\}"): it stays \{ in the form, so the brace stays literal and is written back so.
  // A backslash just before a brace shows as "\\", so the form's own reading (walk, 'form') says the same thing.
  function unquote(v) {
    v = v.trim();
    if (v.length > 1 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
    var toks = [], keep = {}, out;
    walk(v, true, function (t) { toks.push(t); });
    for (var more = true; more;) {
      var pieces = toks.map(function (t, n) {
        if (t.esc === '\\\\') return { lit: true };
        if (t.esc && /[{}]/.test(t.esc[1])) return keep[n] ? { text: t.esc, brace: true } : { text: t.esc[1], brace: true, loose: n };
        return { text: t.raw || (t.esc ? t.esc[1] : t.ch) };
      });
      var loose = [];
      out = '';
      pieces.forEach(function (x, n) {
        if (x.lit) {
          for (var j = n + 1; pieces[j] && pieces[j].lit;) j++;
          out += pieces[j] && (pieces[j].brace || /^[{}]/.test(pieces[j].text)) ? '\\\\' : '\\';
          return;
        }
        if (x.loose !== undefined) loose.push([out.length, x.loose]);
        out += x.text;
      });
      var inMarker = {}, at = 0;
      walk(out, 'form', function (t) {
        var w = t.raw || t.esc || t.lit || t.ch;
        if (t.raw) for (var k = 0; k < w.length; k++) inMarker[at + k] = true;
        at += w.length;
      });
      more = false;
      loose.forEach(function (l) { if (inMarker[l[0]]) { keep[l[1]] = true; more = true; } });
    }
    return out;
  }
  // Escape the braces in s that don't pair up (\x skipped): for maths that would otherwise unbalance the tag.
  function escapeLoneBraces(s) {
    var open = [], lone = {};
    for (var i = 0; i < s.length; i++) {
      if (s[i] === '\\') i++;
      else if (s[i] === '{') open.push(i);
      else if (s[i] === '}') { if (open.length) open.pop(); else lone[i] = true; }
    }
    open.forEach(function (i) { lone[i] = true; });
    return s.replace(/[\s\S]/g, function (c, i) { return lone[i] ? '\\' + c : c; });
  }
  function needsQuotes(v) { return /[;|"{}\\:]|^\s|\s$|^$/.test(v); }
  // `how` (see build): 'bare' leaves lone braces bare, as before; 'strict' also escapes markers nested more than two
  // deep, and lone braces inside maths.
  function quoteAlways(v, how) {
    var out = '', strict = how === 'strict', special = how === 'bare' ? /["\\]/ : /["\\{}]/;
    walk(String(v), 'form', function (t) {
      out += t.raw ? (strict && t.raw[0] === '$' ? escapeLoneBraces(t.raw) : t.raw) :
        t.lit || t.esc || (special.test(t.ch) ? '\\' + t.ch : t.ch);
    }, strict ? 2 : 0);
    return '"' + out + '"';
  }

  // Read the tag's body into form values. `order` remembers the tag's own option order and how each was written, so
  // writing it back changes nothing a writer didn't change.
  function parse(body) {
    var bits = split(body, '|'), data = { src: unquote(bits[0] || ''), extra: [], order: [] };
    data.srcQuoted = /^\s*"/.test(bits[0] || '');
    bits.slice(1).forEach(function (b) {
      var m = /^([a-z-]+):([\s\S]*)$/.exec(b), key = m && m[1], raw = m && m[2];
      var value = m ? unquote(raw) : '';
      var known = m && SHOWN.indexOf(key) >= 0 && !(key in data) &&
        (key === 'align' ? ALIGN.indexOf(value) >= 0 : key === 'width' ? WIDTH.indexOf(value) >= 0 :
         key === 'wrap' ? value === 'yes' || value === 'no' : key === 'label' ? LABEL.test(value) : true);
      if (known) {
        data[key] = key === 'wrap' ? value === 'yes' : value;
        data.order.push(key + (key === 'wrap' ? '=' + value : '') + (/^\s*"/.test(raw) ? '"' : ''));
      } else if (b) { data.extra.push(b); data.order.push('extra'); }   // one 'extra' per unknown option, in place
    });
    data.extra = data.extra.join(' | ');
    data.order = data.order.join(',');
    return data;
  }

  // Write the tag: lone braces escaped, so the block's own pattern finds the figure again and reads the same values.
  // Where it wouldn't (maths and a marker interleaved, "$a{$ b}", which the pattern reads one way and a value another),
  // the braces are left as written if that is found and reads the same; failing both (maths with a lone brace, or a
  // marker nested three deep, typed in the form), those braces are escaped too.
  function build(d) {
    var tag = write(d, 'escape');
    if (readsAs(tag, d)) return tag;
    var bare = write(d, 'bare');
    return readsAs(bare, d) ? bare : write(d, 'strict');
  }
  function readsAs(tag, d) {
    var m = PATTERN.exec(tag), r = m && parse(m[1]);
    return !!r && ['src'].concat(TEXT).every(function (k) { return (r[k] || '') === ((d || {})[k] || ''); });
  }
  function write(d, how) {
    d = d || {};
    var was = (d.order || '').split(',').filter(Boolean);
    var quoted = function (k) { return was.indexOf(k + '"') >= 0; };
    var wrapWas = (was.filter(function (k) { return k.indexOf('wrap=') === 0; })[0] || '').replace(/"$/, '').slice(5);
    var parts = {};
    TEXT.forEach(function (k) {
      if (!d[k]) return;
      // New free text is always quoted, which is easiest to read; a value written bare stays bare while it can.
      var bare = was.indexOf(k) >= 0 && !needsQuotes(d[k]);
      parts[k] = k + ':' + (bare && !quoted(k) ? d[k] : quoteAlways(d[k], how));
    });
    if (d.align && ALIGN.indexOf(d.align) >= 0) parts.align = 'align:' + d.align;
    if (d.width && WIDTH.indexOf(d.width) >= 0) parts.width = 'width:' + d.width;
    if (d.label && LABEL.test(d.label)) parts.label = 'label:' + (quoted('label') ? quoteAlways(d.label) : d.label);
    if (d.wrap === true) parts.wrap = 'wrap:yes';
    else if (d.wrap === false && wrapWas === 'no') parts.wrap = 'wrap:no';
    // Unknown options go back where each one was. If the writer changed "Other options" so they no longer match one
    // for one, they all go where the first one was.
    // A lone brace typed there is escaped, as in a value; options read from the tag have none, so they don't change.
    var extras = d.extra ? split(d.extra, '|').filter(Boolean).map(escapeLoose) : [];
    var slots = was.filter(function (k) { return k === 'extra'; }).length, next = 0, out = [], seen = {};
    was.forEach(function (k) {
      k = k.replace(/"$/, '').replace(/=.*$/, '');
      if (k === 'extra') {
        if (extras.length === slots) out.push(extras[next++]);
        else if (next === 0 && extras.length) { out.push(extras.join(' | ')); next = -1; }
      } else if (k in parts && !seen[k]) { seen[k] = true; out.push(parts[k]); }
    });
    SHOWN.forEach(function (k) { if (k in parts && !seen[k]) out.push(parts[k]); });
    if (!slots && extras.length) out.push(extras.join(' | '));
    var src = d.src || '';
    src = d.srcQuoted || needsQuotes(src) || /\s/.test(src) ? quoteAlways(src, how) : src;
    return '{figure ' + [src].concat(out).join(' | ') + '}';
  }

  function escapeLoose(s) {   // an option as the tag writes it: braces outside whole markers and maths escaped
    var out = '';
    walk(s, true, function (t) { out += t.raw || t.esc || (/[{}]/.test(t.ch) ? '\\' + t.ch : t.ch); });
    return out;
  }

  function escapeHTML(v) {
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  window.DRAFT_FIGURE = { parse: parse, build: build };   // for the tests

  CMS.registerEditorComponent({
    id: 'figure',
    label: 'Figure',
    icon: 'image',
    fields: [
      { name: 'src', label: 'Image', widget: 'image', media_libraries: { stock_assets: false } },
      { name: 'alt', label: 'Alt text: what the image shows, for people who can\'t see it', widget: 'string', rows: 2 },
      { name: 'caption', label: 'Caption', widget: 'string', required: false, rows: 2 },
      { name: 'credit', label: 'Credit (who made it)', widget: 'string', required: false },
      { name: 'licence', label: 'Licence (such as "CC BY 4.0", or "Used with permission")', widget: 'string', required: false },
      { name: 'source', label: 'Source (where it came from: a web address or a collection)', widget: 'string', required: false },
      { name: 'align', label: 'Alignment', widget: 'select', required: false,
        options: [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }, { label: 'Centre', value: 'centre' },
                  { label: 'Wide (wider than the text)', value: 'wide' }, { label: 'Full width of the page', value: 'full' }] },
      { name: 'width', label: 'Width', widget: 'select', required: false,
        options: [{ label: 'A third', value: 'third' }, { label: 'Half', value: 'half' },
                  { label: 'Two thirds', value: 'two-thirds' }, { label: 'Full', value: 'full' }] },
      { name: 'wrap', label: 'Let the text wrap around it', widget: 'boolean', required: false },
      { name: 'label', label: 'Label, to refer to it as {ref fig:…} (such as fig:depth); it is numbered automatically', widget: 'string', required: false,
        pattern: ['^$|^fig:[a-z0-9][a-z0-9_-]*$', 'Start with fig: and use lowercase letters, digits, and hyphens'] },
      { name: 'extra', label: 'Other settings in this figure (kept as written)', widget: 'string', required: false, hide_empty: true },
      { name: 'order', label: 'Option order', widget: 'hidden', required: false },
      { name: 'srcQuoted', label: 'Image path quoted', widget: 'hidden', required: false }
    ],
    pattern: PATTERN,
    fromBlock: function (match) { return parse(match[1]); },
    toBlock: function (data) { return build(data); },
    toPreview: function (data, getAsset) {
      if (!data || !data.src) return '';
      var asset = typeof getAsset === 'function' ? getAsset(data.src) : null;
      var url = (asset && asset.url) || data.src;
      var credit = [data.credit, data.licence].filter(Boolean).join(', ');
      var text = function (v) { return escapeHTML(String(v || '').replace(/\\([{}])/g, '$1')); };   // \{ is a brace
      return '<figure><img src="' + escapeHTML(url) + '" alt="' + text(data.alt) + '">' +
        (data.caption || credit ? '<figcaption>' + text(data.caption) +
          (credit ? ' <small>' + text(credit) + '</small>' : '') + '</figcaption>' : '') + '</figure>';
    }
  });
})();
