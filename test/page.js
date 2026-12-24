// A small stand-in for a web page, for testing the editor in Node: elements, events, and focus, and no more of them than
// the editor uses. It draws nothing, so how things look still has to be checked in a browser.
class Text { constructor(t) { this.data = String(t); } get textContent() { return this.data; } remove() { this.parent?.take(this); } }
class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.attrs = new Map(); this.kids = []; this.on = {}; this.parent = null; this.value = ''; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attrs.get(k) ?? null; } hasAttribute(k) { return this.attrs.has(k); } removeAttribute(k) { this.attrs.delete(k); }
  get className() { return this.getAttribute('class') ?? ''; } set className(v) { this.setAttribute('class', v); }
  get classList() { const all = () => this.className.split(/\s+/).filter(Boolean), put = l => { this.className = [...new Set(l)].join(' '); }; return { add: (...c) => put([...all(), ...c]), remove: (...c) => put(all().filter(x => !c.includes(x))), contains: c => all().includes(c), toggle: (c, on = !all().includes(c)) => put(on ? [...all(), c] : all().filter(x => x !== c)) }; }
  take(n) { this.kids = this.kids.filter(k => k !== n); n.parent = null; }
  put(at, nodes) { const list = nodes.map(n => (n instanceof Element || n instanceof Text ? n : new Text(n))); for (const n of list) { if (n.parent === this && this.kids.indexOf(n) < at) at--; n.parent?.take(n); } this.kids.splice(at, 0, ...list); for (const n of list) n.parent = this; }
  append(...n) { this.put(this.kids.length, n); } before(...n) { this.parent.put(this.parent.kids.indexOf(this), n); } after(...n) { this.parent.put(this.parent.kids.indexOf(this) + 1, n); }
  replaceChildren(...n) { for (const k of [...this.kids]) this.take(k); this.append(...n); } replaceWith(...n) { this.before(...n); this.remove(); } remove() { this.parent?.take(this); }
  get firstChild() { return this.kids[0] ?? null; } get children() { return this.kids.filter(k => k instanceof Element); }
  get textContent() { return this.kids.map(k => k.textContent).join(''); } set textContent(t) { this.replaceChildren(...(t === '' ? [] : [t])); }
  addEventListener(type, f) { (this.on[type] ??= []).push(f); } removeEventListener(type, f) { this.on[type] = (this.on[type] ?? []).filter(x => x !== f); }
  dispatch(type, more = {}) { const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...more }; for (let n = this; n; n = n.parent) for (const f of n.on?.[type] ?? []) f(e); return e; }
  click() { return this.dispatch('click'); } focus() { document.activeElement = this; }
  matches(sel) { return sel.split(',').some(one => { const m = /^([a-z]*\d?)((?:\.[\w-]+|#[\w-]+|\[[^\]]+\]|:not\(\[[\w-]+\]\))*)$/i.exec(one.trim()); if (!m) throw new Error(`This page doesn't know the selector ${one}`);
    return (!m[1] || this.tagName === m[1].toUpperCase()) && (m[2].match(/\.[\w-]+|#[\w-]+|\[[^\]]+\]|:not\(\[[\w-]+\]\)/g) ?? []).every(p => { if (p[0] === '.') return this.classList.contains(p.slice(1)); if (p[0] === '#') return this.getAttribute('id') === p.slice(1); if (p[0] === ':') return !this.hasAttribute(p.slice(6, -2)); const [, k, v] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(p); return v === undefined ? this.hasAttribute(k) : this.getAttribute(k) === v; }); }); }
  querySelectorAll(sel) { return this.children.flatMap(k => [...(k.matches(sel) ? [k] : []), ...k.querySelectorAll(sel)]); } querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel) { for (let n = this; n instanceof Element; n = n.parent) if (n.matches(sel)) return n; return null; }
}
for (const k of ['hidden', 'disabled', 'open', 'checked', 'readOnly']) Object.defineProperty(Element.prototype, k, { get() { return this.hasAttribute(k.toLowerCase()); }, set(v) { if (v) this.setAttribute(k.toLowerCase(), ''); else this.removeAttribute(k.toLowerCase()); } });

/** A new page, in place of whatever was there. `went` is everywhere it was sent, and `window` hears what the page's window does. */
export function newPage() {
  const page = { went: [], opened: [], copied: [], window: new Element('window') }, document = new Element('document');
  Object.assign(document, { createElement: t => new Element(t), createTextNode: t => new Text(t), activeElement: null });
  const location = { reload() { page.went.push('reload'); }, set href(to) { page.went.push(to); }, get href() { return ''; } };
  const globals = { document, location, CSS: { escape: s => s }, open: (to = '') => { const w = { location: to, close() { this.closed = true; } }; page.opened.push(w); return w; },
    addEventListener: (...a) => page.window.addEventListener(...a), removeEventListener: (...a) => page.window.removeEventListener(...a), navigator: { clipboard: { writeText: async t => { page.copied.push(t); } } } };
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  return Object.assign(page, { document, root: new Element('main') });
}
/** This browser's storage, which outlives a page. `full`: it refuses, as a private window may. */
export function newStorage(full = false) {
  const all = new Map(); return { all, get length() { return all.size; }, key: i => [...all.keys()][i] ?? null, getItem: k => all.get(k) ?? null, removeItem: k => { all.delete(k); }, setItem(k, v) { if (full) throw new Error('QuotaExceededError'); all.set(k, v); } };
}
