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
  const read = f => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { throw new Error(e.code !== 'ENOENT' ? e.message : f === 'cms.yml' ? 'There\'s no site here: no cms.yml. Run this in the site\'s folder, or say which with --root.' : `${f} isn't there.`); } };
  const yaml = f => { try { return parseYaml(read(f)); } catch (e) { throw new Error(`${f}: ${e.message}`); } };
  const cms = yaml('cms.yml'), site = createSite(cms, yaml(cms?.config ?? 'admin/config.yml'));
  const group = (file, id) => { try { return parseGroup(id, read(file)); } catch (e) { throw new Error(`${file}: ${e.message}`); } };
  if (!fs.existsSync(path.join(root, site.groupsFolder))) throw new Error(`cms.yml says the roles are in ${site.groupsFolder}, which isn't there.`);
  const files = listFiles(path.join(root, site.groupsFolder)).filter(f => /^[^/]+\.yml$/.test(f));
  const groups = createGroups(Object.fromEntries(files.map(f => [f.slice(0, -4), group(`${site.groupsFolder}/${f}`, f.slice(0, -4))])));
  const entries = [], skipped = [];
  for (const c of site.collections) {
    if (!fs.existsSync(path.join(root, c.folder))) continue;
    for (const f of listFiles(path.join(root, c.folder)).filter(f => !f.split('/').some(s => s.startsWith('.')))) {
      const p = `${c.folder}/${f}`, at = site.entryAt(p);
      if (at?.collection === c) entries.push({ ...at, path: p, entry: readEntry(c, read(p)) }); else if (p.endsWith('.' + c.extension)) skipped.push(p);
    }
  }
  // A folder of entries beside the ones in use, that no collection names: its collection may have the wrong folder.
  const beside = [...new Set(site.collections.map(c => path.dirname(c.folder)).filter(d => d !== '.'))], isUsed = f => [...site.collections.map(c => c.folder), site.media?.folder].some(u => u && (u === f || u.startsWith(f + '/') || f.startsWith(u + '/')));
  const strays = beside.filter(d => fs.existsSync(path.join(root, d))).flatMap(d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).filter(x => x.isDirectory() && !x.name.startsWith('.')).map(x => `${d}/${x.name}`)).filter(f => !isUsed(f) && listFiles(path.join(root, f)).some(x => /\.(md|ya?ml)$/.test(x)));
  const none = site.collections.filter(c => !fs.existsSync(path.join(root, c.folder)));
  return { site, groups, entries, skipped, strays: strays.map(f => `${f} has files, but no collection has it as its folder, so they aren't on the site.${none.length ? ` These have a folder that isn't there: ${none.map(c => `${c.label} (${c.folder})`).join(', ')}.` : ''}`) };
}
