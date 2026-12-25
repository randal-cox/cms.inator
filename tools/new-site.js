/* cms.inator: a new site, small but whole: its settings, roles, first pages, and what Cloudflare needs. Most of it is the
   demo's own files, copied as they are now, so the two can't drift apart. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugFrom } from '../src/editor/entry.js';

const HERE = fileURLToPath(new URL('../', import.meta.url)), demo = f => fs.readFileSync(path.join(HERE, 'demo', f), 'utf8');
/** Change the demo's text, and stop if it no longer says what we expect, rather than hand out a half-changed file. */
function change(file, ...pairs) {
  return pairs.reduce((text, [from, to]) => { if (!text.includes(from)) throw new Error(`demo/${file} no longer has "${from}", so tools/new-site.js needs a look.`); return text.replaceAll(from, () => to); }, demo(file));
}
const quote = s => JSON.stringify(s);
/** A path to type in a shell. */
export const typed = p => (/^[\w./-]+$/.test(p) ? p : `'${p.replaceAll('\'', '\'\\\'\'')}'`);

/**
 * @param {{ title: string, by: string, repo?: string|null, ours: string }} o  `by`: whoever writes first. `repo`: its
 *   repository, as owner/name. `ours`: the way from the site's folder to cms.inator's.
 * @returns {Map<string, string>} the site's files.
 */
