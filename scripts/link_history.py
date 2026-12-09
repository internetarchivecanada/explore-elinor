"""Build the Link History timelines for the work page, from the Wayback Machine.

For each record that is a native web source (web pages, blog posts, online news and magazine
articles, and journal articles cited on the journal's own site, see in_scope), and each record
tagged TEST CASE in Zotero, this asks the
Wayback Machine's capture index (CDX) how the cited address behaved over time, and boils that
down to a few dated events a reader can click to see the capture: first capture, moves
(redirects to another address, or to the site's home page), errors and 404s, big title changes
(often a new owner or a parked domain), and the last capture. It writes
docs/data/linkhistory.json, which docs/assets/app.js (linkHistory) draws on the work page
under Convergence.

    python3 scripts/link_history.py              # every in-scope record
    python3 scripts/link_history.py KEY [KEY..]  # only these Zotero keys; keeps the rest

Inputs: docs/data/snapshot.json (records, their URLs and ways in). Only web.archive.org is
contacted: GET requests only, one at a time with a pause between, retrying politely when rate
limited. Raw answers are cached in .scratch/wayback-cache/ (gitignored) so a re-run, or a run
after tweaking the event rules, doesn't ask the archive again; delete that folder to refresh.

How a capture list becomes events:
- Captures are read with collapse=digest, so each row is a change in what the archive saw.
  Revisit rows (status "-": same bytes as an earlier capture) carry no new state and are skipped.
- A redirect capture is fetched raw (id_, redirects not followed) to read where it pointed.
  A redirect to the same address (http to https, adding "www.", a trailing slash), or one whose
  target the archive can't give, is not a move: it's dropped. A redirect to the same site's root
  ("/") reads as "sent to the home page", which usually means the page itself is gone; one to
  an error address (ERROR_TARGET, e.g. "?error=...") reads as an error.
- 401/403/429 captures (the site refused or rate-limited the archive's crawler) say nothing
  about the page and are skipped.
- The index mixes the address's variants (with and without "www."); a 4xx/5xx on a host the
  citation doesn't use is ignored, since that variant can fail while the cited one works.
- Live captures are sampled (the first each year, the first after any other state, the last)
  for their <title>. A page answering 200 that reads like a parked or for-sale domain becomes
  "parked"; one titled like an error ("Service Not Found", "404", "Account suspended") becomes
  "dead" (a soft 404); one titled like an outage ("Services Unavailable") becomes "error". A
  paywall or bot check ("Client Challenge", "Subscribe to read") is treated like a 403, and a
  title that is just the site's name counts as no title. Unsampled live captures take the
  verdict of the sample before them.
- Moves to targets that differ only in letter case, file extension or subdomain are one move.
- An address with no captures is checked once more: if the index refuses to list the site's
  captures publicly (403), the record says "restricted" rather than "never captured".
- Consecutive captures in the same state form a segment (live, moved to X, home, missing,
  error, dead, parked); each segment's start is an event. On addresses with more than SPARSE
  captures, a one-capture segment between two in the same state is a blip and is folded in
  (counted in "blips"): publisher sites that block crawlers now and then otherwise flicker. A live page whose title changes to
  one sharing few words with the old title (similar_titles) gets a "retitled" event: often a
  redesign, sometimes a new owner.
"""
import datetime
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNAPSHOT = os.path.join(REPO, "docs", "data", "snapshot.json")
OUT = os.path.join(REPO, "docs", "data", "linkhistory.json")
CACHE = os.path.join(REPO, ".scratch", "wayback-cache")
CDX = "https://web.archive.org/cdx/search/cdx"
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; explore-elinor-linkhistory/1.0)"}
PAUSE = 1.0  # seconds between requests to the archive
TIMEOUT = 60
TITLE_OVERLAP = 0.5  # share of the shorter title's words two titles need in common to count as the same page
SPARSE = 12  # an address with at most this many captures keeps every state change (no smoothing)
# Per address; beyond this, further redirect captures are skipped. Was 60, which hid the
# Workshop site's (indiana.edu/~workshop) later moves; a safety valve, not a sampling rule.
MAX_REDIRECT_FETCHES = 500

