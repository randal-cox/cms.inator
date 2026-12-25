# Changing your site

What's in a site made with `cms-inator new`, and how to change it. After any change here, run `check` (your site's README has the command). It says what's
wrong, and in which file. `serve` reads the files when it starts, so start it again to see what you changed.

| To change | Where |
|---|---|
| The name, tagline, menu, and footer | In the CMS: Settings |
| Roles, and what each may do | In the CMS: Roles. Or `content/groups/` |
| What kinds of entry there are, and their fields | `admin/config.yml` |
| Addresses, dates, and what a page shows | `cms.yml` |
| How the pages look | A stylesheet of your own (below) |

## Call something by another name

Change its `label` and `label_singular` in `admin/config.yml`. Leave its `name` alone: other files use that. So for "News" in place of "Articles":

```yaml
  - name: articles
    label: News
    label_singular: News post
```

If you do change a `name`, change it everywhere: in every `collection:` in `admin/config.yml`, and in `cms.yml`. If it was `articles`, `tags`, or `people`, say
in `cms.yml` which collection does that job now:

```yaml
articles: news
```

## Add a kind of entry

Say you want plants. In `admin/config.yml`, under `collections`:

```yaml
  - name: plants
    label: Plants
    label_singular: Plant
    folder: content/plants
    create: true
    fields:
      - { name: title, label: Name, widget: string, required: true }
      - { name: bed, label: Bed, widget: select, options: [North, South], required: true }
      - { name: planted, label: Planted, widget: datetime, time_format: false, required: false }
      - { name: image, label: Picture, widget: image, required: false }
      - { name: authors, label: Kept by, widget: relation, collection: people, value_field: "{{slug}}", display_fields: [name], multiple: true, required: false }
      - { name: visibility, label: Who can read it, widget: string, required: false }
      - { name: draft, label: Off the site, widget: hidden, required: false }
      - { name: body, label: Notes, widget: markdown }
```

Writers can add and change only what they're an author of. Without `authors`, only people who may edit others' work can write plants.

And in `cms.yml`, its address, and which fields its pages show. If `addresses:` or another of these is there already, add only the line under it:

```yaml
addresses:
  plants: "/plants/{slug}/"
show:
  plants: [bed, planted]
dates:
  plants: false
```

Each plant now has a page, `/plants/` lists them, and they're in the search, and the lists of their tags. They're in the menu too, unless you've
written out a menu under Settings: then add `/plants/` there. Without an address, a kind of entry
is only for the CMS. Fields not in `show` aren't on the page.

`dates` is about when an entry appears. The field called `published` does that: a date to come holds the entry back. If a kind of entry uses another field
for that, name it here, as in `plants: planted`. `false` says that its dates are only dates. Write a date as 2026-12-24.

For events, say which field has their day. They're on the site at once, listed as coming up and then as past, and the next three are on the front page:

```yaml
events:
  concerts: date
```

## Change how it looks

Make a stylesheet in `site/`, and name it in `cms.yml`. It comes after ours, so what it says wins. The colors are at the top of cms.inator's
`src/site/public/theme.css`, under names you can set again:

```yaml
style: /site.css
```
```css
:root { --accent: light-dark(#2f6f4f, #8fd0ad); }
```

A color has two values, for light and dark. Check that text in it can still be read on both.

## Fields

| `widget` | What it is |
|---|---|
| `string`, `text` | A line, or several |
| `markdown` | Text with formatting. The one called `body` is the entry's text |
| `number`, `boolean`, `datetime` | A number, a tick, or a day |
| `select` | One of its `options`, or several with `multiple: true` |
| `relation` | Other entries: give the `collection`, `value_field: "{{slug}}"`, and `display_fields` |
| `list` | Several short texts |
| `image`, `file` | From the site's pictures and files, in `static/uploads/`. On a page, that's `/uploads/name.jpg` |
| `hidden` | Kept, and not in the form |

A field has to be filled in unless it says `required: false`. `hint` is a line of help under it. This is
[Sveltia CMS's format](https://sveltiacms.app/en/docs/fields), and any other widget is left as it's written.

A few names mean something here: `title` (or `name`), `published`, `authors`, `tags`, `visibility` (who can read it), `draft` (off the site), `image`,
`excerpt`, and `order`.

## Roles, and private areas

A role is a file in `content/groups/`. Its file name is what entries call it.

```yaml
# content/groups/volunteers.yml
label: Volunteers
gate: /shed/
includes: [members]
may: [open-drafts]
```

- `gate` is a private area: pages for this role are under that address, and nobody else can open it. An entry goes there when its `visibility` names
  the role.
  Nobody else means admins too. If they should see it, add the role to what Admins `includes`, and to Curators for anyone who reviews its drafts.
- `includes` gives it everything those roles have.
- `may` is what it can do in the CMS: `open-drafts` (write), `edit-others`, `mark-ready`, `publish`, and `manage-people`. Leave it out for a role that only reads.

At least one role needs `manage-people`. In `cms.yml`, `needs` says which kinds of entry take a permission to change at all, such as `pages: edit-others`.
