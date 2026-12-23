# Decisions to confirm

Reasonable guesses made while building, so work didn't have to stop. Randal can overturn any of them. The PRD's open
questions 6 to 8 were answered by recommendation on 23 Dec 2026 and are listed here too.

## Sign-in and access (day 1, 23 Dec 2026)

1. **Who is in which group lives in D1, not the repository** (question 6), since it names people. What a group *means*
   is a small file per group in `content/groups/`.
2. **One idea, not two.** The PRD has reader *groups* and writer *roles*. Here a group can have a gate, permissions, or
   both, so there is one list to manage, as KR's sign-in plan describes.
3. **`includes` reads downwards:** `curators` includes `contributors`, so a curator gets what contributors get. The
   PRD's example listed it the other way round.
4. **A gate inside a gate needs both groups.** The stricter reading, so nesting can't open anything.
5. **Definitions with a mistake stop the site from starting,** rather than being partly used.
6. **Google signs you in directly only for mailboxes Google itself runs.** Otherwise, and always for GitHub, the first
   sign-in also asks for one emailed code. After that, one click is enough. This is what makes "every way leads to the
   same person" safe, and gives everyone an email on file.
7. **Codes are eight digits,** last ten minutes, work only in the browser that asked, and allow five tries. At most
   five codes per address in 15 minutes.
8. **Sessions last 30 days.** Group changes work at once, not at the next sign-in.
9. **Anyone can make an account,** but it opens nothing until an admin adds a group.
10. **There is always one person who can manage people;** the last can't be removed.
11. **Our own simulator** (question 8), using the SQLite that comes with Node, so real SQL runs in the tests. Node still
    calls it experimental. Checking against Cloudflare's own runtime is still to do, before the first deployment.

## Still open

- **Which service emails the codes** (question 7). Nothing needs it until there's a real site.
- **The licence.** `yaml.js` came from draft.inator, which is MIT. This repository has none yet.
- **Setting up the first admin on a real site** needs a command. Not written yet.
- **Limits per visitor** (not only per address) on asking for codes: best done with Cloudflare's own rate limiting.
