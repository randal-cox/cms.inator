#!/usr/bin/env node
// cms-inator: checks and generated files for a site. Run it in the site's folder, or give --root.
import fs from 'node:fs';
import path from 'node:path';
import { wrongFields } from '../src/content/fields.js';
import { pictureLinks } from '../src/content/pictures.js';
import { accessFile, versionsOf } from '../src/content/access.js';
import { codeowners } from '../src/content/codeowners.js';
import { findLeaks, isText, unread } from '../src/content/leaks.js';
import { listFiles, readSite } from './read-site.js';
import { typed, writeNewSite } from './new-site.js';
import { listen } from '../scripts/listen.js';
import { importWordpress } from './import-wordpress.js';
import { firstAdmin } from './first-admin.js';
import { checkSettings } from './ready.js';
import { checkLinks } from './links.js';
import { checkGates, checklist } from './gates.js';
import { askWithGh, checkRules, readRules } from './github-rules.js';
import { visibilityOf } from '../src/content/entries.js';
import { parseYaml } from '../src/content/yaml-tree.js';
import { kindOf } from '../src/content/menu.js';
import { buildSite } from '../src/site/build.js';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = `cms-inator new <folder> --title "Its name" --by "Your name" [--repo owner/name]
                                 a new site, ready to look at and change
cms-inator serve [--port 4330] [--keep] [--no-open]
                                 the site on this computer, with sign-in, email, and GitHub simulated. --keep: write
                                 what's published to the site's files. Without it, nothing done there is kept
cms-inator import-wordpress <export.xml> [--uploads <folder>] [--drafts] [--addresses <file.csv>] [--write]
                                 posts, pages, tags, and authors from WordPress (Tools, Export, All content), as new
                                 entries. Only says what it would do, without --write. --uploads: a copy of its
                                 wp-content/uploads, for the pictures. --drafts: also what readers couldn't see, kept off
                                 the site. --addresses: writes each old address and its new one
cms-inator check                 the settings, groups, and every entry's visibility and editors
cms-inator access [--write]      access.json: which groups open which gate
cms-inator access --checklist <https://...>
                                 the steps for a site that Cloudflare Access guards instead of the CMS's sign-in
cms-inator gates <https://...>   whether the live site's private areas are closed. It asks for their pages as a stranger
                                 would. Name every address the site answers at, workers.dev included
cms-inator codeowners [--write]  .github/CODEOWNERS, from cms.yml and each entry's editors
cms-inator leaks <built folder>  anything restricted in the built site's public files
cms-inator links <built folder>  whether the public pages' links to other sites still work. It asks those sites
cms-inator build <folder> --origin <https://...> --render <module> [--static <folder>] [--server <file>]
                                 the whole site, as files; nothing is written if anything restricted would leak.
                                 --static: more files to publish. --server: what the site's worker needs, written
                                 apart from the public files, because it holds the restricted entries too
cms-inator ready [--origin <https://...>]
                                 whether wrangler.jsonc is filled in, and keeps the private areas private
cms-inator github                whether GitHub's own rules hold for people who go round the CMS. Only reads, with
                                 GitHub's gh command, signed in as you
cms-inator first-admin <email> [--role <group>]
                                 the database commands that make someone the first admin (docs/going-live.md)

Without --write, a command fails if its file is out of date. --root <folder> says where the site is.`;

/** What the build copies from here into a site: where to, and from where. The first is for readers, the rest for the CMS. */
const SHIPPED = [['theme', 'src/site/public'], ['cms/app/editor', 'src/editor'], ['cms/app/content', 'src/content'], ['cms/app/draft', 'vendor/draft-inator']];

/** The simulator, only when it's wanted. Its database is Node's own SQLite, which Node warns is an experiment each time. That says nothing about the site. */
async function simulator() {
  const shown = process.listeners('warning'); process.removeAllListeners('warning');
  process.on('warning', w => { if (w.name !== 'ExperimentalWarning') shown.forEach(show => show.call(process, w)); });
  return import('./serve-site.js');
}

