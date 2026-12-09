"""Build the dated data snapshot that the Explore Elinor website reads.

Explore Elinor is a static site (in docs/, served by GitHub Pages). It never talks to Zotero
itself: this script reads the public "Wiki ReCite" Zotero group once, boils the collection down
to what the pages need, and writes docs/data/snapshot.json. Re-run it to refresh the "as of" date.

    python3 scripts/build_snapshot.py

Read-only by design: GET requests only, https only, api.zotero.org only. The group is public, so
no key is needed; if secrets/zotero_readonly_key exists it is sent anyway (higher rate limits).
Never put a full-access key there.

Inputs besides Zotero: data/refs/<article>.tsv, the numbered reference list of an article
(columns n, title, doi_or_id), used to lay out the preservation map in article order; and
data/linkcheck.json (from scripts/check_links.py, optional), whether each original URL still
works, shown on the map as the "original link gone" mark and the Lost state.

Working notes: on records tagged ISSUE, the text of their child notes is copied into the
snapshot (as plain text) so the site can list open issues. Notes on other records stay in Zotero.
"""
import csv
import datetime
import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request

GROUP = "6513130"
GROUP_SLUG = "wiki_recite"
COLLECTION = "2NDJ8JJA"
API = f"https://api.zotero.org/groups/{GROUP}"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "docs", "data", "snapshot.json")
LINKCHECK = os.path.join(REPO, "data", "linkcheck.json")

# The ways into the collection. Each Wikipedia article is a Zotero tag on the items it cites;
# the "beyond" ways are archive passes that found a scholar's works their own article doesn't
# cite (Ostrom's, Westin's). The site links each
# article to its exact revision (wikiTitle + revision). revisionNote says how we know it:
# Ostrom's revision is recorded in the review notes; Arendt's, Westin's and Sen's are not, so
# we use the revision that was live on the tag date (their latest edits before the tag date,
# checked on 2026-11-23 with the Wikipedia API).
#
# archiveChecked: True once the way's records have been through an archive pass (someone looked
# for Wayback / archive.org / Open Library copies). Records with no copy then read "No copy found"; in ways
# not yet checked they read "Not checked yet", so the site never claims a copy is missing when
# nobody has looked.
WAYS = [
    {"id": "ostrom", "kind": "article", "name": "Elinor Ostrom", "tag": "Wiki-Ostrom-20261112",
     "archiveChecked": True,
     "wikiTitle": "Elinor_Ostrom", "revision": "1384692204", "revisionDate": "2026-11-09",
     "revisionNote": "the revision reviewed", "refs": "ostrom.tsv"},
    {"id": "arendt", "kind": "article", "name": "Hannah Arendt", "tag": "Wiki-Arendt-20261123",
     "wikiTitle": "Hannah_Arendt", "revision": "1386106467", "revisionDate": "2026-11-16",
     "revisionNote": "the revision live when the citations were collected (2026-11-23)"},
    {"id": "westin", "kind": "article", "name": "Alan F. Westin", "tag": "Wiki-Westin-20261123",
     "wikiTitle": "Alan_F._Westin", "revision": "1368886387", "revisionDate": "2026-08-11",
     "revisionNote": "the revision live when the citations were collected (2026-11-23)"},
    {"id": "sen", "kind": "article", "name": "Amartya Sen", "tag": "Wiki-Sen-20261123",
     "wikiTitle": "Amartya_Sen", "revision": "1384153814", "revisionDate": "2026-11-06",
     "revisionNote": "the revision live when the citations were collected (2026-11-23)"},
    # parent: the article whose home-page card a "beyond" card sits under; subject: whose works.
    {"id": "beyond", "kind": "beyond", "name": "Beyond Wikipedia: Ostrom", "tag": "ArchivePass-20261113",
     "parent": "ostrom", "subject": "Ostrom"},
    {"id": "beyond-westin", "kind": "beyond", "name": "Beyond Wikipedia: Westin", "tag": "ArchivePass-Westin-20261203",
     "parent": "westin", "subject": "Westin"},
]

# Zotero tags shown as flags on cards and work pages. Tag a record "Unprocessed" in Zotero to
# mark it as not yet cleaned up (for example, a TV interview typed as a book). "TEST CASE" marks
# a record added to try something out, not because a source cites it (2026-12-09: an AEID
# article, for journal hijacking); By URL and Link History take these in even when uncited.
FLAG_TAGS = {"Unprocessed": "Unprocessed", "ISSUE": "Open issue", "TO ADD": "To add", "TEST CASE": "Test case"}