WAY = "ostrom"
# Native web sources: born as web pages (user's scope, 2026-12-03).
WEB_TYPES = {"webpage", "blogPost", "newspaperArticle", "magazineArticle"}
# Journal articles count only when the cited URL is the journal's own site: not a DOI resolver,
# an aggregator or index, an archive copy, a video site, or a PDF someone else hosts.
NOT_JOURNAL_SITES = ("doi.org", "jstor.org", "semanticscholar.org", "ncbi.nlm.nih.gov",
                     "archive.org", "openlibrary.org", "youtube.com")
PARKED = re.compile(r"domain (name )?(is )?for sale|buy this domain|this domain may be for sale|"
                    r"parked (free|domain)|domain parking|hugedomains|sedo\b|dan\.com", re.I)
# Titles of pages that answer 200 but say the page or the whole site is gone (soft 404s,
# hosting errors, suspended accounts, bare server defaults).
DEAD = re.compile(r"^404\b|^not found$|\b(page|file|service|site|resource|domain) not found\b|"
                  r"account (has been )?suspended|website (is )?(unavailable|expired)|"
                  r"^index of /|default web site page|welcome to nginx|apache2? .*default page", re.I)
# Titles of a temporary outage page served with 200: an error, not a death.
UNAVAILABLE = re.compile(r"\bservices? (temporarily )?unavailable\b|\bunder maintenance\b", re.I)
# Titles of a paywall or bot check shown to the archive's crawler instead of the page: like a
# 403, they say nothing about the page, so they're neither a title change nor a state.
WALLED = re.compile(r"client challenge|access (restricted|denied)|subscribe to read|just a moment|"
                    r"attention required|are you a robot|captcha", re.I)
# A redirect to an address like this is the site reporting an error, not a move.
ERROR_TARGET = re.compile(r"[?&/](error|err)[=/]|/404\b|notfound|not-found|pagenotfound", re.I)


def host_of(url):
    """Return a URL's lower-case host without "www." ("" if it has none)."""
    return re.sub(r"^www\.", "", urllib.parse.urlsplit(url).hostname or "")


def in_scope(item):
    """True when a snapshot item is a native web source cited by the article (see module doc),
    or a record tagged TEST CASE in Zotero with a web address, whatever its type or host.

    Args:
        item: a snapshot item.
    Returns:
        bool.
    """
    url = item["url"]
    if not url.startswith(("http://", "https://")):
        return False
    # A test case is there to see how its address behaved, so the usual scope doesn't apply.
    if "Test case" in item.get("flags", []):
        return True
    if WAY not in item["ways"]:
        return False
    host = host_of(url)
    if any(host == s or host.endswith("." + s) for s in NOT_JOURNAL_SITES):
        return False
    if item["type"] in WEB_TYPES:
        return True
    return item["type"] == "journalArticle" and not urllib.parse.urlsplit(url).path.lower().endswith(".pdf")


def same_page(a, b):
    """True when URL b names the same page as URL a, ignoring scheme, "www.", default ports and a trailing slash.

    When a has no query string, a query added by b is ignored too: sites redirect to the same
    page plus a cookie or session marker (science.org adds "?cookieSet=1").

    Args:
        a: the page as cited or captured.
        b: where it redirected.
    Returns:
        bool.
    """
    def key(u):
        p = urllib.parse.urlsplit(u.strip())
        host = re.sub(r"^www\.", "", (p.hostname or "").lower())
        # Unquote so "%7Eworkshop" and "~workshop" match (the archive records both spellings).
        path = re.sub(r"/+$", "", urllib.parse.unquote(p.path or "")) or ""
        return host, path, p.query
    ka, kb = key(a), key(b)
    return ka == kb or (not ka[2] and ka[:2] == kb[:2])


def is_home(url):
    """True when a URL is a site's root page (no path beyond "/", no query)."""
    p = urllib.parse.urlsplit(url)
    return (p.path or "/").strip("/") == "" and not p.query


