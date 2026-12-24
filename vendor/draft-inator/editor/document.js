// draft.inator: document settings, how one text is numbered and worded (docs/document-settings.md). Pure: no window,
// no document, no browser or Node APIs, so the editor's preview, cms.inator's server (Node or a Cloudflare Worker), and
// a site's build all resolve and number the same way, with the layers passed in.
//
//   resolveDocument({ builtIn, site, collection, host, article })  →  one plain object of settings
//
// Layers, later winning key by key (Randal, 24 Dec 2026: "cascading precedence"):
//   builtIn     today's behaviour (DEFAULTS), unless a caller passes its own
//   site        window.DRAFT_DOCUMENT (without `collections` and `profiles`), with mountEditor's documentDefaults over it
//   collection  DRAFT_DOCUMENT.collections[<the page's collection>]
//   host        a body-only host's `document` option (the article's settings, kept by the host)
//   article     the page's front matter `document:` key; it wins over `host` when the editor has both
//
// A layer may hold keys and values this version doesn't know (a later setting, a site's own, a typo). They are
// ignored when resolving, reported in describeDocument()'s notes, never removed from the layer, and never written over:
// documentChanges() names only the settings a writer changed, so the front matter writer touches nothing else.
import { readFrontMatter, writeFrontMatter } from './yaml.js';

const WORD = { type: 'word', max: 30 };

/**
 * Every setting this version knows, in the order the dialog shows them. `path` is where it lives in a layer
 * (`numbering.equations` is `document: { numbering: { equations: … } }`); `default` is today's behaviour.
 */
export const SETTINGS = [
  { path: 'numbering.equations', group: 'numbering', type: 'choice', default: 'labelled', label: 'Which equations are numbered',
    choices: [{ value: 'labelled', label: 'Only labelled ones' }, { value: 'all', label: 'Every displayed equation' }],
    hint: 'An unlabelled equation gets a number nothing can refer to.' },
  { path: 'numbering.equation_style', group: 'numbering', type: 'choice', default: 'plain', label: 'Equation numbers',
    choices: [{ value: 'plain', label: 'Plain: (1), (2)' }, { value: 'by_section', label: 'By section: (2.1), restarting at each section' }] },
  { path: 'numbering.section_level', group: 'numbering', type: 'choice', default: 2, label: 'A section starts at',
    choices: [1, 2, 3, 4, 5, 6].map(n => ({ value: n, label: `${'#'.repeat(n)} headings (level ${n})` })),
    hint: 'For numbers by section. Equations before the first such heading are in section 0.' },
  { path: 'words.fig', group: 'words', ...WORD, empty: false, default: 'Figure', label: 'A figure is called', suggestions: ['Figure', 'Fig.'] },
  { path: 'words.tab', group: 'words', ...WORD, empty: false, default: 'Table', label: 'A table is called', suggestions: ['Table', 'Tab.'] },
  { path: 'words.eq', group: 'words', ...WORD, empty: true, default: 'Eq.', label: 'A reference to an equation says', suggestions: ['Eq.', 'Equation', ''],
    hint: 'Empty for a bare “(3)”.' },
  { path: 'words.separator', group: 'words', ...WORD, empty: true, default: '.', label: 'After the number in a caption', suggestions: ['.', ':', ''],
    hint: 'As in “Figure 2. A mask”.' }
];

/** The groups, in order, with their headings. */
export const GROUPS = [{ id: 'numbering', label: 'Numbering' }, { id: 'words', label: 'Words' }];

/** The layers, weakest first, and how each is named to a writer. */
export const LAYERS = ['builtIn', 'site', 'collection', 'host', 'article'];
export const LAYER_NAMES = { builtIn: 'Built-in', site: 'Site', collection: 'Collection', host: 'This article', article: 'This article' };

const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** The value at a dotted path, or undefined. */
export function getPath(obj, path) {
  let v = obj;
  for (const k of path.split('.')) { if (!isMap(v) || !own(v, k)) return undefined; v = v[k]; }
  return v;
}
// A copy with the value at `path` set (undefined removes it, and maps left empty go with it). Nothing else changes.
function setPath(obj, path, value) {
  const [k, ...rest] = path.split('.');
  const out = isMap(obj) ? { ...obj } : {};
  if (!rest.length) { if (value === undefined) delete out[k]; else out[k] = value; return out; }
  if (value === undefined && !isMap(out[k])) return out;   // nothing there to remove; a scalar in the way is kept
  const inner = setPath(out[k], rest.join('.'), value);
  if (Object.keys(inner).length || (isMap(out[k]) && value !== undefined)) out[k] = inner; else delete out[k];
  return out;
}