LANGUAGES = {"en": "English", "eng": "English", "es": "Spanish", "spa": "Spanish",
             "zh": "Chinese", "chi": "Chinese", "fr": "French", "fre": "French",
             "de": "German", "ger": "German"}


def read_key():
    """Return the optional read-only key from secrets/zotero_readonly_key, or "" if absent."""
    path = os.path.join(REPO, "secrets", "zotero_readonly_key")
    if not os.path.exists(path):
        return ""
    with open(path) as f:
        return f.read().strip()


def check_url(url):
    """Exit unless url is https://api.zotero.org/... (the only place this script may talk to)."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or parts.hostname != "api.zotero.org":
        sys.exit(f"refused: {url}")


class ZoteroOnlyRedirects(urllib.request.HTTPRedirectHandler):
    """Follow a redirect only if it stays on https://api.zotero.org.

    urllib's default handler copies request headers, including Zotero-API-Key, to wherever a
    redirect points, even another site. Checking each target keeps the key from leaving Zotero.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        """Check the redirect target, then follow it as usual. Exits via check_url() if not allowed."""
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(ZoteroOnlyRedirects)


def get_all(path, key):
    """GET every page of a Zotero list endpoint under the group.

    Args:
        path: endpoint path, e.g. "/items".
        key: optional API key ("" for none).
    Returns:
        (items, library_version): all JSON objects, and the library version header.
    Raises:
        SystemExit: if a URL, or a redirect, would leave https://api.zotero.org.
    """
    results, start, version = [], 0, None
    while True:
        url = f"{API}{path}?" + urllib.parse.urlencode({"limit": 100, "start": start})
        check_url(url)
        headers = {"Zotero-API-Version": "3", "User-Agent": "explore-elinor-snapshot/1.0"}
        if key:
            headers["Zotero-API-Key"] = key
        req = urllib.request.Request(url, method="GET", headers=headers)
        with OPENER.open(req, timeout=60) as resp:
            page = json.loads(resp.read())
            total = int(resp.headers.get("Total-Results", len(page)))
            version = resp.headers.get("Last-Modified-Version", version)
        results.extend(page)
        start += len(page)
        if not page or start >= total:
            return results, version


def year_of(date):
    """Return the first plausible four-digit year in a Zotero date string, or None."""
    m = re.search(r"\b(1[5-9]\d\d|20\d\d)\b", date or "")
    return int(m.group(1)) if m else None


def creators_of(data):
    """Return a short author line: up to three last names, then "et al."."""
    names = [c.get("lastName") or c.get("name") or "" for c in data.get("creators", [])]
    names = [n for n in names if n]
    return ", ".join(names[:3]) + (" et al." if len(names) > 3 else "")


def classify_link(url):
    """Sort an attachment URL into the kinds the site shows.

    Returns:
        "wayback", "archive" (an archive.org item), "openlibrary", "wikidata", "openalex",
        or "other".
    """
    host = urllib.parse.urlsplit(url).hostname or ""
    if host == "web.archive.org":
        return "wayback"
    if host == "archive.org" or host.endswith(".archive.org") and host != "scholar.archive.org":
        return "archive"
    if host.endswith("openlibrary.org"):
        return "openlibrary"
    if host.endswith("wikidata.org"):
        return "wikidata"
    if host.endswith("openalex.org"):
        return "openalex"
    return "other"


def ref_numbers(text):
    """Find Wikipedia ref numbers in attachment titles and notes.

    Matches phrases like "(ref 11)", "refs 11 and 16" or "refs 2, 3 and 7".
    Returns:
        A set of ints.
    """
    found = set()
    for m in re.finditer(r"\brefs? (\d+(?:(?:,\s*|\s+and\s+|,\s+and\s+)\d+)*)", text):
        found.update(int(n) for n in re.findall(r"\d+", m.group(1)))
    return found


def accessed_dates(titles):
    """Read Wikipedia access-dates from Wayback attachment titles.

    Titles look like "Wayback Machine snapshot (2025-10-19); Wikipedia accessed 2012-08-30
    (ref 11), 2018-03-03 (ref 16)". A date with no ref applies to every ref of the item.

    Args:
        titles: attachment titles of one item.
    Returns:
        A list of {"date": "YYYY-MM-DD", "refs": [ints]}.
    """
    out = []
    for title in titles:
        _, sep, rest = title.partition("Wikipedia accessed")
        if not sep:
            continue
        for m in re.finditer(r"(\d{4}-\d{2}-\d{2})(?:\s*\(refs? ([^)]*)\))?", rest):
            out.append({"date": m.group(1), "refs": [int(n) for n in re.findall(r"\d+", m.group(2) or "")]})
    return out


