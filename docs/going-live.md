# Going live on Cloudflare

How to put a site on the web with its sign-in and CMS. **Nobody has done this yet.** The
demo has run on Cloudflare's own runtime, on one machine: its database, files, email, and rate limits are Cloudflare's
local versions, and GitHub was our simulation. Google and GitHub sign-in have only met simulations. `./bin/serve` needs
none of this.

The commands below are for a site of your own, made with `cms-inator new` (see the README), and run in its folder. `../cms.inator` is where
cms.inator is, and `my-site` is the name in your `wrangler.jsonc`. For the demo itself, use `..` and `low-water`.

## What you need

| What | Why | Cost |
|---|---|---|
| A Cloudflare account, and a domain on it | Runs the site | Emailing codes to anyone needs the Workers Paid plan. Sending is in beta |
| A GitHub App, installed only on the site's repository | Saves drafts and publishes, for everyone | Free |
| A GitHub repository for the site, private if anything in it is for some readers only | Holds everything the site is made of | Free |
| A Google or GitHub sign-in | Optional. Email alone is enough | Free |
| On your computer: Node 22.13 or newer (it comes with `npx`), git, `openssl`, and GitHub's `gh` | Runs the commands here | Free |

Without the GitHub App the site can still be read, and people can still sign in, but nothing can be edited.

## Setting it up

Do these in the site's folder. Keys are typed into Cloudflare's own prompt: never into a file, a chat, or a command.

**First, put the site on GitHub.** Make an empty repository there, and write its name in `admin/config.yml`, as `repo: owner/name` under
`backend` (`cms-inator new --repo owner/name` does that from the start). Then:

```sh
git init -b main && git add -A && git commit -m "The site"
```
```sh
git remote add origin git@github.com:owner/name.git && git push -u origin main
```

**And sign in to Cloudflare from here.** It opens your browser:

```sh
npx wrangler login
```

Then:

1. **Make the database,** and put the id it gives in `wrangler.jsonc`.

   ```sh
   npx wrangler d1 create my-site
   ```

2. **Make its tables.** Run this again whenever cms.inator adds a file to `migrations/`.

   ```sh
   npx wrangler d1 migrations apply my-site --remote
   ```

3. **Set `ORIGIN` and `MAIL_FROM`** in `wrangler.jsonc`: the site's one address, starting with `https://`, and who the
   codes come from. Set the same `ORIGIN` at the top of `build.sh`, which makes the pages. The sender's domain has to be set up under Email Sending in Cloudflare.

4. **Make the GitHub App.** It needs to read and write *Contents* and *Pull requests*, and no webhook. If `main` is
   protected, it must be allowed to merge there. Then give Cloudflare its three values:

   ```sh
   npx wrangler secret put GITHUB_APP_ID
   ```
   ```sh
   npx wrangler secret put GITHUB_APP_INSTALLATION_ID
   ```
   ```sh
   npx wrangler secret put GITHUB_APP_KEY
   ```

5. **Make a secret for counting sign-in codes.** It scrambles who asked for one. Nobody needs to know it, and changing it later does no harm:

   ```sh
   openssl rand -hex 32 | npx wrangler secret put VISITOR_KEY
   ```

