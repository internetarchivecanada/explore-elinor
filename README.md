# Explore Elinor: a study in reusable citations for the knowledge commons

**Please note that this mostly Claude creation is under active development and is not meant to be referenced or used.** 
This static website explores the Zotero collection "Elinor - under construction" (group "Wiki ReCite")
through four questions about each work, and a fifth where the data allows:

1. **Wikipedia citations:** where is it cited? Which articles, and which footnotes in a fixed revision, point to it.
2. **Preservation:** is it safe? Is there an Archive copy, and does the original link still work?
3. **Convergence:** how many paths lead to this one work? The URLs and identifiers (original
   link, DOI, Archive copies, OpenAlex, Wikidata…) that all stand for the same citation.
4. **Versions:** what else stands in for it? Close editions and translations of the same work.
5. **Also, URL history, where available:** what happened to the cited address over the years?
   From the Wayback Machine's captures: when it worked, moved, broke, changed hands or died
   ([Link History](#link-history), today for the Ostrom article's native web sources).

The site starts from a few Wikipedia articles (Elinor Ostrom as the first), plus works found
on archive.org that their article doesn't cite yet (for Ostrom and Westin). The data work (cleanup,
linking, review) happens in Zotero; this repo holds the site and the scripts that snapshot its
data.

**Status (2026-12-09):** all seven pages working, under active development; URL history (Link
History) for all 36 of the Ostrom article's native web sources; a second way to explore, the
citation index, grounded in the citation rather than the article; and a third, By URL (an
experiment), grounded in the cited address over time.
Part of the ReCite project: https://meta.wikimedia.org/wiki/WikiCite/ReCite, specifically these trials:
https://meta.wikimedia.org/wiki/WikiCite/ReCite/Trials

## The site

Plain HTML, CSS and JavaScript in `docs/`, no build step, served by GitHub Pages from `docs/`
on `main`. Every page shows an "Under development" ribbon.

| Page | File | What it shows |
|---|---|---|
| Home | `docs/index.html` | The title and the questions, then a card per article (who it's about, and a progress bar in the archived colour counted the article page's way, e.g. 56 of 60 references; uncoloured for articles without an archive pass), with a "Beyond Wikipedia" card under Ostrom's and Westin's (works found on archive.org that the scholar's article doesn't cite), and browse-by chips (search is a small field in the menu bar of every page) |
| Article | `docs/article.html?id=ostrom` | A source-preservation check for one way in (after the "Are Her Wikipedia Sources Safe?" sketch): a subject card (who the article is about, from Wikipedia; summary text in `SUBJECTS` in app.js) over a score band with a gauge and "56 of 60 references safely archived — 4 at risk"; spotlight chips (All, Archived, At Risk, Fragile Web Links, Live Links, Dead Links; shift-click combines); one tile per reference in article order (Ostrom), or per item (others; smaller tiles past 100); on the Beyond Wikipedia pages the tiles are grouped by source type: Books, Book chapters, then Grey literature (reports, working papers, conference materials, theses; shown even when none are found yet); open issues folded away under the grid; a drawn legend; a selected tile's record box with its links at a glance (e.g. Original · DOI · Wayback · OpenAlex · medra.org) beside a small link-fan icon; and a link to the same records in Browse |
| Citation index | `docs/citations.html` | The same data grounded in the citation instead of the article. The menu bar groups the views, "By article" (home and article pages), "By citation" (this page) and "By URL", with the current one underlined; work pages are shared, so they mark neither. Built for citations anywhere on the web, not just Wikipedia: "where it's cited" is a citing source (today three Wikipedia articles; see [Citing sources](#citing-sources-beyond-wikipedia)) and a location in it (ref, footnote…). A citation is a cited work: locations citing the same record fold into one row (×2). For a source with a ref list (Ostrom) its refs give the location numbers (55 works from 60 refs), and records tagged to it that no ref matches are listed too, as "no ref matched" (19 for Ostrom); for the others, the records tagged to the source stand in. Beyond Wikipedia finds are listed as "Not cited yet". The "Archived?" column answers: Yes; No copy yet (web sources only, since those can be saved; Lost if the link is gone too); **No** (no copy of a book, journal article or other non-web work: not ours to copy under rights, judged by item type for now, with no "Save it now"); Not checked yet (dashed: no archive pass yet); Not matched. Top: what the Archive has across all works (a stacked bar by answer, counts, copies by kind). An Issue column, last (so the citation itself stays clean), marks with ⚑ a record the team has flagged in Zotero (`ISSUE`, `TO ADD`; 30 today), with what the flag means on hover and the working notes folded away in the opened row; gaps a check could find (no year, a gone link) aren't flagged. Then chips with brief labels, each spelled out on hover (All · Yes · No copy · Lost · No · Unchecked · Unmatched for archived; Cited multiple · Uncited; ⚑ Issue; no filter by source, since each row says where; a chip stays visible, with its count, whenever the index has works of its kind), search and sort (article references, what a visitor sees on landing and where "All" returns, clearing every filter: one continuous list with Ostrom's refs 1–60 in article order first, then its records with no ref matched, then Arendt and Westin, then the Beyond Wikipedia finds, each group after the first in bibliographic order and each work once, where it was first found; bibliographic: first author, year, title, filing works with no author by title and skipping a leading "The"/"A"/"An"; gaps first; most cited; most links; title), all kept in the URL; and a ledger, one row per work: archived? (with the kinds of copy, once each, e.g. "Wayback ×2", no capture years), the citation as in a reference list (authors, year, title; then its type), how many links stand for it, where it's cited (kind of source, its name linked to the version read, and location numbers). A row opens in place to where it's cited (with editors' last visits), what the Archive has (with the link check and "Save it now"), and its Convergence fan |
| By URL | `docs/urls.html` | An experiment (2026-12-09): the cited web address as the unit. Every address has a history of its own, a digital life, even when it stands for a book or a journal article, and an archive can know that history and make it available as metadata. Third in the menu's views ("By article · By citation · By URL"). One row per **address**, not per work: each cited work's URL field ("Cited URL"), DOI, Open Library, WorldCat, Amazon, OpenAlex, Wikidata and other attached links, each once (spellings of one address fold together: scheme, "www.", %-encoding), but not archive copies (Wayback, archive.org items, archive.today), whatever the work's type (466 addresses for 372 cited works today, plus records tagged `TEST CASE`). A small tag gives each address's role (no filter by it), and a work's addresses stay together in its role order. Link History, editors' visits and the link check cover only the cited URL so far (the Ostrom article's 36 web sources and the test cases), so the rest show "No history". Where a work is cited (source and ref numbers) isn't shown here, to keep rows calm; the citation index has it. States are named in the terms of **reference rot** (Klein, Van de Sompel et al.): one pill per kind, **Intact**, **Moved** (a redirect: often the same work in a new place, so a middle ground), **Link rot** (not found, server error, or a soft 404: sent to the home page, or an error page served as OK), **Content drift** (the address works but serves something else: only parked domains are detected so far, so its count always shows, 0 included, as "detected"), and **No history**; the subtype is quiet text under the pill (e.g. "soft 404: error page", "to new/address", "title changed 2019"), and the strips use the pills' colours. These map onto Wikipedia's `url-status` (live, dead, usurped). Top: "5 of the 36 addresses we've traced show reference rot" with a stacked bar and counts by kind, how many addresses we know the history of (35 of 368), and how many changed after an editor cited them. Each row: the address (host, path) with the kind of work, the citation behind it and where it's cited; a Link History strip on one time axis shared by every row (state bands, dashed where the archive saw nothing usable, a dark tick per **editor's confirmation**, a citation's access date read as the editor's statement that the page supported the citation that day (from Zotero, `accessed`: one per place cited, so a work cited in two refs or two articles confirmed on different days gets two ticks; same-day places share one; the tooltip names each place, e.g. "Wikipedia: Elinor Ostrom, ref 11"), a diamond for today's link check; a key drawn with the same marks sits above the table), with when the archive saw it intact in words ("Seen intact 2010–2019", or "Only seen redirected, 2025"); (no column of their own: the opened row's record lists each confirmation with where it's cited and what the archive saw then); "Latest" (the pill and subtype from the archive's last known state, overridden to Link rot when today's link check finds it gone; "Changed since cited" when it was intact at a confirmation and isn't now); and Archived?. Chips by kind of rot and "Changed since cited" (and "Changed before cited" when any were); sorts: article references (default), shortest working life, stopped working earliest, address; kept in the URL (`?fate=&when=&q=&sort=`). A row opens to the address's history as a metadata record (address, what it stands for, captures, first and last capture, history in words, latest state, link check, editors' visits; gaps said as gaps; with a link to `data/linkhistory.json`), then the full Link History, as on the work page |
| Browse | `docs/browse.html` | The whole collection (including records not tagged to any article or archive pass) as a list, in bibliographic order, with search and filters (Found through, Archive copy, original link, type, language, flags) kept in the URL; 60 rows at a time ("Show more"). Rows read like the citation index's (the shared helpers `haveCell`, `citationText`, `citationMeta`, `linksCell`, `issueCell` in app.js): the citation author first with its title linking to the work page (type, language and other flags beneath), how many links, where it was found (article and refs, or "Not cited yet" for an archive-pass find), then do we have it (with the kinds of copy), and the ⚑ Issue column |
| Work | `docs/work.html?key=KEY` | One record as a card: title, pills (archived or at risk, fragile web link, link works or gone, flags), an open issue with its notes folded away, and the four questions answered in one strip: where is it cited (articles linked to the exact revision, ref numbers from the same matches as the map, when editors last visited it), is it safe (copies, and the link check with its date), how many links, other versions. Then the Convergence diagram (many-to-one lines from every link that stands for the record: the cited URL (original), the only row with a background (a tint of its link colour), DOI, Archive copies, attachments), with Link History below it for native web sources (see below), and Versions (related editions and translations as cards, with type, year, language and named copy links) |
| Identifiers | `docs/ids.html` | Drafted 2026-12-21, not linked from the menu: the landing page for the project's planned persistent identifiers (works, citations, addresses), meant as the target of a placeholder w3id.org redirect while none are minted. Says plainly that no identifiers have been issued yet, then what they'll name, why they're separate from Zotero keys, how they'll behave (opaque, never reused, merges keep working, listed alongside DOI, Wikidata and other identifiers) and who maintains them (steward not decided yet; update the section when it is) |
| About | `docs/about.html` | About “Elinor” (the project's name in quotes, so it isn't read as being about Elinor Ostrom): copyedited 2026-12-09 into: development warning; what this is (part of ReCite); the three ways to explore (by article, by citation, by URL; Browse); what a work page answers (the four questions as plain questions, then Link History); the data (the Zotero group, ways in, and what "Archive copy", "Unprocessed" and "Test case" mean); how to read an article page's squares (noting that "Link works" only means the address answers, so a soft 404 counts; By URL tells them apart); how to read the citation index (the "Archived?" pills as the site draws them, ⚑ Issue, Not cited yet, ×2, no ref matched, the opening order), and how to read By URL (what counts as an address, where the history comes from with the dates Link History and the link check last ran, filled in by `renderAbout`, and the reference-rot pills as the site draws them; By URL's summary links here) |

All page code is in `docs/assets/app.js`; styles in `docs/assets/style.css`. The favicon,
`docs/assets/favicon.svg`, is a simplified Internet Archive building with a magnifying glass.
### Data snapshot

The site reads only `docs/data/snapshot.json`, a dated snapshot. To refresh it (read-only, GET
to api.zotero.org only; the group is public, so no key is needed):

```sh
python3 scripts/build_snapshot.py
```

- Ways in (how a record came into the collection: cited by an article, or found by an archive
  pass; shown to readers as "Found through") are Zotero tags, configured in `WAYS` at the top
  of the script, with the exact
  Wikipedia revision each article page links to. Ostrom's is the reviewed revision; Arendt's
  Westin's and Sen's weren't recorded, so they are the revisions live on the tag date
  (2026-11-23). To add an article: tag its citations in Zotero, add an entry to `WAYS`, rebuild.
  A way in with no tagged records yet (today: Sen) shows "TBD" instead of "0 items".
  "Beyond Wikipedia" ways are archive-pass tags too (`ArchivePass-20261113` for Ostrom,
  `ArchivePass-Westin-20261203` for Westin); `parent` puts each card under its article's card
  on the home page.
- <a id="citing-sources-beyond-wikipedia"></a>**Citing sources beyond Wikipedia** (citation
  index only, so far): a way in with `"kind": "citing"` adds any web page that cites works (a
  blog post, a syllabus, a paper). Give it `name`, `url` (a permalink or archived copy, ideally),
  `sourceKind` (singular, lower case: `"blog post"`), optionally `locUnit` (what its numbered
  locations are called: `"footnote"`; default `"ref"`), and `tag` and/or `refs` like an article.
  The home page doesn't know this kind yet: it would draw it as an article card.
- Reference order for the preservation map comes from `data/refs/<article>.tsv` (today only
  Ostrom has one). Refs are matched to records by a Zotero key in the optional `zotero_key`
  column, then ref number in attachment titles and notes, then DOI, then URL (in `doi_or_id`),
  then title. When a ref can't be matched automatically (no DOI or URL, a different title in
  Zotero), put the record's key in `zotero_key`.
