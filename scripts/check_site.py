"""Offline checks of this repo's own files, run on every pull request and push to main.

.github/workflows/checks.yml runs each check as its own step. To run them locally:

    python3 scripts/check_site.py                # all three
    python3 scripts/check_site.py python         # just one: python, json or links

- python: every .py file compiles. The scripts are never run or imported, since they use the
  network.
- json: every .json file in data/ and docs/data/ is valid, as strictly as a browser reads it.
- links: links between the site's own pages and files lead somewhere, including the #anchor.
  Most of the site's links are built in docs/assets/app.js, so its quoted file names and
  anchors are checked as well as the HTML and CSS. Links to other sites are skipped
  (scripts/check_links.py looks at the cited URLs), and so are ?query values.

Standard library only, no network, writes nothing. Exits 1 if any check finds a problem.
"""
import html.parser
import json
import pathlib
import posixpath
import re
import sys
import urllib.parse

REPO = pathlib.Path(__file__).resolve().parent.parent
SITE = REPO / "docs"
JSON_DIRS = [REPO / "data", SITE / "data"]

# In JavaScript: a quoted file name, with an optional ?query and #anchor. The query may hold
# ${...}; if that has quotes in it the match stops there, but the file name is still checked.
JS_FILE = re.compile(r"""["'`]([\w./-]+\.(?:html|json|js|css|svg|png|jpe?g|gif|webp|ico|pdf|txt)"""
                     r"""(?:\?[^"'`#\n]*)?(?:\#[\w-]+)?)""")
# In JavaScript: a quoted anchor on its own, e.g. "#versions".
JS_ANCHOR = re.compile(r"""["'`]\#([A-Za-z][\w-]*)["'`]""")
# In JavaScript: an id given to an element the script draws, e.g. h("section", { id: "versions" }).
JS_ID = re.compile(r"""\bid: ["']([\w-]+)["']""")
CSS_URL = re.compile(r"""url\(\s*["']?([^"')]+)""")


class Page(html.parser.HTMLParser):
    """Collects the links and element ids of one HTML page.

    Attributes:
        links: [(line number, link)] from href, src and action attributes.
        ids: the set of element ids an #anchor can lead to.
    """

    def __init__(self, text):
        """Parse the page.

        Args:
            text: the page's HTML.
        """
        super().__init__()
        self.links = []
        self.ids = set()
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        """Record one element's links and id (called by HTMLParser).

        Args:
            tag: the element's name.
            attrs: its (name, value) pairs.
        """
        for name, value in attrs:
            if name in ("href", "src", "action") and value is not None:
                self.links.append((self.getpos()[0], value))
            elif name == "id" and value:
                self.ids.add(value)


def rel(path):
    """Give a path relative to the repo, for messages.

    Args:
        path: a pathlib.Path inside the repo.
    Returns:
        The relative path as a string.
    """
    return path.relative_to(REPO).as_posix()


def check_python():
    """Compile every Python file in memory, without running it.

    Returns:
        (problems, count): a list of messages, and how many files were checked.
    """
    problems = []
    files = [p for p in sorted(REPO.rglob("*.py"))
             if not any(part.startswith(".") for part in p.relative_to(REPO).parts)]
    for path in files:
        try:
            compile(path.read_bytes(), rel(path), "exec", dont_inherit=True)
        except (SyntaxError, ValueError) as err:
            problems.append(f"{rel(path)}:{getattr(err, 'lineno', None) or 1}: {err}")
    return problems, len(files)


def refuse_constant(name):
    """Reject NaN and Infinity, which Python's json accepts but browsers don't.

    Args:
        name: the constant found.
    Raises:
        ValueError: always.
    """
    raise ValueError(f"{name} is not valid JSON")


def check_json():
    """Parse every JSON file in data/ and docs/data/.

    Returns:
        (problems, count): a list of messages, and how many files were checked.
    """
    problems = []
    files = [p for folder in JSON_DIRS for p in sorted(folder.rglob("*.json"))]
    for path in files:
        try:
            json.loads(path.read_text(encoding="utf-8"), parse_constant=refuse_constant)
        except ValueError as err:  # includes JSONDecodeError and UnicodeDecodeError
            problems.append(f"{rel(path)}: {err}")
    return problems, len(files)


