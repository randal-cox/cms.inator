# cms.inator

A content layer for git-based static sites: a site's entries, the people who read and edit them, and who may do what.
It uses [draft.inator](https://github.com/randal-cox/draft.inator) to edit text. Early work; not released.

## Try it on your own computer

```sh
./bin/serve                            # the branch you're on
./bin/serve <branch> [page]            # another branch, and switch back when you stop
```

It checks for git and Node 22.13 or newer (offering to install what's missing), then opens a small invented site at
`http://localhost:4330/`. Sign-in, email, Google, GitHub, and the database are simulated: no account, key, or network.
People and groups start afresh each time. If the port is busy: `PORT=4331 ./bin/serve`.

`npm test` runs the tests, in about a second. There's nothing to install or build.

## Where things are

| Folder | What's in it |
|---|---|
| `src/content/` | Content rules that run anywhere: YAML, and groups as data |
| `src/server/` | The site's front door: sign-in, sessions, people, and gates. Runs on Cloudflare or Node |
| `src/sim/` | The local simulator. Never part of a deployed site |
| `migrations/` | The database, for Cloudflare D1 and the simulator alike |
| `demo/` | The invented site, with its groups in `demo/content/groups/` |

Guesses made along the way, for Randal to confirm or change, are in [docs/decisions.md](docs/decisions.md).
