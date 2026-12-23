/* draft.inator: forms for blocks outside Sveltia. A block describes its form as Sveltia fields (list, select, select
   with multiple, string, boolean, image, hidden); this draws that form in a plain page, so the same block code runs
   in draft.inator's own editor (src/editor/editor.js) and in the demos. Load it before the blocks: where Sveltia isn't
   on the page, it collects the blocks they register. Plain browser JavaScript, no dependencies. */
(function () {
  var components = {};
  if (!window.CMS) window.CMS = { registerEditorComponent: function (c) { components[c.id] = c; } };

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (attrs[k] !== false && attrs[k] != null) n.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    (kids || []).forEach(function (kid) { if (kid) n.appendChild(kid); });
    return n;
  }
  var uid = 0;

  // One field of one list item. Calls change() whenever its value changes.
  // `item` is the list item the field belongs to, for options that depend on it (spec.options as a function).
  function field(spec, value, change, item) {
    var id = 'f' + (++uid);
    if (spec.widget === 'hidden') return null;
    if (spec.hide_empty && (Array.isArray(value) ? !value.length : !value)) return null;
    var label = el('label', { for: id, text: spec.label + (spec.required === false ? '' : ' (required)') });
    if (spec.widget === 'boolean') {
      var box = el('input', { type: 'checkbox', id: id, checked: !!value });
      box.addEventListener('change', function () { change(box.checked); });
      return el('div', { class: 'check' }, [box, el('label', { for: id, text: spec.label })]);
    }
    if (spec.widget === 'image') {
      // Choose one of the page's images, or upload one; an upload stays in this browser (an object URL), like an
      // unpublished upload in Sveltia, and is written with the site's public path.
      var assets = window.DraftForms.assets, sources = window.DraftForms.imageSources || [];
      var wrap = el('div', { class: 'image-field' }, [el('label', { for: id, text: spec.label + (spec.required === false ? '' : ' (required)') })]);
      var pick = el('select', { id: id });
      pick.appendChild(el('option', { value: '', text: 'Choose an image…' }));
      sources.forEach(function (s) { pick.appendChild(el('option', { value: s.path, text: s.label, selected: s.path === value })); });
      if (value && !sources.some(function (s) { return s.path === value; })) pick.appendChild(el('option', { value: value, text: value, selected: true }));
      var thumb = el('img', { alt: '', class: 'thumb', hidden: !value });
      function show(v) { thumb.hidden = !v; if (v) thumb.src = assets[v] || v; }
      show(value);
      pick.addEventListener('change', function () { show(pick.value); change(pick.value); });
      var fid = 'f' + (++uid), file = el('input', { type: 'file', id: fid, accept: 'image/*', class: 'visually-hidden' });
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        var path = (window.DraftForms.publicFolder || '/uploads') + '/' + f.name.replace(/[^\w.-]+/g, '-');
        assets[path] = URL.createObjectURL(f);
        if (!sources.some(function (s) { return s.path === path; })) { sources.push({ label: f.name + ' (uploaded)', path: path }); pick.appendChild(el('option', { value: path, text: f.name + ' (uploaded)' })); }
        if (window.DraftForms.onUpload) window.DraftForms.onUpload(path, f);
        pick.value = path; show(path); change(path);
      });
      var upload = el('label', { for: fid, class: 'button quiet', text: 'Upload an image' });
      wrap.appendChild(el('div', { class: 'image-row' }, [thumb, el('div', {}, [pick, file, upload])]));
      return wrap;
    }
    if (spec.widget === 'select' && spec.multiple) {
      var chosen = (value || []).slice();
      var box = el('fieldset', { class: 'checks' }, [el('legend', { text: spec.label })]);
      if (!spec.options.length) box.appendChild(el('p', { class: 'hint', text: 'This site has no topics yet.' }));
      spec.options.forEach(function (o) {
        var cid = 'f' + (++uid), input = el('input', { type: 'checkbox', id: cid, value: o.value, checked: chosen.indexOf(o.value) >= 0 });
        input.addEventListener('change', function () {
          if (input.checked) chosen.push(o.value); else chosen.splice(chosen.indexOf(o.value), 1);
          change(chosen.slice());
        });
        box.appendChild(el('label', { for: cid }, [input, document.createTextNode(o.label)]));
      });
      // Values the options don't list (a tag already in a marker) are kept, and shown so nothing vanishes unseen.
      var unknown = chosen.filter(function (v) { return !spec.options.some(function (o) { return o.value === v; }); });
      if (unknown.length) box.appendChild(el('p', { class: 'hint', text: 'Also kept, not in the topic list: ' + unknown.join(', ') }));
      return box;
    }
    if (spec.widget === 'select') {
      var select = el('select', { id: id });
      var options = (typeof spec.options === 'function' ? spec.options(item || {}) : spec.options).map(function (o) { return typeof o === 'string' ? { label: o, value: o } : o; });
      if (value && !options.some(function (o) { return o.value === value; })) options.unshift({ label: value + ' (not in the works list)', value: value });
      if ((!value || spec.required === false) && !options.some(function (o) { return o.value === ''; })) select.appendChild(el('option', { value: '', text: spec.required === false ? '(none)' : 'Choose…', selected: !value }));
      options.forEach(function (o) { select.appendChild(el('option', { value: o.value, text: o.label, selected: o.value === (value || '') })); });
      select.addEventListener('change', function () { change(select.value); });
      return el('div', {}, [label, select]);
    }
    // A longer one-line value (a caption): a box of `rows` lines that wraps and can be made taller. The value stays
    // one line, as the marker needs: a line break typed or pasted into it becomes a space.
    if (spec.rows) {
      var area = el('textarea', { id: id, rows: spec.rows, class: 'di-wrap' });
      area.value = value || '';
      area.addEventListener('input', function () {
        if (/[\r\n]/.test(area.value)) { var at = area.selectionStart; area.value = area.value.replace(/\r?\n|\r/g, ' '); area.setSelectionRange(at, at); }
        change(area.value);
      });
      area.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) e.preventDefault(); });
      return el('div', {}, [label, area]);
    }
    var input = el('input', { type: 'text', id: id, value: value || '' });
    input.addEventListener('input', function () { change(input.value); });
    return el('div', {}, [label, input]);
  }

  // A held option in pieces: each tag (or other array value) on its own; a block can split strings its own way.
  function piecesOf(bound, k, v) {
    if (bound.parts) return bound.parts(k, v);
    return Array.isArray(v) ? v.slice() : v ? [v] : [];
  }
  function withoutPiece(bound, k, v, piece) {
    if (bound.without) return bound.without(k, v, piece);
    return Array.isArray(v) ? v.filter(function (x) { return x !== piece; }) : '';
  }
  function withPiece(bound, k, v, piece) {
    if (piecesOf(bound, k, v).indexOf(piece) >= 0) return v;
    if (bound.with) return bound.with(k, v, piece);
    return Array.isArray(v) ? (v || []).concat([piece]) : piece;
  }
  // What still needs an answer: a piece the writer has since changed or removed by hand counts as answered.
  function pendingChecks(item, bound) {
    if (!item.held || !bound) return [];
    return item.held.pieces.filter(function (p) { return piecesOf(bound, p.k, item[p.k]).indexOf(p.v) >= 0; });
  }

  // Draw a component's form into `host` for `data`; onChange(data) after every edit.
  function drawForm(component, host, data, onChange) {
    host.textContent = '';
    component.fields.forEach(function (spec) {
      if (spec.widget !== 'list') {
        var single = field(spec, data[spec.name], function (v) { data[spec.name] = v; onChange(data); });
        if (single) host.appendChild(single);
        return;
      }
      var items = data[spec.name] = data[spec.name] || [];
      var noun = (spec.label_singular || 'Item').toLowerCase();
      var list = el('div', { role: 'group', 'aria-label': spec.label });
      items.forEach(function (item, i) {
        var set = el('fieldset', {}, [el('legend', { text: (spec.label_singular || 'Item') + ' ' + (i + 1) })]);
        var bound = component.bound;
        spec.fields.forEach(function (sub) {
          var f = field(sub, item[sub.name], function (v) {
            // Changing the work an item cites: what was written for the old work (its page, the words before it,
            // its topics) may not fit the new one. It stays, marked, and the writer keeps or clears it.
            if (bound && sub.name === bound.key && v !== item[sub.name]) {
              var was = item[sub.name];
              item[sub.name] = v;
              if (item.held && item.held.from === v) {   // back to the work they were written for: nothing to check
                item.held = null; redraw('Back to ' + bound.describe(v) + '.');
                return;
              }
              if (item.cleared && item.cleared.from === v) {   // cleared, then back: they come back
                item.cleared.pieces.forEach(function (p) { item[p.k] = withPiece(bound, p.k, item[p.k], p.v); });
                item.cleared = null; item.held = null; redraw('Back to ' + bound.describe(v) + ', with what was written for it.');
                return;
              }
              // One piece per option: the page, the words before it, each tag, each other setting.
              var pieces = [];
              bound.fields.forEach(function (k) { piecesOf(bound, k, item[k]).forEach(function (x) { pieces.push({ k: k, v: x }); }); });
              var from = item.held ? item.held.from : was;
              item.held = pieces.length ? { from: from, pieces: pieces } : null;
              item.cleared = null;
              redraw(item.held ? pieces.length + ' marked to check: written for ' + bound.describe(from) + '.' : '');
              return;
            }
            item[sub.name] = v; onChange(data);
          }, item);
          if (!f) return;
          if (bound && pendingChecks(item, bound).some(function (p) { return p.k === sub.name; })) {
            f.classList.add('di-check');
            f.appendChild(el('p', { class: 'di-check-why', text: 'Written for ' + bound.describe(item.held.from) }));
          }
          set.appendChild(f);
          if (bound && pendingChecks(item, bound).length && sub.name === bound.key) set.appendChild(checkNotice(item, bound));
        });
        var actions = el('div', { class: 'actions' });
        if (i > 0) {
          var up = el('button', { type: 'button', class: 'quiet', text: 'Move ' + noun + ' ' + (i + 1) + ' up' });
          up.addEventListener('click', function () { items.splice(i - 1, 0, items.splice(i, 1)[0]); redraw('Moved ' + noun + ' ' + (i + 1) + ' up.'); });
          actions.appendChild(up);
        }
        var remove = el('button', { type: 'button', class: 'quiet', text: 'Remove ' + noun + ' ' + (i + 1) });
        remove.addEventListener('click', function () {
          items.splice(i, 1); redraw('Removed ' + noun + ' ' + (i + 1) + '.');
          var buttons = host.querySelectorAll('button'); buttons[buttons.length - 1].focus();   // "Add a …", so focus isn't lost
        });
        actions.appendChild(remove);
        set.appendChild(actions);
        list.appendChild(set);
      });
      var add = el('button', { type: 'button', class: 'quiet', text: 'Add a ' + noun });
      add.addEventListener('click', function () {
        items.push({});
        redraw('Added ' + noun + ' ' + items.length + '.');
        var sets = host.querySelectorAll('fieldset > legend');
        var last = sets[sets.length - 1];
        if (last) { var first = last.parentNode.querySelector('select, input'); if (first) first.focus(); }
      });
      host.appendChild(list);
      host.appendChild(el('div', { class: 'actions' }, [add]));
    });
    // Right under the work: each thing written for the old work, with its own Keep and Clear.
    function checkNotice(item, bound) {
      var h = item.held, now = bound.describe(item[bound.key]), pending = pendingChecks(item, bound);
      var show = function (p) { return bound.show ? bound.show(p.k, p.v) : (bound.labels[p.k] || p.k) + ': ' + p.v; };
      var answer = function (list, clear) {
        list.forEach(function (p) {
          h.pieces.splice(h.pieces.indexOf(p), 1);
          if (!clear) return;
          item[p.k] = withoutPiece(bound, p.k, item[p.k], p.v);
          item.cleared = item.cleared && item.cleared.from === h.from ? item.cleared : { from: h.from, pieces: [] };
          item.cleared.pieces.push(p);
        });
        if (!h.pieces.length) item.held = null;
      };
      var rows = el('ul', { class: 'di-check-list' });
      pending.forEach(function (p) {
        var what = show(p);
        var keep = el('button', { type: 'button', text: 'Keep', 'aria-label': 'Keep ' + what });
        keep.addEventListener('click', function () { answer([p], false); redraw('Kept ' + what + '.'); });
        var clear = el('button', { type: 'button', class: 'quiet', text: 'Clear', 'aria-label': 'Clear ' + what });
        clear.addEventListener('click', function () { answer([p], true); redraw('Cleared ' + what + '.'); });
        rows.appendChild(el('li', {}, [el('span', { text: what }), el('span', { class: 'actions' }, [keep, clear])]));
      });
      var kids = [el('p', {}, [el('strong', { text: 'Check ' + (pending.length === 1 ? 'this' : 'these') + '. ' }),
        document.createTextNode((pending.length === 1 ? 'It was' : 'They were') + ' written for ' + bound.describe(h.from) + ', and may not be right for ' + now + '.')]), rows];
      if (pending.length > 1) {
        var keepAll = el('button', { type: 'button', text: 'Keep all' });
        keepAll.addEventListener('click', function () { answer(pending, false); redraw('Kept all for ' + now + '.'); });
        var clearAll = el('button', { type: 'button', class: 'quiet', text: 'Clear all' });
        clearAll.addEventListener('click', function () { answer(pending, true); redraw('Cleared. Choosing ' + bound.describe(h.from) + ' again brings them back.'); });
        kids.push(el('div', { class: 'actions' }, [keepAll, clearAll]));
      }
      return el('div', { class: 'di-check-notice', role: 'group', 'aria-label': 'Check before saving' }, kids);
    }
    function redraw(message) { drawForm(component, host, data, onChange); onChange(data, message); }
  }

  window.DraftForms = { components: components, drawForm: drawForm, pendingChecks: pendingChecks, el: el, assets: {}, imageSources: [], publicFolder: '/uploads' };
})();