export function run(argv, { log = console.log, ask = askWithGh, get = fetch } = {}) {
  const args = [...argv], take = name => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
  const root = path.resolve(take('--root') ?? '.'), origin = take('--origin'), renderer = take('--render'), extra = take('--static'), server = take('--server'), uploads = take('--uploads'), addresses = take('--addresses'), role = take('--role'), title = take('--title'), by = take('--by'), repo = take('--repo'), port = take('--port'), write = args.includes('--write'), listed = args.includes('--checklist'), [command, folder, ...more_] = args.filter(a => !['--write', '--checklist', '--keep', '--no-open', '--drafts'].includes(a));
  const finish = (problems, fine) => { problems.forEach(p => log('✗ ' + p)); if (!problems.length) log('✓ ' + fine); return problems.length ? 1 : 0; };
  const generated = (file, text) => {
    const full = path.join(root, file), now = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (now === text) return finish([], `${file} is up to date.`);
    if (!write) return finish([`${file} is out of date. Run the same command with --write.`]);
    fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text);
    return finish([], `Wrote ${file}.`);
  };
  const told = notes => notes.forEach(n => log('· ' + n));
  const looked = paths => { const not = unread(paths); if (not.length) log(`· The leak check can't look inside ${not.length === 1 ? 'this file' : `these ${not.length} files`}, so check by hand: ${not.slice(0, 10).join(', ')}${not.length > 10 ? ', and more' : ''}`); };
  if (!['new', 'serve', 'check', 'access', 'gates', 'codeowners', 'leaks', 'links', 'build', 'ready', 'github', 'first-admin', 'import-wordpress'].includes(command)) { log(HELP); return command && command !== 'help' ? 2 : 0; }
  try {
    if (command === 'new') {
      if (!folder) throw new Error('Say which folder to make the site in.');
      const { root: made, files } = writeNewSite(path.resolve(root, folder), { title, by, repo });
      log(`✓ Made ${title.trim()}: ${files.size} files in ${folder}. Now, to look at it:\n  cd ${typed(folder)}\n  node ${typed(path.relative(fs.realpathSync(made), fileURLToPath(new URL('./cli.js', import.meta.url))))} serve`); return 0;
    }
    if (command === 'serve') {
      const at = Number(port ?? (process.env.PORT || 4330)), keep = args.includes('--keep'); if (!Number.isInteger(at) || at < 1 || at > 65535) throw new Error('--port is a number, such as 4331.');
      return simulator().then(({ startSite }) => startSite(root, { origin: `http://localhost:${at}`, keep, log, ...(extra && { statics: extra }), ...(renderer && { render: renderer }) })).then(site => { listen(site, { port: at, open: !args.includes('--no-open'), busy: `Port ${at} is in use. Try --port ${at + 1}.`, say: url => log(`✓ The site:  ${url}\n  Its CMS:   ${url}cms/\n\nSign in as any of these. The code is at ${url}sim/mail\n${site.who.map(([email, label]) => `  ${email}  ${label}`).join('\n')}\n\n${keep ? 'What you publish is written to this site\'s files. Drafts, people, and roles given here are gone when you stop.' : 'Nothing done here is kept. To have what you publish written to this site\'s files, add --keep.'}\nFiles you change yourself are read when it starts, so start it again to see them. Press Ctrl+C to stop.`) }); return 0; }).catch(e => finish([e.message]));
    }
    if (command === 'ready') return finish([...(readSite(root).site.repository.owner === 'example' ? ['admin/config.yml: the repository is still an example. Put the site\'s own there, as owner/name.'] : []), ...['wrangler.json', 'wrangler.toml'].filter(f => fs.existsSync(path.join(root, f))).map(f => `${f} is here as well as wrangler.jsonc, and might be used instead of it. Keep one.`), ...checkSettings(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'), { origin })], 'wrangler.jsonc is filled in, and keeps the private areas private.');
    const { site, groups, entries, skipped, strays } = readSite(root), whole = () => entries.map(e => ({ ...e, text: fs.readFileSync(path.join(root, e.path), 'utf8') }));
    if (command === 'import-wordpress') {
      if (!folder) throw new Error('Say which file WordPress exported.');
      return importWordpress({ root, site, groups, entries, file: path.resolve(folder), uploads: uploads && path.resolve(uploads), drafts: args.includes('--drafts'), write }).then(({ lines, moved }) => {
        lines.forEach((l, i) => log(i ? l : '✓ ' + l));
        if (addresses) { const cell = v => `"${(/^[=+@\t-]/.test(v) ? "'" : '') + v.replace(/"/g, '""')}"`; fs.writeFileSync(path.resolve(addresses), [['old', 'new'], ...moved].map(r => r.map(cell).join(',')).join('\n') + '\n', { flag: 'wx' }); log(`Wrote ${addresses}.`); }
        return 0;
      }).catch(e => finish([e.message]));
    }
    if (command === 'github') {
      const restricted = entries.filter(e => visibilityOf(e.entry).kind === 'groups' || versionsOf(groups, e.collection, e.slug, e.entry).versions.length > 1).length, { problems, advice } = checkRules(readRules(site.repository, ask), { base: site.repository.base, restricted });
      advice.forEach(a => log('• ' + a));
      return finish(problems, `GitHub's rules for ${site.repository.base} back up what the CMS checks.`);
    }
    if (command === 'first-admin') { log(firstAdmin({ groups, email: folder, role })); return 0; }
    if (command === 'gates' || (command === 'access' && listed)) {
      const origins = [folder, ...more_].filter(Boolean).map(a => { const u = URL.parse(a); if (!u || (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error(`"${a}" has to be a whole address, starting with https://.`); return u.origin; });
      if (!origins.length) throw new Error('Say the site\'s address, starting with https://.');
      if (command === 'access') { log(checklist(groups, origins)); return 0; }
      return checkGates({ groups, entries, origins, get }).then(({ problems, notes, asked }) => { told(notes); return finish(problems, `Nothing private was open, in ${asked} tries at ${origins.join(', ')}.`); }, e => finish([e.message]));
    }
    if (command === 'access') return generated('access.json', JSON.stringify(accessFile(groups), null, 2) + '\n');
    if (command === 'codeowners') { const { text, notes } = codeowners({ site, groups, entries }); told(notes); return generated('.github/CODEOWNERS', text); }
    if (command === 'links') {
      if (!folder) throw new Error('Say which folder the built site is in.');
      const built = path.resolve(folder); if (!fs.existsSync(built)) throw new Error(`${folder} isn't there. Build the site into it first.`);
      const pages = listFiles(built).filter(f => f.endsWith('.html')).map(f => ({ path: '/' + f, text: fs.readFileSync(path.join(built, f), 'utf8') }));
      if (!pages.length) throw new Error(`There are no pages in ${folder}, so there was nothing to check.`);
      return checkLinks({ files: pages, gates: groups.list.filter(g => g.gate).map(g => g.gate), get }).then(({ problems, notes, asked }) => { told(notes); return finish(problems, asked ? `None of ${asked} links to other sites is known to be broken.` : 'There are no links to other sites.'); }, e => finish([e.message]));
    }
    if (command === 'leaks') {
      if (!folder) throw new Error('Say which folder the built site is in.');
      const built = path.resolve(folder); if (!fs.existsSync(built)) throw new Error(`${folder} isn't there. Build the site into it first.`);
      const all = listFiles(built);
      // The CMS's own files, copied in by the build, have made-up addresses in their comments. Only a copy that's still exactly ours is passed over.
      const isOurs = f => { const [to, from] = SHIPPED.find(([to]) => f.startsWith(to + '/')) ?? []; if (!to) return false; const own = fileURLToPath(new URL(`../${from}/`, import.meta.url)) + f.slice(to.length + 1); return fs.existsSync(own) && fs.readFileSync(own).equals(fs.readFileSync(path.join(built, f))); };
      const every = all.filter(f => !isOurs(f)), files = every.filter(isText).map(f => ({ path: '/' + f, text: fs.readFileSync(path.join(built, f), 'utf8') }));
      if (!files.length) throw new Error(`There are no pages in ${folder}, so there was nothing to check.`);
      looked(every);
      return finish(findLeaks({ groups, entries: whole(), files, media: site.media, others: every.map(f => '/' + f) }), `No leaks found in ${files.length} files.`);
    }
    if (command === 'build') {
      if (!folder || !origin || !renderer) throw new Error('Say which folder to build into, --origin (the site\'s address), and --render (the module whose `options.render` turns text into HTML, and whose `works` it can cite).');
      const out = path.resolve(folder), mark = path.join(out, '.cms-inator');
      // It empties the folder first, so only one it made itself.
      if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(mark)) throw new Error(`${folder} has files this didn't make. Choose an empty or new folder.`);
      const apart = server && path.resolve(server), within = apart && path.relative(out, apart);
      if (apart && within !== '..' && !within.startsWith('..' + path.sep)) throw new Error('--server has to be outside the public folder. It holds the restricted entries.');
      const more = extra ? listFiles(path.resolve(root, extra)).map(f => [f, path.join(path.resolve(root, extra), f)]) : [];
      return import(pathToFileURL(path.resolve(root, renderer)).href).then(({ options, works, cite }) => {
        const kept = site.media && path.join(root, site.media.folder), pictures = kept ? (fs.existsSync(kept) ? listFiles(kept) : []).map(f => `${site.media.folder}/${f}`) : null;
        const made = Date.now(), { files, copies, problems, notes } = buildSite({ pictures, site, groups, entries, render: options.render, works, cite, now: made, origin: new URL(origin).origin });
        told(notes); looked(more.map(([f]) => f));
        problems.push(...findLeaks({ groups, entries: whole(), now: made, media: site.media, others: [...copies.keys(), ...more.map(([f]) => '/' + f)], files: [...[...files].map(([p, text]) => ({ path: p, text })), ...more.filter(([f]) => isText(f)).map(([f, from]) => ({ path: '/' + f, text: fs.readFileSync(from, 'utf8') }))] }));
        for (const [f] of more) if (files.has('/' + f) || copies.has('/' + f) || /^(theme|cms\/app)\//.test(f)) problems.push(`${extra}/${f} has the same address as something the build makes.`);
        if (site.style && !more.some(([f]) => '/' + f === site.style)) problems.push(`cms.yml says the site's stylesheet is ${site.style}, which isn't in ${extra ?? 'a folder given with --static'}.`);
        if (problems.length) return finish(problems);
        fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(mark, '');
        fs.cpSync(fileURLToPath(new URL('../' + SHIPPED[0][1], import.meta.url)), path.join(out, SHIPPED[0][0]), { recursive: true });
        for (const [f, from] of more) { const full = path.join(out, f); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.copyFileSync(from, full); }
        if (apart) {
          for (const [to, from] of SHIPPED.slice(1)) fs.cpSync(fileURLToPath(new URL('../' + from, import.meta.url)), path.join(out, to), { recursive: true });
          const text = f => fs.readFileSync(path.join(root, f), 'utf8'), cms = parseYaml(text('cms.yml'));
          fs.mkdirSync(path.dirname(apart), { recursive: true });
          fs.writeFileSync(apart, `// Made by cms-inator build. Private: it holds the restricted entries. Never publish or commit it.\nexport default ${JSON.stringify({ at: new Date(made).toISOString(), cms, config: parseYaml(text(cms?.config ?? 'admin/config.yml')), groups: groups.definitions, entries: entries.map(e => ({ collection: e.collection.name, slug: e.slug, text: text(e.path) })) })};\n`);
        }
        for (const [p, text] of files) { const full = path.join(out, p); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); }
        for (const [to, from] of copies) { const full = path.join(out, to); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.copyFileSync(path.join(root, from), full); }
        return finish([], `Built ${files.size} files and ${copies.size} pictures into ${folder}.`);
      }).catch(e => finish([e.message]));
    }
    const problems = skipped.map(p => `${p}: the file's name can't be used in an address.`), people = new Set(entries.filter(e => e.collection.name === site.people).map(e => e.slug));
    for (const e of entries) {
      const { problem } = versionsOf(groups, e.collection, e.slug, e.entry);
      if (problem) problems.push(`${e.path}: ${problem}.`);
      for (const f of ['authors', 'editors']) if (e.entry.unreadable.includes(f)) problems.push(`${e.path}: can't read "${f}".`);
      for (const x of [].concat(e.entry.values.editors ?? [])) if (!people.has(String(x)) && !groups.get(String(x))) problems.push(`${e.path}: "editors" names "${x}", who isn't a person or a group here.`);
    }
    if (site.style && !fs.existsSync(path.join(root, extra ?? 'site', site.style))) problems.push(`cms.yml: "style" says ${site.style}, but there's no ${extra ?? 'site'}${site.style}.`);
    [...site.advice, ...strays].forEach(a => log('• ' + a));
    const chief = groups.list.filter(g => groups.permissions([g.id]).includes('manage-people'));
    for (const g of groups.list) if (g.gate && !chief.some(a => groups.mayRead(g.gate, [a.id]))) log(`• Nobody who manages people can open ${g.gate}, or see what's in it. If they should, add "${g.id}" to what ${chief[0]?.label} includes.`);
    for (const x of site.collections) if (kindOf(x, site.collections).startsWith('+') && x.address && x.create && !x.needs && !x.fields.some(f => ['authors', 'author', 'editors'].includes(f.name))) log(`• ${x.label} have no "authors" field, so only people who may edit others' work can write them. To let writers, add one.`);
    if (site.media) for (const e of entries) for (const [, f] of fs.readFileSync(path.join(root, e.path), 'utf8').matchAll(pictureLinks(site.media.address))) { let own = f; try { own = decodeURI(f); } catch { /* as written */ } if (![f, own].some(x => fs.existsSync(path.join(root, site.media.folder, x)))) log(`• ${e.path}: ${site.media.address}/${own} isn't there. It would be ${site.media.folder}/${own}.`); }
    const there = new Set(entries.map(e => `${e.collection.name}/${e.slug}`)), odd = entries.filter(e => !e.entry.values.trashed).flatMap(e => wrongFields({ ...e, has: (c, slug) => there.has(`${c}/${slug}`) }).map(w => `${e.path}: ${w}`));
    odd.slice(0, 20).forEach(o => log('• ' + o)); if (odd.length > 20) log(`• And ${odd.length - 20} more like these.`);
    // What a build would leave out. The pages themselves aren't made, so this needs no renderer.
    told(buildSite({ site, groups, entries, render: () => '', now: Date.now(), origin: 'https://example.org', lazy: true }).notes);
    return finish(problems, `${site.collections.length} collections, ${groups.list.length} groups, and ${entries.length} entries are sound.`);
  } catch (error) { return finish([error.message]); }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) process.exitCode = await run(process.argv.slice(2));