- Flags: tag a record `Unprocessed` in Zotero to flag it on the site (also shown: `ISSUE` as
  "Open issue", `TO ADD` as "To add"). Configured in `FLAG_TAGS`. `TEST CASE` ("Test case")
  marks a record added to try something out rather than because a source cites it: By URL lists
  it (last, as "Test case: not cited") and `scripts/link_history.py` reads its address's history
  whatever its type. The first is an article from *Applied Econometrics and International
  Development*, a journal whose name was hijacked after it closed in 2024.
- Open issues and working notes: for records tagged `ISSUE`, the text of their child notes is
  copied into the snapshot (web addresses in them, links or pasted text, lose their query
  strings, so session tokens aren't republished). Notes on other records are not published.
  Each build also prints a "CHECK NOTE" warning for anything in a published note that looks
  like an email address, phone number, password-like code or a word like "token"; fix it in
  Zotero and rebuild before committing. On an article page they're kept out
  of the way (newcomers found a sidebar of working notes overwhelming): such tiles get a small
  grey dot, and one line under the grid ("5 references have open questions we're still
  checking. Show them") spotlights them and opens a short list (ref, title, last updated; no
  note text). A selected tile says "We're still checking this one", with the notes folded under
  "Show working notes"; the work page shows them in full. An `ISSUE` record that isn't tagged to
  an article only shows on its work page and through Browse's Flags filter.
- Archive-copy status: "Archive copy" (a Wayback, archive.org or Open Library attachment; Open
  Library is the Internet Archive's book catalogue, so a book there counts; an original URL that
  is itself on the Archive counts too, listed first and marked `original`), "No copy found"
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
- Article-page tiles carry three facts, each in its own channel:
  - **Fill: is there an Archive copy?** Bluish green = archived; amber stripes = at risk (no
    copy; link works or unknown); vermillion stripes = lost (no copy, link gone); plain = not
    checked yet or not matched.
  - **Border colour: does the original link work?** Blue = works, vermillion with a × badge =
    gone, light grey = couldn't tell (often a site blocking automated checks).
  - **Border style: what kind of source?** Dashed = web source (can vanish), solid = anything
    else (book, journal…).

  An article whose archive pass isn't done (`archiveChecked` false: today Arendt, and Westin,
  under review) isn't coloured at all: its tiles show only their number and border style, its
  headline says "not checked yet" (or "under review"), and only the chips that don't depend on
  the pass are offered. Beyond Wikipedia sets are archive-pass finds, so they're coloured.
