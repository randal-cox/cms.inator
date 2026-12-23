/* cms.inator: CODEOWNERS, so GitHub asks the right people to review. Made from cms.yml's `github:` section and each
   entry's `editors:`. People are named here only if the site gave their GitHub name; for anyone else, the site's
   owners review. */
const NAME = /^@[A-Za-z0-9-]+(\/[A-Za-z0-9_.-]+)?$/;

/** @returns {{ text: string, notes: string[] }} */
export function codeowners({ site, groups, entries }) {
  const { owners, groups: teams, people } = site.github, notes = [];
  const bad = [...owners, ...Object.values(teams), ...Object.values(people)].filter(n => typeof n !== 'string' || !NAME.test(n));
  if (bad.length) throw new Error(`cms.yml: not a GitHub name: ${bad.join(', ')}. Write @name or @organisation/team.`);
  if (!owners.length) throw new Error('cms.yml: github.owners needs at least one name, to review everything else.');
  const lines = ['# Written by `cms-inator codeowners` from cms.yml and each entry\'s "editors". Don\'t edit by hand.', '# On GitHub, the last line that matches a file wins.', '', `* ${owners.join(' ')}`];
  const rows = [];
  for (const { collection, slug, path, entry } of entries) {
    if (entry.unreadable.includes('editors')) throw new Error(`${path}: can't read "editors".`);
    const editors = [].concat(entry.values.editors ?? []).map(String);
    if (!editors.length || collection.needs) continue;   // what needs a permission stays with the owners
    const found = [];
    for (const e of editors) {
      const name = Object.hasOwn(people, e) ? people[e] : Object.hasOwn(teams, e) ? teams[e] : null;
      if (name) found.push(name); else notes.push(`${collection.name}/${slug}: "${e}" has no GitHub name in cms.yml${groups.get(e) ? ' (it\'s a group)' : ''}.`);
    }
    rows.push(`/${path} ${[...new Set(found.length ? found : owners)].join(' ')}`);
  }
  if (rows.length) lines.push('', ...rows.sort());
  return { text: lines.join('\n') + '\n', notes };
}
