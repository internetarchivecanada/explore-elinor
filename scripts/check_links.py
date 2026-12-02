"""Check whether the original URLs of the Explore Elinor records still work.

The preservation map splits records by two facts: does the original still work, and is there
an Archive copy (see docs/assets/app.js, stateOf). This script answers the first. It reads the
item URLs from docs/data/snapshot.json, asks each host once, and writes data/linkcheck.json.
scripts/build_snapshot.py then folds those results into the snapshot. Run it, then rebuild:

    python3 scripts/check_links.py          # every URL again
    python3 scripts/check_links.py --new    # only URLs not checked before; keeps the rest
    python3 scripts/build_snapshot.py

Read-only and polite: GET requests only (no cookies, no forms), a generic User-Agent, a few
requests at a time, and at most a few KB read per page. The site itself never contacts these
hosts; it only reads the dated results.

Results per URL: "live" (the page answered 2xx), "gone" (404/410, or the host no longer
exists), or "unknown" (anything else: blocked as a bot, rate limited, server error, timeout).
"unknown" is never shown as gone, because a 403 or a timeout doesn't mean the page vanished.
Plain http:// URLs are tried as https://, since the check runs where only https is allowed;
for those, a 404 over https counts as "unknown", not "gone" (only a host that no longer exists
counts as gone).
Soft 404s (a missing page that redirects to a home page with 200) still read as "live".
"""
import concurrent.futures
import datetime
import json
import os
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNAPSHOT = os.path.join(REPO, "docs", "data", "snapshot.json")
OUT = os.path.join(REPO, "data", "linkcheck.json")
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; explore-elinor-linkcheck/1.0)",
           "Accept": "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8"}
TIMEOUT = 20
WORKERS = 8


def check(url):
    """Ask for one URL and classify the answer.

    Args:
        url: the record's original URL (http or https).
    Returns:
        {"status": "live"|"gone"|"unknown", "code": HTTP status or None,
         "note": short reason, "tried": the URL actually requested}.
    """
    # The container only reaches port 443, so http:// is tried over https.
    tried = "https://" + url[len("http://"):] if url.startswith("http://") else url
    # Some Zotero URLs hold raw spaces or non-ASCII letters, which http.client refuses;
    # percent-encode them, leaving characters that already have a meaning in a URL alone.
    tried = urllib.parse.quote(tried, safe=":/?#[]@!$&'()*+,;=%~")
    try:
        req = urllib.request.Request(tried, method="GET", headers=HEADERS)
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            resp.read(4096)  # enough to know it answered; don't download whole PDFs
            return {"status": "live", "code": resp.status, "note": "", "tried": tried}
    except urllib.error.HTTPError as e:
        status = "gone" if e.code in (404, 410) else "unknown"
        note = e.reason or ""
        # An http:// page tried over https can 404 just because the site's https side is set
        # up differently; only a 404 on the URL as cited counts as gone.
        if status == "gone" and tried != url and url.startswith("http://"):
            status, note = "unknown", f"{e.code} over https; the http original wasn't reachable from here"
        return {"status": status, "code": e.code, "note": note, "tried": tried}
    except urllib.error.URLError as e:
        # A host that no longer resolves is gone; other network errors (refused, TLS, an
        # http-only site we can't reach over https) say nothing about the page.
        if isinstance(e.reason, socket.gaierror):
            return {"status": "gone", "code": None, "note": "host not found", "tried": tried}
        return {"status": "unknown", "code": None, "note": str(e.reason)[:120], "tried": tried}
    except Exception as e:  # noqa: BLE001 - timeouts, TLS, bad URLs: one odd host mustn't stop the run
        return {"status": "unknown", "code": None, "note": type(e).__name__, "tried": tried}


def main():
    """Check the item URLs in the snapshot and write data/linkcheck.json.

    With --new, only URLs missing from the existing data/linkcheck.json are checked (e.g. after
    a Zotero edit changed a record's URL). Earlier results and the file's overall date are kept;
    each new result carries its own "checked" date, which the site shows for that link.
    Without it, every URL is checked again and the file is replaced.
    """
    only_new = "--new" in sys.argv[1:]
    today = datetime.date.today().isoformat()
    with open(SNAPSHOT) as f:
        snap = json.load(f)
    urls = sorted({i["url"] for i in snap["items"] if i["url"].startswith(("http://", "https://"))})
    results, checked = {}, today
    if only_new and os.path.exists(OUT):
        with open(OUT) as f:
            old = json.load(f)
        results, checked = old["results"], old["checked"]
        urls = [u for u in urls if u not in results]
    with concurrent.futures.ThreadPoolExecutor(WORKERS) as pool:
        for url, res in zip(urls, pool.map(check, urls)):
            results[url] = {**res, "checked": today} if only_new else res
    if only_new:
        print("checked: " + "; ".join(f"{u} -> {results[u]['status']}" for u in urls))
    out = {"checked": checked, "results": results}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(out, f, ensure_ascii=False, indent=1, sort_keys=True)
    counts = {}
    for r in results.values():
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    print(f"{len(urls)} URLs checked; all {len(results)} results: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())) +
          f"; written to {os.path.relpath(OUT, REPO)}")


if __name__ == "__main__":
    main()
