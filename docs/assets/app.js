/**
 * Explore Elinor: shared page code for the static site in docs/.
 *
 * Every page is a thin HTML shell with <body data-page="...">. This script loads the dated
 * snapshot (data/snapshot.json, written by scripts/build_snapshot.py), draws the shared chrome
 * (menu bar, "Under development" ribbon, footer) and then the page itself:
 *   home    - the collection, its questions, and a card per article (who it's about, a progress
 *             bar), with "Beyond Wikipedia" cards under Ostrom's and Westin's
 *   article - one way in as a source-preservation check (?id=ostrom): subject card with gauge
 *             and headline, spotlight chips, one tile per reference (fill = Archive copy,
 *             border = link check, dashed = web source), open issues folded away; a selected
 *             tile's record box shows its links at a glance beside a small link-fan icon
 *   browse  - the whole collection as a list (rows like the citation index's, in bibliographic
 *             order) with search and filters (?q=&way=&copy=&type=&lang=&flag=)
 *   work    - one record (?key=ZOTEROKEY): a card with its pills and the four questions answered
 *             in one strip (where cited, is it safe, how many links, other versions), then
 *             Convergence (link fan, then Link History: the cited address over time in the
 *             Wayback Machine, from data/linkhistory.json) and Versions (Related editions and
 *             translations, as cards)
 *   citations - the citation index: the same data grounded in the citation rather than the
 *             article. What the Archive has across all works, then one row per work (refs
 *             citing the same work fold together; archive-pass finds nothing cites are
 *             "Not cited yet"): do we have it (a plain "No" for works not ours to copy), its links, where it's
 *             cited (which source on the web, and where in it: today Wikipedia articles and
 *             their refs); a row opens to its places, copies and Convergence fan
 *   urls    - By URL: every cited web address on one shared timeline (its Link History), with
 *             editors' visits marked, so it shows when a citation stopped holding: what the
 *             archive saw when it was cited, what it is now, and whether we have the work
 *   about   - the warning, the ReCite project, the data
 *
 * All text from Zotero is inserted with textContent (never innerHTML), and only http(s) links
 * are rendered, because record fields are written by many people.
 */

const TYPE_LABELS = {
  book: "Book", journalArticle: "Journal article", bookSection: "Book section",
  webpage: "Web page", newspaperArticle: "Newspaper article", magazineArticle: "Magazine article",
  blogPost: "Blog post", encyclopediaArticle: "Encyclopedia article", report: "Report",
  thesis: "Thesis", conferencePaper: "Conference paper", dictionaryEntry: "Dictionary entry",
  tvBroadcast: "TV broadcast", document: "Document", videoRecording: "Video",
  presentation: "Presentation",
};

/**
 * Ways in whose archive pass is under way: their home-page card says "Archive copies: under
 * review" instead of "not checked yet" (user's choice, 2026-12-03: Westin only).
 */
const UNDER_REVIEW = new Set(["westin"]);

/**
 * Source-type groups for the "beyond Wikipedia" pages, in display order (user's choice,
 * 2026-12-08: books, then chapters, then grey literature). The vision doc's Pool B (works not
 * yet cited) names grey literature as a core aim: reports, working papers, conference
 * materials, theses. A work goes in the first group whose test it passes; "other" catches the
 * rest. `always`: show the group even when empty ("None found yet"), since finding it is the aim.
 */
const GREY_TYPES = new Set(["report", "thesis", "conferencePaper", "presentation", "document", "manuscript", "preprint"]);
const SOURCE_GROUPS = [
  { id: "books", label: "Books", test: (i) => i.type === "book" },
  { id: "chapters", label: "Book chapters", test: (i) => i.type === "bookSection" },
  { id: "grey", label: "Grey literature", hint: "reports, working papers, conference materials, theses",
    test: (i) => GREY_TYPES.has(i.type), always: true },
  { id: "other", label: "Other works", test: () => true },
];

/** Item types whose original lives on the open web and can vanish: the fragile ones. */
const WEB_TYPES = new Set(["webpage", "blogPost", "newspaperArticle", "magazineArticle",
  "videoRecording", "presentation", "document", "tvBroadcast"]);

/**
 * Preservation states, each with a symbol and a word so colour is never the only signal.
 * The state answers one question: is there an Archive copy? (Wayback, archive.org or Open
 * Library.) Whether the original link still works (scripts/check_links.py) is a separate fact,
 * shown as a corner mark on the tile (see linkGone) and in the details, except that a record
 * with no copy whose original is gone is "lost".
 * "unchecked" means nobody has looked for a copy yet (no archive pass for that way in), so we
 * don't claim one is missing. `copied` marks states that have a copy, for the headline.
 */
const STATES = {
  archived: { symbol: "●", label: "Archived", copied: true },
  atrisk: { symbol: "◌", label: "At risk/Uncertain" },
  lost: { symbol: "✕", label: "Lost" },
  unchecked: { symbol: "–", label: "Not checked yet" },
  unmatched: { symbol: "?", label: "Not matched yet" },
};

/** What each state means, for the legend's tooltips and the work page. */
const STATE_MEANINGS = {
  archived: "There is an Archive copy (Wayback, archive.org or Open Library)",
  atrisk: "No Archive copy yet; the original still works, or we couldn't tell",
  lost: "No Archive copy, and the original link is gone",
  unchecked: "No archive pass has looked for a copy yet",
  unmatched: "This reference isn't matched to a Zotero record yet",
};

/** True when the link check found the record's original URL gone (404/410, or no such host). */
function linkGone(item) {
  return Boolean(item && item.link && item.link.status === "gone");
}

/** True when the record is tagged ISSUE in Zotero (shown as "Open issue"). */
function hasIssue(item) {
  return Boolean(item && item.flags.includes("Open issue"));
}

/**
 * One working note as page elements: a paragraph per line, with bare URLs made into links.
 * Note text comes from Zotero (plain text, made by build_snapshot.note_text), so it goes in
 * as text nodes, never HTML.
 * @param {{text: string, modified: string}} note
 * @returns {HTMLElement}
 */
function noteBlock(note) {
  const linkify = (line) => line.split(/(https?:\/\/[^\s)]+)/).map((part, i) => (i % 2 ? extLink(part, part) : part));
  return h("div", { class: "note" },
    note.text.split("\n").map((line) => h("p", {}, linkify(line))),
    note.modified ? h("p", { class: "quiet note-date" }, `Updated ${note.modified}`) : null);
}

/**
 * Link to the exact Wikipedia revision a way in was collected from.
 * @param {Object} way - a snapshot way with wikiTitle and revision.
 * @returns {string|null}
 */
function revisionUrl(way) {
  if (!way.wikiTitle || !way.revision) return null;
  return `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(way.wikiTitle)}&oldid=${encodeURIComponent(way.revision)}`;
}

const ZOTERO_ITEM = (snap, key) => `${snap.group.url}/items/${encodeURIComponent(key)}`;