def fetch(url, follow=True):
    """GET a web.archive.org URL, with an on-disk cache and polite retries.

    Args:
        url: the URL (always on web.archive.org).
        follow: False to stop at a redirect and return its Location instead of the page.
    Returns:
        {"status": int, "location": str or None, "body": str (at most 64 KB, decoded)}, or
        {"status": None, "error": str} when the archive couldn't be reached after retries.
    Side effects:
        Writes the answer to .scratch/wayback-cache/; sleeps PAUSE seconds after each request.
    """
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, hashlib.sha1(f"{follow}|{url}".encode()).hexdigest() + ".json")
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)

    class Stop(urllib.request.HTTPRedirectHandler):
        """Return redirects as errors so the Location can be read."""

        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(*([] if follow else [Stop]))
    out = None
    for attempt in range(5):
        try:
            with opener.open(urllib.request.Request(url, headers=HEADERS), timeout=TIMEOUT) as r:
                raw = r.read(65536)
                out = {"status": r.status, "location": None, "body": decode(raw, r.headers)}
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503, 504):
                # Rate limited or the archive is busy: back off and try again.
                time.sleep(20 * (attempt + 1))
                continue
            out = {"status": e.code, "location": e.headers.get("Location"), "body": ""}
        except Exception as e:  # noqa: BLE001 - timeouts and resets: retry, then give up on this one
            time.sleep(10 * (attempt + 1))
            out = {"status": None, "error": type(e).__name__}
            continue
        break
    time.sleep(PAUSE)
    # Don't cache failures: a later run should try again.
    if out and out.get("status"):
        with open(path, "w") as f:
            json.dump(out, f)
    return out or {"status": None, "error": "no answer"}


def decode(raw, headers):
    """Decode page bytes using the HTTP or <meta> charset, falling back to UTF-8 then Latin-1."""
    charset = headers.get_content_charset()
    if not charset:
        m = re.search(rb'charset=["\']?([\w-]+)', raw[:4096], re.I)
        charset = m.group(1).decode("ascii", "replace") if m else "utf-8"
    try:
        return raw.decode(charset, "replace")
    except LookupError:
        return raw.decode("latin-1", "replace")


def cdx(url, **params):
    """Ask the CDX index about one address.

    Args:
        url: the address as cited.
        **params: extra CDX parameters (fl, collapse, ...).
    Returns:
        A list of rows (lists of strings, in fl order) without the header; [] if none or on error.
    """
    q = urllib.parse.urlencode({"url": url, "output": "json", "limit": "20000", **params})
    res = fetch(f"{CDX}?{q}")
    if res.get("status") != 200 or not res["body"].strip():
        return []
    try:
        rows = json.loads(res["body"])
    except json.JSONDecodeError:
        # The body is capped at 64 KB in fetch; a huge list is cut off. Fall back to "none".
        return []
    return rows[1:]


def cdx_full(url, **params):
    """Like cdx(), but reads the whole answer (no 64 KB cap), for long capture lists."""
    q = urllib.parse.urlencode({"url": url, "output": "json", "limit": "20000", **params})
    path = os.path.join(CACHE, hashlib.sha1(f"full|{q}".encode()).hexdigest() + ".json")
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    rows = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{CDX}?{q}", headers=HEADERS), timeout=TIMEOUT * 2) as r:
                body = r.read().decode("utf-8", "replace")
            rows = json.loads(body)[1:] if body.strip() else []
            break
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503, 504):
                time.sleep(20 * (attempt + 1))
                continue
            rows = []
            break
        except Exception:  # noqa: BLE001 - timeouts: retry
            time.sleep(10 * (attempt + 1))
    time.sleep(PAUSE)
    if rows is None:
        return []
    os.makedirs(CACHE, exist_ok=True)
    with open(path, "w") as f:
        json.dump(rows, f)
    return rows


def redirect_target(ts, original):
    """Where an archived redirect pointed.

    Args:
        ts: the capture's 14-digit timestamp.
        original: the URL as captured.
    Returns:
        The target URL, or None if the archive didn't say.
    """
    res = fetch(f"https://web.archive.org/web/{ts}id_/{original}", follow=False)
    loc = res.get("location") or ""
    # The archive rewrites the Location into its own namespace: /web/<ts>id_/<target>.
    m = re.search(r"/web/\d+(?:id_)?/(.+)$", loc)
    return m.group(1) if m else (loc or None)