def norm(s):
    """Lowercase a title and keep only letters and digits, for loose matching."""
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def strip_html(s):
    """Remove HTML tags from a Zotero note."""
    return re.sub(r"<[^>]+>", " ", s or "")


def strip_query(url):
    """Drop the query string and fragment from a URL.

    Notes sometimes hold links copied from a logged-in session, e.g. a ScienceDirect PDF with an
    X-Amz-Security-Token in its query; the site shouldn't republish those.
    """
    parts = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def note_text(note_html):
    """Turn a Zotero note (HTML) into plain text for the site.

    Paragraphs, headings and list items become lines ("- " for list items); a link becomes
    its text followed by its URL (without query string) unless the text already is the URL.
    Args:
        note_html: the note's HTML as stored in Zotero.
    Returns:
        Plain text with "\\n" between lines, trimmed; "" for an empty note.
    """
    def link(m):
        href, label = strip_query(html.unescape(m.group(1))), html.unescape(re.sub(r"<[^>]+>", "", m.group(2))).strip()
        label = strip_query(label) if label.startswith(("http://", "https://")) else label
        return href if not label or label == href else f"{label} ({href})"

    s = re.sub(r'<a\b[^>]*href="([^"]*)"[^>]*>(.*?)</a>', link, note_html or "", flags=re.S | re.I)
    s = re.sub(r"<li\b[^>]*>", "\n- ", s, flags=re.I)
    s = re.sub(r"<br\s*/?>|</(p|div|h\d|li|ul|ol|blockquote|tr)>", "\n", s, flags=re.I)
    s = html.unescape(re.sub(r"<[^>]+>", "", s))
    # A URL pasted as plain text (not a link) loses its query string too: it can carry the same
    # session tokens as a link does.
    s = re.sub(r"https?://[^\s)\]>\"']+", lambda m: strip_query(m.group(0)), s)
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in s.splitlines()]
    return "\n".join(line for line in lines if line)


