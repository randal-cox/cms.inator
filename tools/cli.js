#!/usr/bin/env node
// cms-inator: checks and generated files for a site. Run it in the site's folder, or give --root.
import fs from 'node:fs';
import path from 'node:path';
import { accessFile, addressOf } from '../src/content/access.js';
import { codeowners } from '../src/content/codeowners.js';
import { findLeaks, isText } from '../src/content/leaks.js';
import { listFiles, readSite } from './read-site.js';
import { buildSite } from '../src/site/build.js';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = `cms-inator check                 the settings, groups, and every entry's visibility and editors
cms-inator access [--write]      access.json: which groups open which gate
cms-inator codeowners [--write]  .github/CODEOWNERS, from cms.yml and each entry's editors
cms-inator leaks <built folder>  anything restricted in the built site's public files
cms-inator build <folder> --origin <https://...> --render <module>
                                 the whole site, as files; nothing is written if anything restricted would leak

Without --write, a command fails if its file is out of date. --root <folder> says where the site is.`;

export function run(argv, { log = console.log } = {}) {
  const args = [...argv], take = name => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
  const root = path.resolve(take('--root') ?? '.'), origin = take('--origin'), renderer = take('--render'), write = args.includes('--write'), [command, folder] = args.filter(a => a !== '--write');
  const finish = (problems, fine) => { problems.forEach(p => log('✗ ' + p)); if (!problems.length) log('✓ ' + fine); return problems.length ? 1 : 0; };
  const generated = (file, text) => {
    const full = path.join(root, file), now = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (now === text) return finish([], `${file} is up to date.`);
    if (!write) return finish([`${file} is out of date. Run the same command with --write.`]);
    fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text);
    return finish([], `Wrote ${file}.`);
  };
  if (!['check', 'access', 'codeowners', 'leaks', 'build'].includes(command)) { log(HELP); return command && command !== 'help' ? 2 : 0; }
  try {
    const { site, groups, entries, skipped } = readSite(root);
    if (command === 'access') return generated('access.json', JSON.stringify(accessFile(groups), null, 2) + '\n');
    if (command === 'codeowners') { const { text, notes } = codeowners({ site, groups, entries }); notes.forEach(n => log('· ' + n)); return generated('.github/CODEOWNERS', text); }
    if (command === 'leaks') {
      if (!folder) throw new Error('Say which folder the built site is in.');
      const built = path.resolve(folder), every = listFiles(built), files = every.filter(isText).map(f => ({ path: '/' + f, text: fs.readFileSync(path.join(built, f), 'utf8') }));
      if (!files.length) throw new Error(`There are no pages in ${folder}, so there was nothing to check.`);
      return finish(findLeaks({ groups, entries, files, media: site.media, others: every.map(f => '/' + f) }), `No leaks found in ${files.length} files.`);
    }
    if (command === 'build') {
      if (!folder || !origin || !renderer) throw new Error('Say which folder to build into, --origin (the site\'s address), and --render (the module whose `options.render` turns text into HTML).');
      const out = path.resolve(folder), mark = path.join(out, '.cms-inator');
      // It empties the folder first, so only one it made itself.
      if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(mark)) throw new Error(`${folder} has files this didn't make. Choose an empty or new folder.`);
      return import(pathToFileURL(path.resolve(root, renderer)).href).then(({ options }) => {
        const kept = site.media && path.join(root, site.media.folder), pictures = kept ? (fs.existsSync(kept) ? listFiles(kept) : []).map(f => `${site.media.folder}/${f}`) : null;
        const { files, copies, problems } = buildSite({ pictures, site, groups, entries, render: options.render, now: Date.now(), origin: new URL(origin).origin });
        problems.push(...findLeaks({ groups, entries, media: site.media, others: [...copies.keys()], files: [...files].map(([p, text]) => ({ path: p, text })) }));
        if (problems.length) return finish(problems);
        fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(mark, '');
        fs.cpSync(fileURLToPath(new URL('../src/site/public', import.meta.url)), path.join(out, 'theme'), { recursive: true });
        for (const [p, text] of files) { const full = path.join(out, p); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); }
        for (const [to, from] of copies) { const full = path.join(out, to); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.copyFileSync(path.join(root, from), full); }
        return finish([], `Built ${files.size} files and ${copies.size} pictures into ${folder}.`);
      }).catch(e => finish([e.message]));
    }
    const problems = skipped.map(p => `${p}: the file's name can't be used in an address.`), people = new Set(entries.filter(e => e.collection.name === site.people).map(e => e.slug));
    for (const e of entries) {
      const { problem } = addressOf(groups, e.collection, e.slug, e.entry);
      if (problem) problems.push(`${e.path}: ${problem}.`);
      for (const f of ['authors', 'editors']) if (e.entry.unreadable.includes(f)) problems.push(`${e.path}: can't read "${f}".`);
      for (const x of [].concat(e.entry.values.editors ?? [])) if (!people.has(String(x)) && !groups.get(String(x))) problems.push(`${e.path}: "editors" names "${x}", who isn't a person or a group here.`);
    }
    return finish(problems, `${site.collections.length} collections, ${groups.list.length} groups, and ${entries.length} entries are sound.`);
  } catch (error) { return finish([error.message]); }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) process.exitCode = await run(process.argv.slice(2));