- Colours are colour-blind safe (Okabe-Ito hues, checked with a colour-blindness simulation for
  every pair that shares a view, light and dark; see the `--st-*` variables at the top of
  `style.css`), and no state relies on colour alone (symbols, stripes, dashes, words). Blue
  always means an original link that works; Link History's "redirected" is pink.

### Link History

Under Convergence on the work page, for the Ostrom article's native web sources (web pages, blog
posts, online news and magazine articles, and journal articles cited on the journal's own site;
not DOI, JSTOR, PMC or Semantic Scholar links, archive.org, YouTube, or a PDF hosted elsewhere):
a timeline of how the cited address behaved in the Wayback Machine, drawn as swimlanes (after
Wayback Labs' DocCheck) on one light panel with faint year stripes running through every lane:

- **Turning points:** a coloured band of the address's state over time (working, redirected
  elsewhere, sent to the home page or parked, broken: not found, error, or a page that answers
  but says the site is gone; dashed where the archive has no usable capture), with numbered
  markers at the turning points (first capture, moves, breaks, title changes that may mean a new
  owner, last capture), each opening that capture, and today's link check.
- **Captures:** one lane per kind of answer (Working, Redirected, Home page / parked, Broken,
  Crawler blocked), a translucent tick per capture, with counts on the lane labels.

