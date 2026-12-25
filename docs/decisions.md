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

## Saving, and who may edit what (day 2, 23 Dec 2026)

12. **The site describes itself in two files:** Sveltia's own `admin/config.yml`, read unchanged, and a short `cms.yml`
    for the rest (where groups are, which collection is people, page addresses, and GitHub names for CODEOWNERS).
13. **A strict YAML reader of our own** for those files, so there's no package to install. It refuses what it doesn't
    understand, naming the line.
14. **Contributors edit only their own entries:** where they're in `authors` or `editors`, or it's their own page.
    Curators edit others'. A new entry must name its writer as an author.
15. **An unreviewed draft can't widen access.** Who may open or edit is judged by the published entry and the draft
    together, and both must allow it.
16. **A restricted entry looks like one that doesn't exist** to people who can't open it.
17. **Commits carry the person's name and a made-up address** (`<id>@users.noreply.<site>`), never their real email.
    Someone with no name must add one before saving.
18. **An admin links an account to a person's public page,** since that lets them edit it.
19. **Whoever can edit groups can open any gate,** so the site refuses to start unless that collection needs
    `manage-people`. A change that would break the groups can't be saved.
20. **A restricted page lives behind its group's gate:** `/curators/essays/x/`. If an entry names several groups, one gate
    must open for exactly those; otherwise the check says so.
21. **The leak check** looks for restricted pages, links, addresses in sitemaps, feeds, and search indexes, and any eight
    words in a row from a restricted entry. Links to a gate's front page are allowed. It can't read text inside images
    or PDFs.
22. **An old branch left after merging starts afresh,** unless it holds work that never reached a pull request.

## The entry editor (day 3, 23 Dec 2026)

23. **draft.inator is copied in unchanged** (`vendor/draft-inator`, with its commit noted).
    The demo's preview uses a copy of marked, from draft.inator's demo. Nothing is installed.
24. **A site tells the editor about itself in one file,** `/cms/host.js`: how it renders Markdown, its images, and the
    works it can cite.
25. **"Who can read it" and "Also edited by"** are chosen from the site's own groups and people, not typed.
26. **A new entry's address comes from its title,** can be changed until the first save, and is then fixed, because moving
    a page breaks links to it.
27. **Unsaved work is kept in the browser** until it's saved or discarded, and offered next time. On a shared computer,
    someone else could find it there.
28. **If someone else saved first,** nothing is overwritten. You can copy your text, or load theirs with yours kept to
    restore. A side-by-side comparison comes with history.
29. **People see the entries they can only read,** marked "read only", and are offered new entries only where saving one
    could work.

## History, comparison, and restore (23 Dec 2026)

30. **A version is a saved commit to the entry's file:** the draft's first, then the site's, up to 100 of each. The page
    shows who and when, never Git's email or message.
31. **Older limits still hold.** If an old version was only for a group, people outside it can't read that version, even
    if the entry is public now.
32. **Restore saves the old text as a new draft version,** marked with where it came from. Nothing leaves the history, and
    it's refused if someone has saved since. It needs the same permission as editing.
33. **Fields are compared as fields, then text by paragraph and word.** "Show the file itself" gives the line-by-line view.

## Publishing, roles, and the demo magazine (23 Dec 2026)

34. **A draft moves through Draft, In review, and Approved,** kept as Sveltia's own three labels on its pull request.
    Changing an approved draft sends it back to review.
35. **Publish merges the pull request.** It needs `publish` and the right to edit that entry, is refused if the draft has
    changed since you looked, and is refused if it touches any other file. **This gives the GitHub App the right to
    merge to `main`.** Please check this one first.
36. **An editor may publish without a separate Approve.** Approving is for sites that want two steps.
37. **Taking an entry off the site** sets `draft: true` in it and publishes that. Nothing is deleted, and it can be put
    back. "Discard draft" closes the pull request; GitHub keeps its versions.
38. **A `published` date to come schedules an entry.** The simulator notices by itself. A real site will need a build at
    least daily.
39. **A new role, Staff writers,** may publish their own work and nobody else's.
40. **Roles are edited like any entry,** and hold once published. Giving a person a role works at once.
41. **Admins can add someone by email before they sign in.** No email is sent to them.
42. **cms.inator can build a whole site** (front page, tags, people, search, feeds), as `src/site/`. It's optional: KR
    keeps its own pages.
43. **Private areas have front pages listing what's inside,** and nothing public says those entries exist.

## Pictures (23 Dec 2026)

44. **A picture is uploaded inside an entry,** and saved in that entry's draft. Publishing the entry publishes it. The
    Pictures page lists them all, with where each is used, and what lacks alt text or a credit.
45. **JPEG, PNG, and WebP, up to 5 MB and 10 new ones a save.** No SVG, which can carry scripts. The browser shrinks
    photos to 2,400 pixels first.
46. **Location, camera, dates, and comments are removed on the server,** whatever the browser sent.
47. **A stored picture never changes.** Its name has its size and a fingerprint of its contents, so an old version of an
    entry keeps its own. A draft that changes or deletes a stored picture can't be published from the site.
48. **The public site gets only the pictures its pages use,** and a restricted entry's go behind the same gate. In a
    public repository, though, anyone can still see the files on GitHub, as with restricted text.
49. **Alt text, credit, and licence stay in the text, with each figure,** not in a second record beside the picture. The
    PRD asks for a record; this is simpler, and can become one. (173 gives most of what a record would.) Covers are treated as decoration, with no alt text.

## The You page and the menu (23 Dec 2026)

50. **The You page is at `/you/`,** with a tab at each address, and replaces the account page. `/account` leads there.
    No group can use `/you/` as its private area.
51. **Reading and Appearance work without signing in,** and stay in the browser: nothing is sent to the server. The tab
    is "Reading", not "Reading & citations", until public pages have citations to collect.
52. **"Save for later" isn't offered on restricted articles,** so their titles aren't left on a shared computer.
53. **People can download what we keep about them.** It has no one else's details: a role's history doesn't say who
    changed it. Closing your own account isn't built yet.
54. **The menu is a list in the site's settings,** which only admins can change. It holds pages here, or words and a
    secure address elsewhere. A page not everyone can see is left out and reported, so the menu can't reveal its title.
