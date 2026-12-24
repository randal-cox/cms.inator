# cms.inator

A content layer for git-based static sites: a site's entries, the people who read and edit them, and who may do what.
It uses [draft.inator](https://github.com/randal-cox/draft.inator) to edit text. Early work; not released.

## Try it on your own computer

```sh
./bin/serve                            # the branch you're on
./bin/serve <branch> [page]            # another branch, and switch back when you stop
```

It checks for git and Node 22.13 or newer (offering to install what's missing), then opens a small invented site at
`http://localhost:4330/`. It's **Low Water**, a small magazine. Sign-in, email, Google, GitHub, and the database are simulated: no account, key, or network.
People and groups start afresh each time. If the port is busy: `PORT=4331 ./bin/serve`.

The CMS is at `/cms/`. Sign in as anyone below; the code is at `/sim/mail`.

| Address | Who | What they can do |
|---|---|---|
| `ada@example.org` | Ada, admin | Everything, including people, roles, and settings |
| `cleo@example.org` | Cleo, editor | Change, approve, and publish anyone's work |
| `wren@example.org` | Wren, staff writer | Publish their own work |
| `colin@example.org` | Colin, contributor | Write drafts, and send them for review |
| `mia@example.org` | Mia, member | Read the members' articles |

The simulator's own pages are `/sim/mail` (the codes it "sent") and `/sim/github` (the drafts it saved).

## Start a site of your own

```sh
node tools/cli.js new ../my-site --title "Tide Notes" --by "Ana Reyes"
```

It makes a small, whole site in a new folder: settings, roles, a first article, and what Cloudflare needs. Then, in that folder, look at it
and try its CMS, with everything outside simulated as above:

```sh
node ../cms.inator/tools/cli.js serve
```

Add `--keep` to have what you publish written to the site's files. Its own README has the rest.

`npm test` runs the tests, in a few seconds. There's nothing to install or build.

## Where things are

| Folder | What's in it |
|---|---|
| `src/content/` | Content rules that run anywhere: groups, collections, who may see and edit, and the leak check |
| `src/editor/` | The entry editor (fields on top, draft.inator below) and an entry's history |
| `vendor/` | draft.inator, copied unchanged |
| `src/site/` | Builds a public site from the content: front page, articles, tags, people, search, and feeds |
| `src/server/` | The site's front door: sign-in, people, gates, and saving to GitHub. Runs on Cloudflare or Node |
| `src/sim/` | The local simulator. Never part of a deployed site |
| `tools/` | The `cms-inator` command. Run it alone for the list: `node tools/cli.js` |
| `migrations/` | The database, for Cloudflare D1 and the simulator alike |
| `demo/` | The invented site, with its groups in `demo/content/groups/` |

To add kinds of entry, fields, roles, and private areas: [docs/changing-your-site.md](docs/changing-your-site.md).
To put a site on the web: [docs/going-live.md](docs/going-live.md). Nobody has yet.
What WordPress and Joomla have that this does or doesn't: [docs/what-a-cms-needs.md](docs/what-a-cms-needs.md).
Guesses made along the way, for Randal to confirm or change, are in [docs/decisions.md](docs/decisions.md).