def page_title(ts, original):
    """The <title> of an archived page, and whether the page reads as dead or parked.

    Args:
        ts: capture timestamp.
        original: URL as captured.
    Returns:
        (title or "", verdict): verdict is "parked" (for sale or parked domain), "dead" (a
        hosting error or "not found" page served with 200, a soft 404), "error" (a temporary
        outage page), "walled" (a paywall or bot check; the title is returned as "") or None.
        A title that is only the site's name (e.g. "NobelPrize.org") is returned as "": it
        says nothing about the page, so it mustn't read as a title change.
    """
    res = fetch(f"https://web.archive.org/web/{ts}id_/{original}")
    body = res.get("body") or ""
    m = re.search(r"<title[^>]*>(.*?)</title>", body, re.I | re.S)
    title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip()[:200] if m else ""
    if PARKED.search(title) or PARKED.search(body[:20000]):
        return title, "parked"
    if DEAD.search(title):
        return title, "dead"
    if UNAVAILABLE.search(title):
        return title, "error"
    if WALLED.search(title):
        return "", "walled"
    bare = re.sub(r"\W", "", title.lower())
    host = host_of(original)
    if bare and bare in (re.sub(r"\W", "", host), re.sub(r"\W", "", host.rsplit(".", 1)[0])):
        return "", None
    return title, None


def similar_titles(a, b):
    """True when two page titles plausibly name the same page.

    Word overlap, measured against the shorter title, so a title that just grows ("Elinor
    Ostrom" -> "Elinor Ostrom, 2009 Nobel Laureate ...") or drops a site-name suffix still
    counts as the same.

    Args:
        a, b: titles.
    Returns:
        bool.
    """
    wa, wb = set(re.findall(r"\w+", a.lower())), set(re.findall(r"\w+", b.lower()))
    if not wa or not wb:
        return True
    return len(wa & wb) / min(len(wa), len(wb)) >= TITLE_OVERLAP


def wayback_url(ts, original):
    """The public Wayback address of one capture (what a reader clicks)."""
    return f"https://web.archive.org/web/{ts}/{original}"


def date_of(ts):
    """'20110430042505' -> '2011-04-30'."""
    return f"{ts[:4]}-{ts[4:6]}-{ts[6:8]}"