def script_lines(path):
    """Read a script's lines, leaving out whole-line comments, which name files in passing.

    Args:
        path: the .js file.
    Returns:
        [(line number, text)].
    """
    lines = enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
    return [(n, line) for n, line in lines if not line.lstrip().startswith(("//", "/*", "*"))]


def check_links():
    """Check every link between the site's own pages and files.

    Returns:
        (problems, count): a list of messages, and how many links were checked.
    """
    # Compare names with this set rather than asking the disk: a Mac's disk ignores upper and
    # lower case, but GitHub Pages doesn't.
    files = {p.relative_to(SITE).as_posix() for p in SITE.rglob("*") if p.is_file()}
    pages = {name: Page((SITE / name).read_text(encoding="utf-8"))
             for name in sorted(files) if name.endswith(".html")}
    scripts = {name: script_lines(SITE / name) for name in sorted(files) if name.endswith(".js")}
    script_ids = {i for lines in scripts.values() for _, line in lines for i in JS_ID.findall(line)}
    all_ids = script_ids.union(*(page.ids for page in pages.values()))

    # (file the link is in, line, link, page the link is relative to)
    links = [(name, n, link, name) for name, page in pages.items() for n, link in page.links]
    anchors = []
    for name, lines in scripts.items():
        for n, line in lines:
            # A script's links are relative to the page that runs it; all pages are in docs/.
            links += [(name, n, link, "index.html") for link in JS_FILE.findall(line)]
            anchors += [(name, n, anchor) for anchor in JS_ANCHOR.findall(line)]
    for name in sorted(files):
        if name.endswith(".css"):
            for n, line in enumerate((SITE / name).read_text(encoding="utf-8").splitlines(), 1):
                links += [(name, n, link, name) for link in CSS_URL.findall(line)]

    problems = []
    count = len(anchors)
    for source, line, link, base in links:
        parts = urllib.parse.urlsplit(link.strip())
        if parts.scheme or parts.netloc:
            continue  # another site, or mailto:, data: and the like
        count += 1
        where = f"docs/{source}:{line}: {link}"
        path = urllib.parse.unquote(parts.path)
        if path.startswith("/"):
            # The site lives under /explore-elinor/, so a leading slash leaves it.
            problems.append(f"{where}: starts with /, which leads outside the site")
            continue
        target = posixpath.normpath(posixpath.join(posixpath.dirname(base), path)) if path else base
        if path.endswith("/") or target == ".":
            target = posixpath.normpath(posixpath.join(target, "index.html"))
        if target not in files:
            problems.append(f"{where}: no such file in docs/")
        elif parts.fragment and target in pages:
            # The script draws on every page, so its ids count for all of them.
            if urllib.parse.unquote(parts.fragment) not in pages[target].ids | script_ids:
                problems.append(f"{where}: no element with that id")
    problems += [f"docs/{source}:{line}: #{anchor}: no element with that id"
                 for source, line, anchor in anchors if anchor not in all_ids]
    return problems, count


CHECKS = {"python": (check_python, "Python files"),
          "json": (check_json, "JSON files"),
          "links": (check_links, "internal links")}


def main(names):
    """Run the named checks and print what they find.

    Args:
        names: keys of CHECKS; empty means all of them.
    Returns:
        The exit status: 0 if all is well, 1 for problems, 2 for an unknown check.
    """
    unknown = [n for n in names if n not in CHECKS]
    if unknown:
        print(f"Unknown check: {', '.join(unknown)} (choose from {', '.join(CHECKS)})")
        return 2
    failed = False
    for name in names or CHECKS:
        check, what = CHECKS[name]
        problems, count = check()
        if not count:
            # Finding nothing to check means a folder moved, not that all is well.
            problems = [f"found no {what} to check"]
        for problem in problems:
            print(problem)
        print(f"{name}: {len(problems)} problem(s) in {count} {what}")
        failed = failed or bool(problems)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