/**
 * Create a DOM element.
 * @param {string} tag - element name.
 * @param {Object} [attrs] - attributes; "class", "href" (http(s) or relative only), "on*" handlers.
 * @param {...(Node|string|null|false)} children - nodes or text; falsy children are skipped.
 * @returns {HTMLElement}
 */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value);
    else if (name === "href") { const safe = safeHref(value); if (safe) el.setAttribute("href", safe); }
    else el.setAttribute(name, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/**
 * Replace an element's children, skipping null/false and flattening nested arrays
 * (plain replaceChildren would print "null" or "[object HTMLElement]" for those).
 * @param {HTMLElement} el
 * @param {...*} children
 */
function fill(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

/**
 * Allow only http(s) URLs and plain relative links; anything else (javascript:, data:) is dropped.
 * A relative link must not start with "//" or "\": browsers treat those as links to another
 * site ("//evil.example" is protocol-relative), so they'd slip past a "relative only" check.
 * @param {string} url
 * @returns {string|null}
 */
function safeHref(url) {
  if (typeof url !== "string") return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (/^[\w.?=&%#-][\w./?=&%#-]*$/.test(url) && !url.includes(":") && !url.startsWith("//")) return url;
  return null;
}

/** An external link that opens in a new tab, marked with an arrow. */
function extLink(url, text) {
  return h("a", { href: url, target: "_blank", rel: "noopener" }, text, " ↗");
}

/**
 * The preservation state of one record.
 * @param {Object|undefined} item - snapshot item, or undefined for an unmatched ref.
 * @returns {string} a key of STATES.
 */
function stateOf(item) {
  if (!item) return "unmatched";
  if (item.copies.length) return "archived";
  if (!item.archiveChecked) return "unchecked";
  // No copy: an unknown link (blocked, timed out, no URL) counts as at risk, not lost.
  return linkGone(item) ? "lost" : "atrisk";
}

/**
 * One line on the original URL's link check, with its date and code, for the work page's
 * "Is it safe?" answer.
 * @param {Object} item - snapshot item.
 * @param {string|null} checkedOn - snapshot.linksCheckedOn (YYYY-MM-DD).
 * @returns {string|null} null when the item has no URL.
 */
function linkLine(item, checkedOn) {
  if (!item.url) return null;
  if (!item.link) return "Original link: not checked yet.";
  // A link checked later than the rest (check_links.py --new) carries its own date.
  const date = item.link.checked || checkedOn;
  const when = date ? ` (checked ${date})` : "";
  if (item.link.status === "live") return `Original link: works${when}.`;
  if (item.link.status === "gone") return `Original link: gone${item.link.code ? `, ${item.link.code}` : ""}${when}.`;
  return `Original link: couldn't tell${item.link.code ? ` (${item.link.code})` : ""}; the site may block automated checks${when}.`;
}

/** Read one query-string parameter. */
function param(name) {
  return new URLSearchParams(location.search).get(name);
}

/** Load the snapshot JSON. Throws if it can't be fetched. */
async function loadSnapshot() {
  const resp = await fetch("data/snapshot.json");
  if (!resp.ok) throw new Error(`snapshot: HTTP ${resp.status}`);
  return resp.json();
}

/**
 * Draw the menu bar, the ribbon and the footer around <main>.
 * Search is a small field in the menu bar rather than the centre of the home page: the site is
 * for exploring, and searching is a side door. Browse has its own full search box, so the menu
 * bar leaves it out there.
 * @param {Object} snap - the snapshot (for the "as of" date).
 * @param {string} page - the current page name (from <body data-page>).
 */
function renderChrome(snap, page) {
  const search = page === "browse" ? null
    : h("form", { class: "header-search", action: "browse.html", method: "get", role: "search" },
      h("label", { for: "site-q", class: "visually-hidden" }, "Search the collection"),
      h("input", { id: "site-q", name: "q", type: "search", placeholder: "Search the collection" }));
  document.body.prepend(
    h("header", { class: "site-header" },
      // The home page's own pairing, small-caps label then bold serif title (user, 2026-12-09):
      // the label marks "Elinor" as the project's name, so the menu bar drops the quotes (About
      // keeps them). aria-label keeps it one name for screen readers.
      h("a", { class: "site-name", href: "index.html", "aria-label": "Explore Elinor, home" },
        // A colon after the label, like the home title's "Elinor: a study in…" (user, 2026-12-09).
        h("span", { class: "site-name-verb" }, "Explore:"), " ", h("span", { class: "site-name-title" }, "Elinor")),
      // Two equal ways to explore the same data (user's option A, 2026-12-09): from the article
      // (home → article page) or from the citation (the index). The current view is marked,
      // including on its deeper pages; work pages are shared by both, so they mark neither.
      h("nav", {}, search,
        h("span", { class: "nav-views" },
          h("a", { href: "index.html", "aria-current": page === "home" || page === "article" ? "page" : null }, "By article"),
          h("a", { href: "citations.html", "aria-current": page === "citations" ? "page" : null }, "By citation"),
          // A third view (user, 2026-12-09): the cited address over time (Link History).
          h("a", { href: "urls.html", "aria-current": page === "urls" ? "page" : null }, "By URL")),
        h("a", { href: "browse.html", "aria-current": page === "browse" ? "page" : null }, "Browse"),
        h("a", { href: "about.html", "aria-current": page === "about" ? "page" : null }, "About"))),
    h("div", { class: "ribbon", "aria-hidden": "true" }, h("span", {}, "Under development")),
  );
  document.body.append(
    h("footer", { class: "site-footer" },
      `Under active development: information is not complete or correct. Data as of ${snap.asOf}, from the public Zotero group `,
      extLink(snap.group.url, snap.group.name), ". ", h("a", { href: "about.html" }, "About this site")),
  );
}

/** The ways in that are Wikipedia articles (not "beyond Wikipedia"). */
function articles(snap) {
  return snap.ways.filter((w) => w.kind === "article");
}

/** Index items by Zotero key. */
function byKey(snap) {
  return new Map(snap.items.map((i) => [i.key, i]));
}

/**
 * The filled part of a progress bar.
 * Width is set through el.style (the CSSOM), not a style="" attribute: the pages' Content-
 * Security-Policy blocks inline style attributes but allows script-set styles.
 * @param {number} pct - 0 to 100.
 * @returns {HTMLElement}
 */
function barFill(pct) {
  const span = h("span");
  span.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  return span;
}


/**
 * "2018-03-04" from a Wayback URL (/web/20180304055801/...), or null for other links.
 * @param {string} url
 * @returns {string|null}
 */
function waybackDate(url) {
  const m = /\/web\/(\d{4})(\d{2})(\d{2})/.exec(url || "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * The body of a selected tile's detail card on the article page. Left: the heading (title,
 * meta line, pills; from renderArticle), a note only where the pills can't speak for
 * themselves (the original link couldn't be checked), an open issue with its notes folded
 * away, and the next steps. Right: the links at a glance (linkSummary), with Wayback dates.
 * Kept minimal (user, 2026-12-04): no sentence repeating the "Safely archived" pill, no copy
 * titles or state definitions, no "Wikipedia accessed" dates (those are on the work page).
 * @param {Object} snap - the snapshot.
 * @param {Object} way - the way in the tile belongs to.
 * @param {{ref?: Object, item?: Object}} t - the tile: its Wikipedia ref (if in article order) and record.
 * @param {{heading?: (Node|string)[]}} [opts] - heading: the title, meta line and pills (renderArticle).
 * @returns {Node[]}
 */
function tileDetail(snap, way, t, opts = {}) {
  const item = t.item;
  if (!item) {
    return [
      h("h3", {}, `Ref ${t.ref.n} · ${t.ref.title}`),
      h("p", {}, "This reference isn't matched to a record in the collection yet."),
      h("p", {}, h("a", { href: `browse.html?q=${encodeURIComponent(t.ref.title)}` }, "Search the collection for it →"))];
  }
  const link = item.link ? item.link.status : null;
  const canSave = !item.copies.length && /^https?:\/\//.test(item.url);
  return [h("div", { class: "detail-main" },
    opts.heading || h("h3", {}, t.ref ? `Ref ${t.ref.n} · ` : "", item.title),
    // No copy yet: offer to make one, right under the pills and above the closing links (user,
    // 2026-12-04). Save Page Now takes the original URL after /save/.
    canSave ? h("p", { class: "v2-save" }, extLink(`https://web.archive.org/save/${item.url}`, "Save it now")) : null,
    // The pills already say "works" or "gone"; only "couldn't tell" needs a word of explanation.
    item.url && link !== "live" && link !== "gone"
      ? h("p", { class: "quiet" }, "We couldn't check whether the original link still works: some sites block automated checks.")
      : null,
    // An open issue: a short callout, the team's working notes folded away (they're written for
    // the team, with raw DOIs and URLs, and overwhelmed newcomers).
    hasIssue(item)
      ? h("div", { class: "v2-callout" },
        h("p", {}, h("span", { class: "v2-issue-dot static", "aria-hidden": "true" }), "We're still checking this one."),
        h("details", {}, h("summary", {}, "Show working notes"),
          item.notes && item.notes.length ? item.notes.map(noteBlock) : h("p", { class: "quiet" }, "No note yet; see the Zotero record.")))
      : null,
    h("p", { class: "card-links" },
      h("a", { href: `work.html?key=${encodeURIComponent(item.key)}` }, "See everything about this work →"),
      extLink(ZOTERO_ITEM(snap, item.key), "Zotero record"))),
  linkSummary(item)];
}

// ---------------------------------------------------------------------------------------------
// Pages

/**
 * Who each article is about, for the subject card at the top of its article page. The summary
 * is the opening of the Wikipedia article (CC BY-SA, hence the "From Wikipedia" badge and
 * link). Static text: the pages' Content-Security-Policy keeps the site from calling Wikipedia
 * at view time. Articles without an entry get a plain card (name and a link to the article).
 */
const SUBJECTS = {
  ostrom: {
    name: "Elinor Ostrom",
    description: "American political economist (1933–2012)",
    summary: "Elinor Claire \"Lin\" Ostrom was an American political scientist and political economist whose work was "
      + "associated with New Institutional Economics and the resurgence of political economy. In 2009, she was awarded "
      + "the Nobel Memorial Prize in Economic Sciences for her \"analysis of economic governance, especially the "
      + "commons\", which she shared with Oliver E. Williamson; she was the first woman to win the prize.",
    pronoun: "her",
  },
  // From the Wikipedia summary of revision 1368886387, the revision this site uses for Westin.
  // "the" rather than a pronoun: the link reads "Read the full Wikipedia article".
  westin: {
    name: "Alan F. Westin",
    description: "American academic (1929–2013)",
    summary: "Alan Furman Westin was a Professor of Public Law & Government Emeritus, Columbia University, former "
      + "publisher of Privacy & American Business, and former President of the Center for Social & Legal Research.",
    pronoun: "the",
  },
  // From the Wikipedia summary of revision 1389440257 (2026-12-03), the current one when
  // fetched; the citations were collected from revision 1386106467.
  arendt: {
    name: "Hannah Arendt",
    description: "German, Jewish, and American historian and philosopher (1906–1975)",
    summary: "Hannah Arendt was a German and American philosopher, political theorist, and public historian. "
      + "She was one of the most influential political theorists of the twentieth century.",
    pronoun: "the",
  },
  // From the Wikipedia summary of revision 1389284781 (2026-12-02), the current one when fetched.
  sen: {
    name: "Amartya Sen",
    description: "Indian economist and Nobel laureate (born 1933)",
    summary: "Amartya Kumar Sen is an Indian economist and philosopher. Sen has taught and worked in England and the "
      + "United States since 1972. In 1998, he received the Nobel Prize in Economic Sciences for his contributions to "
      + "welfare economics. He has also made major contributions to social choice theory, economic and social justice, "
      + "economic theories of famines, decision theory, development economics, public health, and the measures of "
      + "well-being of countries.",
    pronoun: "the",
  },
};

/**
 * A half-circle gauge: the archived share in bluish green, the rest in amber, a needle at the share.
 * @param {number} share - 0 to 1.
 * @returns {SVGElement}
 */
function gauge(share) {
  const r = 40, cx = 50, cy = 50;
  // Angle runs from 180° (left, 0%) to 0° (right, 100%).
  const at = (f) => [cx + r * Math.cos(Math.PI * (1 - f)), cy - r * Math.sin(Math.PI * (1 - f))];
  const arc = (f0, f1) => { const [x0, y0] = at(f0), [x1, y1] = at(f1); return `M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}`; };
  const [nx, ny] = at(share);
  return svgEl("svg", { viewBox: "0 0 100 56", class: "gauge", "aria-hidden": "true" },
    share > 0 ? svgEl("path", { d: arc(0, share), class: "gauge-ok" }) : null,
    share < 1 ? svgEl("path", { d: arc(share, 1), class: "gauge-risk" }) : null,
    svgEl("line", { x1: cx, y1: cy, x2: cx + (nx - cx) * 0.8, y2: cy + (ny - cy) * 0.8, class: "gauge-needle" }),
    svgEl("circle", { cx, cy, r: 2.5, class: "gauge-hub" }));
}

/**
 * Article page (article.html?id=…): one way in, a Wikipedia article or a "Beyond Wikipedia"
 * archive-pass set, as a source-preservation check. The layout follows the "Are Her Wikipedia
 * Sources Safe?" sketch (user's screenshot; tried on a trial page, then made the article page
 * for every way in, 2026-12-03): a subject card with the headline and gauge, spotlight chips,
 * the tiles, open issues folded away, a drawn legend, and the selected tile's detail.
 *
 * Tiles carry three facts (see .v2-tile in style.css): fill = Archive copy, border colour = the
 * original link's check, border style = web source (dashed) or not (solid). An article with no
 * archive pass yet (Arendt, Westin) isn't processed: its tiles keep their number and border
 * style but no colour, and only the chips that don't depend on the pass are offered. Beyond
 * Wikipedia sets are archive-pass finds, so they're coloured like a processed article; their
 * tiles are split into source-type sections (books, book chapters, grey literature; see
 * SOURCE_GROUPS), each with its own heading and small grid.
 */
function renderArticle(snap, main) {
  const way = snap.ways.find((w) => w.id === param("id")) || snap.ways[0];
  const items = byKey(snap);
  const subject = SUBJECTS[way.id];
  const beyond = way.kind === "beyond";
  const processed = beyond || way.archiveChecked;
  document.title = `${way.name} · Explore Elinor`;
  // Tiles: refs in article order when we have a ref list (data/refs/*.tsv); else the way's items,
  // by title. Beyond-Wikipedia pages split their items into source-type sections
  // (SOURCE_GROUPS), numbered on across the sections.
  const wayItems = way.refs ? [] : snap.items.filter((i) => i.ways.includes(way.id));
  let sections = null;
  if (beyond) {
    const left = new Set(wayItems);
    let n = 0;
    sections = SOURCE_GROUPS.map((g) => {
      const mine = wayItems.filter((i) => left.has(i) && g.test(i));
      mine.forEach((i) => left.delete(i));
      return { group: g, tiles: mine.map((i) => ({ label: String(++n), item: i })) };
    }).filter((s) => s.tiles.length || s.group.always);
  }
  const tiles = way.refs
    ? way.refs.map((r) => ({ label: String(r.n), ref: r, item: items.get(r.item) }))
    : sections ? sections.flatMap((s) => s.tiles)
      : wayItems.map((i, n) => ({ label: String(n + 1), item: i }));
  const unit = way.refs ? "references" : "items";
  const rev = revisionUrl(way);
  const parent = beyond ? snap.ways.find((w) => w.id === way.parent) : null;

  // Spotlight groups, in chip order. "Fragile" = born on the web. There is no "durable" chip
  // (dropped 2026-12-03): books and journals aren't safe by kind (all four of Ostrom's at-risk
  // refs are journal articles), and the solid tile border already marks "not a web source".
  // `pass`: only offered once an archive pass has looked (the tiles show no colour before that).
  const web = (t) => Boolean(t.item && WEB_TYPES.has(t.item.type));
  const GROUPS = [
    { id: "archived", label: "Archived", pass: true, test: (t) => stateOf(t.item) === "archived" },
    { id: "atrisk", label: "At Risk", pass: true, test: (t) => ["atrisk", "lost"].includes(stateOf(t.item)) },
    { id: "fragile", label: "Fragile Web Links", icon: "⏳", test: web },
    { id: "live", label: "Live Links", pass: true, test: (t) => Boolean(t.item && t.item.link && t.item.link.status === "live") },
    { id: "dead", label: "Dead Links", icon: "🪦", pass: true, test: (t) => linkGone(t.item) || stateOf(t.item) === "lost" },
    { id: "issue", label: "Open issues", test: (t) => hasIssue(t.item), hidden: true },
  ];
  const n = (g) => tiles.filter(GROUPS.find((x) => x.id === g).test).length;
  const on = new Set(); // spotlighted groups; empty = all

  // The subject card: who the article is about (or what the set is), then the score band.
  const hero = h("section", { class: "card v2-hero" },
    h("div", { class: "v2-subject" },
      h("h1", { class: "v2-serif" }, subject ? subject.name : way.name),
      subject
        ? [h("p", { class: "quiet" }, subject.description, " · ", h("span", { class: "v2-badge" }, "From Wikipedia")),
          h("p", {}, subject.summary)]
        : beyond
          ? h("p", {}, "Works about ", parent ? h("a", { href: `article.html?id=${encodeURIComponent(parent.id)}` }, parent.name) : "this subject",
            " found on archive.org by an archive pass, that ", parent ? `the ${parent.name} article` : "the article", " doesn't cite.")
          : null,
      rev ? h("p", {}, h("a", { href: rev, target: "_blank", rel: "noopener" },
        `Read ${subject ? subject.pronoun : "the"} full Wikipedia article →`)) : null));
  const crumbs = h("p", { class: "crumbs" }, h("a", { href: "index.html" }, "Collection"), " › ", way.name);
  const kicker = h("p", { class: "v2-kicker" }, "A source-preservation check");

  // No records yet (Sen): say so instead of an empty grid and a "0 of 0" headline.
  if (!tiles.length) {
    hero.append(h("div", { class: "v2-score" }, h("div", {},
      h("p", { class: "v2-headline v2-serif" }, "Items: TBD"),
      h("p", { class: "quiet" }, "This article's citations aren't in the collection yet."))));
    main.append(crumbs, kicker, hero);
    return;
  }

  const detail = h("div", { class: "card v2-detail", "aria-live": "polite" },
    h("p", { class: "quiet" }, "Click any square for its details."));
  const tileClass = `v2-tiles${tiles.length > 100 ? " v2-tiles-small" : ""}${processed ? "" : " v2-unprocessed"}`;
  // With source-type sections the grid is a wrapper of one small grid per section.
  const grid = h("div", { class: sections ? "v2-groups" : tileClass });
  const chips = h("div", { class: "v2-chips", role: "group", "aria-label": "Spotlight a group" });

  /** Dim tiles outside every spotlighted group (shift-click combines: a tile must be in all). */
  function spotlight() {
    for (const t of tiles) t.button.classList.toggle("dim", [...on].some((g) => !GROUPS.find((x) => x.id === g).test(t)));
    for (const c of chips.querySelectorAll("button")) {
      c.setAttribute("aria-pressed", String(c.dataset.group ? on.has(c.dataset.group) : !on.size));
    }
    // A chip click can clear the issue spotlight; keep the list's toggle in step.
    if (issueList && !on.has("issue") && !issueList.hidden) {
      issueList.hidden = true;
      issueNote.setAttribute("aria-expanded", "false");
      issueNote.querySelector(".v2-show").textContent = "Show them";
    }
  }
  /** Click: spotlight only this group (or clear it); shift-click: add it to or drop it from the combination. */
  function pick(id, shift) {
    if (!id) on.clear();
    else if (shift) { if (on.has(id)) on.delete(id); else on.add(id); }
    else if (on.size === 1 && on.has(id)) on.clear();
    else { on.clear(); on.add(id); }
    spotlight();
  }

  for (const t of tiles) {
    const state = stateOf(t.item);
    const gone = linkGone(t.item);
    const issue = hasIssue(t.item);
    // Border colour = the original link's check: live (blue), gone (vermillion + ×), else grey.
    const link = t.item && t.item.link ? t.item.link.status : "unknown";
    const linkWords = { live: ", original link works", gone: ", original link gone" }[link] || ", original link: couldn't tell";
    const name = t.ref ? `Ref ${t.ref.n}` : (t.item ? t.item.title : "");
    t.button = h("button", {
      type: "button", "aria-pressed": "false",
      class: `v2-tile${processed ? ` v2-${state} v2-link-${link}` : ""}${web(t) ? " v2-web" : ""}`,
      "aria-label": `${name}: ${processed ? `${STATES[state].label}${linkWords}` : "archive copies not checked yet"}${web(t) ? ", web source" : ""}${issue ? ", open issue" : ""}`,
      title: t.item ? t.item.title : (t.ref ? t.ref.title : ""),
    }, t.label,
    // "×" (U+00D7), not "✕": every font has it, so the badge never shows up empty.
    processed && gone ? h("span", { class: "v2-gone-badge", "aria-hidden": "true" }, "×") : null,
    issue ? h("span", { class: "v2-issue-dot", "aria-hidden": "true" }) : null);
    t.button.addEventListener("click", () => {
      grid.querySelectorAll("[aria-pressed=true]").forEach((b) => b.setAttribute("aria-pressed", "false"));
      t.button.setAttribute("aria-pressed", "true");
      const s = stateOf(t.item);
      const pill = { archived: "Safely archived", atrisk: "At risk", lost: "Lost", unchecked: "Not checked yet", unmatched: "Not matched yet" }[s];
      fill(detail, tileDetail(snap, way, t, {
        heading: t.item ? [
          // A work the article cites more than once shows all its refs in the pill ("Refs 11, 16"),
          // in article order, rather than in a sentence of its own.
          h("h3", { class: "v2-detail-title" }, t.ref ? h("span", { class: "v2-ref", title: "Where the article cites this work" },
            (() => { const all = way.refs.filter((r) => r.item === t.item.key).map((r) => r.n); return all.length > 1 ? `Refs ${all.join(", ")}` : `Ref ${t.ref.n}`; })())
            : null, t.item.title),
          h("p", { class: "quiet" }, [TYPE_LABELS[t.item.type] || t.item.type, t.item.source, t.item.year].filter(Boolean).join(" · ")),
          h("p", {}, h("span", { class: `v2-pill v2-pill-${s}`, title: STATE_MEANINGS[s] }, pill),
            web(t) ? h("span", { class: "v2-pill v2-pill-web" }, "⏳ Fragile web link") : null,
            linkGone(t.item) ? h("span", { class: "v2-pill v2-pill-dead" }, "🪦 Original link gone")
              : t.item.link && t.item.link.status === "live" ? h("span", { class: "v2-pill v2-pill-live" }, "Original link works") : null)] : undefined,
      }));
    });
    if (!sections) grid.append(t.button);
  }
  if (sections) {
    for (const s of sections) {
      const nArchived = s.tiles.filter((t) => stateOf(t.item) === "archived").length;
      grid.append(h("section", { class: "v2-group" },
        h("h3", { class: "v2-group-head" }, s.group.label,
          h("span", { class: "quiet" }, ` · ${s.tiles.length}${s.tiles.length ? ` · ${nArchived} archived` : ""}`),
          s.group.hint ? h("span", { class: "quiet v2-group-hint" }, ` (${s.group.hint})`) : null),
        s.tiles.length
          ? h("div", { class: tileClass }, s.tiles.map((t) => t.button))
          : h("p", { class: "quiet" }, "None found yet.")));
    }
  }

  const all = h("button", { type: "button", class: "v2-chip v2-chip-all", "aria-pressed": "true" }, `All (${tiles.length})`);
  all.addEventListener("click", () => pick(null));
  chips.append(all, ...GROUPS.filter((g) => !g.hidden && (processed || !g.pass) && n(g.id)).map((g) => {
    const b = h("button", { type: "button", class: `v2-chip v2-chip-${g.id}`, "data-group": g.id, "aria-pressed": "false" },
      g.icon ? h("span", { "aria-hidden": "true" }, `${g.icon} `) : null, `${g.label} (${n(g.id)})`);
    b.addEventListener("click", (e) => pick(g.id, e.shiftKey));
    return b;
  }));

  // Open issues, out of the way until asked for (feedback: the old sidebar of working notes
  // overwhelmed newcomers). One quiet line under the grid; clicking it spotlights those tiles
  // and opens a short list (ref, title, last updated; no note text). A record cited twice is
  // one entry ("Refs 11, 16").
  const issueRows = new Map();
  for (const t of tiles) {
    if (!hasIssue(t.item)) continue;
    if (!issueRows.has(t.item.key)) issueRows.set(t.item.key, { item: t.item, tiles: [] });
    issueRows.get(t.item.key).tiles.push(t);
  }
  const nIssues = issueRows.size;
  const refWord = (k) => (way.refs ? (k > 1 ? "Refs " : "Ref ") : (k > 1 ? "Squares " : "Square "));
  const issueList = nIssues ? h("div", { class: "v2-issues", id: "v2-issues", hidden: true },
    h("ul", {}, [...issueRows.values()]
      .sort((a, b) => (b.item.updated || "").localeCompare(a.item.updated || ""))
      .map(({ item, tiles: ts }) => h("li", {},
        // flatMap: h() flattens only one level of nested children.
        h("span", { class: "v2-issue-refs" }, refWord(ts.length), ts.flatMap((t, i) => [i ? ", " : "",
          h("button", { type: "button", class: "linklike", onclick: () => { t.button.click(); detail.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }, t.label)])),
        " · ", h("a", { href: `work.html?key=${encodeURIComponent(item.key)}` }, item.title),
        item.updated ? h("span", { class: "quiet" }, ` · updated ${item.updated}`) : null))),
    h("p", { class: "quiet" }, "Click one to see what we're checking. ",
      h("a", { href: `browse.html?way=${encodeURIComponent(way.id)}&flag=${encodeURIComponent("Open issue")}` }, "See all open issues in Browse →")))
    : null;
  const issueNote = nIssues ? h("button", { type: "button", class: "v2-issue-note linklike", "aria-expanded": "false", "aria-controls": "v2-issues" },
    h("span", { class: "v2-issue-dot static", "aria-hidden": "true" }),
    `${nIssues} ${unit === "references" ? "reference" : "item"}${nIssues === 1 ? " has" : "s have"} open questions we're still checking. `,
    h("span", { class: "v2-show" }, "Show them")) : null;
  if (issueNote) {
    issueNote.addEventListener("click", () => {
      const open = issueList.hidden;
      issueList.hidden = !open;
      issueNote.setAttribute("aria-expanded", String(open));
      issueNote.querySelector(".v2-show").textContent = open ? "Hide them" : "Show them";
      // Opening spotlights the issue tiles; closing clears that spotlight (other chips stay).
      if (open) on.add("issue"); else on.delete("issue");
      spotlight();
    });
  }

  // The score band: gauge and headline once an archive pass has looked; otherwise say it hasn't.
  const archived = n("archived");
  const risk = n("atrisk");
  const unchecked = tiles.filter((t) => ["unchecked", "unmatched"].includes(stateOf(t.item))).length;
  const pct = Math.round((100 * archived) / tiles.length);
  const what = beyond ? `${tiles.length} ${unit} found beyond Wikipedia`
    : `${tiles.length} ${unit} in ${subject ? `${subject.name}'s` : "this"} article`;
  const source = rev
    ? ["Wikipedia ", extLink(rev, `revision ${way.revision} (${way.revisionDate})`), way.revisionNote ? `, ${way.revisionNote}` : ""]
    : "Found by an archive pass";
  hero.append(h("div", { class: "v2-score" },
    processed ? h("div", { class: "v2-gauge" }, gauge(archived / tiles.length), h("p", { class: "v2-pct" }, `${pct}%`)) : null,
    h("div", {},
      processed
        ? h("p", { class: "v2-headline v2-serif" }, h("span", { class: "v2-ok" }, String(archived)), " of ", h("strong", {}, String(tiles.length)),
          ` ${unit} safely archived`, risk ? [" — ", h("span", { class: "v2-risk" }, String(risk)), " at risk"] : null,
          unchecked ? ` · ${unchecked} not checked yet` : null)
        : h("p", { class: "v2-headline v2-serif" },
          `Archive copies ${UNDER_REVIEW.has(way.id) ? "under review" : "not checked yet"} for these ${tiles.length} ${unit}`),
      h("p", { class: "quiet" }, processed
        // Kept short (user, 2026-12-04); what counts as a copy is on the About page.
        ? `Does each of the ${what} have a copy in the Internet Archive, so it can still be checked if the original disappears?`
        : UNDER_REVIEW.has(way.id)
          ? `An archive pass is looking for Archive copies of the ${what}; until it's done, the squares aren't colored. Click any square for what we know about it.`
          : `No archive pass has looked for Archive copies of the ${what} yet, so the squares aren't colored. Click any square for what we know about it.`),
      h("p", { class: "quiet" }, source, ` · data as of ${snap.asOf}`, snap.linksCheckedOn ? ` · original links checked ${snap.linksCheckedOn}` : ""))));

  // Drawn legend in two rows (user, 2026-12-04: the fill and the border mean different things):
  // Fill = Archive copy?; Border = the original link (colour) and the kind of source (dashed or
  // solid). Each swatch is a mini tile showing only its row's channel (fill swatches keep a
  // plain border, border swatches a plain fill), so the rows can't be read across each other.
  // Uncoloured (unprocessed) pages keep only the dashed/solid part.
  const lost = tiles.some((t) => stateOf(t.item) === "lost");
  const rows = [
    processed && ["Fill", "Archive copy?", [["v2-archived", "Archived"], ["v2-atrisk", "At risk"],
      lost ? ["v2-lost", "Lost"] : null, unchecked ? ["v2-unchecked", "Not checked yet"] : null]],
    ["Border", processed ? "Original link, and kind of source" : "Kind of source", [
      processed ? ["v2-key-border v2-link-live", "Link works"] : null,
      processed ? ["v2-key-border v2-link-gone", "Link gone", "×"] : null,
      processed ? ["v2-key-border", "Couldn't tell"] : null,
      ["v2-key-line v2-web", "Dashed: web source"], ["v2-key-line", "Solid: book, journal…"]]],
  ].filter(Boolean);
  const legend = [
    h("dl", { class: "v2-legend" }, rows.map(([name, question, keys]) => h("div", { class: "v2-legend-row" },
      h("dt", {}, h("strong", {}, name), h("span", { class: "quiet" }, ` · ${question}`)),
      keys.filter(Boolean).map(([cls, words, badge]) => h("dd", {},
        h("span", { class: `v2-swatch ${cls}`, "aria-hidden": "true" }, badge ? h("span", { class: "v2-gone-badge" }, badge) : null),
        words))))),
    // Only where there are link colours to explain.
    processed ? h("p", { class: "quiet v2-key-note" },
      "Some sites block automated link checks, so a gray border means we couldn't tell, not that the link is broken.") : null,
  ];

  // fill(), not main.append(): it skips the null parts (no issues) and flattens the legend.
  fill(main, crumbs, kicker, hero,
    h("h2", { class: "v2-serif v2-section" }, way.refs ? "Wikipedia References" : beyond ? "Works found" : "Cited works"),
    h("p", { class: "v2-hint" }, chips.children.length > 1
      ? "Spotlight a group below (shift-click to combine), or click any square for its details:"
      : "Click any square for its details:"),
    chips, grid,
    issueNote, issueList,
    legend,
    detail,
    // Browse, filtered to this way in under "Found through".
    h("p", { class: "v2-browse" }, h("a", { href: `browse.html?way=${encodeURIComponent(way.id)}` }, "Browse all items as a list →")),
  );
  spotlight();
}

/**
 * Browse: search box, facet filters and the records as a list in bibliographic order, its rows
 * like the citation index's (see browseRow). State lives in the URL.
 */
function renderBrowse(snap, main) {
  const FACETS = [
    // "Found through" (user's wording, 2026-12-03): the code says "way in", but readers couldn't guess it.
    { id: "way", label: "Found through", values: (i) => i.ways, name: (v) => (snap.ways.find((w) => w.id === v) || {}).name || v },
    { id: "copy", label: "Archive copy", values: (i) => [i.copies.length ? "copy" : i.archiveChecked ? "nocopy" : "unchecked"],
      name: (v) => ({ copy: "Yes", nocopy: "No copy found", unchecked: "Not checked yet" })[v] || v },
    { id: "link", label: "Original link", values: (i) => [!i.url ? "nourl" : i.link ? i.link.status : "unchecked"],
      name: (v) => ({ live: "Works", gone: "Gone", unknown: "Couldn't tell", unchecked: "Not checked yet", nourl: "No URL" })[v] || v },
    { id: "type", label: "Type", values: (i) => [i.type], name: (v) => TYPE_LABELS[v] || v },
    { id: "lang", label: "Language", values: (i) => [i.language || "Not recorded"], name: (v) => v },
    { id: "flag", label: "Flags", values: (i) => i.flags, name: (v) => v },
  ];
  const params = new URLSearchParams(location.search);
  const chosen = Object.fromEntries(FACETS.map((f) => [f.id, new Set(params.getAll(f.id))]));
  let query = params.get("q") || "";
  let shown = 60;
  // In bibliographic order, like a reference list (the rows read author first).
  const ordered = [...snap.items].sort((a, b) => {
    const ka = bibKey({ item: a, title: a.title });
    const kb = bibKey({ item: b, title: b.title });
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  // Where each record was found, worked out the citation index's way (articles with ref
  // numbers, archive passes), for the "Found through" column.
  const places = new Map(citationIndex(snap).filter((e) => e.item).map((e) => [e.item.key, e]));

  const input = h("input", { id: "q", type: "search", value: query, placeholder: `Search ${snap.items.length} items: title, author, year` });
  const aside = h("aside", { id: "filters", class: "facets", "aria-label": "Filters" });
  const results = h("div", { class: "results" });

  /** Does an item pass the search and every facet except `skip`? */
  function passes(item, skip) {
    const q = query.trim().toLowerCase();
    if (q && ![item.title, item.creators, item.source, String(item.year || "")].join(" ").toLowerCase().includes(q)) return false;
    return FACETS.every((f) => f.id === skip || !chosen[f.id].size || f.values(item).some((v) => chosen[f.id].has(v)));
  }

  /** Write the current search and filters into the address bar, so a view can be shared. */
  function syncUrl() {
    const p = new URLSearchParams();
    if (query) p.set("q", query);
    for (const f of FACETS) for (const v of chosen[f.id]) p.append(f.id, v);
    history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
  }

  /** Redraw the facets (counts reflect the other active filters) and the list. */
  function draw() {
    fill(aside, FACETS.map((f) => {
      const counts = new Map();
      for (const i of snap.items) if (passes(i, f.id)) for (const v of f.values(i)) counts.set(v, (counts.get(v) || 0) + 1);
      for (const v of chosen[f.id]) if (!counts.has(v)) counts.set(v, 0);
      if (!counts.size) return null;
      const rows = [...counts].sort((a, b) => b[1] - a[1]).map(([v, n]) => {
        const box = h("input", { type: "checkbox", checked: chosen[f.id].has(v) });
        box.addEventListener("change", () => { box.checked ? chosen[f.id].add(v) : chosen[f.id].delete(v); shown = 60; syncUrl(); draw(); });
        return h("label", {}, box, ` ${f.name(v)} `, h("span", { class: "quiet" }, String(n)));
      });
      return h("fieldset", {}, h("legend", {}, f.label), rows);
    }));

    const hits = ordered.filter((i) => passes(i));
    fill(results,
      h("p", { class: "quiet" }, `Showing ${Math.min(shown, hits.length)} of ${hits.length}`),
      h("div", { class: "ci-scroll" }, h("table", { class: "ci-table browse-table" },
        h("thead", {}, h("tr", {},
          h("th", { scope: "col" }, "Citation"),
          h("th", { scope: "col", title: "How many links stand for this one work" }, "Links"),
          h("th", { scope: "col" }, "Found through"),
          h("th", { scope: "col" }, "Archived?"),
          h("th", { scope: "col", class: "ci-flagcol", title: "Flagged by the team: an open issue or something still to add" }, "Issue"))),
        h("tbody", {}, hits.length ? hits.slice(0, shown).map(browseRow)
          : h("tr", {}, h("td", { colspan: "5", class: "quiet" }, "Nothing matches."))))),
      hits.length > shown ? h("button", { type: "button", class: "more", onclick: () => { shown += 60; draw(); } }, "Show more") : null,
    );
  }

  /**
   * One record as a list row, like the citation index's (user, 2026-12-09: a list, not cards):
   * the citation (authors first, its title linking to the work page), its links, where it was
   * found (article and refs, or the archive pass), do we have it (after where it was found, in
   * Browse: user, 2026-12-09), and the team's ⚑ flag. Rows don't open in place here: the title
   * leads to the work page.
   */
  function browseRow(item) {
    const entry = places.get(item.key);
    return h("tr", { class: "ci-row" },
      h("td", { class: "ci-cite" },
        h("a", { class: "browse-title", href: `work.html?key=${encodeURIComponent(item.key)}` }, citationText(item, item.title)),
        citationMeta(item, { language: true })),
      linksCell(item),
      h("td", { class: "ci-where" }, entry ? placesLine(entry) : h("span", { class: "quiet" }, "Not tagged to an article or archive pass")),
      haveCell(item),
      issueCell(item));
  }

  input.addEventListener("input", () => { query = input.value; shown = 60; syncUrl(); draw(); });
  main.append(
    h("h1", {}, "Browse the collection"),
    h("div", { class: "search", role: "search" }, h("label", { for: "q", class: "visually-hidden" }, "Search"), input),
    h("div", { class: "browse" }, aside, results));
  draw();
}

/**
 * Labels for attachment link kinds (build_snapshot.classify_link): `label` for the work page's
 * link fan, `short` for the at-a-glance summary in the article page's record box. A null
 * short label means "use the link's site name" (see siteName), since "Attached link" says
 * nothing at a glance.
 */
const LINK_KINDS = {
  wayback: { label: "Wayback copy", short: "Wayback" },
  archive: { label: "archive.org copy", short: "archive.org" },
  openlibrary: { label: "Open Library copy", short: "Open Library" },
  wikidata: { label: "Wikidata", short: "Wikidata" },
  openalex: { label: "OpenAlex", short: "OpenAlex" },
  other: { label: "Attached link", short: null },
};

/** A URL's host without "www." ("https://www.medra.org/x" → "medra.org"); "" if unparseable. */
function siteName(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

/**
 * Every URL that stands for this one record: the original link, the DOI, its Archive copies
 * and its other attachment links, each once.
 * @param {Object} item - snapshot item.
 * @returns {{label: string, short: string, text: string, url: string, tone: string, original: boolean}[]} label
 *   for the work page, short for the record box summary, text to show as the link on the work
 *   page's fan (an Archive copy's attachment title, e.g. "Wayback Machine snapshot
 *   (2018-03-04); Wikipedia accessed 2015-04-15"; otherwise the short URL); tone is a CSS
 *   suffix: "copy" for Archive copies, "gone"/"live" for the original by its link check,
 *   "other" for the rest; original is true for the record's own URL (the one Wikipedia cites).
 */
function recordLinks(item) {
  const out = [];
  const seen = new Set();
  const add = (label, short, url, tone, text, original = false) => {
    if (!safeHref(url) || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ label, short: short || siteName(url) || label, text: text || shortUrl(url), url, tone, original });
  };
  if (item.url) {
    const status = item.link ? item.link.status : null;
    const gone = status === "gone";
    // The work page spells out that this is the URL Wikipedia cites; the record box's chips stay short.
    add(gone ? "Cited URL (original, gone)" : "Cited URL (original)", gone ? "Original (gone)" : "Original",
      item.url, gone ? "gone" : status === "live" ? "live" : "other", null, true);
  }
  // Zotero stores a bare DOI ("10.1/x"); some records hold a full doi.org URL instead.
  if (item.doi) add("DOI", "DOI", /^https?:\/\//i.test(item.doi) ? item.doi : `https://doi.org/${item.doi.trim()}`, "other");
  for (const c of item.copies) {
    const k = LINK_KINDS[c.kind] || { label: "Archive copy", short: "Archive copy" };
    // Use the attachment's title only when it says more than the label (some are just "Open Library").
    const informative = c.title && !k.label.toLowerCase().includes(c.title.trim().toLowerCase());
    add(k.label, k.short, c.url, "copy", informative ? c.title : null);
  }
  for (const l of item.links) {
    const k = LINK_KINDS[l.kind] || LINK_KINDS.other;
    add(k.label, k.short, l.url, "other");
  }
  return out;
}

/** A URL without its scheme or trailing slash, for compact display ("web.archive.org/web/…"). */
function shortUrl(url) {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/**
 * A small link-fan icon for the article page's record box: one short line per link (up to
 * six) converging on a dot for the record, coloured by tone like the work page's fan.
 * @param {string[]} tones - CSS tone suffixes, one per link (see recordLinks).
 * @returns {SVGSVGElement} decorative (aria-hidden); the summary next to it says it in words.
 */
function fanIcon(tones) {
  const SVG = "http://www.w3.org/2000/svg";
  const shown = tones.slice(0, 6);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "fan-icon");
  svg.setAttribute("viewBox", "0 0 40 24");
  svg.setAttribute("aria-hidden", "true");
  shown.forEach((tone, i) => {
    // Spread the line starts evenly down the left edge; one link sits in the middle.
    const y = shown.length === 1 ? 12 : 2 + (20 * i) / (shown.length - 1);
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", `M1 ${y} C18 ${y} 14 12 31 12`);
    path.setAttribute("class", `fan-line fan-${tone}`);
    svg.append(path);
  });
  const dot = document.createElementNS(SVG, "circle");
  dot.setAttribute("cx", "34");
  dot.setAttribute("cy", "12");
  dot.setAttribute("r", "4");
  dot.setAttribute("class", "fan-icon-dot");
  svg.append(dot);
  return svg;
}

/**
 * The right-hand panel of the article page's record box: the fan icon and the record's links
 * at a glance (e.g. "Original · DOI · Wayback · OpenAlex · medra.org"), plus a count of
 * Related records, leading to the full fan on the work page.
 * @param {Object} item - snapshot item.
 * @returns {HTMLElement}
 */
function linkSummary(item) {
  const links = recordLinks(item);
  const work = `work.html?key=${encodeURIComponent(item.key)}`;
  const nRel = item.related.length;
  return h("aside", { class: "detail-links", "aria-label": "Links for this record" },
    h("a", { href: work, class: "fan-icon-link", title: "See the link fan on the work page" },
      fanIcon(links.length ? links.map((l) => l.tone) : []),
      h("span", {}, links.length ? `${links.length} link${links.length > 1 ? "s" : ""}` : "No links yet")),
    links.length
      // A Wayback copy's chip carries its capture date ("Wayback 2025-10-19"): when it was saved
      // is the one detail worth a glance (moved here from the left side, 2026-12-04).
      ? h("ul", { class: "link-chips" }, links.map((l) => h("li", { class: `fan-${l.tone}`, title: l.url },
        l.short, l.tone === "copy" && waybackDate(l.url) ? h("span", { class: "quiet" }, ` ${waybackDate(l.url)}`) : null)))
      : null,
    nRel ? h("p", { class: "quiet" }, `+ ${nRel} version${nRel > 1 ? "s" : ""} (editions, translations)`) : null);
}

/**
 * The curved lines from a column of link rows into the citation record, for the link fan.
 * The SVG is sized to the column's height (fixed-height rows; preserveAspectRatio="none", one
 * viewBox unit per row), so the lines meet the rows without measuring the layout;
 * non-scaling-stroke keeps them from thickening as the SVG stretches.
 * @param {string[]} tones - one CSS tone suffix per row, top to bottom.
 * @returns {SVGSVGElement}
 */
function fanLines(tones) {
  const SVG = "http://www.w3.org/2000/svg";
  const n = tones.length;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "fan-lines");
  svg.setAttribute("viewBox", `0 0 100 ${n}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  // Set through the CSSOM, not a style="" attribute, which the Content-Security-Policy blocks.
  // 2.6rem matches .fan-rows li in style.css.
  svg.style.height = `${n * 2.6}rem`;
  tones.forEach((tone, i) => {
    const y = i + 0.5;
    const mid = n / 2;
    const path = document.createElementNS(SVG, "path");
    // A smooth S-curve between the row's centre and the middle of the record node.
    path.setAttribute("d", `M0 ${y} C55 ${y} 45 ${mid} 100 ${mid}`);
    path.setAttribute("class", `fan-line fan-${tone}`);
    path.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(path);
  });
  return svg;
}

/**
 * The "link fan" for the work page: each URL that represents this record, in a column, with
 * a line from each into a single node for the citation record (many to one).
 * This is the work page's Convergence section (the "How many links?" answer links to #convergence).
 * Versions (Related editions, translations) are not drawn, to keep the figure narrow; the node
 * points down to the Versions cards (#versions, in renderWork).
 * The rows, the SVG and the record node are all vertically centred in one grid row, so every
 * line meets the node's middle even when the node is taller than the list.
 * @param {Object} snap - the snapshot (for the Zotero link).
 * @param {Object} item - snapshot item.
 * @param {{compact?: boolean}} [opts] - compact: for the citation index's opened rows (many on
 *   one page): no id or h2 (a smaller h3 instead), and Versions links to the work page.
 * @returns {HTMLElement} a <section id="convergence"> with the figure, or a short note when
 *   there are no links.
 */
function linkFan(snap, item, opts = {}) {
  const links = recordLinks(item);
  const heading = opts.compact ? h("h3", {}, "Convergence") : h("h2", {}, "Convergence: one work, its links");
  const nRel = item.related.length;
  const versionsHref = opts.compact ? `work.html?key=${encodeURIComponent(item.key)}#versions` : "#versions";
  const toVersions = nRel ? h("p", {}, h("a", { href: versionsHref }, `${nRel} version${nRel > 1 ? "s" : ""} (editions, translations) ${opts.compact ? "→" : "↓"}`)) : null;
  const attrs = opts.compact ? { class: "ci-fan" } : { id: "convergence" };
  if (!links.length) {
    return h("section", attrs, heading, h("p", { class: "quiet" }, "No URLs or attachments on this record yet."), toVersions);
  }
  const n = links.length;
  return h("section", attrs, heading,
    h("figure", { class: "fan" },
      h("ol", { class: "fan-rows" }, links.map((l) =>
        // fan-original: the cited URL is the list's only shaded row (thicker bar, tint of its tone).
        h("li", { class: `fan-${l.tone}${l.original ? " fan-original" : ""}` },
          h("span", { class: "fan-kind" }, l.label),
          // Rows are one line, so a long copy title is cut off: the tooltip carries it in full.
          h("a", { href: l.url, target: "_blank", rel: "noopener", title: l.text === shortUrl(l.url) ? l.url : `${l.text}\n${l.url}` }, l.text)))),
      fanLines(links.map((l) => l.tone)),
      h("div", { class: "fan-target" },
        h("p", { class: "fan-kind" }, "Citation record"),
        h("p", { class: "fan-title" }, item.title),
        h("p", {}, extLink(ZOTERO_ITEM(snap, item.key), "Zotero record")),
        toVersions),
      h("figcaption", { class: "quiet" },
        `${n} link${n > 1 ? "s" : ""} on the left all stand for this one record. `,
        "The highlighted row is the cited URL (the original link). Bluish-green lines are Archive copies; a blue line is an original link that works; a dashed vermillion line is an original link that's gone.")));
}

/**
 * Link History states (scripts/link_history.py), each with a word so colour is never the only
 * signal (the colour is HISTORY_TONES; the capture lanes' labels act as the key).
 */
const HISTORY_STATES = {
  live: { word: "working" },
  moved: { word: "redirected" },
  home: { word: "sent to the home page" },
  parked: { word: "parked domain" },
  missing: { word: "not found" },
  error: { word: "broken" },
  dead: { word: "dead (error page)" },
};

/** CSS tone per Link History state: the band and marker colours (see .lh-* in style.css). */
const HISTORY_TONES = { live: "live", moved: "moved", home: "warn", parked: "warn", missing: "gone", error: "gone", dead: "gone" };

let historyPromise = null;
/**
 * Load docs/data/linkhistory.json (scripts/link_history.py) once.
 * @returns {Promise<Object|null>} the file, or null if it's missing (the section is then left out).
 */
function loadHistory() {
  historyPromise = historyPromise || fetch("data/linkhistory.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return historyPromise;
}

/** Create an SVG element with attributes and children (the SVG counterpart of h()). */
function svgEl(tag, attrs = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  // flat(Infinity): tracks pass lists of lists (grid lines, then band, markers...).
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

/**
 * One Link History event in words.
 * @param {Object} ev - an event from linkhistory.json (kind, status, target, title, previousTitle).
 * @returns {string}
 */
function historySentence(ev) {
  const quote = (t) => `“${t}”`;
  switch (ev.kind) {
    case "first": return `First captured${ev.title ? `: ${quote(ev.title)}` : ""}${ev.state && ev.state !== "live" ? ` (already ${HISTORY_STATES[ev.state].word})` : ""}`;
    case "live": return `Working again${ev.title ? `: ${quote(ev.title)}` : ""}`;
    case "moved": return ev.target ? `Redirects to ${shortUrl(ev.target)}` : "Redirects to another address";
    case "home": return `Sends readers to the site's home page${ev.target ? ` (${shortUrl(ev.target)})` : ""}: the page itself is likely gone`;
    case "parked": return `The domain is parked or for sale${ev.title ? `: ${quote(ev.title)}` : ""}: the site has changed hands or lapsed`;
    case "missing": return `Not found (${ev.status})`;
    case "error": return ev.target ? `Redirects to an error page (${shortUrl(ev.target)})` : `Server error (${ev.status})`;
    case "dead": return `The address answers, but the page says ${quote(ev.title || "not found")}: the site behind it is gone`;
    case "retitled": return `New title: ${quote(ev.previousTitle)} → ${quote(ev.title)}: a redesign, or a new owner`;
    case "last": return "Last capture so far";
    default: return ev.kind;
  }
}

/** The state an event starts (for its marker colour): a first capture's state, or the kind itself. */
function eventState(ev) {
  if (ev.kind === "first") return ev.state || "live";
  if (ev.kind === "retitled" || ev.kind === "last") return null;
  return ev.kind;
}

/**
 * A one-line summary of an address's history from its segments, e.g.
 * "2009–2025 working → 2025–2026 dead (error page)". Neighbouring segments in the same state
 * (two moves to different places) merge into one phrase.
 * @param {Object[]} segments - linkhistory.json segments (state, from, to).
 * @returns {string}
 */
function historySummary(segments) {
  const parts = [];
  for (const s of segments) {
    const last = parts[parts.length - 1];
    if (last && last.state === s.state) last.to = s.to;
    else parts.push({ state: s.state, from: s.from, to: s.to });
  }
  return parts.map((p) => {
    const y0 = p.from.slice(0, 4);
    const y1 = p.to.slice(0, 4);
    return `${y0 === y1 ? y0 : `${y0}–${y1}`} ${HISTORY_STATES[p.state].word}`;
  }).join(" → ");
}

/**
 * The capture lanes, one per kind of answer the archive got, in this order. Each capture is a
 * tick in its lane (linkhistory.json "ticks"); `states` are the tick states the lane collects.
 * The lane's label pill doubles as the colour key for the band above.
 */
const CAPTURE_LANES = [
  { label: "Working", tone: "live", states: ["live"] },
  { label: "Redirected", tone: "moved", states: ["moved"] },
  { label: "Home page / parked", tone: "warn", states: ["home", "parked"] },
  { label: "Broken", tone: "gone", states: ["missing", "error", "dead"] },
  { label: "Crawler blocked", tone: "quiet", states: ["blocked"] },
];

/**
 * The Link History timeline as swimlanes (after the Wayback Labs DocCheck layout): a label
 * column on the left, and on the right one track per lane on a shared time axis.
 * - "Turning points": the state band over time, with numbered markers at the turning points
 *   (each opens that capture) and a "today" mark from the link check.
 * - "Captures": one lane per kind of answer (CAPTURE_LANES), a tick per capture, so it's
 *   plain when the archive looked and what it found.
 * Every track is its own SVG with the same viewBox width and no aspect distortion, so the
 * lanes line up; markers that would overlap are lifted onto rows with a leader line down.
 * @param {Object} hist - this record's entry in linkhistory.json.
 * @param {Object} item - snapshot item (for today's link check).
 * @param {string} today - YYYY-MM-DD the right edge stands for.
 * @returns {HTMLElement} a <div class="lh-lanes">.
 */
function historyTimeline(hist, item, today) {
  const W = 1000;
  const L = 12;
  const R = 14;
  const t = (d) => Date.parse(`${d}T00:00:00Z`);
  const y0 = Number(hist.first.slice(0, 4));
  const y1 = Number(today.slice(0, 4));
  const start = t(`${y0}-01-01`);
  const end = t(today);
  const x = (d) => L + ((t(d) - start) / (end - start)) * (W - L - R);
  const years = [];
  for (let y = y0; y <= y1; y++) years.push(y);
  const track = (H, cls, ...children) => svgEl("svg", { class: `lh-track ${cls || ""}`, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" }, children);
  // Every other year gets a faint stripe, drawn once behind the whole track column (stretched
  // to the panel's height; rects don't mind the stretch), so it runs unbroken through every
  // lane and ties them together.
  const stripes = h("div", { class: "lh-stripes" }, svgEl("svg", { viewBox: `0 0 ${W} 1`, preserveAspectRatio: "none", "aria-hidden": "true" },
    years.filter((y) => (y - y0) % 2 === 1).map((y) => svgEl("rect", { class: "lh-yearband",
      x: x(`${y}-01-01`), y: 0, width: Math.max(0, Math.min(x(`${y + 1}-01-01`), W - R) - x(`${y}-01-01`)), height: 1 }))));

  // --- Turning points: band + markers + today.
  const events = hist.events.map((ev, i) => ({ ...ev, n: i + 1, x: x(ev.date) }));
  const rows = [];
  for (const ev of events) {
    let k = 0;
    while (rows[k] !== undefined && ev.x - rows[k] < 26) k++;
    rows[k] = ev.x;
    ev.row = k;
  }
  const nRows = Math.max(1, rows.length);
  const rowY = (k) => 13 + 26 * (nRows - 1 - k);
  const bandY = rowY(0) + 20;
  const bandH = 12;
  const H1 = bandY + bandH + 6;
  // Each segment runs from its first to its last capture; the stretch until the next segment
  // starts is a dashed line, since the archive didn't see the page then (no capture, or only
  // crawler blocks), and colouring it would claim a state nobody saw.
  const band = hist.segments.map((s, i) => {
    const next = hist.segments[i + 1];
    const sx = x(s.from);
    const ex = Math.max(sx + 4, x(s.to));
    const nx = next ? x(next.from) : null;
    return [
      svgEl("rect", { class: `lh-band lh-${HISTORY_TONES[s.state]}`, x: sx, y: bandY, width: ex - sx, height: bandH, rx: 3 },
        svgEl("title", {}, `${s.from} to ${s.to}: ${HISTORY_STATES[s.state].word}${s.target ? ` (${shortUrl(s.target)})` : ""}`)),
      nx !== null && nx - ex > 6
        ? svgEl("line", { class: "lh-since", x1: ex + 2, x2: nx - 2, y1: bandY + bandH / 2, y2: bandY + bandH / 2 },
          svgEl("title", {}, `${s.to} to ${next.from}: no usable capture`))
        : null,
    ];
  });
  // After the last capture, a dashed line to today: the archive hasn't looked since.
  const since = svgEl("line", { class: "lh-since", x1: x(hist.last) + 2, x2: x(today), y1: bandY + bandH / 2, y2: bandY + bandH / 2 });
  // Today, from the link check. It only knows the address answered (2xx), not what it says (a
  // dead page or a parked domain answers too), so it reads "answers", green only when the
  // archive's last known state is also "working".
  const status = item.link ? item.link.status : null;
  const lastState = hist.segments[hist.segments.length - 1].state;
  const todayWord = { live: "answers", gone: "gone", unknown: "couldn't tell" }[status] || "not checked";
  const todayTone = status === "gone" ? "gone" : status === "live" && lastState === "live" ? "live" : "quiet";
  const tx = x(today) - 6;
  const ty = bandY + bandH / 2;
  const todayMark = svgEl("path", { class: `lh-today lh-${todayTone}`, d: `M${tx} ${ty - 7} L${tx + 7} ${ty} L${tx} ${ty + 7} L${tx - 7} ${ty} Z` },
    svgEl("title", {}, `Today (link check): ${todayWord}`));
  const markers = events.map((ev) => {
    const cy = rowY(ev.row);
    const state = eventState(ev);
    const tone = state ? HISTORY_TONES[state] : ev.kind === "retitled" ? "retitled" : "quiet";
    return svgEl("a", { href: ev.wayback, target: "_blank", rel: "noopener", class: "lh-marker", "data-n": ev.n },
      svgEl("title", {}, `${ev.n}. ${ev.date}: ${historySentence(ev)}. Opens this capture in the Wayback Machine.`),
      svgEl("line", { class: "lh-leader", x1: ev.x, x2: ev.x, y1: cy + 10, y2: bandY }),
      svgEl("circle", { class: `lh-dot lh-${tone}`, cx: ev.x, cy, r: 10 }),
      svgEl("text", { class: "lh-num", x: ev.x, y: cy + 4, "text-anchor": "middle" }, String(ev.n)));
  });
  const turning = track(H1, "lh-track-turning", band, since, todayMark, markers);
  // The markers are links, so this track isn't hidden from assistive tech (the list below
  // repeats them in words).
  turning.removeAttribute("aria-hidden");
  turning.setAttribute("role", "group");
  turning.setAttribute("aria-label", `Turning points, ${hist.first} to ${today}: ${historySummary(hist.segments)}`);

  // --- Capture lanes: a tick per capture.
  const ticks = hist.ticks || [];
  const laneRows = CAPTURE_LANES.map((lane) => ({ lane, caps: ticks.filter(([, s]) => lane.states.includes(s)) }))
    .filter((r) => r.caps.length);
  // Lanes are packed tight and ticks reach a little past their lane (the SVG overflows), so
  // neighbouring lanes overlap slightly; ticks are translucent, so clusters read darker.
  const H2 = 16;
  const laneTrack = ({ lane, caps }) => track(H2, "lh-track-lane",
    svgEl("line", { class: "lh-baseline", x1: L, x2: W - R, y1: H2 / 2, y2: H2 / 2 }),
    caps.map(([d, s]) => svgEl("rect", { class: `lh-tick lh-${lane.tone}`, x: x(d) - 2, y: -3, width: 4, height: H2 + 6, rx: 2 },
      svgEl("title", {}, `${d}: ${s === "blocked" ? "the site blocked the archive's crawler" : HISTORY_STATES[s].word}`))));
  const pill = (lane, n) => h("span", { class: `lh-pill lh-pill-${lane.tone}` }, h("span", { class: `lh-swatch lh-${lane.tone}` }), `${lane.label} `, h("b", {}, String(n)));

  // --- Axis.
  const span = y1 - y0 + 1;
  const step = span <= 12 ? 1 : span <= 24 ? 2 : 5;
  const axis = svgEl("svg", { class: "lh-track lh-track-axis", viewBox: `0 0 ${W} 18`, "aria-hidden": "true" },
    years.filter((y) => (y - y0) % step === 0).map((y) => svgEl("text", { class: "lh-axis", x: x(`${y}-01-01`) + 2, y: 13 }, String(y))));

  return h("div", { class: "lh-lanes" },
    stripes,
    h("div", { class: "lh-group" },
      h("div", { class: "lh-label" },
        h("div", { class: "lh-group-name" }, "Turning points ", h("span", { class: "quiet" }, String(events.length))),
        h("div", { class: `lh-today-label lh-today-${todayTone}` }, `Today: ${todayWord}`)),
      h("div", { class: "lh-cell" }, turning)),
    h("div", { class: "lh-group" },
      h("div", { class: "lh-label lh-label-head" },
        h("div", { class: "lh-group-name" }, "Captures ", h("span", { class: "quiet" }, String(ticks.length)))),
      h("div", { class: "lh-cell" }),
      // flatMap: h() flattens only one level, and each lane is two grid cells.
      laneRows.flatMap((r) => [h("div", { class: "lh-label" }, pill(r.lane, r.caps.length)), h("div", { class: "lh-cell" }, laneTrack(r))])),
    h("div", { class: "lh-group lh-group-axis" }, h("div", { class: "lh-label" }), h("div", { class: "lh-cell" }, axis)));
}

/**
 * The work page's Link History subsection (under Convergence): how the cited address behaved
 * in the Wayback Machine over the years. Filled in once linkhistory.json loads; left out for
 * records the history doesn't cover (not a native web source, or not run yet).
 * @param {Object} snap - the snapshot (for the link-check date).
 * @param {Object} item - snapshot item.
 * @returns {HTMLElement} a <div id="link-history"> (By URL links here), empty until the data arrives.
 */
function linkHistory(snap, item) {
  const box = h("div", { id: "link-history", class: "link-history" });
  loadHistory().then((data) => {
    const hist = data && data.items ? data.items[item.key] : null;
    if (!hist) return;
    const heading = h("h3", {}, "Link History");
    const intro = h("p", { class: "quiet" }, "How the cited address ", extLink(item.url, shortUrl(item.url)),
      ` behaved over the years, from the Wayback Machine's captures (read ${data.checked}).`);
    if (!hist.captures) {
      // "restricted": the site's captures aren't listed publicly, so there may be captures we can't see.
      fill(box, heading, intro, h("p", {}, hist.restricted
        ? "This site's captures aren't listed publicly by the Wayback Machine, so its history can't be read here."
        : "The Wayback Machine has no capture of this exact address."));
      return;
    }
    const today = snap.linksCheckedOn && snap.linksCheckedOn > hist.last ? snap.linksCheckedOn : data.checked;
    const timeline = historyTimeline(hist, item, today);
    // Hovering an event in the list highlights its marker, and the other way round.
    const highlight = (n, on) => {
      timeline.querySelector(`.lh-marker[data-n="${n}"]`)?.classList.toggle("lh-hot", on);
      box.querySelector(`.lh-events li[data-n="${n}"]`)?.classList.toggle("lh-hot", on);
    };
    timeline.querySelectorAll(".lh-marker").forEach((m) => {
      m.addEventListener("mouseenter", () => highlight(m.dataset.n, true));
      m.addEventListener("mouseleave", () => highlight(m.dataset.n, false));
    });
    const list = h("ol", { class: "lh-events" }, hist.events.map((ev, i) =>
      h("li", { "data-n": i + 1, onmouseenter: () => highlight(i + 1, true), onmouseleave: () => highlight(i + 1, false) },
        h("span", { class: "lh-date" }, ev.date), " ", historySentence(ev), ". ",
        extLink(ev.wayback, "See this capture"))));
    fill(box, heading, intro,
      h("p", {}, h("strong", {}, historySummary(hist.segments)), h("span", { class: "quiet" },
        ` · captured on ${hist.days} day${hist.days === 1 ? "" : "s"}, ${hist.first} to ${hist.last}`)),
      h("div", { class: "lh-scroll" }, timeline), list,
      // Kept short (user, 2026-12-03); the finer rules (same-page redirects, smoothed blips,
      // sampled titles) are in the README and the script's header.
      h("p", { class: "quiet" }, "Each tick is a capture that changed; a dashed line means no usable capture. ",
        "Click a number to see the page as the archive saw it then."));
  });
  return box;
}

// ---------------------------------------------------------------------------------------------
// Home and work pages, in the article page's style and concision (tried as index-v2/work-v2,
// made live 2026-12-04).

/**
 * A way in's preservation score, counted the way its article page counts it: by reference
 * when the article has a ref list (Ostrom: 56 of 60), otherwise by record.
 * @param {Object} snap - the snapshot.
 * @param {Object} w - a way in.
 * @returns {{total: number, archived: number, unit: string, processed: boolean}}
 */
function wayScore(snap, w) {
  const items = byKey(snap);
  const recs = w.refs ? w.refs.map((r) => items.get(r.item)) : snap.items.filter((i) => i.ways.includes(w.id));
  return {
    total: recs.length,
    archived: recs.filter((i) => i && i.copies.length).length,
    unit: w.refs ? "references" : "items",
    processed: w.kind === "beyond" || Boolean(w.archiveChecked),
  };
}

/**
 * Home: kicker, serif title, the questions, then one card per article (who it's about, a
 * progress bar counted the article page's way) with its Beyond Wikipedia card below, and
 * browse-by chips. (Search lives in the menu bar.)
 */
function renderHome(snap, main) {
  const column = (w) => {
    const i = articles(snap).findIndex((a) => a.id === w.parent);
    return w.kind === "beyond" && i >= 0 && i < 4 ? ` col-${i + 1}` : "";
  };
  const cards = snap.ways.map((w) => {
    const s = wayScore(snap, w);
    const subject = SUBJECTS[w.id];
    const pct = s.total ? Math.round((100 * s.archived) / s.total) : 0;
    const beyond = w.kind === "beyond";
    // The score: a progress bar (the user preferred it to the article page's gauge here) in the
    // archived colour once an archive pass has looked. Before that, no colour (as on the article
    // page: colour would claim a check nobody has made): Westin's pass, under way, fills a
    // striped track in grey; Arendt's, not started, is an empty striped track.
    const bar = (cls, label, fillPct) => h("div", { class: `bar h2-bar ${cls}`, role: "img", "aria-label": label },
      fillPct === null ? null : barFill(fillPct));
    const score = !s.total
      ? h("p", { class: "quiet" }, "Citations: TBD")
      : s.processed
        ? [bar("", `${s.archived} of ${s.total} ${s.unit} archived`, pct),
          h("p", {}, h("strong", {}, `${pct}%`), ` · ${s.archived} of ${s.total} ${s.unit} archived`)]
        : UNDER_REVIEW.has(w.id)
          ? [bar("bar-unchecked h2-bar-review", `${s.archived} of ${s.total} with an Archive copy so far; under review`, pct),
            h("p", { class: "quiet" }, `${s.archived} of ${s.total} ${s.unit} with an Archive copy so far · under review`)]
          : [bar("bar-unchecked", "Archive copies not checked yet", null),
            h("p", { class: "quiet" }, `${s.total} ${s.unit} · Archive copies not checked yet`)];
    return h("a", { class: `card h2-card${beyond ? " h2-beyond" : ""}${column(w)}`, href: `article.html?id=${w.id}` },
      // Beyond cards drop the serif class: their label is styled apart (.h2-beyond h3).
      h("h3", { class: beyond ? null : "v2-serif" }, beyond ? "Beyond Wikipedia" : w.name),
      // Short (user, 2026-12-04): the card sits under its article's card, so "the article" is clear.
      beyond ? h("p", { class: "quiet" }, "On archive.org, not cited in the article")
        : subject ? h("p", { class: "quiet" }, subject.description) : null,
      score);
  });
  const chip = (label, href) => h("a", { class: "chip", href }, label);
  fill(main,
    h("p", { class: "v2-kicker" }, "A study in reusable citations"),
    h("h1", { class: "v2-serif h2-title" }, "Elinor: a study in reusable citations for the knowledge commons"),
    h("p", { class: "h2-lead" }, "The citations behind a few Wikipedia articles, and beyond them."),
    h("p", { class: "quiet h2-questions" },
      h("em", {}, "Where are they cited, are they safe, do their links converge on one work, and what versions exist?"),
      h("br"),
      h("em", {}, "Also, what does the URL history look like if available?")),
    h("h2", { class: "v2-serif v2-section" }, "Start from a Wikipedia article"),
    h("div", { class: "grid-4 way-grid" }, cards),
    h("p", { class: "browse-by" }, h("span", { class: "quiet" }, "Or browse by "),
      chip("Archive copy", "browse.html?copy=copy"), chip("Type", "browse.html#filters"),
      chip("Language", "browse.html#filters"), chip("Unprocessed", "browse.html?flag=Unprocessed")),
  );
}

/**
 * Work page (?key=ZOTEROKEY): the record as one card (title, pills, the four answers in one strip),
 * open issue folded, then Convergence (with Link History) and Versions as cards. Drops the
 * Archive copies list and the closing "Original:" line: the Convergence diagram shows both.
 */
function renderWork(snap, main) {
  const items = byKey(snap);
  const item = items.get(param("key"));
  if (!item) {
    main.append(h("h1", {}, "Record not found"), h("p", {}, "It may be outside the collection or newer than this snapshot. ",
      h("a", { href: "browse.html" }, "Browse the collection")));
    return;
  }
  document.title = `${item.title} · Explore Elinor`;
  const firstWay = snap.ways.find((w) => item.ways.includes(w.id));
  const citedIn = snap.ways.filter((w) => w.kind === "article" && item.ways.includes(w.id));
  const citations = citedIn.map((w) => ({ way: w, refs: w.refs ? w.refs.filter((r) => r.item === item.key).map((r) => r.n) : null }));
  const versions = item.related.map((k) => items.get(k)).filter(Boolean);
  const links = recordLinks(item);
  const state = stateOf(item);
  const web = WEB_TYPES.has(item.type);
  const link = item.link ? item.link.status : null;
  const pill = { archived: "Safely archived", atrisk: "At risk", lost: "Lost", unchecked: "Not checked yet", unmatched: "Not matched yet" }[state];

  // The four answers, one short cell each, linking down to the detail where there is one.
  const cell = (q, answer, more) => h("div", { class: "w2-cell" }, h("p", { class: "w2-q" }, q), h("p", {}, answer), more || null);
  const strip = h("div", { class: "w2-strip" },
    // flatMap: h() flattens only one level of nested children.
    cell("Where is it cited?", citations.length
      ? citations.flatMap(({ way, refs }, i) => [i ? "; " : "", revisionUrl(way) ? extLink(revisionUrl(way), way.name) : way.name,
        refs && refs.length ? `, ref ${refs.join(", ")}` : ""])
      : "Not cited by an article here",
    // When Wikipedia's editors last visited the original (the citation's access-date); kept
    // here, not on the article page's card (user, 2026-12-04).
    item.accessed.length ? h("p", { class: "quiet" }, `Editors last visited it ${[...new Set(item.accessed.map((a) => a.date))].join(", ")}`) : null),
    cell("Is it safe?", item.copies.length ? `Yes: ${item.copies.length} Archive cop${item.copies.length === 1 ? "y" : "ies"}`
      : state === "unchecked" ? "Not checked yet" : "No Archive copy yet",
    // The full link-check line, with its date and code: the work page is where details live.
    h("p", { class: "quiet" }, linkLine(item, snap.linksCheckedOn) || "No original link")),
    cell("How many links?", links.length ? [`${links.length} link${links.length > 1 ? "s" : ""} → 1 work `, h("a", { href: "#convergence" }, "↓")] : "None yet"),
    cell("Other versions?", versions.length || item.related.length
      ? [`${item.related.length}`, versions.some((v) => v.language) ? `: ${[...new Set(versions.map((v) => v.language).filter(Boolean))].join(", ")} ` : " ",
        h("a", { href: "#versions" }, "↓")]
      : "None recorded yet"));

  const hero = h("section", { class: "card v2-hero" },
    h("div", { class: "v2-subject" },
      h("h1", { class: "v2-serif w2-title" }, item.title),
      h("p", { class: "quiet" }, [TYPE_LABELS[item.type] || item.type, item.year, item.creators, item.source].filter(Boolean).join(" · "),
        " · ", extLink(ZOTERO_ITEM(snap, item.key), "Zotero record")),
      h("p", {}, h("span", { class: `v2-pill v2-pill-${state}`, title: STATE_MEANINGS[state] }, pill),
        web ? h("span", { class: "v2-pill v2-pill-web" }, "⏳ Fragile web link") : null,
        link === "gone" ? h("span", { class: "v2-pill v2-pill-dead" }, "🪦 Original link gone")
          : link === "live" ? h("span", { class: "v2-pill v2-pill-live" }, "Original link works") : null,
        item.flags.filter((f) => f !== "Open issue").map((f) => h("span", { class: "v2-pill" }, f))),
      hasIssue(item) ? h("div", { class: "v2-callout" },
        h("p", {}, h("span", { class: "v2-issue-dot static", "aria-hidden": "true" }), "We're still checking this one."),
        h("details", {}, h("summary", {}, "Show working notes"),
          item.notes && item.notes.length ? item.notes.map(noteBlock) : h("p", { class: "quiet" }, "No note yet; see the Zotero record.")))
        : null),
    strip);

  // Versions as short cards: title (to its work page), type · year · language, copy links by name.
  const versionCard = (f) => h("li", { class: "card w2-version" },
    h("a", { href: `work.html?key=${encodeURIComponent(f.key)}` }, f.title),
    h("p", { class: "quiet" }, [TYPE_LABELS[f.type] || f.type, f.year, f.language || "language not recorded"].filter(Boolean).join(" · ")),
    h("p", {}, f.copies.length
      ? f.copies.flatMap((c) => [extLink(c.url, (LINK_KINDS[c.kind] || { short: "Archive copy" }).short || "Archive copy"), " "])
      : h("span", { class: "quiet" }, "No Archive copy yet")));
  const outside = item.related.filter((k) => !items.has(k));
  const versionsSection = h("section", { id: "versions" },
    h("h2", { class: "v2-serif v2-section" }, "Versions"),
    item.related.length
      ? [h("ul", { class: "w2-versions" }, versions.map(versionCard),
        outside.map((k) => h("li", { class: "card w2-version" }, extLink(ZOTERO_ITEM(snap, k), "A version outside this collection"),
          h("p", { class: "quiet" }, "Details on Zotero")))),
        h("p", { class: "quiet" }, "Other editions and languages not yet checked.")]
      : h("p", { class: "quiet" }, "None recorded yet. Other editions and languages not yet checked."));

  const conv = linkFan(snap, item);
  conv.append(linkHistory(snap, item));
  fill(main,
    h("p", { class: "crumbs" }, h("a", { href: "index.html" }, "Collection"),
      firstWay ? [" › ", h("a", { href: `article.html?id=${firstWay.id}` }, firstWay.name)] : null, " › ", item.title),
    h("p", { class: "v2-kicker" }, "A cited work"),
    hero,
    h("div", { class: "w2-body" }, conv, versionsSection),
  );
}

// ---------------------------------------------------------------------------------------------
// Citation index: the same data seen from the citation instead of the article

/**
 * Every work we've traced, once each: the works citing sources cite, then the works archive
 * passes found that nothing here cites yet ("Beyond Wikipedia"). A citation is a cited work: when
 * two locations (or two sources) cite the same Zotero record, they fold into one entry that lists
 * all its places. A location not matched to a record is an entry of its own.
 * Location numbers come from the source's ref list (data/refs/*.tsv, the same matches as the
 * article page). A record tagged to a source but matched to none of its refs (19 for Ostrom:
 * often editions or related works) gets a place with no numbers (locs []); a source with no ref
 * list (Arendt, Westin, Sen) gives places with locs null.
 * @param {Object} snap - the snapshot.
 * @returns {{id: string, item: (Object|undefined), title: string, places: {source: Object, locs: (number[]|null)}[], uses: number, order: number}[]}
 *   id: the Zotero key, or "ref:<source>:<n>" for an unmatched location; places in source order
 *   (source: a citingSources entry, or an archive-pass one with cites false); uses: how many
 *   times it's cited (locations, or one per citing source without numbers; 0 when not cited
 *   yet); order: position of its first appearance (the tiebreak within "Gaps first" and the
 *   other sorts).
 */
function citationIndex(snap) {
  const items = byKey(snap);
  const entries = new Map();
  let order = 0;
  const entry = (id, item, title) => {
    if (!entries.has(id)) entries.set(id, { id, item, title, places: [], order: order++ });
    return entries.get(id);
  };
  const placeIn = (e, source) => {
    let p = e.places.find((x) => x.source === source);
    if (!p) { p = { source, locs: source.way.refs ? [] : null }; e.places.push(p); }
    return p;
  };
  for (const source of citingSources(snap)) {
    const way = source.way;
    for (const r of way.refs || []) {
      const item = r.item ? items.get(r.item) : undefined;
      const e = item ? entry(item.key, item, item.title) : entry(`ref:${way.id}:${r.n}`, undefined, r.title);
      placeIn(e, source).locs.push(r.n);
    }
    // Records tagged to the source: all of them when it has no ref list; otherwise the ones no
    // ref matched, which stay in (user, 2026-12-09) with "no ref matched".
    for (const item of snap.items) if (item.ways.includes(way.id)) placeIn(entry(item.key, item, item.title), source);
  }
  // Archive-pass finds that nothing here cites (user, 2026-12-09: they belong in the index).
  // A find that is also cited somewhere keeps only its citing places.
  for (const source of archivePassSources(snap)) {
    for (const item of snap.items) {
      if (!item.ways.includes(source.id)) continue;
      const e = entries.get(item.key);
      if (!e || e.places.every((p) => !p.source.cites)) placeIn(entry(item.key, item, item.title), source);
    }
  }
  return [...entries.values()].map((e) => ({
    ...e, uses: e.places.filter((p) => p.source.cites).reduce((n, p) => n + (p.locs && p.locs.length ? p.locs.length : 1), 0),
  }));
}

/**
 * The "Beyond Wikipedia" ways as places for the citation index: works an archive pass found on
 * archive.org that nothing here cites yet. Same shape as citingSources, with cites false.
 * @param {Object} snap - the snapshot.
 * @returns {Object[]}
 */
function archivePassSources(snap) {
  return snap.ways.filter((w) => w.kind === "beyond").map((w) => ({
    id: w.id, way: w, name: w.name, kind: "archive pass", tag: "Not cited yet",
    url: `article.html?id=${encodeURIComponent(w.id)}`, internal: true, urlNote: "", unit: "", cites: false,
  }));
}

/**
 * The places on the web that cite works, for the citation index. Citations needn't come from
 * Wikipedia: today every source is a Wikipedia article (a way in of kind "article"), but a way in
 * of kind "citing" can add any other web page that cites works (a blog post, a syllabus, a
 * paper). Such a way needs `name`, `url` (a permalink or archived copy, ideally), `sourceKind`
 * (what it is, singular and lower case as in a sentence: "blog post", "syllabus"), optionally
 * `locUnit` (what its numbered locations are called: "footnote", "note"; default "ref"), and a
 * ref list like an article's.
 * @param {Object} snap - the snapshot.
 * @returns {{id: string, way: Object, name: string, kind: string, tag: string, url: (string|null), urlNote: string, unit: string}[]}
 *   kind: a singular noun for sentences ("Wikipedia article", "blog post"); tag: a short label
 *   for rows and chips ("Wikipedia", "Blog post"); url: where to read it (a Wikipedia article's
 *   exact revision); urlNote: which version that is; unit: what one location is called.
 */
function citingSources(snap) {
  return snap.ways.filter((w) => w.kind === "article" || w.kind === "citing").map((w) => {
    const wiki = Boolean(w.wikiTitle);
    return {
      id: w.id,
      way: w,
      name: w.name,
      kind: w.sourceKind || (wiki ? "Wikipedia article" : "web page"),
      tag: capitalize(w.sourceKind || (wiki ? "Wikipedia" : "Web page")),
      url: revisionUrl(w) || (safeHref(w.url) && /^https?:/i.test(w.url) ? w.url : null),
      urlNote: w.revisionDate ? `${w.revisionNote || "the revision"} (${w.revisionDate})` : "",
      unit: w.locUnit || "ref",
      cites: true,
    };
  });
}

/**
 * A text's filing form: lower case, accents dropped, leading punctuation dropped, and (for
 * titles) a leading "The", "A" or "An" skipped, as library catalogs file them.
 * @param {string} s
 * @param {boolean} [title] - also skip a leading article.
 * @returns {string}
 */
function filingForm(s, title = false) {
  let out = (s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "");
  if (title) out = out.replace(/^(the|a|an)\s+/, "");
  return out;
}

/**
 * The sort key for "Bibliographic" order: first author's last name, then
 * year, then title. A work with no author files by its title, as in a reference list; one with
 * no year comes after the dated ones. Plain string comparison of these keys gives that order.
 * @param {Object} e - a citationIndex entry.
 * @returns {string}
 */
function bibKey(e) {
  const item = e.item;
  const first = item && item.creators ? item.creators.split(",")[0].replace(/ et al\.$/, "") : "";
  const author = first ? filingForm(first) : filingForm(e.title, true);
  // \u0001 sorts before any letter, so "Ostrom" files ahead of "Ostrom-Smith".
  return `${author}\u0001${item && item.year ? item.year : "9999"}\u0001${filingForm(e.title, true)}`;
}

/**
 * What the team has flagged on a record in Zotero, in words, for the citation index's ⚑ flag:
 * an ISSUE tag ("Open issue") or a TO ADD tag. Only the team's own flags: gaps a check could
 * find (no year, a gone link) aren't flagged, since they'd mark a third of the works.
 * @param {Object|undefined} item - snapshot item.
 * @returns {string[]} empty when nothing is flagged.
 */
function flagged(item) {
  if (!item) return [];
  return [
    hasIssue(item) ? "We're still checking this one (open issue)." : null,
    item.flags.includes("To add") ? "Marked \"to add\": something still needs adding to this record." : null,
  ].filter(Boolean);
}

// ---------------------------------------------------------------------------------------------
// List rows shared by the citation index and Browse, so the two lists read the same

/**
 * The "Archived?" cell (headed "Do we have it?" until 2026-12-09): the answer as a pill (indexState), and the kinds of copy we have,
 * once each ("Wayback ×2"), without capture years: at this level the kind is what matters
 * (user, 2026-12-09); dates are on the work page and in the opened row's fan. From item.copies,
 * not recordLinks: a cited URL that is itself on the Archive is a copy too, but recordLinks
 * lists it as the original.
 * @param {Object|undefined} item - snapshot item, or undefined for an unmatched ref.
 * @returns {HTMLTableCellElement}
 */
function haveCell(item) {
  const state = indexState(item);
  const copyKinds = new Map();
  for (const c of item ? item.copies : []) {
    const short = (LINK_KINDS[c.kind] || {}).short || "Archive copy";
    copyKinds.set(short, (copyKinds.get(short) || 0) + 1);
  }
  return h("td", { class: "ci-have" }, h("span", { class: `v2-pill v2-pill-${state}`, title: HAVE[state].meaning }, HAVE[state].pill),
    copyKinds.size ? h("ul", { class: "link-chips" }, [...copyKinds].map(([short, n]) => h("li", { class: "fan-copy" },
      short, n > 1 ? h("span", { class: "quiet" }, ` ×${n}`) : null))) : null);
}

/**
 * A citation as in a reference list: authors, (year), then the title in bold; with no author,
 * the title leads (as it files) with the year after it.
 * @param {Object|undefined} item - snapshot item.
 * @param {string} title - the title to show (an unmatched ref's own title when there's no item).
 * @returns {Node[]}
 */
function citationText(item, title) {
  return [
    item && item.creators ? [h("span", { class: "ci-author" }, item.creators), " ", `(${item.year || "n.d."}). `] : null,
    h("span", { class: "ci-title" }, title),
    item && !item.creators && item.year ? ` (${item.year})` : null,
  ].flat().filter(Boolean);
}

/**
 * The quiet line under a citation: its type, a ⏳ for web sources, and optionally its language
 * and the flags that have no column of their own (e.g. Unprocessed).
 * @param {Object} item - snapshot item.
 * @param {{language?: boolean}} [opts] - language: add the language (Browse filters by it).
 * @returns {HTMLElement}
 */
function citationMeta(item, opts = {}) {
  const extraFlags = item.flags.filter((f) => f !== "Open issue" && f !== "To add");
  return h("p", { class: "quiet" }, [TYPE_LABELS[item.type] || item.type, WEB_TYPES.has(item.type) ? "⏳ web" : null,
    opts.language ? item.language : null, ...extraFlags].filter(Boolean).join(" · "));
}

/** The Links cell: a small link fan and how many links stand for the work ("—" for none). */
function linksCell(item) {
  const links = item ? recordLinks(item) : [];
  return h("td", { class: "ci-links" }, links.length
    ? h("span", { class: "ci-fan-count", title: links.map((l) => l.short).join(" · ") }, fanIcon(links.map((l) => l.tone)), ` ${links.length}`)
    : h("span", { class: "quiet" }, "—"));
}

/**
 * The Issue cell, last in the row (user, 2026-12-09): the citation column stays the clean,
 * official citation, and a record the team has flagged shows as ⚑ down this column.
 */
function issueCell(item) {
  const f = flagged(item);
  return h("td", { class: "ci-flagcol" }, f.length ? h("span", { class: "ci-flag", role: "img", "aria-label": f.join("; "), title: f.join("\n") }, "⚑") : null);
}

/** "blog post" → "Blog post", for chips and labels; other letters are left alone. */
function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/**
 * The index's answer to "do we have it?". The article explorer's states (stateOf), plus one:
 * "restricted", a work with no Archive copy that isn't a web source (a book, a journal
 * article…): we aren't legally permitted to copy it, so "No copy yet" would promise a copy that
 * can't come (user, 2026-12-09). Judged by item type for now (WEB_TYPES), not by its rights.
 * "No copy yet" and "Lost" are left for web sources, which can be saved.
 * @param {Object|undefined} item - snapshot item, or undefined for an unmatched location.
 * @returns {string} a key of HAVE.
 */
function indexState(item) {
  const s = stateOf(item);
  if ((s === "atrisk" || s === "lost") && !WEB_TYPES.has(item.type)) return "restricted";
  return s;
}

/**
 * Each indexState: a symbol and words for the counts (so colour is never the only signal), the
 * row's pill, the chip label, and its meaning for the pill's tooltip. In display order.
 */
const HAVE = {
  // "Yes" answers the "Archived?" column and pairs with the "No" pill (user, 2026-12-09).
  archived: { symbol: "●", count: "archived", pill: "Yes", chip: "Yes", meaning: STATE_MEANINGS.archived },
  atrisk: { symbol: "◌", count: "no copy yet", pill: "No copy yet", chip: "No copy",
    meaning: "A web source with no Archive copy yet; the original still works, or we couldn't tell. It can be saved." },
  lost: { symbol: "✕", count: "lost", pill: "Lost", chip: "Lost", meaning: STATE_MEANINGS.lost },
  // Just "No" on the pill, chip and count (user's wording, 2026-12-09); the tooltip says why.
  restricted: { symbol: "⊘", count: "no", pill: "No", chip: "No",
    meaning: "No Archive copy, and as a book, article or other work under rights it isn't ours to copy (judged by its type)" },
  unchecked: { symbol: "–", count: "not checked yet", pill: "Not checked yet", chip: "Unchecked",
    meaning: "No archive pass has looked for a copy yet" },
  unmatched: { symbol: "?", count: "not matched", pill: "Not matched", chip: "Unmatched", meaning: STATE_MEANINGS.unmatched },
};

/**
 * Where one citation sits, as page content: per source, a tag for what kind of source it is
 * ("Wikipedia", or "Not cited yet" for an archive-pass find), its name linked to the exact
 * version read, and its location numbers ("refs 6, 37"), or why there are none.
 * @param {Object} e - a citationIndex entry.
 * @param {boolean} [long] - spell out the no-numbers cases (opened row) rather than keep them short.
 * @returns {Node[]}
 */
function placesLine(e, long = false) {
  return e.places.map((p, i) => {
    const s = p.source;
    const locs = !s.cites
      ? (long ? " (found on archive.org by an archive pass)" : "")
      : p.locs === null
        ? (long ? ` (${s.unit} numbers not mapped yet)` : "")
        : p.locs.length
          ? `: ${s.unit}${p.locs.length > 1 ? "s" : ""} ${p.locs.join(", ")}`
          : long ? ` (tagged to it in Zotero, but no ${s.unit} matched yet)` : `: no ${s.unit} matched`;
    const link = !s.url ? s.name
      : s.internal ? h("a", { href: s.url }, s.name)
        : h("a", { href: s.url, target: "_blank", rel: "noopener", title: [s.name, s.urlNote].filter(Boolean).join(", ") }, s.name);
    return h("span", { class: "ci-place" }, i ? h("br") : null,
      h("span", { class: `ci-tag${s.cites ? "" : " ci-tag-uncited"}` }, s.tag), " ", link, locs);
  });
}

/**
 * The citation index page (citations.html): the same data as the article explorer, grounded
 * in the citation. Top: what the Archive has across all the citations (a stacked bar and counts,
 * and copies by kind). Then a ledger, one row per citation: do we have it (and which copies),
 * the citation, its convergence (number of links), and where it's cited (which source on the
 * web, and where in it: today Wikipedia articles and their refs; see citingSources).
 * A row opens in place: its places with editors' last-visit dates, its copies and link check,
 * and the Convergence fan. Filters and sort live in the URL (?have=&cited=many|none&flag=1&q=&sort=). There's
 * no filter by source (user, 2026-12-09: not needed); each row's "Where" says it.
 * @param {Object} snap - the snapshot.
 * @param {HTMLElement} main - the page's <main>.
 */
function renderCitations(snap, main) {
  const all = citationIndex(snap);
  // Only the places with something here (Sen has no records yet); citing sources first, then
  // the archive passes' not-cited-yet finds.
  const used = (s) => all.some((e) => e.places.some((p) => p.source.id === s.id));
  const sources = citingSources(snap).filter(used);
  const passes0 = archivePassSources(snap).filter(used);
  const sourceKinds = [...new Set(sources.map((s) => s.kind))];
  const stateOfEntry = (e) => indexState(e.item);
  const params = new URLSearchParams(location.search);
  const view = {
    have: params.get("have") || "",
    // "many": cited more than once; "none": not cited yet (archive-pass finds). One at a time.
    // ?many=1 is the older form of ?cited=many, from links shared before 2026-12-09.
    cited: params.get("cited") || (params.get("many") === "1" ? "many" : ""),
    flag: params.get("flag") === "1",
    q: params.get("q") || "",
    // Reference order on landing (user, 2026-12-09): Ostrom's refs 1–60, then the rest,
    // bibliographic within each group (see referenceOrder).
    sort: params.get("sort") || "ref",
  };
  const open = new Set();

  // --- The holdings picture: what the Archive has, across every citation.
  const count = (s) => all.filter((e) => stateOfEntry(e) === s).length;
  const order = Object.keys(HAVE);
  const counts = Object.fromEntries(order.map((s) => [s, count(s)]));
  const cited = all.filter((e) => e.uses > 0);
  const nLocs = all.reduce((n, e) => n + e.places.reduce((m, p) => m + (p.locs ? p.locs.length : 0), 0), 0);
  // "3 Wikipedia articles", "2 Wikipedia articles and 1 Blog post": the sources by kind.
  const sourcesByKind = sourceKinds.map((k) => {
    const n = sources.filter((s) => s.kind === k).length;
    return `${n} ${k}${n > 1 ? "s" : ""}`;
  }).join(" and ");
  const repeated = all.filter((e) => e.uses > 1).length;
  const kinds = {};
  for (const e of all) {
    if (!e.item) continue;
    for (const k of new Set(e.item.copies.map((c) => c.kind))) kinds[k] = (kinds[k] || 0) + 1;
  }
  // The stacked bar: one segment per state, widths set through the CSSOM (the CSP blocks style="").
  const stack = h("div", { class: "ci-stack", role: "img",
    "aria-label": order.filter((s) => counts[s]).map((s) => `${counts[s]} ${HAVE[s].count}`).join(", ") },
  order.filter((s) => counts[s]).map((s) => {
    const seg = h("span", { class: `ci-seg ci-seg-${s}`, title: `${HAVE[s].pill}: ${counts[s]}` });
    seg.style.flexGrow = String(counts[s]);
    return seg;
  }));
  const summary = h("section", { class: "card v2-hero ci-summary" },
    h("div", { class: "v2-subject" },
      h("p", { class: "ci-headline" },
        h("strong", {}, `We have ${counts.archived} of ${all.length}`), " works on the Archive"),
      stack,
      h("p", { class: "ci-counts" }, order.filter((s) => counts[s]).map((s) =>
        h("span", { class: `ci-count ci-count-${s}`, title: HAVE[s].meaning }, `${HAVE[s].symbol} ${counts[s]} ${HAVE[s].count}`))),
      h("p", { class: "quiet" },
        `${cited.length} works cited ${cited.reduce((n, e) => n + e.uses, 0)} times in ${sourcesByKind}`,
        nLocs ? ` (${nLocs} numbered locations so far)` : "", `; ${repeated} cited more than once`,
        all.length > cited.length ? `; ${all.length - cited.length} found on archive.org and not cited yet.` : ".",
        Object.keys(kinds).length
          ? [h("br"), "Copies by kind: ", Object.entries(kinds).sort((a, b) => b[1] - a[1])
            .map(([k, n]) => `${(LINK_KINDS[k] || { short: k }).short || k} ${n}`).join(" · "),
          " (a work can have more than one)."]
          : null)));

  // --- Filters.
  const chipsHave = h("div", { class: "v2-chips", role: "group", "aria-label": "Archived?" });
  const search = h("input", { id: "ci-q", type: "search", value: view.q, placeholder: "Search citations: title, author, year" });
  const sort = h("select", { id: "ci-sort" },
    [["ref", "Article references"], ["record", "Bibliographic"], ["gaps", "Gaps first"], ["most", "Most cited"], ["links", "Most links"], ["title", "Title"]]
      .map(([v, label]) => h("option", { value: v, selected: view.sort === v }, label)));
  const status = h("p", { class: "quiet ci-status", "aria-live": "polite" });
  const table = h("table", { class: "ci-table" });

  /** Does an entry pass the filters, skipping one (so a chip's count reflects the others)? */
  function passes(e, skip) {
    if (skip !== "have" && view.have && (view.have === "gap" ? !["atrisk", "lost"].includes(stateOfEntry(e)) : stateOfEntry(e) !== view.have)) return false;
    if (skip !== "cited" && view.cited === "many" && e.uses < 2) return false;
    if (skip !== "cited" && view.cited === "none" && e.uses > 0) return false;
    if (skip !== "flag" && view.flag && !flagged(e.item).length) return false;
    const q = view.q.trim().toLowerCase();
    if (q && ![e.title, e.item && e.item.creators, e.item && e.item.year].filter(Boolean).join(" ").toLowerCase().includes(q)) return false;
    return true;
  }

  /** Keep the view in the address bar, so it can be shared. */
  function syncUrl() {
    const p = new URLSearchParams();
    if (view.have) p.set("have", view.have);
    if (view.cited) p.set("cited", view.cited);
    if (view.flag) p.set("flag", "1");
    if (view.q) p.set("q", view.q);
    if (view.sort !== "ref") p.set("sort", view.sort);
    history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
  }

  /**
   * A filter chip: pressed when its value is chosen; pressing a pressed chip clears it. Labels
   * are kept brief (user, 2026-12-09); `tip` spells the filter out on hover.
   */
  const chip = (label, n, pressed, cls, onpress, tip) => h("button", {
    type: "button", class: `v2-chip ${cls || ""}`, "aria-pressed": pressed ? "true" : "false", title: tip || null,
    onclick: () => { onpress(); syncUrl(); draw(); },
  }, `${label} (${n})`);

  // Gaps first: the ones to act on (lost, then no copy, then unmatched refs), then the ones we
  // can't copy, then what we have, then the not-checked-yet records last (hundreds of them would
  // otherwise bury what we have).
  const RANK = { lost: 0, atrisk: 1, unmatched: 2, restricted: 3, archived: 4, unchecked: 5 };
  const SORTS = {
    gaps: (a, b) => RANK[stateOfEntry(a)] - RANK[stateOfEntry(b)] || a.order - b.order,
    // Bibliographic order, as in a reference list: first author, then year, then title.
    record: (a, b) => bibKey(a) < bibKey(b) ? -1 : bibKey(a) > bibKey(b) ? 1 : 0,
    most: (a, b) => b.uses - a.uses || a.order - b.order,
    links: (a, b) => (b.item ? recordLinks(b.item).length : 0) - (a.item ? recordLinks(a.item).length : 0) || a.order - b.order,
    title: (a, b) => a.title.localeCompare(b.title),
  };

  /**
   * One citation's row: do we have it, the citation, its links, where it's cited. The title
   * button opens the row in place (its detail row follows it).
   */
  function row(e) {
    const item = e.item;
    const isOpen = open.has(e.id);
    const toggle = () => { isOpen ? open.delete(e.id) : open.add(e.id); draw(); };
    const tr = h("tr", { class: `ci-row${isOpen ? " ci-open" : ""}` },
      haveCell(item),
      h("td", { class: "ci-cite" },
        h("button", { type: "button", class: "ci-toggle", "aria-expanded": isOpen ? "true" : "false", onclick: toggle },
          h("span", { class: "ci-caret", "aria-hidden": "true" }, isOpen ? "▾" : "▸"), citationText(item, e.title)),
        item ? citationMeta(item) : h("p", { class: "quiet" }, "Not matched to a record yet")),
      linksCell(item),
      h("td", { class: "ci-where" }, placesLine(e), e.uses > 1 ? h("span", { class: "ci-uses", title: `Cited ${e.uses} times` }, `×${e.uses}`) : null),
      issueCell(item));
    return isOpen ? [tr, h("tr", { class: "ci-detail" }, h("td", { colspan: "5" }, detail(e)))] : [tr];
  }

  /** An opened row: where it's cited (with editors' visits), what the Archive has, the Convergence fan. */
  function detail(e) {
    const item = e.item;
    if (!item) {
      return h("div", { class: "ci-detail-body" },
        h("div", {}, h("h3", {}, "Where it's cited"), h("p", {}, placesLine(e, true)),
          h("p", {}, "This reference isn't matched to a record in the collection yet. ",
            h("a", { href: `browse.html?q=${encodeURIComponent(e.title)}` }, "Search the collection for it →"))));
    }
    const visits = [...new Set(item.accessed.map((a) => a.date))];
    const state = stateOfEntry(e);
    // No "Save it now" for a work we can't copy: it would only capture a paywall or a catalog page.
    const canSave = !item.copies.length && state !== "restricted" && /^https?:\/\//.test(item.url);
    return h("div", { class: "ci-detail-body" },
      h("div", {},
        h("h3", {}, e.uses ? "Where it's cited" : "Where it was found"),
        h("p", {}, placesLine(e, true)),
        visits.length ? h("p", { class: "quiet" }, `Editors last visited it ${visits.join(", ")}`) : null,
        h("h3", {}, "What the Archive has"),
        h("p", {}, item.copies.length
          ? `${item.copies.length} Archive cop${item.copies.length === 1 ? "y" : "ies"}`
          : state === "restricted" ? `No Archive copy: a ${(TYPE_LABELS[item.type] || "work").toLowerCase()} under rights isn't ours to copy.`
            : item.archiveChecked ? "No Archive copy yet" : "Not checked yet"),
        h("p", { class: "quiet" }, linkLine(item, snap.linksCheckedOn) || "No original link"),
        canSave ? h("p", { class: "v2-save" }, extLink(`https://web.archive.org/save/${item.url}`, "Save it now")) : null,
        // A team flag: what it says, with the working notes folded away (as on the article page).
        flagged(item).length
          ? h("div", { class: "v2-callout ci-callout" },
            flagged(item).map((f) => h("p", {}, h("span", { class: "ci-flag static", "aria-hidden": "true" }, "⚑"), f)),
            hasIssue(item) ? h("details", {}, h("summary", {}, "Show working notes"),
              item.notes && item.notes.length ? item.notes.map(noteBlock) : h("p", { class: "quiet" }, "No note yet; see the Zotero record.")) : null)
          : null,
        h("p", { class: "card-links" },
          h("a", { href: `work.html?key=${encodeURIComponent(item.key)}` }, "See everything about this work →"),
          extLink(ZOTERO_ITEM(snap, item.key), "Zotero record"))),
      linkFan(snap, item, { compact: true }));
  }

  /**
   * Redraw the chips (with counts under the other filters), the status line and the ledger.
   * A chip shows whenever the whole index has works in its state, even when the other filters
   * bring its count to 0: chips that came and went with each click were hard to find.
   */
  function draw() {
    const inState = (s) => (st) => (s === "gap" ? st === "atrisk" || st === "lost" : st === s);
    const nHave = (fn) => all.filter((e) => passes(e, "have") && fn(stateOfEntry(e))).length;
    const nCited = (fn) => all.filter((e) => passes(e, "cited") && fn(e)).length;
    const citedChip = (value, label, tip, test) => (all.some(test) || view.cited === value
      ? chip(label, nCited(test), view.cited === value, value === "many" ? "ci-chip-many" : "ci-chip-uncited",
        () => { view.cited = view.cited === value ? "" : value; }, tip)
      : null);
    fill(chipsHave,
      // All: back to the landing view (user, 2026-12-09): every filter and the search cleared,
      // reference order. Pressed only when nothing is filtered.
      chip("All", all.length, !view.have && !view.cited && !view.flag && !view.q.trim(), "", () => {
        Object.assign(view, { have: "", cited: "", flag: false, q: "", sort: "ref" });
        search.value = "";
        sort.value = "ref";
      }, "All works, in article reference order"),
      ["archived", "gap", "lost", "restricted", "unchecked", "unmatched"].map((s) => {
        if (!all.some((e) => inState(s)(stateOfEntry(e))) && view.have !== s) return null;
        // "gap": web sources we could still save (no copy yet, including lost ones).
        const label = s === "gap" ? "No copy" : HAVE[s].chip;
        const tip = s === "gap" ? "Web sources with no Archive copy yet (they can be saved)" : HAVE[s].meaning;
        const cls = { archived: "v2-chip-archived", gap: "v2-chip-atrisk", lost: "v2-chip-dead", restricted: "ci-chip-restricted", unchecked: "ci-chip-unchecked" }[s];
        return chip(label, nHave(inState(s)), view.have === s, cls, () => { view.have = view.have === s ? "" : s; }, tip);
      }),
      // About the citation rather than the copy; one at a time (a work can't be both).
      citedChip("many", "Cited multiple", "Cited more than once", (e) => e.uses > 1),
      citedChip("none", "Uncited", "Not cited yet: found on archive.org by an archive pass", (e) => e.uses === 0),
      // The team's own flags (ISSUE, TO ADD in Zotero), marked ⚑ in the Issue column.
      all.some((e) => flagged(e.item).length) || view.flag
        ? chip("⚑ Issue", all.filter((e) => passes(e, "flag") && flagged(e.item).length).length, view.flag, "ci-chip-flag",
          () => { view.flag = !view.flag; }, "Flagged by the team: an open issue or something still to add")
        : null);

    const hits = all.filter((e) => passes(e));
    status.textContent = `Showing ${hits.length} of ${all.length} works`;
    // One continuous list either way: reference order has no header rows (user, 2026-12-09).
    const body = (view.sort === "ref" || !SORTS[view.sort] ? referenceOrder(snap, hits) : [...hits].sort(SORTS[view.sort])).flatMap(row);
    fill(table,
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Archived?"),
        h("th", { scope: "col" }, "Citation"),
        h("th", { scope: "col", title: "How many links stand for this one work" }, "Links"), h("th", { scope: "col" }, "Where it's cited"),
        h("th", { scope: "col", class: "ci-flagcol", title: "Flagged by the team: an open issue or something still to add" }, "Issue"))),
      h("tbody", {}, hits.length ? body : h("tr", {}, h("td", { colspan: "5", class: "quiet" }, "No citations match."))));
  }

  search.addEventListener("input", () => { view.q = search.value; syncUrl(); draw(); });
  sort.addEventListener("change", () => { view.sort = sort.value; syncUrl(); draw(); });
  fill(main,
    h("p", { class: "v2-kicker" }, "A citation index"),
    h("h1", { class: "v2-serif h2-title" }, "What the Archive has, citation by citation"),
    // Worded for citations anywhere on the web, not just Wikipedia (user, 2026-12-09): today's
    // sources are Wikipedia articles, and the page says so without being built around them.
    h("p", { class: "h2-lead" }, "Every work we've traced, once each: is it archived, how many links lead to it, and where it's cited."),
    // User's wording (2026-12-09). The "Go to the article explorer" link went: the menu bar's
    // "By article" does that now.
    h("p", { class: "quiet" }, `Seeded sources from ${sourcesByKind}`,
      passes0.length ? ", plus works found on archive.org that nothing here cites yet." : "."),
    summary,
    h("div", { class: "ci-controls" },
      chipsHave,
      h("div", { class: "ci-search" },
        h("label", { for: "ci-q", class: "visually-hidden" }, "Search citations"), search,
        h("label", { for: "ci-sort" }, "Sort "), sort)),
    status,
    h("div", { class: "ci-scroll" }, table));
  draw();
}

/**
 * "Article references" order, what a visitor sees on landing in the citation index and By URL
 * (user, 2026-12-09): one continuous list, grouped by where each work was first found, with no
 * headers. A source with a ref list (Ostrom) comes first in its own order, refs 1–60 as in the
 * article (a work cited twice sits at its first ref); then the records tagged to it that no ref
 * matched; then each source without a ref list (Arendt, Westin); then the archive passes'
 * not-cited-yet finds. Each group after a ref list is in bibliographic order. A work appears
 * once, in the group of its first place.
 * @param {Object} snap - the snapshot.
 * @param {Object[]} hits - citationIndex entries.
 * @returns {Object[]} the same entries, in reference order (a new array).
 */
function referenceOrder(snap, hits) {
  // By id: citationIndex builds its own source objects.
  const all = [...citingSources(snap), ...archivePassSources(snap)];
  const sourceRank = (s) => all.findIndex((x) => x.id === s.id);
  // Within a source: its numbered refs (0) before its tagged-only records (1). An entry with no
  // places (a By URL test case) goes after every source.
  const group = (e) => (e.places.length ? sourceRank(e.places[0].source) * 2 + (e.places[0].locs && !e.places[0].locs.length ? 1 : 0) : all.length * 2);
  const firstRef = (e) => (e.places.length && e.places[0].locs && e.places[0].locs.length ? Math.min(...e.places[0].locs) : null);
  const bib = (a, b) => (bibKey(a) < bibKey(b) ? -1 : bibKey(a) > bibKey(b) ? 1 : 0);
  return [...hits].sort((a, b) => group(a) - group(b)
    || (firstRef(a) !== null && firstRef(b) !== null ? firstRef(a) - firstRef(b) : bib(a, b)));
}

// ---------------------------------------------------------------------------------------------
// By URL: the cited addresses and their Link History. For a web source, and grey literature
// above all, a citation may only hold for a while: the address worked when an editor cited it,
// then moved, lapsed or broke. This view puts every cited address on one shared timeline.

/**
 * What became of a cited address, in the terms of reference rot (Klein, Van de Sompel et al.,
 * 2014–16; user's choice, 2026-12-09): link rot (the address no longer leads to the resource)
 * and content drift (it works, but serves something else), with "Moved" as a middle ground
 * (most redirects are a site reorganizing, not rot). One pill per kind; the subtype (soft 404,
 * parked…) is quiet text under the pill rather than a pill of its own, to keep the list calm.
 * Each has a word, so colour is never the only signal; tone is a .lh-* tone in style.css.
 * In display order. Wikipedia's citation templates say the same with url-status: live, dead
 * (link rot), usurped (a takeover, a kind of content drift not detected yet).
 */
const URL_FATES = {
  live: { label: "Intact", tone: "live", meaning: "The archive last saw the page served at this address, and today's check didn't find it gone" },
  moved: { label: "Moved", tone: "moved", meaning: "The address now redirects to another address: often the same work in a new place, sometimes not, so worth a check" },
  rot: { label: "Link rot", tone: "gone",
    meaning: "The address no longer leads to the page: not found, a server error, or a soft 404 (sent to the home page, or an error page served as OK)" },
  drift: { label: "Content drift", tone: "warn",
    meaning: "The address works but serves something else: so far detected only for parked domains; takeovers and changed pages aren't detected yet" },
  none: { label: "No history", tone: "quiet", meaning: "No Link History for this address: not read yet, never captured, or its captures aren't public" },
};

/** Link History state → URL_FATES key, and the subtype shown under the pill. */
const FATE_OF_STATE = {
  live: { fate: "live" }, moved: { fate: "moved" },
  home: { fate: "rot", sub: "soft 404: sent to the home page" }, dead: { fate: "rot", sub: "soft 404: error page" },
  missing: { fate: "rot", sub: "not found" }, error: { fate: "rot", sub: "server error" },
  parked: { fate: "drift", sub: "parked domain" },
};

/**
 * A work's editor's confirmations: the access dates on its citations ("Retrieved 13 October
 * 2009"), each an editor's statement that on that day the page supported the citation (user,
 * 2026-12-09: the mark is the editor's confirmation). One per place the work is cited, since a
 * work cited in two refs, or two articles, may have been checked on different days. Read from
 * item.accessed (build_snapshot.accessed_dates): a date with ref numbers belongs to those refs;
 * one without applies to every place the work is cited. Places on the same day are grouped.
 * @param {Object} item - snapshot item.
 * @param {Object[]} places - its citationIndex places (to name the source of a ref number).
 * @returns {{date: string, where: string[]}[]} by date; where: "Wikipedia: Elinor Ostrom, ref 11", or the
 *   source's name alone when there are no ref numbers (empty when nothing names it).
 */
function confirmations(item, places) {
  const citing = places.filter((p) => p.source.cites);
  const byDate = new Map();
  for (const a of item.accessed) {
    if (!a.date) continue;
    const where = a.refs.length
      ? a.refs.map((n) => {
        const p = citing.find((x) => x.locs && x.locs.includes(n)) || (citing.length === 1 ? citing[0] : null);
        // "Wikipedia: Elinor Ostrom": the kind of source first, so the article isn't read as the person.
        return `${p ? `${p.source.tag}: ${p.source.name}, ` : ""}${p ? p.source.unit : "ref"} ${n}`;
      })
      : citing.map((p) => `${p.source.tag}: ${p.source.name}`);
    if (!byDate.has(a.date)) byDate.set(a.date, []);
    for (const w of where) if (!byDate.get(a.date).includes(w)) byDate.get(a.date).push(w);
  }
  return [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, where]) => ({ date, where }));
}

/**
 * Read one address's history into what the By URL view needs.
 * @param {Object|undefined} hist - its entry in linkhistory.json, if any.
 * @param {Object} item - snapshot item.
 * @param {boolean} [primary] - the work's URL field (default). Editor's confirmations and
 *   today's link check are about that address only, so the work's other addresses (DOI, Open
 *   Library…) get neither.
 * @param {Object[]} [places] - the work's citationIndex places (see confirmations).
 * @returns {{fate: string, why: string, window: ({from: string, to: string, still: boolean}|null),
 *   visits: {date: string, where: string[], state: (string|null)}[], broke: boolean, stale: boolean}}
 *   fate: a URL_FATES key; sub: its subtype in words, for under the pill ("soft 404: error
 *   page", "to new/address", "title changed 2019"), or ""; why: for "none", the reason in words;
 *   window: when the archive saw it working (first to last working capture; still: working at
 *   the last capture); visits: the editor's confirmations (see confirmations) with the state the
 *   archive saw then (null before the first capture, or with no history); broke: confirmed while
 *   working, not working now; stale: confirmed when it already wasn't.
 */
function urlStory(hist, item, primary = true, places = []) {
  const visits = primary ? confirmations(item, places) : [];
  if (!hist || !hist.captures || !hist.segments || !hist.segments.length) {
    const why = !hist ? "Link History not read yet" : hist.restricted ? "Captures aren't public for this site" : "Never captured by the Wayback Machine";
    return { fate: "none", sub: "", why, linkStatus: primary && item.link ? item.link.status : null, window: null, visits: visits.map((v) => ({ ...v, state: null })), broke: false, stale: false };
  }
  const segs = hist.segments;
  const lastSeg = segs[segs.length - 1];
  const last = lastSeg.state;
  const byState = FATE_OF_STATE[last] || { fate: "none" };
  // Today's link check overrides the history: the archive may not have looked lately.
  const gone = primary && linkGone(item) && byState.fate !== "rot";
  const fate = gone ? "rot" : byState.fate;
  const titled = (hist.events || []).filter((ev) => ev.kind === "retitled").pop();
  const sub = gone ? "gone at today's link check"
    // The address itself, shortened: many moves stay on the same host, so the host alone says little.
    : fate === "moved" && lastSeg.target ? `to ${shortUrl(lastSeg.target).replace(/^(.{38}).+$/, "$1…")}`
      // A big title change on a page that still works: possible drift, not proof, so a note only.
      : fate === "live" && titled ? `title changed ${titled.date.slice(0, 4)}`
        : byState.sub || "";
  const live = segs.filter((s) => s.state === "live");
  const window = live.length ? { from: live[0].from, to: live[live.length - 1].to, still: last === "live" && fate === "live" } : null;
  // A visit between two segments takes the earlier one's state: the last thing the archive saw.
  const stateOn = (d) => (d < hist.first ? null : [...segs].reverse().find((s) => s.from <= d).state);
  const vs = visits.map((v) => ({ ...v, state: stateOn(v.date) }));
  return {
    fate, sub, why: "", linkStatus: primary && item.link ? item.link.status : null, window, visits: vs,
    broke: fate !== "live" && vs.some((v) => v.state === "live"),
    stale: vs.some((v) => v.state && v.state !== "live"),
  };
}

/**
 * A row's small Link History strip on the page's shared time axis: the state band (dashed where
 * the archive saw nothing usable, and from the last capture to today), a dark tick per editor's
 * confirmation (one per day; a work cited in several places confirmed on different days gets
 * several ticks), and today's link check as a diamond. Every row uses the same scale, so the strips line
 * up down the page and a short-lived address looks short.
 * @param {Object|undefined} hist - linkhistory.json entry.
 * @param {Object} story - urlStory() (its linkStatus is today's link check, null when not checked).
 * @param {function(string): number} x - date → x on the shared axis.
 * @param {string} today - YYYY-MM-DD at the right edge.
 * @returns {SVGSVGElement}
 */
function urlStrip(hist, story, x, today) {
  const W = URL_STRIP.width;
  const H = 24;
  const mid = 12;
  const parts = [];
  if (hist && hist.segments && hist.segments.length) {
    hist.segments.forEach((s, i) => {
      const next = hist.segments[i + 1];
      const sx = x(s.from);
      const ex = Math.max(sx + 3, x(s.to));
      parts.push(svgEl("rect", { class: `lh-band lh-${urlTone(s.state)}`, x: sx, y: mid - 4, width: ex - sx, height: 8, rx: 2 },
        svgEl("title", {}, `${s.from} to ${s.to}: ${HISTORY_STATES[s.state].word}`)));
      if (next && x(next.from) - ex > 3) parts.push(svgEl("line", { class: "lh-since", x1: ex + 1, x2: x(next.from) - 1, y1: mid, y2: mid }));
    });
    parts.push(svgEl("line", { class: "lh-since", x1: x(hist.last) + 1, x2: x(today) - 5, y1: mid, y2: mid }));
  }
  for (const v of story.visits) {
    if (x(v.date) < 0) continue;
    parts.push(svgEl("line", { class: "url-visit", x1: x(v.date), x2: x(v.date), y1: 1, y2: H - 1 },
      svgEl("title", {}, `Editor's confirmation, ${v.date}${v.where.length ? ` (${v.where.join("; ")})` : ""}: `
        + `the citation's access date, when an editor checked the page supported it${v.state ? `. The archive saw it ${HISTORY_STATES[v.state].word} then` : ""}.`)));
  }
  const status = story.linkStatus;
  const tone = status === "gone" ? "gone" : status === "live" && story.fate === "live" ? "live" : "quiet";
  const tx = x(today) - 5;
  parts.push(svgEl("path", { class: `lh-today lh-${tone}`, d: `M${tx} ${mid - 5} L${tx + 5} ${mid} L${tx} ${mid + 5} L${tx - 5} ${mid} Z` },
    svgEl("title", {}, `Today (link check): ${{ live: "answers", gone: "gone", unknown: "couldn't tell" }[status] || "not checked"}`)));
  return svgEl("svg", { class: "url-strip", viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" }, parts);
}

/**
 * Address roles in By URL, in the order a work's addresses are listed. Archive copies (Wayback,
 * archive.org items, archive.today) aren't among them for now (user, 2026-12-09): they're
 * copies, not the work's own addresses. Open Library stays: a catalog page with a life of its own.
 */
const URL_ROLES = ["Cited URL", "DOI", "Open Library", "WorldCat", "Amazon", "OpenAlex", "Wikidata", "Other link"];

/** Hosts of archive copies, left out of By URL's addresses (see URL_ROLES). */
const ARCHIVE_HOSTS = /^(web\.)?archive\.org$|^archive\.(today|ph|is|li|vn|fo|md)$/;

/**
 * Every address of a work for By URL, once each, with its role: the URL field ("Cited URL"),
 * the DOI, then its attachment links and copies, skipping archive copies.
 * @param {Object} item - snapshot item.
 * @returns {{url: string, role: string, primary: boolean}[]} in URL_ROLES order; primary marks
 *   the URL field, the only address Link History and the link check read so far.
 */
function workAddresses(item) {
  const seen = new Set();
  const out = [];
  // Same address despite spelling: scheme, "www.", "dx." on doi.org, a trailing slash, letter
  // case, and %-encoding (a DOI's "/" is often written %2F).
  const key = (u) => {
    let s = u.replace(/^https?:\/\/(www\.|dx\.)?/i, "").replace(/\/$/, "").toLowerCase();
    try { s = decodeURIComponent(s); } catch { /* malformed %: compare as written */ }
    return s;
  };
  const add = (url, role, primary = false) => {
    if (!/^https?:\/\//i.test(url || "") || ARCHIVE_HOSTS.test(siteName(url)) || seen.has(key(url))) return;
    seen.add(key(url));
    out.push({ url, role, primary });
  };
  add(item.url, "Cited URL", true);
  if (item.doi) add(`https://doi.org/${item.doi}`, "DOI");
  for (const l of [...item.copies, ...item.links]) {
    const host = siteName(l.url);
    const role = l.kind === "openlibrary" ? "Open Library" : l.kind === "openalex" ? "OpenAlex" : l.kind === "wikidata" ? "Wikidata"
      : /(^|\.)doi\.org$/.test(host) ? "DOI" : /(^|\.)worldcat\.org$/.test(host) ? "WorldCat" : /(^|\.)amazon\.[a-z.]+$/.test(host) ? "Amazon" : "Other link";
    add(l.url, role);
  }
  return out.sort((a, b) => URL_ROLES.indexOf(a.role) - URL_ROLES.indexOf(b.role));
}

/**
 * A Link History state's tone in By URL: its reference-rot kind's (URL_FATES), so a strip's
 * colours match the pills (a soft 404 is red here; the work page's lanes keep their own tones).
 */
function urlTone(state) {
  return URL_FATES[(FATE_OF_STATE[state] || { fate: "none" }).fate].tone;
}

/** The By URL strip's size: fixed, so every row shares one scale and the header's axis lines up. */
const URL_STRIP = { width: 260, pad: 6 };

/**
 * The By URL page (urls.html): every address of every cited work (its URL field, DOI, Open
 * Library, WorldCat, Amazon… but not archive copies; see workAddresses), once each, and that
 * address's own history, its digital life, whatever the work is. Top: reference rot among the
 * addresses whose history we know, how many that is, and how many changed after an editor
 * cited them. Then one row per address: its role, the address, the citation and kind of work
 * behind it, a Link History strip on a shared time axis (with editors' visits marked), when it
 * was cited and what the archive saw then, its latest state, and whether the Archive has the
 * work. A row opens to the history as a metadata record, then the full Link History. Link
 * History (scripts/link_history.py), editors' visits and the link check cover only the URL
 * field so far; the rest show "No history". Filters and sort live in the URL
 * (?fate=&when=broke|stale&q=&sort=); no filter by role (user, 2026-12-09), the row's tag says it.
 * @param {Object} snap - the snapshot.
 * @param {HTMLElement} main - the page's <main>.
 */
async function renderUrls(snap, main) {
  const data = await loadHistory();
  const hists = (data && data.items) || {};
  // Every cited work with a web address, whatever its type (user, 2026-12-09): a book or a
  // journal article has a digital life through its address too, and that's what this view shows.
  const index = citationIndex(snap);
  // Records tagged TEST CASE in Zotero (added to try something out, e.g. an AEID article for
  // journal hijacking) come in even though nothing cites them, with no places; they sort last.
  const tests = snap.items.filter((i) => i.flags.includes("Test case") && !index.some((e) => e.id === i.key))
    .map((i, n) => ({ id: i.key, item: i, title: i.title, places: [], uses: 0, order: index.length + n }));
  // One row per address, not per work (user, 2026-12-09): the URL field, DOI, Open Library,
  // WorldCat, Amazon… each has a history of its own. A work's addresses stay together, in
  // URL_ROLES order (the sorts are stable). Link History, editors' visits and the link check
  // cover only the URL field so far.
  const works = [...index.filter((e) => e.item && e.uses > 0), ...tests];
  const all = works.flatMap((e) => workAddresses(e.item).map((addr) => {
    const hist = addr.primary ? hists[e.item.key] : undefined;
    return { ...e, id: `${e.id} ${addr.url}`, addr, hist, story: urlStory(hist, e.item, addr.primary, e.places) };
  }));
  const nWorks = new Set(all.map((e) => e.item.key)).size;
  const today = [snap.linksCheckedOn, data && data.checked].filter(Boolean).sort().pop() || new Date().toISOString().slice(0, 10);

  // The shared axis: from the January of the earliest capture or visit to today.
  const t = (d) => Date.parse(`${d}T00:00:00Z`);
  const earliest = all.flatMap((e) => [e.hist && e.hist.first, ...e.story.visits.map((v) => v.date)]).filter(Boolean).sort()[0] || today;
  const y0 = Number(earliest.slice(0, 4));
  const start = t(`${y0}-01-01`);
  const span = URL_STRIP.width - 2 * URL_STRIP.pad;
  const x = (d) => URL_STRIP.pad + ((t(d) - start) / (t(today) - start)) * span;

  const params = new URLSearchParams(location.search);
  const view = { fate: params.get("fate") || "", when: params.get("when") || "", q: params.get("q") || "", sort: params.get("sort") || "ref" };
  const open = new Set();

  // --- Summary.
  const fates = Object.keys(URL_FATES);
  const counts = Object.fromEntries(fates.map((f) => [f, all.filter((e) => e.story.fate === f).length]));
  const nBroke = all.filter((e) => e.story.broke).length;
  const nStale = all.filter((e) => e.story.stale).length;
  const stack = h("div", { class: "ci-stack", role: "img", "aria-label": fates.filter((f) => counts[f]).map((f) => `${counts[f]} ${URL_FATES[f].label.toLowerCase()}`).join(", ") },
    fates.filter((f) => counts[f]).map((f) => {
      const seg = h("span", { class: `ci-seg url-seg-${URL_FATES[f].tone}`, title: `${URL_FATES[f].label}: ${counts[f]}` });
      seg.style.flexGrow = String(counts[f]);
      return seg;
    }));
  const summary = h("section", { class: "card v2-hero ci-summary" },
    h("div", { class: "v2-subject" },
      // Reference rot is the headline (user, 2026-12-09), counted over the addresses whose
      // history we know; how many that is (the gap an archive wants closed) follows it.
      // Wording chosen by the user (2026-12-09); "traced" = Link History has been read for it.
      h("p", { class: "ci-headline" }, h("strong", {}, `${counts.rot + counts.drift} of the ${all.length - counts.none}`), " addresses we've traced show reference rot"),
      stack,
      // Content drift is always counted, 0 included, and says "detected": we only catch parked
      // domains so far, so 0 is a limit of the check, not a finding.
      h("p", { class: "ci-counts" }, fates.filter((f) => counts[f] || f === "drift").map((f) =>
        h("span", { class: "url-count", title: URL_FATES[f].meaning }, h("span", { class: `lh-swatch lh-${URL_FATES[f].tone}` }),
          ` ${counts[f]} ${URL_FATES[f].label.toLowerCase()}${f === "drift" ? " detected" : f === "none" ? " yet" : ""}`))),
      h("p", { class: "quiet" },
        `We know the history of ${all.length - counts.none} of ${all.length} addresses, for ${nWorks} cited works`,
        tests.length ? ` (with ${tests.length} test case${tests.length > 1 ? "s" : ""}, not cited)` : "",
        `. ${nBroke} changed after an editor confirmed ${nBroke === 1 ? "it" : "them"}${nStale ? `; ${nStale} had already changed when confirmed` : ""}. `,
        // What counts as an address, the sources and the dates moved to About (user, 2026-12-09).
        data ? null : "Link History couldn't be loaded. ",
        h("a", { href: "about.html#by-url" }, "How to read this →"))));

  // --- Controls.
  const chips = h("div", { class: "v2-chips", role: "group", "aria-label": "Filter addresses" });
  const search = h("input", { id: "url-q", type: "search", value: view.q, placeholder: "Search addresses and citations" });
  const sort = h("select", { id: "url-sort" },
    [["ref", "Article references"], ["short", "Shortest working life"], ["ended", "Stopped working earliest"], ["domain", "Address"]]
      .map(([v, label]) => h("option", { value: v, selected: view.sort === v }, label)));
  const status = h("p", { class: "quiet ci-status", "aria-live": "polite" });
  const table = h("table", { class: "ci-table url-table" });

  const WHEN = {
    broke: { label: "Changed since cited", test: (e) => e.story.broke, tip: "Intact when an editor confirmed it; moved or rotted since" },
    stale: { label: "Changed before cited", test: (e) => e.story.stale, tip: "Already moved or rotted when an editor confirmed it" },
  };

  /** Does an entry pass the filters, skipping one (so a chip's count reflects the others)? */
  function passes(e, skip) {
    if (skip !== "fate" && view.fate && e.story.fate !== view.fate) return false;
    if (skip !== "when" && view.when && WHEN[view.when] && !WHEN[view.when].test(e)) return false;
    const q = view.q.trim().toLowerCase();
    if (q && ![e.addr.url, e.title, e.item.creators, e.item.year].filter(Boolean).join(" ").toLowerCase().includes(q)) return false;
    return true;
  }

  /** Keep the view in the address bar, so it can be shared. */
  function syncUrl() {
    const p = new URLSearchParams();
    if (view.fate) p.set("fate", view.fate);
    if (view.when) p.set("when", view.when);
    if (view.q) p.set("q", view.q);
    if (view.sort !== "ref") p.set("sort", view.sort);
    history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
  }

  const chip = (label, n, pressed, cls, onpress, tip) => h("button", {
    type: "button", class: `v2-chip ${cls || ""}`, "aria-pressed": pressed ? "true" : "false", title: tip || null,
    onclick: () => { onpress(); syncUrl(); draw(); },
  }, label, ` (${n})`);

  // Working life in days (first to last working capture); none sorts last.
  const life = (e) => (e.story.window ? t(e.story.window.to) - t(e.story.window.from) : Infinity);
  const SORTS = {
    short: (a, b) => life(a) - life(b) || a.order - b.order,
    // Addresses that stopped working, earliest first; still working (or no history) after.
    ended: (a, b) => (a.story.fate === "live" || !a.story.window) - (b.story.fate === "live" || !b.story.window)
      || (a.story.window && b.story.window ? t(a.story.window.to) - t(b.story.window.to) : 0) || a.order - b.order,
    domain: (a, b) => shortUrl(a.addr.url).localeCompare(shortUrl(b.addr.url)),
  };

  /**
   * The address cell: its role (Cited URL, DOI, Open Library…), the host in bold, then the
   * path; the citation behind it underneath.
   */
  function addressCell(e) {
    const item = e.item;
    const isOpen = open.has(e.id);
    const short = shortUrl(e.addr.url);
    const cut = short.indexOf("/");
    return h("td", { class: "ci-cite url-address" },
      h("button", { type: "button", class: "ci-toggle", "aria-expanded": isOpen ? "true" : "false",
        onclick: () => { isOpen ? open.delete(e.id) : open.add(e.id); draw(); } },
      h("span", { class: "ci-caret", "aria-hidden": "true" }, isOpen ? "▾" : "▸"),
      h("span", { class: `ci-tag url-role${e.addr.primary ? " url-role-cited" : ""}` }, e.addr.role), " ",
      h("span", { class: "url-host" }, cut < 0 ? short : short.slice(0, cut)),
      cut < 0 ? null : h("span", { class: "url-path" }, short.slice(cut)),
      // The citation is part of the toggle, not a link (user, 2026-12-09: a calmer list): a click
      // anywhere on the address or citation opens the row, and the links live in the opened row.
      h("span", { class: "url-cite" }, citationText(item, e.title))),
      // The kind of work: the address of a book is as much the point as a web page's. Where it's
      // cited (source and ref numbers) is left out here (user, 2026-12-09: too busy); the
      // citation index and the work page have it.
      h("p", { class: "quiet" }, h("span", { class: "ci-tag" }, TYPE_LABELS[item.type] || item.type),
        item.flags.includes("Test case") && !e.places.length ? [" ", h("span", { class: "ci-tag url-test" }, "Test case: not cited")] : null));
  }

  /**
   * The Link History cell: the strip, and in words when the archive saw it working (first to
   * last working capture: "since" would claim more than the archive saw).
   */
  function historyCell(e) {
    const s = e.story;
    const w = s.window;
    const years = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? a.slice(0, 4) : `${a.slice(0, 4)}–${b.slice(0, 4)}`);
    // Never seen intact: say what it was seen doing instead ("Only seen redirected, 2025"), since
    // "never seen working" read as always broken (user, 2026-12-09) when a redirect still led on.
    const words = s.fate === "none" ? s.why
      : !w ? `Only seen ${[...new Set(e.hist.segments.map((x) => HISTORY_STATES[x.state].word))].join(", then ")}, ${years(e.hist.first, e.hist.last)}`
        : `Seen intact ${years(w.from, w.to)}`;
    return h("td", { class: "url-history" }, urlStrip(e.hist, s, x, today),
      h("p", { class: "quiet", title: e.hist && e.hist.segments ? historySummary(e.hist.segments) : null }, words));
  }

  /**
   * Editor confirmed: each editor's confirmation (access date), with what the archive saw at the
   * address then. Where each was cited (source, ref) is on hover, not in the row (user, 2026-12-09:
   * ref numbers in the list are too busy), and in the opened row's record.
   */
  function citedCell(e) {
    const vs = e.story.visits;
    // Editors confirm the address they cite; the work's other addresses have none of their own.
    if (!e.addr.primary) return h("td", { class: "url-when quiet" }, "—");
    if (!vs.length) return h("td", { class: "url-when quiet" }, "No access date");
    // flatMap: h() flattens only one level.
    return h("td", { class: "url-when" }, vs.flatMap((v, i) => [i ? h("br") : null,
      h("span", { title: v.where.length ? v.where.join("; ") : null }, v.date), " ",
      v.state ? h("span", { class: `url-then url-then-${urlTone(v.state)}` }, HISTORY_STATES[v.state].word)
        : h("span", { class: "quiet" }, e.hist && e.hist.captures ? "before any capture" : "")]));
  }

  /**
   * Latest: its reference-rot kind as a pill, the subtype as quiet text under it (user,
   * 2026-12-09: one pill per kind, else crowded), and a note when it changed after it was cited.
   */
  function nowCell(e) {
    const f = URL_FATES[e.story.fate];
    const flags = flagged(e.item);
    return h("td", { class: "url-now" },
      h("span", { class: `url-pill url-pill-${f.tone}`, title: f.meaning }, f.label),
      // The team's flag (ISSUE / TO ADD) beside the state it may qualify (user, 2026-12-09), e.g.
      // the AEID hijacking note; what it says is in the opened row.
      flags.length ? [" ", h("span", { class: "ci-flag", role: "img", "aria-label": flags.join("; "), title: flags.join("\n") }, "⚑")] : null,
      e.story.sub ? h("p", { class: "url-sub quiet" }, e.story.sub) : null,
      e.story.broke ? h("p", { class: "url-broke" }, "Changed since cited") : null);
  }

  function row(e) {
    const isOpen = open.has(e.id);
    const tr = h("tr", { class: `ci-row${isOpen ? " ci-open" : ""}` },
      addressCell(e), historyCell(e), citedCell(e), nowCell(e), haveCell(e.item));
    return isOpen ? [tr, h("tr", { class: "ci-detail" }, h("td", { colspan: "5" }, detail(e)))] : [tr];
  }

  /**
   * An opened row: the address's history as a metadata record (what an archive could keep and
   * share about any address: user, 2026-12-09), then the full Link History (the work page's), or
   * why there's none.
   */
  function detail(e) {
    const item = e.item;
    return h("div", { class: "url-detail" },
      // A team flag first, with its notes open (unlike the citation index, where they're folded):
      // here a note is usually about the address itself, e.g. the AEID journal-hijacking note.
      flagged(item).length
        ? h("div", { class: "v2-callout ci-callout" },
          flagged(item).map((f) => h("p", {}, h("span", { class: "ci-flag static", "aria-hidden": "true" }, "⚑"), f)),
          hasIssue(item) && item.notes && item.notes.length ? item.notes.map(noteBlock) : null)
        : null,
      metadata(e),
      // No full Link History here (user, 2026-12-09): the strip and the record above say enough
      // in a list; the work page has the timeline, one click on.
      e.addr.primary && !item.copies.length && WEB_TYPES.has(item.type)
        ? h("p", {}, "No Archive copy yet. ", extLink(`https://web.archive.org/save/${item.url}`, "Save it now")) : null,
      h("p", { class: "card-links" },
        h("a", { href: `work.html?key=${encodeURIComponent(item.key)}${e.hist && e.hist.captures ? "#link-history" : ""}` },
          e.hist && e.hist.captures ? "See the full Link History and the work →" : "See everything about this work →"),
        extLink(e.addr.url, "Open this address")));
  }

  /**
   * One address's history as metadata, field by field: the address, the work it stands for,
   * captures, first and last capture, the history in words, its latest state, today's check,
   * editors' visits, and where the record comes from. Fields with nothing known say so, since
   * the gaps are part of the record.
   * @param {Object} e - a By URL entry (citationIndex entry with hist and story).
   * @returns {HTMLElement} a <section> with a <dl>.
   */
  function metadata(e) {
    const item = e.item;
    const hist = e.hist;
    const known = hist && hist.captures;
    const status = e.story.linkStatus;
    const fields = [
      ["Address", e.addr.url],
      ["Role", e.addr.role],
      ["Stands for", `${TYPE_LABELS[item.type] || item.type}: ${e.title}`],
      ["Captures", known ? `${hist.captures} (on ${hist.days} day${hist.days === 1 ? "" : "s"})` : e.story.why],
      ["First capture", known ? hist.first : "—"],
      ["Last capture", known ? hist.last : "—"],
      ["History", known ? historySummary(hist.segments) : "—"],
      ["Latest state", `${URL_FATES[e.story.fate].label}${e.story.sub ? ` (${e.story.sub})` : ""}`],
      ["Link check", status ? `${{ live: "answers", gone: "gone", unknown: "couldn't tell" }[status] || status}${item.link.code ? ` (${item.link.code})` : ""}, ${item.link.checked || snap.linksCheckedOn}` : "not checked"],
      // One line per confirmation, with where it was cited and what the archive saw then.
      ["Editor's confirmations", !e.addr.primary ? "— (editors confirm the cited URL)"
        : e.story.visits.length ? e.story.visits.flatMap((v, i) => [i ? h("br") : null,
          `${v.date}${v.where.length ? `, ${v.where.join("; ")}` : ""}${v.state ? ` (${HISTORY_STATES[v.state].word} then)` : ""}`])
          : "no access date recorded"],
    ];
    return h("section", { class: "url-meta" },
      h("h3", {}, "This address's history, as metadata"),
      h("dl", {}, fields.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      h("p", { class: "quiet" }, "From the Wayback Machine's captures",
        data ? ` (read ${data.checked}; ` : " (", h("a", { href: "data/linkhistory.json" }, "all of it as JSON"), "), the link check, and Zotero's access dates."));
  }

  /** The axis over the strip column: a year label every few years, on the strips' own scale. */
  function axis() {
    const y1 = Number(today.slice(0, 4));
    const step = y1 - y0 <= 12 ? 2 : 5;
    const years = [];
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) years.push(y);
    return svgEl("svg", { class: "url-axis", viewBox: `0 0 ${URL_STRIP.width} 14`, width: URL_STRIP.width, height: 14, "aria-hidden": "true" },
      years.map((y) => svgEl("text", { x: x(`${y}-01-01`), y: 11, "text-anchor": "middle" }, String(y))));
  }

  function draw() {
    fill(chips,
      chip("All", all.length, !view.fate && !view.when && !view.q.trim(), "", () => {
        Object.assign(view, { fate: "", when: "", q: "", sort: "ref" });
        search.value = "";
        sort.value = "ref";
      }, "Every address, in article reference order"),
      // Content drift's chip shows at 0 too, like its count: the gap is the point.
      fates.map((f) => (counts[f] || view.fate === f || f === "drift"
        ? chip([h("span", { class: `lh-swatch lh-${URL_FATES[f].tone}` }), ` ${URL_FATES[f].chip || URL_FATES[f].label}`],
          all.filter((e) => passes(e, "fate") && e.story.fate === f).length, view.fate === f, "url-chip",
          () => { view.fate = view.fate === f ? "" : f; }, URL_FATES[f].meaning)
        : null)),
      // Shown only when some address fits (none had changed before it was cited, 2026-12-09).
      Object.entries(WHEN).filter(([k, w]) => all.some(w.test) || view.when === k).map(([k, w], i) => chip(w.label, all.filter((e) => passes(e, "when") && w.test(e)).length, view.when === k,
        i === 0 ? "ci-chip-many" : "", () => { view.when = view.when === k ? "" : k; }, w.tip)));
    const hits = all.filter((e) => passes(e));
    status.textContent = `Showing ${hits.length} of ${all.length} addresses`;
    const body = (SORTS[view.sort] ? [...hits].sort(SORTS[view.sort]) : referenceOrder(snap, hits)).flatMap(row);
    fill(table,
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Address"),
        h("th", { scope: "col", class: "url-history" }, "Link history", h("br"), axis()),
        h("th", { scope: "col", title: "Editor's confirmations: each citation's access date, when an editor checked the page supported it, and what the archive saw there then" }, "Editor confirmed"),
        h("th", { scope: "col", title: "The archive's latest state for the address (Gone if today's link check finds it gone)" }, "Latest"),
        h("th", { scope: "col" }, "Archived?"))),
      h("tbody", {}, hits.length ? body : h("tr", {}, h("td", { colspan: "5", class: "quiet" }, "No addresses match."))));
  }

  search.addEventListener("input", () => { view.q = search.value; syncUrl(); draw(); });
  sort.addEventListener("change", () => { view.sort = sort.value; syncUrl(); draw(); });
  fill(main,
    h("p", { class: "v2-kicker" }, "By URL"),
    // The address as the subject (user, 2026-12-09): not "is it still the cited page?" but that
    // every address has a life of its own, worth knowing and keeping as metadata.
    h("h1", { class: "v2-serif h2-title" }, "Every cited address has a history"),
    // Simplified at the user's request (2026-12-09).
    h("p", { class: "h2-lead" }, "Each cited web address and its life online: what it showed over the years, when editors confirmed it, and what it shows now. ",
      "Books and articles may now have digital addresses too, and an archive can keep their history as metadata."),
    summary,
    h("div", { class: "ci-controls" },
      chips,
      h("div", { class: "ci-search" },
        h("label", { for: "url-q", class: "visually-hidden" }, "Search addresses"), search,
        h("label", { for: "url-sort" }, "Sort "), sort)),
    status,
    legend(),
    h("div", { class: "ci-scroll" }, table));
  draw();
}

/**
 * The By URL strips' key, right above the table (user, 2026-12-09: it was a sentence up top,
 * far from the strips). Each entry is drawn with the strip's own marks, so it reads as a key.
 * @returns {HTMLElement} a <div class="url-legend">.
 */
function legend() {
  const mark = (...children) => svgEl("svg", { class: "url-legend-mark", viewBox: "0 0 22 16", width: 22, height: 16, "aria-hidden": "true" }, children);
  const band = (tone) => mark(svgEl("rect", { class: `lh-band lh-${tone}`, x: 1, y: 4, width: 20, height: 8, rx: 2 }));
  const item = (m, words) => h("span", { class: "url-legend-item" }, m, words);
  return h("div", { class: "url-legend quiet" },
    h("span", { class: "url-legend-lead" }, "Strips run from the first capture to today, on one scale:"),
    // In the pills' words and colours (urlTone), so strip and pill read alike.
    ["live", "moved", "rot", "drift"].map((f) => item(band(URL_FATES[f].tone), URL_FATES[f].label.toLowerCase())),
    item(mark(svgEl("line", { class: "lh-since", x1: 1, x2: 21, y1: 8, y2: 8 })), "no usable capture"),
    item(mark(svgEl("line", { class: "url-visit", x1: 11, x2: 11, y1: 1, y2: 15 })), "editor's confirmation (access date)"),
    item(mark(svgEl("path", { class: "lh-today lh-quiet", d: "M11 3 L16 8 L11 13 L6 8 Z" })), "today's link check"));
}

/**
 * About: fill in the snapshot details and, under "Reading By URL", when Link History and the
 * link check last ran; the rest of the page is static HTML.
 */
async function renderAbout(snap) {
  const slot = document.getElementById("snapshot-facts");
  if (slot) slot.replaceChildren(`Counts come from a snapshot of the Zotero library as of ${snap.asOf} (library version ${snap.libraryVersion}): ${snap.items.length} items in the collection.`);
  const dates = document.getElementById("by-url-dates");
  const data = dates ? await loadHistory() : null;
  if (dates && data) dates.replaceChildren(`Link History last read the Wayback Machine's captures on ${data.checked}; the link check last ran on ${snap.linksCheckedOn || "(not yet)"}.`);
}

/** Entry point: load data, draw chrome, then the page named by <body data-page>. */
async function start() {
  const main = document.querySelector("main");
  try {
    const snap = await loadSnapshot();
    const page = document.body.dataset.page;
    renderChrome(snap, page);
    await ({ home: renderHome, article: renderArticle, browse: renderBrowse, work: renderWork, citations: renderCitations, urls: renderUrls, about: renderAbout })[page](snap, main);
  } catch (err) {
    main.append(h("p", { class: "error" }, `Couldn't load the data snapshot (${err.message}).`));
  }
}

start();