6. **Sign-in with Google or GitHub, if you want it.** Their return addresses are `<ORIGIN>/account/back/google` and
   `<ORIGIN>/account/back/github`. The values are `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or `GITHUB_CLIENT_ID`
   and `GITHUB_CLIENT_SECRET`, set the same way.

7. **Build and publish.**

   ```sh
   sh build.sh
   ```
   ```sh
   npx wrangler deploy
   ```

   `build.sh` checks the site, makes its pages, and looks through them for anything private. Its `ready` step reads `wrangler.jsonc`, and says if something isn't filled in or would open the private areas. Stop if it does.

8. **Make yourself the first admin,** with the address you'll sign in with. It does nothing if there's an admin already.

   ```sh
   npx wrangler d1 execute my-site --remote --command "$(node ../cms.inator/tools/cli.js first-admin you@example.org)"
   ```

9. **Set the rules on GitHub.** The CMS checks its own people, but anyone who can write to the repository can go round it
   unless GitHub stops them. Under Settings, Rules, for `main`: require a pull request with a review from code owners, block
   force pushes, and restrict deletions. Let only the site's App bypass that.

   GitHub learns who the code owners are from a file made from the site's roles. Say who they are on GitHub in `cms.yml` (there's an example at its end), then
   make the file, and commit and push it:

   ```sh
   node ../cms.inator/tools/cli.js codeowners --write
   ```

   If some entries are for certain readers only, the repository has to
   be private.

   Under Settings, General, for pull requests: keep *Allow merge commits* on, since that's how the CMS publishes, and *Automatically
   delete head branches* off. The CMS deletes its own branches, after checking that nothing was added to them meanwhile. A private
   repository on GitHub's free plan has no draft pull requests, so the CMS opens ordinary ones there. On GitHub, an unfinished draft then looks
   ready to merge: merge only from the CMS.

   Then check it, with GitHub's `gh` command signed in as you:

   ```sh
   node ../cms.inator/tools/cli.js github
   ```

   It only reads. Someone who manages the repository should run it, since GitHub shows others less.

10. **Check from outside that the private areas are closed.** It asks for their pages as a stranger would, needs no key, and is worth
    repeating after any change to how the site is served. Name every address the site answers at, including the `workers.dev` one if it's on:

    ```sh
    node ../cms.inator/tools/cli.js gates https://my-site.example
    ```

Then sign in, and add everyone else on the People page.

## A site that Cloudflare Access guards instead

Then our sign-in isn't what keeps the private areas closed, and Access has to be told who may open each. This prints the steps, from the
site's groups. `gates` checks the result the same way.

```sh
node ../cms.inator/tools/cli.js access --checklist https://my-site.example
```

## Trying it first, without an account

`npm run rehearse` runs the demo on Cloudflare's runtime on your own machine, from an empty database to a published
edit. It needs [Miniflare](https://www.npmjs.com/package/miniflare) 5, which cms.inator doesn't install. If you have it somewhere,
say where:

```sh
MINIFLARE_MODULE=/path/to/node_modules/miniflare/dist/src/index.js npm run rehearse
```

## Keeping it up to date

- **Build and publish again after every merge to `main`,** by a GitHub Action or Cloudflare's own builds. Until then,
  readers see the site as it was, and a changed role has no effect.
- **Let the site ask for a build when something scheduled is due.** Its day arriving changes no file, so nothing else starts one. Connect
  the Worker to the site's repository in Cloudflare, make a deploy hook for `main` (the Worker's Settings, Builds,
  [Deploy Hooks](https://developers.cloudflare.com/workers/ci-cd/builds/deploy-hooks/)), and give its address to the worker:

  ```sh
  npx wrangler secret put BUILD_HOOK
  ```

  The address is a key: anyone who has it can start builds. The worker looks every five minutes. If the build doesn't happen, it asks again
  after 15 minutes, after an hour, and then daily, and the dashboard lists what's due and not there yet. Any address starting with
  `https://` that starts a build when posted to will do. Without one, build at least daily.
- **Cloudflare's builder has only the site's own repository,** and a site made by `cms-inator new` expects cms.inator beside it. So its build
  has to fetch that first. The site's `build.sh` does: it fetches cms.inator if it isn't there, checks the site, builds it, and looks for
  leaks, and stops at the first problem, so nothing is deployed. In the Worker's Settings, Builds, make the build command `sh build.sh`
  and the deploy command `npx wrangler deploy`, and put the site's address in `build.sh` as well as in `wrangler.jsonc`. It fetches
  cms.inator's `main`, so a change there reaches the site at its next build. Name a tag in `build.sh` to stay on one release. This has
  been tried from fresh copies on one computer, **not on Cloudflare's builder.**

## What not to change

- **`run_worker_first` stays `true`.** Without it, Cloudflare serves the private areas to anyone.
- **`.cms-inator/site.js` is private.** It holds the restricted entries, for the CMS to use. It's in `.gitignore`, and
  the build refuses to put it among the public files.

## If something's wrong

- **The first admin's address was mistyped?** Run `first-admin` again with the right one. It works until someone who can manage
  people has signed in. Then take the wrong address out on the People page.
- **Taking "manage people" away from a role?** Wait for the site to build before removing an admin, since until then the old
  role still counts as able to take over.
- **"This site isn't set up yet"** means a setting is missing. `npx wrangler tail` shows which.
- **On the free plan,** a request may make 50 calls and use 10 ms of processor time. In the rehearsal, no page
  made more than 15 calls to GitHub. Calls to the database weren't counted. Measured on a Mac, a small site's
  pages take under 6 ms, but with a few hundred articles some go over 10. Cloudflare's own time will differ.
