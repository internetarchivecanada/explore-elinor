# Explore Elinor: a study in reusable citations for the knowledge commons

**Please note that this mostly Claude creation is under active development and is not meant to be referenced or used.** 
This static website explores the Zotero collection "Elinor - under construction" (group "Wiki ReCite"): how
safe its citations are, whether they resolve to one work, and how far each work reaches into
editions and translations. Four English Wikipedia articles (Elinor Ostrom, Hannah Arendt,
Alan F. Westin, Amartya Sen) are the ways in. The data work (cleanup, linking, review) happens
in Zotero; this repo holds the site and the script that snapshots its data.

**Status (2026-11-23):** first working version of all five pages, under active development.
Part of the ReCite project: https://meta.wikimedia.org/wiki/WikiCite/ReCite, specifically these trials:
https://meta.wikimedia.org/wiki/WikiCite/ReCite/Trials

## The site

Plain HTML, CSS and JavaScript in `docs/`, no build step, served by GitHub Pages from `docs/`
on `main`. Every page shows an "Under development" ribbon.

| Page | File | What it shows |
|---|---|---|
| Home | `docs/index.html` | The collection, and a way in per article plus "Beyond Wikipedia" (search is a small field in the menu bar of every page) |
| Article | `docs/article.html?id=ostrom` | The preservation map: one tile per reference in article order (Ostrom), or per item (others) |
| Browse | `docs/browse.html` | Card catalog with search and filters (way in, Archive copy, type, language, flags); filters live in the URL |
| Work | `docs/work.html?key=KEY` | One record: preservation, resolution (which refs cite it), reach (its Related forms) |
| About | `docs/about.html` | Development warning, link to ReCite, where the data comes from |

All page code is in `docs/assets/app.js`; styles in `docs/assets/style.css`.

### Data snapshot

The site reads only `docs/data/snapshot.json`, a dated snapshot. To refresh it (read-only, GET
to api.zotero.org only; the group is public, so no key is needed):

```sh
python3 scripts/build_snapshot.py
```

- Ways in are Zotero tags, configured in `WAYS` at the top of the script, with the exact
  Wikipedia revision each article page links to. Ostrom's is the reviewed revision; Arendt's
  Westin's and Sen's weren't recorded, so they are the revisions live on the tag date
  (2026-11-23). To add an article: tag its citations in Zotero, add an entry to `WAYS`, rebuild.
  A way in with no tagged records yet (today: Sen) shows "TBD" instead of "0 items".
- Reference order for the preservation map comes from `data/refs/<article>.tsv` (today only
  Ostrom has one). Refs are matched to records by a Zotero key in the optional `zotero_key`
  column, then ref number in attachment titles and notes, then DOI, then URL (in `doi_or_id`),
  then title. When a ref can't be matched automatically (no DOI or URL, a different title in
  Zotero), put the record's key in `zotero_key`.
- Flags: tag a record `Unprocessed` in Zotero to flag it on the site (also shown: `ISSUE` as
  "Open issue", `TO ADD` as "To add"). Configured in `FLAG_TAGS`.
- Open issues and working notes: for records tagged `ISSUE`, the text of their child notes is
  copied into the snapshot (links lose their query strings, so session tokens aren't
  republished). Notes on other records are not published. On an article page, such records get
  a "!" on their tile and an entry in the "Open issues" sidebar right of the map (ref, last
  updated, record, first lines of the newest note), which also has a "Show only these tiles"
  toggle. The
  tile detail and the work page show the notes in full. An `ISSUE` record that isn't tagged to
  an article only shows on its work page and through Browse's Flags filter.
- Archive-copy status: "Archive copy" (a Wayback, archive.org or Open Library attachment; Open
  Library is the Internet Archive's book catalogue, so a book there counts), "No copy found"
  (an archive pass looked and found none), or "Not checked yet" (no archive pass for that way
  in). Set `archiveChecked: True` on a way in `WAYS` once its archive pass is done; today only
  Ostrom has it.
- Link check: `scripts/check_links.py` requests each record's original URL once (GET, read-only,
  https only; http URLs are tried over https) and writes `data/linkcheck.json`, which the
  snapshot build folds in. Run it before the build when you want fresh link statuses:

  ```sh
  python3 scripts/check_links.py
  python3 scripts/build_snapshot.py
  ```

  Results are "live" (2xx), "gone" (404/410 on the cited URL, or the host no longer exists) or
  "unknown" (blocked, rate limited, timed out). Soft 404s (redirects to a home page) still
  count as live.
- Preservation map states (tile colour answers only "is there an Archive copy?"):
  ● Archived (green, has a copy), ◌ At risk/Uncertain (amber, no copy; link works or unknown),
  ✕ Lost (red, no copy and the link is gone), – Not checked yet (grey, no archive pass for that
  way in). A small red ✖ in a tile's corner marks an archived record whose original link is
  gone. Ways in without an archive pass stay "Not checked yet", whatever their links do.

### Preview locally

```sh
python3 -m http.server 8000 --directory docs
```

Then open http://localhost:8000.

## Brief

### First three explorers

They map to the slide's three claims: citations are fragile, thin, and scattered in many forms.

| Explorer | Question it answers | Needs from the records |
|---|---|---|
| Preservation map: one tile per citation, by link status (live, rescued, endangered, vanished) | How many citations have an Archive copy, and which are at risk? Gives the "X of Y" figure. | IA attachment present or absent; link status |
| Identifier ladder: stacked bars by band (1, 2, 3) and type, "as imported" next to "after enrichment" | Where are identifiers thin, and how much did linking add? | Item type, identifiers, Wikidata and OpenAlex links |
| One work, many forms: tree from a work to editions, translations, archived copies | Does one work appear in many forms? | Related links and attachments |

### Later explorer possibilities

- Cited vs. not yet cited (what Wikipedia is missing; needs a pool tag and a section mapping).
- Timeline of publication years by type, cited vs. uncited, with the 2009 Nobel marked.
- Annotated article: Wikipedia text with each citation as a hover marker.
- Source mix: treemap of web citations by domain, shaded by link rot.
- Language and translation map.
- With more scholars: a scholar-by-scholar overlap matrix (Ostrom, Arendt, Sen, Habermas, Westin),
  and one IA footprint chart per scholar.

## Read-only

The site and the snapshot script never write to Zotero: GET requests to api.zotero.org only.
Changes to the data are made in Zotero itself.