const SETTING = Object.fromEntries(SETTINGS.map(s => [s.path, s]));

/** Whether a value is one this setting takes. */
export function validValue(setting, v) {
  const s = typeof setting === 'string' ? SETTING[setting] : setting;
  if (!s) return false;
  if (s.type === 'choice') return s.choices.some(c => c.value === v);
  if (s.type === 'word') return typeof v === 'string' && v.length <= s.max && !/[\u0000-\u001f\u007f]/.test(v) && (s.empty || v.trim() !== '');
  return false;
}

/** Today's behaviour, as one settings object. */
export const DEFAULTS = Object.freeze(SETTINGS.reduce((o, s) => setPath(o, s.path, s.default), {}));

// Every leaf path in a layer (for notes on keys this version doesn't know).
function leaves(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(isMap(obj) ? obj : {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (isMap(v) && !SETTING[p]) out.push(...leaves(v, p)); else out.push(p);
  }
  return out;
}

/**
 * The settings a page ends up with, where each came from, and what was ignored.
 * @param {{ builtIn?: object, site?: object, collection?: object, host?: object, article?: object }} [layers]
 * @returns {{ settings: object, from: Record<string, string>, notes: Array<{ layer: string, path: string, problem: 'unknown'|'invalid', value?: any }> }}
 *   `from[path]` is the layer that set it ('builtIn' when none did); notes list keys no setting has, and values a
 *   setting doesn't take (both kept in the layer as written, and otherwise treated as not set there).
 */
export function describeDocument(layers = {}) {
  let settings = {};
  const from = {}, notes = [];
  for (const layer of LAYERS) {
    const given = layer === 'builtIn' && layers.builtIn === undefined ? DEFAULTS : layers[layer];
    if (given === undefined || given === null) continue;
    if (!isMap(given)) { notes.push({ layer, path: '', problem: 'invalid', value: given }); continue; }
    for (const s of SETTINGS) {
      const v = getPath(given, s.path);
      if (v === undefined) continue;
      if (!validValue(s, v)) { notes.push({ layer, path: s.path, problem: 'invalid', value: v }); continue; }
      settings = setPath(settings, s.path, v); from[s.path] = layer;
    }
    for (const p of leaves(given)) if (!SETTING[p]) notes.push({ layer, path: p, problem: 'unknown' });
  }
  for (const s of SETTINGS) if (getPath(settings, s.path) === undefined) { settings = setPath(settings, s.path, s.default); from[s.path] = 'builtIn'; }
  return { settings, from, notes };
}

/** The settings a page ends up with: one plain object, every known setting filled in. See describeDocument. */
export function resolveDocument(layers = {}) {
  return describeDocument(layers).settings;
}

/**
 * Settings to draw or number with, from whatever was given: resolveDocument's result as it is, a partial object
 * (`{ words: { fig: 'Fig.' } }`) filled in from the defaults (values a setting doesn't take are ignored), and anything
 * else (undefined, null) the built-in settings.
 */
export function asSettings(given) {
  if (!isMap(given)) return DEFAULTS;
  return resolveDocument({ article: given });
}

/**
 * A deep merge of plain objects, `b` winning key by key; neither is changed. For two layers of the same rank (the
 * site's global and mountEditor's documentDefaults).
 */
export function mergeLayers(a, b) {
  if (!isMap(b)) return isMap(a) ? { ...a } : b === undefined ? a : b;
  const out = isMap(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = isMap(v) && isMap(out[k]) ? mergeLayers(out[k], v) : v;
  return out;
}

/**
 * The site and collection layers from `window.DRAFT_DOCUMENT` and mountEditor's `documentDefaults` (which wins).
 * @param {{ global?: object, defaults?: object, collection?: string|null }} given
 * @returns {{ site: object|undefined, collection: object|undefined }}
 */
export function siteLayers({ global, defaults, collection } = {}) {
  const g = isMap(global) ? global : {};
  const { collections, profiles, ...siteOwn } = g;   // eslint-disable-line no-unused-vars
  const site = mergeLayers(Object.keys(siteOwn).length ? siteOwn : undefined, isMap(defaults) ? defaults : undefined);
  const coll = collection && isMap(collections) && isMap(collections[collection]) ? collections[collection] : undefined;
  return { site: isMap(site) && Object.keys(site).length ? site : undefined, collection: coll };
}

/**
 * What changed between two versions of an article's own layer, as changes for the front matter writer: only the
 * settings that differ, nested as they're written; `undefined` removes one (back to the inherited value). Keys no
 * setting has are never named, so they're never touched.
 * @returns {{ changes: object, paths: string[] }}
 */
export function documentChanges(before, after) {
  let changes = {};
  const paths = [];
  for (const s of SETTINGS) {
    const b = getPath(before, s.path), a = getPath(after, s.path);
    if (a === b) continue;
    paths.push(s.path);
    changes = setPathKeep(changes, s.path, a);
  }
  return { changes, paths };
}
// Like setPath, but an `undefined` is kept as a key (the writer's "remove this").
function setPathKeep(obj, path, value) {
  const [k, ...rest] = path.split('.');
  const out = { ...obj };
  out[k] = rest.length ? setPathKeep(isMap(out[k]) ? out[k] : {}, rest.join('.'), value) : value;
  return out;
}

/**
 * An article layer with one setting set, or removed (`undefined`: use the inherited value). Everything else in the
 * layer, known or not, is kept; a map left empty goes.
 */
export function withSetting(article, path, value) {
  return setPath(isMap(article) ? article : {}, path, value);
}

/**
 * The `document:` key of a page's front matter (as splitFrontMatter gives it), read with the minimal-edit reader.
 * @returns {{ value: object|undefined, readable: boolean, kept: string[] }}  `value` is undefined when there is no key;
 *   `readable` is false when the key is written in a form the editor keeps as is (a flow map, a scalar); `kept` lists
 *   paths inside it that are kept as written but not read.
 */
export function readDocumentSettings(frontMatter) {
  const r = readFrontMatter(frontMatter, { maps: true });
  if (!r.order.includes('document')) return { value: undefined, readable: true, kept: [] };
  const v = r.values.document;
  if (v === null && r.editable.document) return { value: undefined, readable: true, kept: [] };   // `document:` alone
  if (!isMap(v)) return { value: undefined, readable: false, kept: [] };
  return { value: v, readable: true, kept: (r.complex || []).filter(p => p.startsWith('document.')).map(p => p.slice(9)) };
}

/**
 * Write an article's settings into its front matter, changing only the settings that differ between `before` and
 * `after` (each in the style it was written in), and nothing else: other keys, unknown settings, comments, and order
 * stay byte for byte. An emptied `document:` (or group in it) is removed. Throws when a change targets something
 * written in a form the editor keeps as is.
 */
export function writeDocumentSettings(frontMatter, before, after) {
  const { changes, paths } = documentChanges(before, after);
  if (!paths.length) return frontMatter;
  return writeFrontMatter(frontMatter, { document: changes });
}

// ---------- Numbering ----------

/**
 * Where each section starts: the ATX headings (`## Methods`) of the given level, outside code, in order.
 * @param {string} text
 * @param {number} [level=2]
 * @param {(at: number) => boolean} [inCode]
 * @returns {number[]}
 */
export function sectionStarts(text, level = 2, inCode = () => false) {
  const out = [];
  const re = /^ {0,3}(#{1,6})(?=[ \t]|$)/gm;
  for (const m of String(text).matchAll(re)) if (m[1].length === level && !inCode(m.index)) out.push(m.index);
  return out;
}

/**
 * How a reference and a caption read, from the settings' words: { eq, fig, tab } functions of a number, as
 * crossref.js's REF_NAMES. An empty `words.eq` reads as a bare "(3)".
 */
export function documentNames(settings = DEFAULTS) {
  const w = { ...DEFAULTS.words, ...(isMap(settings?.words) ? settings.words : {}) };
  return { eq: n => (w.eq ? `${w.eq} ${n}` : `(${n})`), fig: n => `${w.fig} ${n}`, tab: n => `${w.tab} ${n}` };
}

/** What follows a number in a caption ("." by default). */
export function captionSeparator(settings = DEFAULTS) {
  const s = settings?.words?.separator;
  return typeof s === 'string' ? s : DEFAULTS.words.separator;
}
