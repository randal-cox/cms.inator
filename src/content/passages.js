/* cms.inator: parts of a text that only some readers get. Each marker is on a line of its own:

     {only members}
     What members read here.
     {otherwise}
     What everyone else reads here instead. (This part can be left out.)
     {end only}

   Several groups go with commas: {only members, studio}. A part is chosen before anything is rendered, so what someone
   can't read is never in the page they're sent. Whoever can open the file reads all of it, so opening it in the CMS takes
   every group it names. Anything that looks like a marker and isn't quite one is a problem, never plain text: a slip
   must not put a private part where everyone can read it. No file or network access here; runs anywhere. */
const NEARLY = /[{｛]\s*\/?\s*(?:only\b|end[\s_-]*only\b|otherwise\b)/i;
const START = /^ {0,3}\{only ([a-z][a-z0-9-]*(?:, *[a-z][a-z0-9-]*)*)\}[ \t]*$/, OTHER = /^ {0,3}\{otherwise\}[ \t]*$/, END = /^ {0,3}\{end only\}[ \t]*$/;

/**
 * @returns {{ parts: Array<{ text: string } | { groups: string[], text: string, otherwise: string | null }>, problem: string | null }}
 *   With a problem, `parts` is empty: there's no telling what's for whom.
 */
export function readPassages(body) {
  if (!NEARLY.test(body)) return { parts: [{ text: body }], problem: null };
  const parts = [{ text: '' }], stop = problem => ({ parts: [], problem }); let open = null, line = 0;
  for (const l of body.split(/(?<=\n)/)) {
    const at = l.replace(/\r?\n$/, ''), start = START.exec(at); line++;
    if (start) { if (open) return stop(`has a part for some readers inside another, at line ${line} of its text`); parts.push(open = { groups: [...new Set(start[1].split(/, */))], text: '', otherwise: null }); }
    else if (OTHER.test(at)) { if (!open || open.otherwise !== null) return stop(`has {otherwise} where it doesn't belong, at line ${line} of its text`); open.otherwise = ''; }
    else if (END.test(at)) { if (!open) return stop(`has {end only} with nothing to end, at line ${line} of its text`); open = null; parts.push({ text: '' }); }
    else if (NEARLY.test(at)) return stop(`has a line that isn't quite a marker, at line ${line} of its text: "${at.trim().slice(0, 60)}". Write {only members}, {otherwise}, or {end only}, on a line of its own`);
    else if (open?.otherwise != null) open.otherwise += l; else parts.at(-1).text += l;
  }
  return open ? stop('has a part for some readers that never ends. Add {end only} after it') : { parts, problem: null };
}

/** An entry's parts for some readers: { passages, problem }. A marker in a field is a problem: fields go everywhere. */
export function passagesOf(entry) {
  const { parts, problem } = readPassages(entry.body ?? ''), field = Object.entries(entry.values).find(([, v]) => NEARLY.test(typeof v === 'string' ? v : JSON.stringify(v) ?? ''));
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