55. **The editor's colours still follow the device,** not the Appearance tab, because its styles are draft.inator's.

## Trash, new addresses, and several at once (23 Dec 2026)

56. **The trash is a mark on the entry** (`trashed`, with the day), not a deletion. It stays where it was, with its
    history and its address, and is also marked `draft`, so a site builder that doesn't know about the trash leaves it
    out too. Taking it out leaves it off the site until someone puts it back.
57. **The trash never empties itself,** and nothing here deletes an entry for good. Git would keep the text anyway.
58. **An entry's old addresses are kept in the entry** (`formerly`). Each becomes a small page that sends readers on,
    which works on any host. A restricted entry's are behind its gate. A new entry can take an old address over.
59. **Changing an address is published at once,** by someone who may publish that entry, and only with no draft waiting.
    The file is moved by a pull request that's merged straight away. The history follows it.
60. **An entry that others name can't move yet,** such as a tag in use. Everything that names it would have to change
    too. People's pages can't move, since accounts point at them by name.
61. **One change to several entries never publishes a draft.** One with a draft waiting is left alone, and the page says
    so. Up to 20 at a time: each takes about a dozen requests to GitHub, and Cloudflare limits those per page.

## Previews and notes (23 Dec 2026)

62. **A preview is the real page,** made by the same code as the site, as if the draft were published now. Anyone who may
    open the entry in the CMS can see it, at `/cms/preview/…`. Other restricted entries are left out unless that person
    could open them too.
63. **A preview shows what's saved,** so the Preview link saves first.
64. **Notes are about a draft as a whole,** between the people who may change it. They aren't comments on a passage:
    Hypothesis does that. The dashboard shows each draft's latest.
65. **Notes are kept in the database, not on GitHub,** where a public repository's pull requests are public. Someone
    working only on GitHub won't see them. Old ones are hidden when a draft ends, and are kept for now.
66. **No emails yet,** so a writer learns of a note from the dashboard. (Replaced by 93.)

## Removing people, and seeing what they can see (23 Dec 2026)

67. **Each person has a page for admins,** listing their roles, the private areas open to them, what they can change, and
    every restricted entry, with why. The same rules decide it as when they ask for themselves.
68. **Removing a person deletes what we keep about them:** name, emails and other ways to sign in, sessions, roles, and
    notes. The activity log keeps that it happened, without a name. It can't be undone.
69. **What they wrote stays,** and so do their byline, their public page, and their name in the site's history. An
    unfinished draft stays for others to finish.
70. **Anyone can close their own account,** without asking. The last person who can manage people can't leave or be
    removed.
71. **Removing isn't banning.** They can make a new account, which starts with no roles.

## Addresses in use, the activity log, and unused pictures (23 Dec 2026)

72. **Changing the address of something others use,** such as a tag, changes them all in the same commit. It's refused if
    the person may not change one of them, or if a draft uses it. People's addresses still can't change, since accounts
    point at them.
