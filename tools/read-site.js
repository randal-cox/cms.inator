/* cms.inator: reads a site's settings, groups, and entries from a folder on this computer. */
import fs from 'node:fs';
import path from 'node:path';
import { createGroups, parseGroup } from '../src/content/groups.js';
import { createSite } from '../src/content/site-file.js';
import { readEntry } from '../src/content/entries.js';
import { parseYaml } from '../src/content/yaml-tree.js';

const listFiles = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? listFiles(path.join(dir, d.name), `${base}${d.name}/`) : d.isFile() ? [base + d.name] : []).sort();
export { listFiles };
/** The files a site is made from. Nothing else in its folder is looked at: a build there may be changing as this runs. */
export const sourceFiles = root => ['cms.yml', ...['admin', 'content', 'static'].flatMap(d => (fs.existsSync(path.join(root, d)) ? listFiles(path.join(root, d), `${d}/`) : []))];

export function readSite(root) {
  const read = f => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { throw new Error(e.code === 'ENOENT' ? `${f} isn't there.` : e.message); } };
  const yaml = f => { try { return parseYaml(read(f)); } catch (e) { throw new Error(`${f}: ${e.message}`); } };
  const cms = yaml('cms.yml'), site = createSite(cms, yaml(cms?.config ?? 'admin/config.yml'));
  const files = listFiles(path.join(root, site.groupsFolder)).filter(f => /^[^/]+\.yml$/.test(f));
  const groups = createGroups(Object.fromEntries(files.map(f => [f.slice(0, -4), parseGroup(f.slice(0, -4), read(`${site.groupsFolder}/${f}`))])));
  const entries = [], skipped = [];
  for (const c of site.collections) {
    if (!fs.existsSync(path.join(root, c.folder))) continue;
    for (const f of listFiles(path.join(root, c.folder)).filter(f => !f.split('/').some(s => s.startsWith('.')))) {
      const p = `${c.folder}/${f}`, at = site.entryAt(p);
      if (at?.collection === c) entries.push({ ...at, path: p, entry: readEntry(c, read(p)) }); else if (p.endsWith('.' + c.extension)) skipped.push(p);
    }
  }
  return { site, groups, entries, skipped };
}