export function newSite({ title, by, repo = null, ours }) {
  const line = (what, v) => { const s = String(v ?? '').trim(); if (!s || s.length > 100 || /\p{C}/u.test(s)) throw new Error(`Say ${what}, on one line.`); return s; };
  title = line('what the site is called, with --title "Its name"', title); by = line('who writes on it first, with --by "Their name"', by);
  if (repo !== null && !/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/.test(repo)) throw new Error('--repo is the site\'s GitHub repository, as owner/name.');
  const person = slugFrom(by); if (!person) throw new Error('That name has no letters to make an address from.');
  // Cloudflare's names and addresses take plain letters only.
  const short = title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50).replace(/^-+|-+$/g, '') || 'my-site', cli = `node ${typed(`${ours}/tools/cli.js`)}`;
  const cms = change('cms.yml', ['  series: "/series/{slug}/"\n', '  series: "/series/{slug}/"\n']);
  const files = {
    'cms.yml': cms.slice(0, cms.indexOf('github:\n')) + (repo ? `github:\n  owners: [${quote('@' + repo.split('/')[0])}]\n` : '# Who GitHub asks to review, once the site has a repository:\n# github:\n#   owners: ["@your-name"]\n'),
    'admin/config.yml': change('admin/config.yml', ['# The demo\'s collections', '# This site\'s collections'], ['example/demo-site', repo ?? `example/${short}`]),
    'worker.js': change('worker.js', ['// Low Water on Cloudflare Workers. docs/going-live.md says how to set it up; ./bin/serve needs none of this.', '// This site on Cloudflare Workers. cms.inator\'s docs/going-live.md says how to set it up.'], ['\'../src/server/worker.js\'', `'${ours.replace(/['\\]/g, '\\$&')}/src/server/worker.js'`]),
    'wrangler.jsonc': change('wrangler.jsonc', ['low-water', short], ['../migrations', quote(`${ours}/migrations`).slice(1, -1)], ['see docs/going-live.md', 'see cms.inator\'s docs/going-live.md']),
    '.gitignore': '# .cms-inator holds restricted articles, and .dev.vars holds keys. Never commit either.\n.cms-inator/\n.dev.vars*\n.env*\n.wrangler/\nnode_modules/\n.DS_Store\n',
    ...Object.fromEntries(['contributors', 'curators', 'members', 'writers'].map(g => [`content/groups/${g}.yml`, demo(`content/groups/${g}.yml`)])),
    'content/groups/admins.yml': change('content/groups/admins.yml', ['[curators, studio]', '[curators]']),
    'content/settings/site.yml': `title: ${quote(title)}\ntagline: ${quote('A new site')}\ndescription: ${quote(`${title}, a new site.`)}\nfooter: ${quote(`${title}, by ${by}`)}\n`,
    [`content/people/${person}.yml`]: `name: ${quote(by)}\nrole: Editor\n`,
    'content/tags/news.md': '---\ntitle: News\nsummary: What\'s new here.\n---\n',
    'content/pages/about.md': `---\ntitle: ${quote(`About ${title}`)}\nmenu: true\n---\n\nSay here who you are, and what the site is for.\n`,
    'content/articles/hello.md': `---\ntitle: Hello\nexcerpt: The first article. Change it, or take it off the site.\npublished: ${new Date().toISOString().slice(0, 10)}\nauthors: [${quote(person)}]\ntags: [news]\n---\n\nThis is the first article. Sign in, press **Edit this page**, and make it yours.\n\n## What to change first\n\n- The site's tagline and menu, under Settings.\n- The About page.\n- Your own byline, with a line or two about you.\n`,
    'build.sh': `#!/bin/sh
# Build this site for the web, and check it's ready. It fetches cms.inator first where that isn't there, as on Cloudflare's builder.
# There, the build command is "sh build.sh", and the deploy command "npx wrangler deploy". cms.inator's docs/going-live.md says more.
set -eu
cd "$(dirname "$0")"

ORIGIN=https://${short}.example   # The site's address. Keep it the same as in wrangler.jsonc.
CMS=${typed(ours)}
CMS_BRANCH=main   # Which cms.inator to fetch: a branch, or a tag to stay on one release.

[ -d "$CMS" ] || git clone --quiet --depth 1 --branch "$CMS_BRANCH" "\${CMS_FROM:-https://github.com/randal-cox/cms.inator}" "$CMS"
cms() { node --disable-warning=ExperimentalWarning "$CMS/tools/cli.js" "$@"; }
cms check
cms ready --origin "$ORIGIN"
cms build .cms-inator/public --server .cms-inator/site.js --static site --render site/cms/host.js --origin "$ORIGIN"
cms leaks .cms-inator/public
`,
    'site/cms/host.js': change('site/cms/host.js', ['// What the demo site tells the entry editor', '// What this site tells the entry editor']),
    'site/cms/markdown-extras.js': demo('site/cms/markdown-extras.js'), 'site/cms/code.js': demo('site/cms/code.js'), 'site/cms/marked/marked.esm.js': demo('site/cms/marked/marked.esm.js'), 'site/cms/marked/LICENSE.md': demo('site/cms/marked/LICENSE.md'),
    'site/cms/work-list.js': '// The works writers here can cite, such as:\n//   { id: \'marsh-1987-tides\', note: \'Marsh 1987\', title: \'Tides and Timekeeping\', year: 1987, reference: \'Marsh, Edda (1987). Tides and Timekeeping. Slack Water Press.\' },\nexport const works = [\n];\n',
    'README.md': `# ${title.replace(/[\\`*_[\]<>#]/g, '\\$&')}

A site made with cms.inator, which these commands expect to find at \`${ours}\`. Run them in this folder.

Look at it, and try its CMS (at \`/cms/\`), on your own computer. Sign-in, email, and GitHub are simulated, so there's no account or key to set up:

\`\`\`sh
${cli} serve
\`\`\`

Nothing you do there is kept, unless you ask for what you publish to be written to these files:

\`\`\`sh
${cli} serve --keep
\`\`\`

Check the settings, roles, and entries:

\`\`\`sh
${cli} check
\`\`\`

To add kinds of entry, fields, roles, or private areas, see \`docs/changing-your-site.md\` in cms.inator.

\`build.sh\` is for putting it on the web, and stops until everything that needs is filled in. To do that, follow \`docs/going-live.md\` there. ${ours === '../cms.inator' ? 'Where' : `Where it says \`../cms.inator\`, use \`${ours}\`, and where`} it says \`my-site\`, use \`${short}\`.

| Where | What |
|---|---|
| \`content/\` | Articles, tags, people's bylines, pages, roles, and settings |
| \`admin/config.yml\` | Which kinds of entry there are, and their fields |
| \`cms.yml\` | Their addresses, and who may change what |
| \`site/cms/\` | How text becomes a page, and the works that can be cited |
| \`worker.js\`, \`wrangler.jsonc\`, \`build.sh\` | For Cloudflare |
`
  };
  return new Map(Object.entries(files));
}

/** Write a new site into a folder that's empty, or not there yet. A `.git` in it is fine. */
export function writeNewSite(folder, o) {
  const root = path.resolve(folder);
  if (fs.existsSync(root) && (!fs.statSync(root).isDirectory() || fs.readdirSync(root).some(f => !['.git', '.DS_Store'].includes(f)))) throw new Error(`${folder} isn't empty. Choose a new folder, so nothing there is overwritten.`);
  // From the real folders: a link on the way would make "../" lead somewhere else.
  let there = root, rest = ''; while (!fs.existsSync(there)) { rest = path.join(path.basename(there), rest); there = path.dirname(there); }
  const real = path.join(fs.realpathSync(there), rest); if (!path.relative(fs.realpathSync(HERE), real).startsWith('..')) throw new Error('Choose a folder outside cms.inator, which has only its own demo.');
  const files = newSite({ ...o, ours: path.relative(real, fs.realpathSync(HERE)).split(path.sep).join('/') });
  for (const [f, text] of files) { const full = path.join(root, f); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text, { flag: 'wx' }); }
  return { root, files };
}
