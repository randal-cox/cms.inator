/* cms.inator: parts of a text that only some readers get. Each marker is on a line of its own:

     {access members}
     What members read here.
     {access otherwise}
     What everyone else reads here instead. (This part can be left out.)
     {access end}

   The earlier spelling, {only members}, {otherwise}, and {end only}, is read too. A part ends as it began.
   draft.inator's other forms, {access case: …} and one inside a sentence, aren't read here, so they're a problem.

   Several groups go with commas: {access members, studio}. A part is chosen before anything is rendered, so what someone
   can't read is never in the page they're sent. Whoever can open the file reads all of it, so opening it in the CMS takes
   every group it names. Anything that looks like a marker and isn't quite one is a problem, never plain text: a slip
   must not put a private part where everyone can read it. The same goes for a footnote: a note is as private as the place it's
   written, so a part that uses one written outside it is a problem too. No file or network access here; runs anywhere. */
const NEARLY = /\{\s*(?:\/\s*)?(?:only\b|access\b|end[\s_-]*(?:only|access)\b|otherwise\b)/i;
// As a reader would see it: without the characters that don't show, which come along when text is pasted.
const HIDDEN = '\\p{Cf}\\p{Co}\\p{Cn}\\p{Mn}\\u034f\\u115f\\u1160\\u3164', UNSEEN = new RegExp(`[${HIDDEN}]`, 'u'), ALL_UNSEEN = new RegExp(`[${HIDDEN}]`, 'gu');
const looksLikeOne = s => NEARLY.test(s.replace(ALL_UNSEEN, '').normalize('NFKC'));
const LINE = /^ {0,3}\{(?:(only|access)[ \t]+([a-z][a-z0-9-]*(?:[ \t]*,[ \t]*[a-z][a-z0-9-]*)*)[ \t]*|(otherwise)|(end) only)\}[ \t]*$/, OWN = ['case', 'otherwise', 'end'];
/** What a line says, if it's a marker: { is: 'start' | 'otherwise' | 'end', way: 'only' | 'access', groups? }. Null if it isn't one, or not quite. */
function markerOf(line) {
  const m = LINE.exec(line); if (!m) return null;
  if (!m[1]) return { is: m[3] ?? m[4], way: 'only' };
  const groups = [...new Set(m[2].split(/[ \t]*,[ \t]*/))], own = m[1] === 'access' && groups.some(g => OWN.includes(g));
  return !own ? { is: 'start', way: m[1], groups } : groups.length === 1 && groups[0] !== 'case' ? { is: groups[0], way: 'access' } : null;
}
const WRITE = { only: ['{only members}', '{otherwise}', '{end only}'], access: ['{access members}', '{access otherwise}', '{access end}'] };

// Footnotes, read more loosely than the page does, so that nothing about how one is written can hide it from this.
const loose = s => s.replace(ALL_UNSEEN, '').normalize('NFKC').toLowerCase(), LABEL = /\[\^((?:(?!\[\^)[^\]])*)\](\s*:)?/g;
const labels = (s, noted) => new Set([...loose(s).matchAll(LABEL)].filter(m => !noted || m[2]).map(m => m[1].replace(/\s/g, '')));
/** A footnote that a part for some readers uses, whose note is somewhere else in the text. */
function strayNote(parts) {
  const all = parts.flatMap(p => [p, ...(p.otherwise ? [{ text: p.otherwise }] : [])]).map(p => ({ p, notes: labels(p.text, true) })), times = new Map();
  for (const { notes } of all) for (const n of notes) times.set(n, (times.get(n) ?? 0) + 1);
  for (const { p, notes } of all) if (p.groups) for (const n of labels(p.text)) if (!notes.has(n) && times.has(n)) return n;
  return null;
}

/**
 * @returns {{ parts: Array<{ text: string } | { groups: string[], text: string, otherwise: string | null }>, problem: string | null }}
 *   With a problem, `parts` is empty: there's no telling what's for whom.
 */
export function readPassages(written) {
  const body = written.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, ' ');   // line endings as the page reads them
  if (!looksLikeOne(body)) return { parts: [{ text: body }], problem: null };
  const parts = [{ text: '' }], stop = problem => ({ parts: [], problem }); let open = null, line = 0, fence = null;
  for (const l of body.split(/(?<=\n)/)) {
    const at = l.replace(/\r?\n$/, ''), marker = markerOf(at), way = marker?.way ?? (/\b(only|otherwise)\b/i.test(at) && !/\baccess\b/i.test(at) ? 'only' : 'access'); line++;
    if (marker && fence) return stop(`has ${at.trim()} inside a block of code, at line ${line} of its text. End the code before it`);   // or the writer and the reader could take it to end in different places
    if (!marker) { if (fence?.inside && /^[^\s>]/.test(at)) fence = null;   // back at the margin, the list is over, and its code too
      const [, before, f, rest] = /^((?:[ \t]*(?:[-*+>]|\d+[.)]))*[ \t]*)(`{3,}|~{3,})(.*)$/.exec(at) ?? [], inside = !/^ {0,3}$/.test(before ?? ''); if (f && !fence) { if (f[0] === '~' || !rest.includes('`')) fence = { f, inside }; } else if (f && f[0] === fence.f[0] && f.length >= fence.f.length && !rest.trim() && (fence.inside || !inside)) fence = null; }   // `inside` a list or a quote
    if (marker && open && marker.is !== 'start' && way !== open.way) return stop(`has a part that begins with {${open.way} …} and goes on with ${at.trim()}, at line ${line} of its text. Write ${WRITE[open.way][marker.is === 'end' ? 2 : 1]} there`);
    if (marker?.is === 'start') { if (open) return stop(`has a part for some readers inside another, at line ${line} of its text`); parts.push({ groups: marker.groups, text: '', otherwise: null }); open = { ...marker, part: parts.at(-1) }; }
    else if (marker?.is === 'otherwise') { if (!open || open.part.otherwise !== null) return stop(`has ${WRITE[way][1]} where it doesn't belong, at line ${line} of its text`); open.part.otherwise = ''; }
    else if (marker) { if (!open) return stop(`has ${WRITE[way][2]} with nothing to end, at line ${line} of its text`); open = null; parts.push({ text: '' }); }
    else if (looksLikeOne(at)) return stop(`has a line that isn't quite a marker, at line ${line} of its text: "${at.trim().slice(0, 60)}". Write ${WRITE[way][0]}, ${WRITE[way][1]}, or ${WRITE[way][2]}, on a line of its own${NEARLY.test(at) && !UNSEEN.test(at) ? '' : '. It has a character that doesn\'t show, so type it again rather than pasting it'}`);
    else if (open?.part.otherwise != null) open.part.otherwise += l; else parts.at(-1).text += l;
  }
  if (parts.some(p => looksLikeOne(p.text) || looksLikeOne(p.otherwise ?? ''))) return stop('has a marker spread over more than one line. Write it on a line of its own');
  if (open) return stop(`has a part for some readers that never ends. Add ${WRITE[open.way][2]} after it`);
  const stray = strayNote(parts); if (stray !== null) return stop(`uses the footnote [^${stray.slice(0, 40)}] in a part for some readers, but its note is outside that part, where others can read it. Move the note inside the part`);
  return { parts, problem: null };
}

/** An entry's parts for some readers: { passages, problem }. A marker in a field is a problem: fields go everywhere. */
export function passagesOf(entry) {
  const { parts, problem } = readPassages(entry.body ?? ''), field = Object.entries(entry.values).find(([, v]) => looksLikeOne(typeof v === 'string' ? v : JSON.stringify(v) ?? ''));
  return { passages: parts.filter(p => p.groups), problem: problem ?? (field ? `has a marker for some readers in "${field[0]}". Only the text can have those` : null) };
}

/**
 * The text as some readers get it. `sees(groups)`: whether they get a part for these groups. `mark(groups, text)`: how to
 * set such a part off from the rest. Throws if the text's markers have a problem, so nothing is ever guessed.
 */
export function textFor(body, sees, mark = (_, text) => text) {
  const { parts, problem } = readPassages(body); if (problem) throw new Error(`The text ${problem}.`);
  return parts.map(p => (!p.groups ? p.text : sees(p.groups) ? `\n${mark(p.groups, p.text)}\n` : p.otherwise === null ? '\n' : `\n${p.otherwise}\n`)).join('');
}

/**
 * Where each part is in the text, for draft.inator's merge (its `zones` option): words never move from one audience to
 * another without someone deciding. Text in no zone is for everyone. A part with nothing in it is a problem here, though
 * not to readers: after a merge, it means the words it was round have gone elsewhere.
 * @returns {({ start: number, end: number } & ({ zone: string } | { marker: true } | { problem: string }))[]}
 */
export function zonesOf(text) {
  const { problem } = readPassages(text); if (problem) return [{ start: 0, end: text.length, zone: 'unclear' }, { start: 0, end: text.length, problem: `It ${problem}.` }];   // so mending it counts as a change of audience
  const zones = []; let at = 0, open = null, zone = null;
  const close = end => { if (zone && text.slice(zone.start, end).trim()) zones.push({ ...zone, end }); else if (zone && zone.zone.startsWith('only ')) zones.push({ start: open.at, end, problem: 'It has a part for some readers with nothing in it.' }); zone = null; };
  for (const l of text.split(/(?<=\n|\r(?!\n))/)) {
    const line = l.replace(/[\r\n]+$/, '').replace(/[\u2028\u2029]/g, ' '), marker = markerOf(line), start = marker?.is === 'start', end = at + l.length;
    if (marker) {
      close(at); zones.push({ start: at, end, marker: true });
      if (start) open = { at, groups: marker.groups.toSorted().join(', ') };
      zone = marker.is === 'end' ? null : { start: end, zone: `${start ? 'only' : 'all but'} ${open.groups}` };
    }
    at = end;
  }
  return zones;
}
