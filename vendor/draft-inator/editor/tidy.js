// draft.inator: Tidy view. The text pane drawn by CodeMirror 6 (vendor/codemirror), with citations, figures, and
// maths shown as compact chips: (Bell 1992), "Figure: A red mask", the equation drawn. The text itself never
// changes: a chip is only how a stretch of text is shown, so the round-trip rule is untouched. Clicking a chip (or
// Enter on it) opens its form; "Show markers" in the View menu shows the text as written.
//
// tidySource() returns an object that behaves like the <textarea> it replaces (value, selectionStart,
// setSelectionRange, setRangeText, focus, scrollTop, addEventListener, …), so editor.js uses either the same way.
// Plain browser JavaScript; CodeMirror is passed in by the host (its module), never imported here.

/**
 * @param {object} cm  The vendored CodeMirror module (vendor/codemirror/codemirror.mjs).
 * @param {object} options
 * @param {string} options.label  The text pane's accessible name.
 * @param {(text: string) => Array<{from: number, to: number, kind: string, text?: string, html?: string, title: string}>} options.chips
 *   The stretches to show as chips, found in the whole text (non-overlapping, sorted).
 * @param {(from: number) => void} options.open  A chip was chosen (clicked, or Enter beside it): open its form.
 * @param {boolean} [options.tidy=true]  Start tidy (chips), or showing the markers.
 */