def history(url):
    """Build one address's timeline from the Wayback Machine.

    Args:
        url: the record's URL as cited (a #fragment is dropped: the archive ignores it).
    Returns:
        {"queried", "captures", "days", "years", "first", "last", "segments", "events", "blips",
        "ticks"}, or
        {"queried", "captures": 0} when the archive has no capture of the address, plus
        "restricted": True when the archive doesn't list that site's captures publicly.
    """
    queried = url.split("#")[0]
    rows = cdx_full(queried, fl="timestamp,original,statuscode", collapse="digest")
    rows = [r for r in rows if r[2] not in ("-", "")]
    if not rows:
        # Some sites have asked the archive not to list their captures publicly (the CDX index
        # answers 403 "requires authorization", e.g. theguardian.com). Say so rather than
        # implying the page was never captured.
        probe = fetch(f"{CDX}?{urllib.parse.urlencode({'url': queried, 'limit': '1'})}")
        return {"queried": queried, "captures": 0, **({"restricted": True} if probe.get("status") == 403 else {})}
    # Days with at least one capture, per year: how closely the archive watched the page.
    days = cdx_full(queried, fl="timestamp", collapse="timestamp:8")
    years = {}
    for (ts,) in days:
        years[ts[:4]] = years.get(ts[:4], 0) + 1

    # 1. Give each capture a state: live, moved (with its target), home, missing or error.
    states = []
    # Captures that get no state of their own but still show as ticks on the work page's
    # capture lanes: redirects to the same page (the page was there: "live") and crawler blocks.
    extra_ticks = []
    cited_host = (urllib.parse.urlsplit(queried).hostname or "").lower()
    fetched = 0
    for ts, orig, code in rows:
        c = code[:1]
        # The index mixes the address's variants (with and without "www.", http and https). A
        # variant the citation doesn't use can fail on its own (e.g. elinorostrom.com 404s while
        # www.elinorostrom.com works), so only the cited host's errors count.
        other_host = (urllib.parse.urlsplit(orig).hostname or "").lower() != cited_host
        if c == "2":
            states.append({"ts": ts, "orig": orig, "code": code, "state": "live", "otherHost": other_host})
        elif c == "3":
            if fetched >= MAX_REDIRECT_FETCHES:
                continue
            fetched += 1
            target = redirect_target(ts, orig)
            # No target: the archive served a same-second capture of the https page instead,
            # i.e. an http->https redirect. Either way there's no move to show.
            # Same as the capture's own address, or as the cited one (a variant redirecting to
            # the cited spelling is the page being there, not moving).
            if not target or same_page(orig, target) or same_page(queried, target):
                extra_ticks.append((ts, "live"))
                continue  # http->https, www, trailing slash: the same page, not a move
            # "home" only for the root of the same site: a redirect to another site's root
            # (indiana.edu/~workshop -> ostromworkshop.indiana.edu/) is the page moving house.
            state = ("error" if ERROR_TARGET.search(target)
                     else "home" if is_home(target) and not is_home(orig) and host_of(target) == host_of(orig)
                     else "moved")
            states.append({"ts": ts, "orig": orig, "code": code, "state": state, "target": target})
        elif code in ("401", "403", "429"):
            # The site refused the archive's crawler (or rate-limited it): says nothing about the page.
            extra_ticks.append((ts, "blocked"))
            continue
        elif c in "45" and not other_host:
            states.append({"ts": ts, "orig": orig, "code": code, "state": "missing" if c == "4" else "error"})
    if not states:
        # Every capture was a redirect to itself: count it as live on the first and last capture.
        states = [{"ts": rows[0][0], "orig": rows[0][1], "code": rows[0][2], "state": "live"}]

    # 2. Titles of live captures: the first and last of each year and of each run of live
    #    captures. Where two samples in a row disagree (a new title, or dead/parked), bisect the
    #    captures between them to date the change as closely as the archive allows. A live
    #    capture whose page reads as dead or parked takes that state, and so do the unsampled
    #    live captures after it, until a sampled title says otherwise.
    def sample(s):
        if "verdict" not in s:
            s["title"], s["verdict"] = page_title(s["ts"], s["orig"])
        return s

    def differ(a, b):
        # A paywall or bot check isn't a change in the page: don't spend samples dating it.
        va, vb = (None if s["verdict"] == "walled" else s["verdict"] for s in (a, b))
        return va != vb or not similar_titles(a["title"], b["title"])

    live = [s for s in states if s["state"] == "live"]
    picks = set()
    for i, s in enumerate(states):
        if s["state"] != "live":
            continue
        before = states[i - 1] if i else None
        after = states[i + 1] if i + 1 < len(states) else None
        if (not before or before["state"] != "live" or before["ts"][:4] != s["ts"][:4]
                or not after or after["state"] != "live" or after["ts"][:4] != s["ts"][:4]):
            picks.add(id(s))
    sampled = [sample(s) for s in live if id(s) in picks]
    pos = {id(s): k for k, s in enumerate(live)}
    for a, b in zip(sampled, sampled[1:]):
        lo, hi = pos[id(a)], pos[id(b)]
        if not differ(a, b):
            continue
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if differ(live[lo], sample(live[mid])):
                hi = mid
            else:
                lo = mid
    # As with 404s: a "dead" page on a host variant the citation doesn't use says nothing about
    # the cited one.
    states = [s for s in states if not (s.get("otherHost") and s.get("verdict") == "dead")] or states[:1]
    # A sampled paywall or bot check is treated like a 403: a "Crawler blocked" tick, no state.
    walled = [s for s in states if s.get("verdict") == "walled"]
    extra_ticks += [(s["ts"], "blocked") for s in walled]
    states = [s for s in states if s.get("verdict") != "walled"] or states[:1]
    verdict = None
    for s in states:
        if s["state"] != "live":
            verdict = None
            continue
        if "verdict" in s:
            verdict = s["verdict"]
        if verdict in ("dead", "parked", "error"):
            s["state"] = verdict

    # 3. Segments: runs of the same state (a move to a different place starts a new one).
    #    Targets that differ only in letter case, a file extension (.aspx, .html, .php), the
    #    scheme or the subdomain (www., content.) are the same place: a site tidying its
    #    redirects (utne.com went through seven such variants) isn't a new move each time.
    def place(target):
        p = urllib.parse.urlsplit(target)
        domain = ".".join((p.hostname or "").lower().split(".")[-2:])
        path = re.sub(r"\.(aspx?|s?html?|php|jsp)$", "", p.path.lower().rstrip("/"))
        return domain + path

    def sig(s):
        target = s.get("target")
        return s["state"], place(target) if target else None
    segments = []
    for s in states:
        if segments and sig(segments[-1]["first"]) == sig(s):
            segments[-1]["last"] = s
            segments[-1]["n"] += 1
        else:
            segments.append({"first": s, "last": s, "n": 1})

    # Smoothing: on a well-captured address, a single capture in another state between two
    # runs in the same state is a blip (a publisher blocking the crawler for a day, a variant
    # failing), not a turning point: fold it into its neighbours. Sparsely captured addresses
    # keep every capture, since there one capture may be all the archive has of a change.
    blips = 0
    if len(rows) > SPARSE:
        i = 1
        while i < len(segments) - 1:
            if segments[i]["n"] == 1 and sig(segments[i - 1]["first"]) == sig(segments[i + 1]["first"]):
                a, b = segments[i - 1], segments[i + 1]
                segments[i - 1:i + 2] = [{"first": a["first"], "last": b["last"], "n": a["n"] + 1 + b["n"]}]
                blips += 1
                i = max(1, i - 1)
            else:
                i += 1

    # 4. Events: each segment's start, plus title changes within a live segment.
    events = []
    prev_title = None
    starts = {id(seg["first"]) for seg in segments}
    for i, s in enumerate(states):
        ev = None
        if i == 0:
            ev = {"kind": "first", "state": s["state"]}
        elif id(s) in starts:
            ev = {"kind": s["state"]}
        title = s.get("title")
        if title and s["state"] == "live":
            if prev_title and not similar_titles(prev_title, title):
                # A new title on a working page: often a redesign, sometimes a new owner.
                ev = ev or {"kind": "retitled"}
                ev["previousTitle"] = prev_title
            prev_title = title
        if ev:
            ev.update({"ts": s["ts"], "date": date_of(s["ts"]), "status": s["code"],
                       "wayback": wayback_url(s["ts"], s["orig"])})
            if s.get("target"):
                ev["target"] = s["target"]
            if title:
                ev["title"] = title
            events.append(ev)
    last = rows[-1]
    if events[-1]["ts"] != last[0]:
        events.append({"kind": "last", "ts": last[0], "date": date_of(last[0]), "status": last[2],
                       "wayback": wayback_url(last[0], last[1])})

    return {
        "queried": queried,
        "captures": len(rows),
        "days": len(days),
        "years": years,
        "first": date_of(rows[0][0]),
        "last": date_of(last[0]),
        "segments": [{"state": seg["first"]["state"], "from": date_of(seg["first"]["ts"]),
                      "to": date_of(seg["last"]["ts"]), "captures": seg["n"],
                      **({"target": seg["first"]["target"]} if seg["first"].get("target") else {})}
                     for seg in segments],
        "events": events,
        "blips": blips,
        # Every capture as [date, state], for the capture lanes. States as on the band (after
        # dead/parked verdicts), plus "blocked"; errors on other host variants are left out.
        "ticks": sorted([[date_of(s["ts"]), s["state"]] for s in states]
                        + [[date_of(ts), st] for ts, st in extra_ticks]),
    }