73. **The activity log covers content too:** who started, sent, approved, published, moved, tagged, or trashed what. On
    GitHub every merge is by the site's app, so this is the only record of who published. It leaves out what's done on
    GitHub, and each save (an entry's history has those).
74. **It's kept after someone is removed,** without their name. Each person's data download has their own part of it.
75. **Unused pictures can be deleted** by anyone who may publish others' work, up to 20 at a time. Drafts count as use.
    A picture named only in a site's own templates would look unused, but the build here never copies such pictures.
76. **Bringing back an old version brings back its pictures,** if they've been deleted since.

## Going live (23 Dec 2026)

77. **A site runs as one Cloudflare Worker,** which sees every request before any file is served. If a setting is missing
    it serves nothing, rather than a site without its gates. [going-live.md](going-live.md) has the steps.
78. **The server gets its copy of the content from the build,** in a private file apart from the public ones. A changed
    role or entry takes effect with the next build.
79. **Google is believed only about mailboxes it runs** (Gmail, and organizations on Google). Any other address, and every
    address from GitHub, is proven once with an emailed code.
80. **Codes are sent with Cloudflare's own email service,** which can now write to anyone, on the paid plan, in beta.
    Another service needs one small function. For Randal to confirm (question 7).
81. **One visitor may ask for five codes a minute,** counted by Cloudflare. (Since 140, a scrambled mark is stored for up to 15 minutes.)
82. **Public pages run only the site's own scripts and styles.** Pictures may come from any https address. A site can set
    its own policy: KR's would need to allow Hypothesis.
83. **The first admin is made by a database command,** which only the Cloudflare account's owner can run, and which does
    nothing once there's an admin.

## Citations (23 Dec 2026)

84. **Public pages show citations in words, with a list of sources,** and one page, `/sources/`, says which pages cite each
    work. It never names a work that only a restricted or unlisted entry cites.
85. **cite.inator still does this properly.** The version here is plain, and always reads as author and year. A site with
    cite.inator gives its own `cite` in its host file, and it's used instead. That hasn't been tried with cite.inator.

## After a review of the whole CMS (23 Dec 2026)

86. **If any line of an entry's fields can't be read, nobody can see the entry,** and the build stops and names the line.
    It might be the one that says who may see it. A near miss, such as `visiblity`, counts too,
    so a site can't have a field of its own called, say, `viability`.
87. **Nobody can take away their own right to manage people** by editing a role. Another admin can.
88. **Starting a draft never forces or deletes a branch.** If two people start one at the same moment, one is told, and
    neither loses anything.
89. **A change that GitHub won't merge leaves no draft behind,** if the CMS made that draft itself. It tries again first
    when GitHub is only busy.
90. **Restricted and unlisted people and tags have pages,** behind their gate or by address. Public pages don't name them.
91. **When someone is removed, the log forgets which byline was theirs.**

## Testing the editor (23 Dec 2026)

92. **The editor is tested on a small stand-in for a web page,** `test/page.js`, so there's still nothing to install. It
    covers what's saved, kept, and refused. How things look is still checked by eye, in a browser.

## Emails about drafts (23 Dec 2026)

93. **The CMS emails people about drafts.** Whoever can approve or publish a draft hears when it's waiting for them. Whoever
    is working on it hears when someone else approves, returns, publishes, or discards it, or leaves a note. Everyone
    gets both kinds until they turn one off, under Emails on their You page.
94. **An email says little:** the title, who did what, and a link. Never the text, or a note's words. If only some people
    may read the entry, not its title either. Nobody hears of an entry they couldn't open.
95. **Only people who have signed in are emailed,** as an address an admin typed may not be theirs.
96. **The same thing about the same entry isn't sent to someone twice in ten minutes.** A busy exchange of notes is one email.
97. **An email that can't be sent never undoes or blocks the work.** It isn't tried again. What's merged or closed on GitHub
    itself sends nothing.

## Cropping and turning pictures (23 Dec 2026)

98. **Cropping makes a new picture, for this entry only.** The original stays, and other entries that use it don't change.
    It's done in the writer's browser, under "Pictures here" in the editor.
99. **Until the page is closed, cropping again starts from the original,** and "Use the original" brings it back. After
    that the original is still in the library if it was ever published.
100. **A cropped picture keeps its figure's words:** alt text, caption, credit, and licence. A crop that removes what the
    alt text describes needs new words, and nothing checks that yet.

## Phones, keyboards, and screen readers (23 Dec 2026)

101. **Every CMS page fits a phone.** A wide table scrolls in its own box, from the keyboard too, and the page doesn't.
102. **After a move such as Publish, the editor says how it went** ("Published", "Scheduled", "Sent back to draft"), and the
    keyboard starts at the page's heading. After a form, it starts at the result or the error.
103. **A question such as "Move this to the trash?" starts the keyboard on Cancel,** so pressing Enter twice by mistake
    does nothing. Cancel puts it back where it was.
104. **`test/usable.test.js` checks the HTML of the site's, account, and CMS pages** for headings, names, labels, and a way past the
    menu. Contrast, sizes, and what the editor draws are checked in a browser. Nobody has yet tried it with a real
    screen reader or on a real phone.

## Checking before publishing (23 Dec 2026)

105. **Before a draft is sent for review, approved, or published, the editor points out what looks unfinished:** no text, a
    picture with no description, words like TODO, headings out of order, a link to nothing on the site or to a page some
    readers can't open, a link the site's Markdown would drop
    (www.example.org without https://), a source the site doesn't have, and a tag or byline that isn't on the site.
106. **It advises, and never blocks.** "Publish anyway" is always there, and if the check itself fails, publishing goes ahead.
107. **"To fix" lists the same for what's on the site or scheduled,** for the entries a person may change. Taking an article off the
    site shows up there as broken links in the others.
108. **The CMS doesn't check links to other sites,** as that would mean asking them (`cms-inator links` does, 246). A link to an article that's only scheduled counts
    as going nowhere until its day.
109. **Someone who can't read a private area isn't told whether a page in it exists,** only that some readers can't open the link.

## Rehearsing a deployment (23 Dec 2026)

110. **`npm run rehearse` runs the demo on Cloudflare's own runtime,** with no account or network. It uses a copy of Miniflare
    that's already on the machine, so cms.inator still has nothing to install. It isn't part of `npm test`.
111. **`cms-inator ready` checks `wrangler.jsonc` before a deployment.** Above all that `run_worker_first` is exactly `true`: with a
    list of paths, or without it, Cloudflare would give the private areas to anyone, and nothing of ours would run to stop it.
112. **Lists get every draft's text from GitHub in one question, not one by one.** With 13 drafts open, opening the
    editor took 100 calls. Saving and publishing still look at each entry by itself.

## Deleted entries, and who added what (23 Dec 2026)

113. **An entry deleted on GitHub can be found, read, and brought back.** The trash lists them, looking back through the last 50
    changes to that collection; an older one still opens by its address. It comes back as a draft, for someone to publish.
114. **Only people who may edit others' entries see deleted ones,** and only if they could open the last version. Someone may have
    deleted it for a reason, so its author has to ask an editor, and the page says to ask first.
115. **"Show who added what" says who saved words, never who composed them** (PRD, 6a). Moving, restoring, or bringing back a
    paragraph leaves it with whoever first saved it. It's worked out from the history each time, so nothing new is stored. What
    was pasted, or suggested by someone else, isn't recorded yet, and neither is who accepted it.
116. **It covers an entry's text, not its fields.** The history already shows who changed each field.

## The entry list (23 Dec 2026)

117. **Search looks through whole texts,** not only titles, and shows where the words are. Drafts are searched too, for people who
    could open them. A match in the title comes first.
118. **Each status is a link with its count,** as in WordPress. The counts follow the other filters.
119. **"To fix" is a filter as well as a page.** It checks what's on the site or scheduled, and yours to change, as that page does.
120. **A saved view is one person's own,** kept in the database (`0006_views.sql`), up to 30 each, and deleted with their account.
    Views shared by a team can come later, if anyone asks.
121. **"Everything" lists all the collections together,** without roles and settings, which have pages of their own. Changing several at
    once stays on each collection's own list, since what can be done differs.
122. **The leak check looks inside private areas too.** Each file is judged by who can open it, so a members' page is searched for
    editors' or studio text as a public page is. What its readers could read anyway doesn't count.
123. **Part of a text can be for some readers only** (PRD, 6b): `{access members}`, `{access otherwise}`, and `{access end}`, each on a line of its
    own. The wording is my guess. It doesn't clash with draft.inator's `{cite …}` or `{figure …}`, and differs from the desk's
    `{anonymous public:"…" | review:"…"}`, which suits a few words in a line. That kind isn't built.
124. **The text is chosen before anything is rendered.** The public page has only what everyone may read, and a fuller page is built behind
    each group's gate. Search, feeds, and lists use the version with the least in it. Someone in the group sees a link to the fuller page.
    The public page doesn't mention it: the site's script learns of it from a list behind the gate.
125. **A slip in a marker is refused, never shown.** Such a text can't be saved here, and if it arrives through GitHub, the build stops.
126. **Opening an entry in the CMS takes every group its parts name,** because whoever opens it reads the whole file. Its authors and people
    who manage people can always open it. So an editor outside a group can't edit or publish an entry with a part for that group.
127. **A group needs an area of its own to have a part,** and a part can't be for people who couldn't read the rest of the entry.
128. **An approval or a publishing is tied to the exact text it was about** (PRD, 6a), by the file's Git blob, in the database
    (`0007_decisions.sql`). "Show who added what" names the first of each on record for every paragraph, and says "partly" when a
    paragraph has changed since. An approval that was then sent back doesn't count. Merges made on GitHub itself leave no record here.
129. **What was pasted, and what a model suggested, isn't recorded.** (What's pasted is, since 166, and what readers suggest, since 167.) The editor would have to report it, so it needs draft.inator. Until
    then the history says that whoever saved words may not have composed them.
130. **Readers can keep citations:** an article's own, or any work in a list of sources, on the You page's "Reading & citations" tab. Like
    saved articles they stay in the browser, and aren't offered on restricted pages.
131. **"Cite this article" is a plain reference and BibTeX,** not a named style. cite.inator can do styles later. Names are kept whole,
    since which part is the family name isn't ours to guess.
132. **A preview and a check make only the pages they need,** not the whole site. A test holds those pages to what a full build makes.
    Processor time, measured on a Mac: under 6 ms for every page with the demo's 24 articles. With 424, most take 10 to 20 ms, and "To fix"
    about 55. The free plan's limit is 10 ms, so a site of that size needs the paid plan, which emailing codes to anyone needs anyway.
133. **An outside review of sign-in and roles** found nothing that lets someone become another person, gain a role, or open a gate on
    Cloudflare. It did find smaller mistakes, now fixed, each with a test (`test/standing.test.js`):
    - Two people can't have the same name, however it's written, and a change of name is noted. Names in the activity log lead to the account.
    - An admin who has never signed in doesn't count as someone who can take over, since the address may be mistyped.
    - Removing a way to sign in signs out the person's other browsers.
    - Someone can be taken out of a role whose file is gone, so they aren't back in it if it's made again.
    - Starting a Google or GitHub sign-in counts towards the visitor's limit.
134. **An outside review of who can read and change content** found no way for someone signed in to open or change an entry they shouldn't
    through the editor. It did find slips that would have published private text with every check passing. All are fixed, each with a
    test (`test/private-text.test.js`):
    - A `visibility` line that's indented by mistake, or under damaged `---` lines, now makes the entry private until it's put right, and
      the message names the line. So "visibility: poor", indented in a longer field, is refused too. That's the safer mistake.
    - A `{only members}` marker with a character in it that doesn't show is refused, and the message says so.
    - `draft: yes`, `Draft: true`, and the like hold an entry back. Only `draft: false`, or no draft at all, lets it out.
    - The leak check also reads descriptions, alt text, comments, more kinds of file, and Chinese, Japanese, and Thai. It names files it
      can't look inside, such as PDFs, for someone to check by hand.
135. **A site's own renderer has to escape pictures' descriptions.** The `marked` library puts them in as written, so one could add tags to the
    page. The demo's now escapes them. KR's should be checked before it uses this.
136. **An address's history stops where its file was deleted or moved away**, except for people who may edit others' work. Otherwise a new
    entry at an old address would show what used to be there.
137. **The server also decides who may start an entry**, by the rule the editor already used: people who may edit others' work, or an author, in a
    collection with authors or editors. So a staff writer can't make a new tag or byline.
138. **An entry that would stop the site from building isn't saved**, such as one for a role with no private area. The editor no longer offers those.
139. **An approval is for the text that was read.** If someone saves in that moment, the draft goes back to review.
140. **One visitor can't use up another person's sign-in codes** (Randal agreed, 23 Dec 2026). One visitor gets three codes for an address in 10
    minutes, and an address gets 15 in 15 minutes from everyone together. To count that, we keep the visitor's internet address and the email
    asked for, scrambled together with a secret key (`VISITOR_KEY`) that isn't in the database. The same visitor asking about two people leaves two marks
    that can't be matched. A mark is cleared within 15 minutes, by a clock on Cloudflare that runs every 5. That also clears unfinished
    sign-ins, which used to wait for the next one. Still possible: someone with five or more networks, or on the same one as the person.
141. **The calendar shows a draft's own date as "Planned",** since it counts only once the draft is published. If something on the site has a draft with
    another date, it's on both days. Dates are in UTC, as they are for publishing. Everyone who can open the CMS has the calendar, with only the
    entries they may open.
142. **A copy is as private as what it came from,** including parts for some readers only. Its author is whoever makes it. The date, the old addresses, "also
    edited by", and "feature on the front page" don't come along. Anyone who may open an entry may copy it, so a contributor can start from someone else's
    article. The copy doesn't say where it came from.
143. **Footnotes, tables, superscript, and subscript,** written as draft.inator writes them, on the site, in the preview, and in search. KR's
    renderer needs the same, which draft.inator's `docs/data-contract.md` describes.
144. **A footnote's note is as private as the place it's written.** A part for some readers has its own notes, written inside it, listed in its box, and
    numbered from 1. If such a part uses a note written outside it, the entry can't be saved or published, and the message says to move the note.
    It was "wherever the note is written" until a review on 23 December found several ways of writing one that made it public. A note nothing uses
    isn't on the page, and the writer is told. The writer is also told about a note that isn't read as one, and about public text that uses a note
    inside a private part.
145. **draft.inator is copied without Tidy view for now** (at 28c856e since 163). Tidy view (citations and figures as chips) needs CodeMirror, 280 KB that would
    be copied in here too. A new dependency is Randal's call. The plain text box works as before.
146. **A series is its own entry, which lists its articles in order.** Whoever may edit others' work can start one, as with tags. An article's page says
    which part it is, and leads to the parts before and after instead of the articles published around it. A site without a `series` collection
    has none of this.
147. **A part someone can't read isn't named or counted.** To the public, "After dark" has three parts. On the members' own fourth part it says
    "Part 4 of 4". The series page itself still shows members the public three. In the CMS, a part's address is visible to anyone who may open the
    series there, even if they can't open the part.
148. **"Download a copy" makes one file of one version, for one set of readers** (PRD, section 6). It holds its own pictures and has what those
    readers may read, no more. At the end it says which version it is, when that was saved, and who it's for. It names the authors, not who saved it.
    Whoever may open the entry in the CMS can make one. If the readers chosen don't fit that version, it's refused. It leaves out of the byline
    anyone whose own page is restricted, as the site does.
149. **A copy can't be called back.** A restricted one says so at the top, and so does an old version that was open to more people than the entry is now,
    or that has words from a part since kept for some readers.
    Downloads weren't in the activity log, since reading isn't either. Some are now: 196.
150. **Limits on a copy:** 25 pictures, and 15 MB of them. Pictures from other sites stay there, so they need a connection.
    Large pictures take more processor time than Cloudflare's free plan allows, about 15 ms for each MB on this Mac, so that needs the paid plan.
151. **Text that would stall or crash the Markdown renderer can't be saved.** One paragraph may have 300 square brackets and 1,000 asterisks or underscores,
    and a line may start 30 quotes or lists deep. Code doesn't count, and there's no limit on length here. If such text arrives through GitHub, the
    build names the entry and says why, instead of hanging.
152. **A bio, or any longer field with formatting, opens in an editor of its own** (PRD, S4.1). It's for fields with Sveltia's `markdown` widget, which
    the form used to leave as written. Fields with the `text` widget, such as a summary, stay plain. A site chooses by changing the widget in
    its `config.yml`; the demo's bios have changed.
153. **On the demo site, a formatted bio is the text of its person's page.** In lists, search, and descriptions it's plain words, cut at about 240
    characters. A host site's own templates have to do the same, KR's included. The checks before publishing read these fields too.

154. **A site keeps its own names.** `cms.yml` may say which collection is the main writing (`articles`), which holds the tags (`tags`), and which
    field is the day to appear (`dates`). Left out, they're `articles`, `tags`, and `published`, so nothing changes for a site that uses those.
    The roles are whichever collection sits in the `groups` folder. The rest keep fixed names: `authors`, `editors`, `visibility`, `draft`,
    `trashed`, and `formerly`. This adds to the site file, so it's Randal's to agree to.
155. **`check` points out a date the CMS isn't using,** since an entry dated next month would be public today. It's advice, not a mistake: the date could
    mean something else.
156. **The public pages built here work for any site's collections** (see 255). A site can still bring its own templates, as KR does.
    A second invented site, in `test/second-site.js`, tests the CMS part with different names.

157. **A chosen author, tag, or other entry links to its own page** (PRD, S4.2). It opens in a new tab, so nothing unsaved is left behind. An entry
    someone can't open, or one that isn't there, stays plain text.
158. **With no audience chosen, "Who can read it" says "Everyone"** rather than "None", which read as nobody.

159. **`cms-inator github` checks that GitHub's own rules back up the CMS** (PRD, S3): code owners must review, history can't be rewritten or the
    branch deleted, CODEOWNERS is sound, the site's App may merge, and a repository with restricted entries is private. It only reads,
    through GitHub's own `gh` command, so no key passes through cms.inator. What it isn't allowed to see counts as a problem, or is said, never passed over.
    It gives a checklist and doesn't set the rules itself: that's for whoever manages the repository.

160. **The newer draft.inator is in** (5689a5c): a menu bar, page, column, and section breaks, and citations written with `cue:`. Citations with the
    older `note:` are still read, and the editor rewrites one only when someone changes it.
161. **Breaks do nothing on a screen, and work on paper.** The editor's own preview shows them as marked lines. On the public page a section with columns
    is one column, which suits a phone, and prints in columns. A host site's own templates need to handle breaks too, KR's included, or the
    line shows as written.
162. **Printing an article prints the article:** no menus, tags, or suggestions, in dark ink whatever the reader's theme. Its sources stay.

163. **The newest draft.inator is in** (28c856e): tables with titles, captions, and styles; a Proofread view; and the events a site needs.
164. **Tables show on the public pages as draft.inator describes them.** One with a title or a label is numbered, in order. `{ref tab:tides}` reads
    "Table 2" and links to it, and `{ref fig:mask}` does the same for a picture with a label. Numbers are counted in what each reader gets, so a
    hidden table never leaves a gap. The check before publishing points out a mention of nothing, a label used twice, and a broken table.
    Equations still aren't drawn: that needs KaTeX. A host site's own templates need to handle `{table}` and `{ref}` too, KR's included.
165. **A part for some readers goes in at the cursor,** or around what's selected. Around a selection there's no `{access otherwise}`, so nothing meant to
    be replaced is published by accident. Where it can't be avoided, the check before publishing points out the sample words.
166. **History says which words were pasted, dragged in, or read from a file** (PRD 6a). Only places in an exact saved version are kept, in the
    database: not the words again, nor where they came from, nor who (the save says that). Fewer than five words don't count, nor does text moved
    within the entry. It's what one browser reported, so no mark means "not known". Proofread and imported citations aren't marked, since the
    editor reports those with the writer's own words mixed in. The word "pasted" is a fact, not a judgement: it's shown only in History.

167. **Readers can suggest an edit** (PRD 9 and 6a). Anyone signed in with a name can, on any page they can read: select some words, say what they should
    be, and why. It goes to whoever can edit the page, with the reader's name, and the page's authors get an email with none of the words. Nobody
    who isn't signed in can, which keeps out most spam. This doesn't replace comments: it's about fixing the page.
168. **An editor uses it, does it by hand, declines it, or answers it.** "Use it" changes only the words that differ, and only when it's sure which are
    meant. It counts as used with the next save, waits again if that draft is thrown away, and shows as "On the site" once published. History marks
    longer pieces as suggested by a reader.
169. **A reader sees what became of theirs** on the You page, with any answer, but not who decided. They can take one back while it waits.
    Suggestions are in the database only, go when the account is closed, and are limited to 5 waiting on a page, 20 in all, and 40 a day.
170. **"Use it" leaves a change alone when it isn't simple:** when a link, emphasis, a footnote, or a new paragraph is among the words, or the new words
    have braces, which could end a members-only passage early. It says so, and the editor makes the change by hand.
171. **A suggestion can't get stuck.** If its draft is merged or closed on GitHub, the next editor to open the entry settles it: on the site if the
    words are there, and waiting again if not.
172. **Suggesting never lets a reader use up the site's GitHub allowance.** Whether they may read the page is asked of the site as built. GitHub is only
    asked once a suggestion is kept, to work out who to email. One that's taken back is emptied at once, and counts towards the 40 for a day.
173. **A picture used again offers what was said about it before** (PRD 7, without a second record). Under "Pictures here", one press adds the
    description, credit, licence, and source it's missing, from the entry that says most about it. It never changes words that are there, skips
    captions, which belong to one text, and only offers words from entries the person can open. The Pictures page can list pictures credited in
    more than one way. A wrong credit still has to be put right in each entry; a record beside the picture would fix that, if you want one.
174. **After a crop, the editor is asked to check the description still fits.**
175. **The newest draft.inator is in** (7527804). Its own Export and Print are turned off, because "Download a copy" does those with the title, the site's
    design, and only what the chosen readers may see.
176. **`cms-inator gates` checks a live site's private areas from outside** (PRD 3), whoever guards them. It asks for each area, and up to 25 of its
    pages, signed out, some with their addresses written oddly. Anything it can't tell counts as a problem. It never signs in or needs a key.
177. **For Cloudflare Access there's a checklist to follow by hand,** not a script that changes the account. A script needs a token with rights over
    who can get in, so that waits for a yes (the PRD's third question).
178. **Someone sent to sign in is told why,** and someone who may not open a page sees who they're signed in as, and can switch. The words are the same
    whether or not a page is there, and name no group. The code page shows the address the code went to, to the browser that asked.
179. **`cms-inator new` makes a second site** (the PRD's last measure of success). It has five roles, an article, a tag, an About page, a byline,
    and the Cloudflare files. Most are the demo's own files, copied when it runs. It writes only into an empty folder.
180. **A site expects cms.inator in a folder beside it,** by a relative path, because there's no published package. Moving either one breaks
    that. Releasing cms.inator as a package would fix it, and is Randal's to decide.
181. **`cms-inator serve` runs any site's folder on this computer,** with one made-up person in each role. Nothing is kept, unless `--keep` is
    given: then what's published is written to the site's files. It never writes over a file changed there meanwhile, and puts its own version
    in `.cms-inator/not-written/`. Drafts, people, and roles given to them are lost when it stops.
182. **`leaks` passes over the CMS's own files in a built site,** while they're exactly ours. A comment in one had set off a false alarm.
183. **The site asks for its own build when something scheduled is due** (PRD, section 6). The worker's clock compares the time of the last build
    with each entry's date, and posts to a secret address, `BUILD_HOOK`, such as a Cloudflare deploy hook. It's optional. It asks at once, after 15
    minutes, after an hour, and then daily until a build happens. That's worked out from the time, so nothing is stored.
184. **The dashboard lists what's due and not on the site yet,** so a build that failed doesn't go unnoticed.
185. **A new site comes with `build.sh`,** which fetches cms.inator where it's missing, checks, builds, and looks for leaks. Any problem stops
    it, so an unready site isn't deployed. It fetches cms.inator's `main` until there are releases to name.
186. **The newest draft.inator is in, with its own versions turned off** (since changed: 188). Turned on, they'd add a second Save button beside ours, and keep
    unsaved writing in the browser after signing out. In the text's File menu, "Versions…" opens the entry's History page in a new tab.
187. **When two people's edits are merged, words mustn't change audience without someone deciding.** draft.inator is designing the merge, and
    `zonesOf` in `src/content/passages.js` tells it which words are for whom. Nothing uses it yet: a second save is still refused, as before.
    A text whose markers are broken counts as "unclear", so mending it while someone else adds to it asks too.
188. **Writers' automatic versions are kept on the server** (Randal, 23 Dec 2026: "Yes, keep them"). In the CMS only the writer sees them, and only
    while they may still change the article; not even an admin can. Whoever runs the database could read them there. They're never in the repository,
    a log, or an email. Deleting one really deletes it. All of them can be deleted on the You page, and they go with the account.
189. **How long they last** (a guess): automatic ones 30 days, and after a day only the last from each stretch of work; those made by saving 90
    days; ones with a name until their writer deletes them. The most is 5 MB an article and 25 MB a person, compressed.
190. **They hold the text, not the fields** such as the title or tags, because draft.inator edits only the text. Saving still keeps everything in
    the article's History. A new article's versions wait in the tab until its first save.
191. **Later writing that was never saved is pointed out** when the article is opened, on any computer, once. It's never put in by itself.
192. **When someone else saves first, the editor offers to put both changes together**, if they're in different paragraphs and different fields.
    If they aren't, it says what clashes, and works as before. Nothing is saved until the writer has looked it over, and it can be undone.
193. **It would rather refuse than guess.** A change to who can read an article is never combined, and text is combined only inside each part
    between the same `{only …}` lines, so words can't reach new readers that way. The same goes for two notes with one name, a paragraph both
    moved, and fields the editor can't read. draft.inator's merge can take over once it's released: it shows clashes side by side.
194. **draft.inator 0.5.0 is what's here**, and nothing had to change. It renames a citation's `note:` to `cue:`. Pages here read both, but
    cite.inator 0.6 takes the old one for a mistake, so To fix lists articles that still have it. Nobody's text is changed for them.
195. **More than 5,000 spaces or empty lines in a row can't be saved**, with a message saying where. Nobody writes that on purpose, and it can hold
    up whatever reads the text. It joins the limits on brackets, asterisks, and quotes inside quotes.
196. **The activity log notes copies of what isn't public:** drafts, what only some readers get, and earlier versions that were open to more people.
    Reading isn't noted, and nor is a copy of what anyone can read on the site. The download page says so before anyone downloads. Only those who
    manage people see the log. It's a guess that Randal wants this: it records what people here do, so they may not.
197. **draft.inator's newest is in** (0032661, after 0.5.0). Importing a Word file now brings its pictures too, and they're saved with the article.
    Where a caption is only a guess, the writer is asked.
198. **File → Document settings… is off for now.** Most of it is about equation numbers, and pages here don't draw equations (that needs KaTeX), so
    it would promise what readers don't get. A `document:` key somebody has written is kept as it is. When equations are drawn, pages can number
    them with draft.inator's own code.
199. **One rule for what counts as code**: draft.inator's, which follows CommonMark. Ours took a line such as "```x``` and more" for the start of a code
    block, and missed notes after it.
200. **Two tags can be combined into one** (a tag's More menu, "Combine with another…"). Every entry that has the first gets the second instead, the first's
    address sends readers on, and it goes to the trash with its words. It's one change on GitHub: all of it or none. It's for people who may publish, and
    change every entry it touches. Two tags for different readers can't be combined, so nothing moves from one audience to another.
201. **The tag list points out tags that look the same,** such as "Boat" and "Boats", by plain rules: case, accents, punctuation, spaces, and English
    plurals. It never combines them itself. Saved views that ask for a combined tag come up empty; nobody's views are changed for them.
202. **When two people change the same place, the writer can settle it side by side,** in draft.inator's merge view: theirs, yours, and what it was. Fields
    both changed, such as the title, are listed there too. Nothing changes until they accept, nothing is saved until they save, and it can be undone.
    Changes in different places still go together with one button (192).
203. **It still can't settle who may read the whole article.** If either person changed that, it's refused as before (193). Inside an article, the view
    shows who could read a passage with each choice, before the choice. In an article that only some may read, the rest of it is for "everyone who
    may read the entry".
204. **Find and replace works across the whole site,** from "Everything". It shows each place first, and people pick which entries to change, up to 20
    at a time. They all change in one commit, or none do. It publishes straight away, so it covers only what someone may publish: for a writer, that's their own.
205. **It changes only plain words.** Code, maths, addresses, HTML, and anything in braces (figures, citations, marks for some readers) are left, and the page
    says where. What's put in must be plain words too, so it can't make a link or change who reads something.
206. **An entry with a draft waiting isn't changed.** It's listed, to change in the draft or after. If anything picked has changed since the page was
    opened, nothing is changed.
207. **Public pages tell search engines what they are** (schema.org, as JSON-LD): the front page, each article, and each person. It says only what the page
    already shows. Restricted pages, ones reached only by link, and previews have none, and the leak check reads it.
208. **An article says when it was published, but not when it was last changed,** since the site doesn't keep that and a guess would be wrong.
209. **A WordPress site can move in** with `cms-inator import-wordpress`, from WordPress's own export file: posts, pages, tags and categories (both become tags),
    and authors. It's a command, not a page in the CMS, since it's done once and can add hundreds of files. It only adds files, never changes one, and says
    what it would do until it's given `--write`.
210. **What WordPress readers couldn't see stays out:** drafts, private posts, and ones behind a password. `--drafts` brings them, kept off the site, but anyone
    who can open the repository can read them. Emails, login names, passwords, and comments never come. An author shown by their login becomes "Author 2", to rename.
211. **Pictures come from a copy of the uploads folder** (`--uploads`), and lose what the camera added, such as the place. It never downloads anything.
    Without a copy, pages keep showing them from the old site, and it says so.
212. **Old addresses can be listed** (`--addresses`), old and new.
213. **`formerly` can hold a whole old address too,** such as `/2024/05/tying-up/`, from another site or another arrangement of this one. The WordPress import
    writes them. This adds to what an entry can store, so it's Randal's to agree to. Addresses with a question mark, such as `/?p=12`, can't be kept.
214. **An old address can't take over anything:** a page that's there now, the CMS, the pictures, or a private area. A restricted entry's whole old address
    isn't used at all, since a page saying "moved" would tell anyone that the entry exists.
215. **The import guesses old tag addresses** as WordPress makes them, `/tag/…/` and `/category/…/`, because the export doesn't say. A wrong guess only means nobody
    goes there.

216. **The CMS shows the site as it is on GitHub now,** not as it was last built, and says what the next build will change: "On the site at its next
    build", "Comes off at the next build". There's no View link to a page that isn't there yet.
217. **An approval is for the text that was read.** If the text has changed since, here or on GitHub, the draft is in review again. One approved on
    GitHub itself has no record here, so its label is trusted.
218. **A draft isn't published over a change made outside it.** If the entry changed on the site after the draft was started, publishing is refused, since
    GitHub would join the two line by line into something nobody has read. Opening the draft offers to bring them together (244).
219. **What was done is said to be done.** When GitHub or the database fails halfway, the message says which part happened. Trying again finishes it.
220. **A file that isn't UTF-8 is refused,** not opened with letters missing. It has to be converted on a computer first.
221. **Unsaved writing is kept for each tab,** and all of it is offered back. If someone else signs in on the same browser, a page left open can't save as them.
222. **The editor's fields fold into one line** that says who, when, and which tags, so the text comes first. Each browser remembers which way it was.
223. **New addresses have small letters, numbers, and single hyphens,** and can't differ from another only by capitals. Older ones still work.
224. **Making someone an admin asks first,** and so does an admin giving that up. Other role changes work at once and offer Undo.
225. **Adding a writer can make their page too.** It's published at once with only their name on it, since a writer needs a byline to start anything.
226. **The review queue** (`/cms/review`) shows waiting drafts one at a time, oldest first, with what each would change.
227. **Quick edit publishes straight away,** for a title, date, and tags of something already on the site. It's for people who may publish, and not while a
    draft is waiting.
228. **Search offers a near spelling** when it finds nothing. It compares letters; no language model is involved.

229. **A removed person's id leaves the logs too.** Git's history has that id beside their name, so any entry with it would lead back to them. The logs
    still show what happened, but not that one person did it all. Their name stays in Git's history, as the page for closing an account says.
230. **A change to a person and its log entry go through together,** or neither does. A name is compared with everyone else's again if another changed meanwhile.
231. **A way of signing in that's removed stops working at once,** even for someone halfway through using it.
232. **Text that another YAML reader could take for a date or a number is quoted,** as in a list of tags. A field that holds a date stays plain.
233. **A changed comment beside a field stops two people's edits from being joined by themselves,** since only values are compared and it could be lost.

234. **A date is read one strict way:** 2026-12-24, or with a time, as UTC if no zone is given. An entry whose date can't be read stays off the site, and To
    fix, `check`, and `build` say so. The rest of the site still builds.
235. **A menu item for a page not everyone can see is left out, with a note,** and no longer stops the build. To fix shows it to whoever can edit the settings.
236. **The leak check reads captions, titles, credits, and fields it can't parse.** Only something on the site now can excuse words shared with a private
    entry, so a draft can't. Licence text isn't searched, since it's the same everywhere.
237. **A byline leaves out an id with no public page.** A name written out in full stays.
238. **The site's header leads to the private areas a person can open.** One is a link by its own name; several are in one menu.
239. **Undated entries aren't in feeds,** since a feed has to say when each is from.
240. **Text runs whichever way its own language does.** There's still no language setting for a whole site.
241. **Reading time in Chinese and Japanese** counts 500 characters a minute. Heading addresses lose accents on Latin letters, and other scripts stay as they are.

242. **Moving in from WordPress drops an inner style rather than show a stray asterisk.** Where bold, italic, and struck-through text begin or end at the
    same spot in ways Markdown can't tell apart, the inner one goes and the words stay. Bold and italic over exactly the same words are both kept.

243. **Each picture has its own page**, from **Pictures**. It shows where the picture is used and what's said of it in each place. Its alt text, credit, licence,
    and source can be changed in up to 20 entries at once, in one change on GitHub: all of them, or none. Only entries on the site that the person may
    publish are offered. A field is filled in only where every place says the same, so nothing goes from one entry, perhaps a private one, to another unseen. One with a draft under way is named, and left alone. A field left empty changes nothing, so clearing one is done in the entry.
    Captions aren't offered, because each belongs to its own text. What's said still lives in each entry; a record per picture is still open (173).

244. **A draft can take in what changed on the site since it was started.** The editor says so when it's opened, and puts the two together where they're apart,
    or side by side where they clash. The writer looks it over and saves. That save is one commit that joins the draft's branch to the site as it is, so
    GitHub knows the draft has both, and it can be published. If what came in has been changed or taken out by then, it asks first. An approval has to be given again. If who can read it was changed on either side, it isn't
    done here: the draft is copied, discarded, and made again.

245. **`{access …}` is as private as `{only …}`.** draft.inator is moving to `{access members}`, `{access otherwise}`, and `{access end}`
    (its pull requests 132 and 134, which say it's Randal's choice). Until now the CMS took those lines for ordinary text, and would have
    shown the part to everyone. It now reads both. draft.inator's other forms, `{access case: …}` and one inside a sentence, stop an entry from
    being saved or built, since they aren't read here yet. The CMS writes `{access …}`: Randal's choice, passed on by the
    draft.inator session on 24 December. Entries that have `{only …}` still work.
    A marker inside a block of code is refused, as it's not clear where the part ends. Compared with draft.inator's own code on 900,000 made-up
    texts, the CMS never showed anything draft.inator keeps back. Some texts only draft.inator refuses: a stray `{` or an HTML comment
    round a marker, `{access end}` in a file with Windows line endings, and a few with badly indented code. The CMS reads those as written.
246. **`cms-inator links` finds links to other sites that no longer work.** Someone runs it, because it asks those sites. It reads only the
    pages anyone can read, says nothing about who's asking, and never asks an address on a private network. A page that's gone is a problem.
    One that moved, refused, or took too long is a note to look at.

247. **What to do with ticked entries shows only once something is ticked,** in a bar at the bottom of the window, so the list doesn't move and
    the bar stays in reach. A browser too old for this shows the bar all the time.
248. **In the review queue, something new shows its headings as headings.** The rest is as it's written; Preview shows the finished page. A text
    with a block of code in it is left as written, since `#` can mean something else there.

249. **The editor's top bar stays in sight while you write,** so Save and whether it's saved are always there. On a phone, or in a very short window, it
    scrolls away, since it would take too much of the screen.
250. **Signing out is on every one of a person's own pages,** and those pages speak of writing only to those who write.
251. **A reader who suggests a change to words that aren't on the page is asked about it first.** They can still send it. The page asks, not the server.

252. **Sending something back from the review queue needs a note,** so its writer knows why. Approving and publishing don't, and neither does "Back to
    draft" in the editor, which writers use for their own.
253. **After "Use it", a suggestion shows how the sentence now reads,** since the text may be out of sight and the editor can't be told to go to a place in it.

254. **A new site's dashboard says where to start:** its name and menu, a first article, the other people, and what each role may do. Only whoever can manage
    people sees it, and it goes once two articles are published. On your own computer, the admin has the name the site was made with.

255. **Every kind of entry with an address has public pages,** whatever it's called: a page each, a list, and a place in the menu, search, site map, and the
    lists of its tags and people. Its own fields are on the page only if `show` in `cms.yml` names them, since some may be notes for the CMS alone.
256. **`dates` in `cms.yml` can be one for each collection,** and `false` where dates are only dates. Named once for all, it no longer applies to a collection that
    hasn't that field, whose scheduled entries it would have published early.
257. **Fields left empty, choices that aren't in the list, and names of entries that aren't there are pointed out,** by `check` and on the To fix page. They
    don't fail the check or stop a save: a draft may be unfinished, and a choice may have been taken off the list since.
258. **A site can add a stylesheet of its own,** named by `style` in `cms.yml`, after ours. Nothing but the pages readers see uses it, so it can't break the CMS.
259. **`events` in `cms.yml` names the field with an event's day.** Its list says what's coming up and what's past, and the front page has the next three. An
    event is past the day after, counted in UTC, and the site asks for a build then.
260. **A new kind of entry with no `authors` can be written only by people who edit others' work.** That rule was there already. `check` now says so, rather
    than the rule being loosened. It also says when nobody who manages people can open a private area, which may be meant.
261. **A new site has no menu written out,** so its lists, and any kinds added later, are in it by themselves.

## Still open



- **Suggestions from readers (167):** should only some roles be able to, such as members?


- **How long to keep old notes.**
- **Undo, and getting anything back,** such as a discarded draft, and **"someone else is editing this".** Each needs a new table, so they wait for Randal.
- **Names must be different here** (see `people.js`). So someone signing up can find out that a name is taken, and with it who has an account.

- **Tidy view:** may CodeMirror (MIT) be copied in, as draft.inator has done? See 145.

- **Miniflare for everyday testing?** Randal chose it (PRD, question 8). So far it runs only in `npm run rehearse`, from a copy that's
  already on the machine. Making it the usual simulator would add cms.inator's first dependency, for development only.

- **A first real deployment,** to Randal's own Cloudflare account. Nothing here has run on the real services.
- **The licence.** `yaml.js` came from draft.inator, which is MIT. This repository has none yet.