A numbered list below says the same in words.

The data is a separate dated file, `docs/data/linkhistory.json`, written by
`scripts/link_history.py` (GET requests to web.archive.org only, one at a time; answers cached
in `.scratch/wayback-cache/`, and the file saved after each record, so a run can be stopped and
resumed). It reads the record list from the snapshot, so run it after a snapshot build when
records or URLs change:

```sh
python3 scripts/link_history.py              # every in-scope record
python3 scripts/link_history.py KEY [KEY..]  # just these records; keeps the rest
```

**Status (2026-12-03):** all 36 in-scope records have a Link History (two with no captures
to show: one never captured, one on a site whose captures the archive doesn't list publicly,
which the page says).

Redirects to the same page (http to https, adding "www.", a cookie marker like `?cookieSet=1`)
aren't moves, and redirects that differ only in letter case, file extension or subdomain count
as one move; 401/403/429 captures, and paywall or bot-check pages ("Client Challenge",
"Subscribe to read"), say nothing about the page and show as "Crawler blocked"; a title that
is just the site's name isn't a title change; errors on an address variant the citation doesn't use (e.g. `elinorostrom.com` when
`www.elinorostrom.com` is cited) are ignored; and on well-captured addresses a one-capture blip
between two stretches in the same state is smoothed out. Page titles come from a sample of
captures (first and last each year, narrowed down where two samples disagree), so a change can
be dated a little late. The rules are in the script's header.

### Preview locally

```sh
python3 -m http.server 8000 --directory docs
```

Then open http://localhost:8000.

### Checks

GitHub Actions (`.github/workflows/checks.yml`) runs these on every pull request and every push
to `main`:

- **Python:** the scripts have no syntax errors (they are compiled, never run).
- **JSON:** the files in `data/` and `docs/data/` are valid.
- **Links:** links between the site's own pages and files work, including `#anchors` and the
  links `app.js` builds. Other sites aren't contacted.
- **Secrets:** [gitleaks](https://github.com/gitleaks/gitleaks) finds no keys or passwords
  anywhere in the git history.

The first three are in `scripts/check_site.py`, which needs only Python and no network:

```sh
python3 scripts/check_site.py         # all three
python3 scripts/check_site.py links   # just one: python, json or links
```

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

## License

Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0). See [LICENSE](LICENSE).