def main():
    """Build timelines for the in-scope records (or the keys given) and write linkhistory.json.

    The file is rewritten after every record, keeping earlier timelines, so a run can be stopped
    and picked up again (finished records come back from the cache in seconds). A full run
    finally drops timelines of records no longer in scope.
    """
    only = set(sys.argv[1:])
    with open(SNAPSHOT) as f:
        snap = json.load(f)
    scope = [i for i in snap["items"] if in_scope(i)]
    items = [i for i in scope if not only or i["key"] in only]
    out = {"checked": datetime.date.today().isoformat(), "items": {}}
    if os.path.exists(OUT):
        with open(OUT) as f:
            out["items"] = json.load(f)["items"]

    def save():
        with open(OUT, "w") as f:
            json.dump(out, f, ensure_ascii=False, indent=1, sort_keys=True)

    for n, item in enumerate(items, 1):
        h = history(item["url"])
        h["url"] = item["url"]
        out["items"][item["key"]] = h
        save()
        print(f"[{n}/{len(items)}] {item['key']} {h['captures']} captures, "
              f"{len(h.get('events', []))} events  {item['url'][:80]}", flush=True)
    if not only:
        keep = {i["key"] for i in scope}
        out["items"] = {k: v for k, v in out["items"].items() if k in keep}
        save()
    print(f"{len(out['items'])} timelines in {os.path.relpath(OUT, REPO)}")


if __name__ == "__main__":
    main()