export function tidySource(cm, { label, chips, open, tidy = true }) {
  const { EditorState, EditorView, StateField, StateEffect, Decoration, WidgetType, Compartment, keymap, history,
    historyKeymap, defaultKeymap, Prec, drawSelection } = cm;
  const listeners = {};
  const fire = (type, e = new Event(type)) => (listeners[type] || []).forEach(fn => fn(e));
  let quiet = false;   // setting .value (loading a file) isn't the writer typing: no 'input'

  class Chip extends WidgetType {
    constructor(c) { super(); this.c = c; }
    eq(o) { return o.c.kind === this.c.kind && o.c.text === this.c.text && o.c.html === this.c.html && o.c.title === this.c.title; }
    toDOM() {
      const span = document.createElement('span');
      span.className = 'di-tidy-chip di-tidy-' + this.c.kind;
      if (this.c.html) span.innerHTML = this.c.html; else span.textContent = this.c.text;
      span.title = this.c.title;
      span.setAttribute('aria-label', this.c.title);
      span.dataset.from = String(this.c.from);
      // Writing tools (Grammarly and the like) leave a chip alone: its words are a picture of a marker, not prose.
      span.setAttribute('spellcheck', 'false');
      for (const a of ['data-gramm', 'data-gramm_editor', 'data-enable-grammarly']) span.setAttribute(a, 'false');
      return span;
    }
    ignoreEvent() { return false; }
  }

  const setTidy = StateEffect.define();
  const tidyOn = StateField.define({ create: () => tidy, update: (v, tr) => tr.effects.reduce((x, e) => (e.is(setTidy) ? e.value : x), v) });
  const decorate = state => {
    if (!state.field(tidyOn)) return Decoration.none;
    const text = state.doc.toString(), ranges = [];
    for (const c of chips(text)) if (c.to > c.from) ranges.push(Decoration.replace({ widget: new Chip(c) }).range(c.from, c.to));
    return Decoration.set(ranges, true);
  };
  const chipField = StateField.define({
    create: decorate,
    update: (deco, tr) => (tr.docChanged || tr.effects.some(e => e.is(setTidy)) ? decorate(tr.state) : deco),
    provide: f => [EditorView.decorations.from(f), EditorView.atomicRanges.of(view => view.state.field(f))]
  });
  // The chip right after (or else right before) the cursor, for Enter and Ctrl+E.
  const chipAt = (state, pos) => {
    let hit = null;
    state.field(chipField).between(Math.max(0, pos - 1), pos + 1, (from, to) => { if (!hit || from === pos) hit = { from, to }; });
    return hit;
  };

  // The pane lives in a shadow root: there CodeMirror adds its styles as a constructed stylesheet, which a strict
  // Content Security Policy allows (on the page itself it would add a <style>, which the policy refuses). Its own
  // look comes from tidy.css; the page's colours reach it through the --di-* variables, which cross the boundary.
  const host = document.createElement('div');
  host.className = 'di-source di-tidy-host';
  const shadow = host.attachShadow({ mode: 'open' });
  // CodeMirror adds its own stylesheet to the root it's in; tidy.css already carries everything this pane needs, and
  // Safari refuses the added one under a strict policy (with a console error). So this root accepts none.
  Object.defineProperty(shadow, 'adoptedStyleSheets', { configurable: true, get: () => [], set: () => {} });
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet'; sheet.href = new URL('./tidy.css', import.meta.url).href;
  shadow.append(sheet);
  const view = new EditorView({
    parent: shadow,
    state: EditorState.create({
      doc: '',
      extensions: [
        // CodeMirror draws the cursor and selection itself: Safari doesn't paint its own cursor in editable text inside
        // a shadow root. tidy.css styles them (and the layout), since Safari also refuses the styles CodeMirror adds.
        history(), drawSelection(), EditorView.lineWrapping, tidyOn, chipField,
        EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', 'aria-multiline': 'true' }),
        Prec.high(keymap.of([{ key: 'Enter', run: v => {
          const c = v.state.selection.main.empty && v.state.field(tidyOn) && chipAt(v.state, v.state.selection.main.head);
          if (!c) return false;
          open(c.from); return true;
        } }])),
        keymap.of([...historyKeymap, ...defaultKeymap]),
        EditorView.updateListener.of(u => {
          if (u.docChanged && !quiet) fire('input');
          if (u.selectionSet) fire('select');
        }),
        EditorView.domEventHandlers({
          mousedown: (e, v) => {
            const chip = e.target.closest && e.target.closest('.di-tidy-chip');
            if (!chip) return false;
            e.preventDefault();
            const from = Number(chip.dataset.from);
            v.dispatch({ selection: { anchor: from } });
            open(from);
            return true;
          }
        })
      ]
    })
  });
  view.dom.classList.add('di-tidy');
  host.tidyView = view;   // for tests and the browser console
  // Events the editor listens for on the text pane, from the editable part (scroll from the scroller).
  for (const type of ['keydown', 'keyup', 'mousedown', 'click', 'paste']) view.contentDOM.addEventListener(type, e => fire(type, e));
  view.scrollDOM.addEventListener('scroll', e => fire('scroll', e));

  const src = {
    tidy: true,
    element: host,
    view,
    get value() { return view.state.doc.toString(); },
    set value(v) {
      quiet = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v }, selection: { anchor: 0 } });
      quiet = false;
    },
    get selectionStart() { return view.state.selection.main.from; },
    get selectionEnd() { return view.state.selection.main.to; },
    setSelectionRange(a, b = a) {
      const n = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(a, n), head: Math.min(b, n) }, scrollIntoView: true });
    },
    // Replace a stretch as one undoable step (the editor's replace(); setRangeText's 'end' puts the cursor after it).
    setRangeText(text, a, b) {
      view.dispatch({ changes: { from: a, to: b, insert: text }, selection: { anchor: a + text.length }, scrollIntoView: true, userEvent: 'input' });
    },
    focus() { view.focus(); },
    get focused() { return view.hasFocus; },
    get scrollTop() { return view.scrollDOM.scrollTop; },
    set scrollTop(v) { view.scrollDOM.scrollTop = v; },
    get clientWidth() { return view.scrollDOM.clientWidth; },
    get offsetWidth() { return view.scrollDOM.offsetWidth; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter(f => f !== fn); },
    dispatchEvent(e) { if (e.type !== 'input') view.contentDOM.dispatchEvent(e); return true; },   // edits fire 'input' already
    undo() { return cm.undo(view); },
    redo() { return cm.redo(view); },
    /** Where each offset's line starts, from the top of the text (scroll sync). */
    topOf(at) { return view.lineBlockAt(Math.min(at, view.state.doc.length)).top; },
    get tidyOn() { return view.state.field(tidyOn); },
    setTidy(on) { view.dispatch({ effects: setTidy.of(!!on) }); },
    /** Redraw the chips (their words changed: a record came in, a label was renumbered). */
    refresh() { view.dispatch({ effects: setTidy.of(view.state.field(tidyOn)) }); }
  };
  return src;
}