# What a published note shouldn't hold: checked by note_warnings at each build, so a person can
# look before the snapshot goes public. Phone numbers are matched only in phone-like layouts,
# since notes are full of dates, ISBNs, page ranges and revision numbers.
NOTE_CHECKS = [
    ("an email address", re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")),
    ("a phone number", re.compile(r"\+\d[\d ().-]{7,}\d|\(\d{3}\)\s*\d{3}[-.\s]\d{4}|\b\d{3}[-.]\d{3}[-.]\d{4}\b")),
    ("a password-like code", re.compile(r"\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{32,}\b")),
    ("a word like password or token", re.compile(r"\b(password|passwd|api[ _-]?key|token|secret)\b", re.I)),
]


def note_warnings(text):
    """List what in a note's text might be private, for a check before publishing.

    Args:
        text: a note's plain text, as made by note_text (URLs already without query strings).
    Returns:
        A list of (what, the matching text) pairs, e.g. [("an email address", "a@b.org")];
        empty when nothing looks private. URLs are skipped, so long ids in addresses don't count.
    """
    without_urls = re.sub(r"https?://\S+", " ", text)
    return [(what, m.group(0)) for what, rx in NOTE_CHECKS for m in rx.finditer(without_urls)]


def read_linkcheck():
    """Return data/linkcheck.json as {"checked": date, "results": {url: result}}, or None if absent."""
    if not os.path.exists(LINKCHECK):
        return None
    with open(LINKCHECK) as f:
        return json.load(f)


def build(raw, version, linkcheck=None):
    """Turn raw Zotero items into the snapshot structure.

    Args:
        raw: list of Zotero API item objects for the whole group.
        version: the library version the items were read at.
        linkcheck: read_linkcheck() output, or None. URLs added to Zotero since the last link
            check get no "link" field, so the site treats them as not checked.
    Returns:
        The snapshot dict (see docs/assets/app.js for how each field is used).
    """
    checks = (linkcheck or {}).get("results", {})
    data = [r["data"] for r in raw]
    kids = {}
    for d in data:
        if d.get("parentItem"):
            kids.setdefault(d["parentItem"], []).append(d)
    top = [d for d in data if COLLECTION in d.get("collections", []) and not d.get("parentItem")
           and d["itemType"] not in ("attachment", "note")]
    tag_to_way = {w["tag"]: w["id"] for w in WAYS}
    checked_ways = {w["id"] for w in WAYS if w.get("archiveChecked")}

    items = []
    for d in top:
        tags = [t["tag"] for t in d.get("tags", [])]
        children = kids.get(d["key"], [])
        copies, links, text = [], [], []
        for k in children:
            text.append((k.get("title") or "") + " " + strip_html(k.get("note")))
            url = k.get("url") or ""
            if k["itemType"] != "attachment" or not url.startswith("https://") and not url.startswith("http://"):
                continue
            kind = classify_link(url)
            entry = {"kind": kind, "url": url, "title": k.get("title") or ""}
            # Open Library is the Internet Archive's book catalogue, so a book there counts as
            # an Archive copy, like a Wayback snapshot or an archive.org item.
            (copies if kind in ("wayback", "archive", "openlibrary") else links).append(entry)
        # An original URL that is itself on the Archive (e.g. an archive.org book) is an Archive
        # copy too, even with nothing attached (user's rule, 2026-12-02). It goes first, marked
        # "original" so the site can label it.
        original = d.get("url") or ""
        if (original.startswith(("https://", "http://"))
                and classify_link(original) in ("wayback", "archive", "openlibrary")
                and all(c["url"] != original for c in copies)):
            copies.insert(0, {"kind": classify_link(original), "url": original, "title": "Original link", "original": True})
        rel = d.get("relations", {}).get("dc:relation") or []
        rel = [rel] if isinstance(rel, str) else rel
        lang = (d.get("language") or "").strip()
        ways = [tag_to_way[t] for t in tags if t in tag_to_way]
        items.append({
            "key": d["key"],
            "type": d["itemType"],
            "title": d.get("title") or "(untitled)",
            "creators": creators_of(d),
            "year": year_of(d.get("date")),
            "date": d.get("date") or "",
            "language": LANGUAGES.get(lang.lower(), lang) if lang else "",
            "source": d.get("publicationTitle") or d.get("websiteTitle") or d.get("publisher") or "",
            "url": d.get("url") or "",
            "doi": d.get("DOI") or "",
            "isbn": d.get("ISBN") or "",
            "ways": ways,
            # Looked for an Archive copy: in a checked way, or a copy is already attached.
            "archiveChecked": bool(checked_ways.intersection(ways)) or bool(copies),
            "flags": [FLAG_TAGS[t] for t in tags if t in FLAG_TAGS],
            "copies": copies,
            "links": links,
            "related": [u.rstrip("/").split("/")[-1] for u in rel],
            "refs": sorted(ref_numbers(" ".join(text))),
            "accessed": accessed_dates([k.get("title") or "" for k in children]),
        })
        if "ISSUE" in tags:
            # Working notes, newest first, only for records flagged as an open issue.
            notes = [{"text": note_text(k.get("note")), "modified": (k.get("dateModified") or "")[:10]}
                     for k in children if k["itemType"] == "note"]
            items[-1]["notes"] = sorted([n for n in notes if n["text"]], key=lambda n: n["modified"], reverse=True)
            # Latest change to the record or its notes, for sorting the open-issues list.
            items[-1]["updated"] = max([(d.get("dateModified") or "")[:10]] + [n["modified"] for n in notes])
        check = checks.get(d.get("url") or "")
        if check:
            # "live" | "gone" | "unknown"; the code and note explain an unknown on the work page.
            items[-1]["link"] = {"status": check["status"], "code": check.get("code"),
                                 "note": check.get("note") or ""}
            # Set only for URLs checked later than the rest (check_links.py --new).
            if check.get("checked"):
                items[-1]["link"]["checked"] = check["checked"]

    by_key = {i["key"]: i for i in items}
    ways = []
    for w in WAYS:
        way = {k: v for k, v in w.items() if k not in ("tag", "refs")}
        way["count"] = sum(w["id"] in i["ways"] for i in items)
        if w.get("refs"):
            way["refs"] = match_refs(os.path.join(REPO, "data", "refs", w["refs"]),
                                     [i for i in items if w["id"] in i["ways"]], by_key)
        ways.append(way)

    return {
        "asOf": datetime.date.today().isoformat(),
        "libraryVersion": version,
        "linksCheckedOn": (linkcheck or {}).get("checked"),
        "group": {"id": GROUP, "name": "Wiki ReCite",
                  "url": f"https://www.zotero.org/groups/{GROUP}/{GROUP_SLUG}"},
        "collection": {"key": COLLECTION, "name": "Elinor - under construction"},
        "ways": ways,
        # Sort by title, case-insensitive, ignoring leading punctuation. Not norm(): it drops
        # non-Latin letters, which sorted titles like "প্রিয়.কম" to the top as if blank.
        "items": sorted(items, key=lambda i: re.sub(r"^[\W_]+", "", i["title"].casefold())),
    }


def norm_url(url):
    """Reduce a URL to host + path for loose matching: no scheme, no "www.", no trailing slash."""
    url = re.sub(r"^https?://", "", (url or "").strip().lower())
    return re.sub(r"^www\.", "", url).rstrip("/")


def match_refs(path, candidates, by_key):
    """Match an article's numbered references to Zotero items.

    In order: a Zotero key written in the TSV's optional zotero_key column (for refs nothing
    else can match), a ref number found in an item's attachment titles or notes, DOI, URL,
    then exact (normalized) title. Title matching is guarded because titles repeat: several
    refs are titled just "Elinor Ostrom" (different sources), and refs 2 and 3 share a title
    but are a Nature and a Science piece. So a title match is skipped when the item already
    carries other ref numbers, or when the ref and the item both have a DOI, or both a URL,
    and they disagree. Unmatched refs are kept with item None.

    Args:
        path: TSV with columns n, title, doi_or_id (a DOI, ISBN or URL) and optionally zotero_key.
        candidates: items tagged with this article.
        by_key: all items by key, for zotero_key lookups.
    Returns:
        A list of {"n", "title", "item"} in article order.
    """
    with open(path) as f:
        rows = [(int(r["n"]), r["title"], (r.get("doi_or_id") or "").strip().lower(),
                 (r.get("zotero_key") or "").strip())
                for r in csv.DictReader(f, delimiter="\t")]
    by_ref, by_doi, by_url, by_title = {}, {}, {}, {}
    for i in candidates:
        for n in i["refs"]:
            by_ref.setdefault(n, i)
        if i["doi"]:
            by_doi.setdefault(i["doi"].strip().lower(), i)
        if i["url"]:
            by_url.setdefault(norm_url(i["url"]), i)
        if not i["refs"]:
            by_title.setdefault(norm(i["title"]), i)
    out = []
    for n, title, ident, key in rows:
        url = norm_url(ident) if ident.startswith(("http://", "https://")) else ""
        item = (by_key.get(key) if key else None) or by_ref.get(n) \
            or (by_doi.get(ident) if ident else None) or (by_url.get(url) if url else None)
        if not item:
            guess = by_title.get(norm(title))
            # A DOI or URL on both sides that disagrees means a different work with the same title.
            doi_clash = ident.startswith("10.") and guess and guess["doi"] and guess["doi"].strip().lower() != ident
            url_clash = url and guess and guess["url"] and norm_url(guess["url"]) != url
            if guess and not doi_clash and not url_clash:
                item = guess
        out.append({"n": n, "title": title, "item": item["key"] if item else None})
    return out


def main():
    """Fetch the group, build the snapshot and write docs/data/snapshot.json."""
    raw, version = get_all("/items", read_key())
    snap = build(raw, version, read_linkcheck())
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(snap, f, ensure_ascii=False, separators=(",", ":"))
    matched = [r for w in snap["ways"] for r in w.get("refs", []) if r["item"]]
    print(f"{len(snap['items'])} items, ways: " +
          ", ".join(f"{w['id']} {w['count']}" for w in snap["ways"]) +
          f"; refs matched: {len(matched)}; written to {os.path.relpath(OUT, REPO)}")
    # Notes on ISSUE records are published as written: flag anything that looks private, so
    # it can be fixed in Zotero (and the snapshot rebuilt) before it's committed.
    flagged = [(i["key"], i["title"], what, found) for i in snap["items"]
               for n in i.get("notes", []) for what, found in note_warnings(n["text"])]
    for key, title, what, found in flagged:
        print(f"CHECK NOTE on {key} ({title[:50]}): looks like {what}: {found}", file=sys.stderr)
    if flagged:
        print(f"{len(flagged)} thing(s) in published notes to check before committing.", file=sys.stderr)


if __name__ == "__main__":
    main()
