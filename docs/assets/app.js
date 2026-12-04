/**
 * Explore Elinor: shared page code for the static site in docs/.
 *
 * Every page is a thin HTML shell with <body data-page="...">. This script loads the dated
 * snapshot (data/snapshot.json, written by scripts/build_snapshot.py), draws the shared chrome
 * (menu bar, "Under development" ribbon, footer) and then the page itself:
 *   home    - the collection, its questions, and its ways in (articles, and "beyond Wikipedia"
 *             cards under Ostrom's and Westin's)
 *   article - one way in as a source-preservation check (?id=ostrom): subject card with gauge
 *             and headline, spotlight chips, one tile per reference (fill = Archive copy,
 *             border = link check, dashed = web source), open issues folded away; a selected
 *             tile's record box shows its links at a glance beside a small link-fan icon
 *   browse  - the card catalog with search and filters (?q=&way=&copy=&type=&lang=&flag=)
 *   work    - one record through the four questions, plus URL history where available: Wikipedia citations, Preservation,
 *             Convergence (link fan, then Link History: the cited address over time in the
 *             Wayback Machine, from data/linkhistory.json) and Versions (Related editions,
 *             translations) (?key=ZOTEROKEY)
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

/** A small "● Archived" badge for a state, with its meaning as a tooltip. */
function stateBadge(state) {
  const s = STATES[state];
  return h("span", { class: `state state-${state}`, title: STATE_MEANINGS[state] }, `${s.symbol} ${s.label}`);
}

/**
 * One line on the original URL's link check, for the work page and the tile detail.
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
      h("a", { class: "site-name", href: "index.html" }, "Explore Elinor"),
      h("nav", {}, search, h("a", { href: "browse.html" }, "Browse"), h("a", { href: "about.html" }, "About"))),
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

/** Count of a way's items that have an Archive copy. */
function archivedCount(snap, wayId) {
  return snap.items.filter((i) => i.ways.includes(wayId) && i.copies.length).length;
}

/**
 * Item count of a way in, as shown on the page.
 * A way with no records yet (its citations aren't tagged in Zotero yet) reads "TBD", not
 * "0 items", which would suggest the article cites nothing.
 * @param {object} w a way from the snapshot
 * @returns {string} "TBD" or e.g. "74 items"
 */
function itemCountLabel(w) {
  return w.count ? `${w.count} items` : "TBD";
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

/** Home: the collection, its ways in, and browse-by links. (Search lives in the menu bar.) */
function renderHome(snap, main) {
  // A "beyond Wikipedia" card sits in its article's column, on the row below (.col-N in
  // style.css; only where the grid has four columns).
  const column = (w) => {
    const i = articles(snap).findIndex((a) => a.id === w.parent);
    return w.kind === "beyond" && i >= 0 && i < 4 ? ` col-${i + 1}` : "";
  };
  const cards = snap.ways.map((w) => {
    const archived = archivedCount(snap, w.id);
    const pct = w.count ? Math.round((100 * archived) / w.count) : 0;
    return h("a", { class: `card way-card${w.kind === "beyond" ? " way-beyond" : ""}${column(w)}`, href: `article.html?id=${w.id}` },
      // Under its article, a beyond card needs no scholar's name in its title.
      h("h3", {}, w.kind === "beyond" ? "Beyond Wikipedia" : w.name),
      h("p", { class: "quiet" }, itemCountLabel(w)),
      w.kind === "beyond"
        // "Its" article only: the archive pass compared against that one article's references.
        ? h("p", {}, `${w.subject || "Ostrom"} works found on archive.org that the ${w.subject || "Ostrom"} article doesn't cite`)
        // No records yet: no bar or archive line, just the TBD above.
        : !w.count
          ? null
        // A way with no archive pass gets no bar: an empty bar would read as "none are safe".
        : w.archiveChecked
          ? [h("div", { class: "bar", role: "img", "aria-label": `${archived} of ${w.count} with an Archive copy` },
              barFill(pct)),
            h("p", {}, `${archived} with an Archive copy`)]
        // A pass under way: the copies found so far fill the striped (unfinished) track, and the
        // text says "so far", so the unfilled rest doesn't read as "not safe".
        : UNDER_REVIEW.has(w.id)
          ? [h("div", { class: "bar bar-unchecked", role: "img", "aria-label": `${archived} of ${w.count} with an Archive copy so far; under review` },
              barFill(pct)),
            h("p", {}, `${archived} of ${w.count} with an Archive copy so far · under review`)]
          : [h("div", { class: "bar bar-unchecked", role: "img", "aria-label": "Archive copies not checked yet" }),
            h("p", {}, "Archive copies: not checked yet")]);
  });

  const chip = (label, href) => h("a", { class: "chip", href }, label);
  main.append(
    h("section", { class: "hero" },
      h("h1", {}, "Elinor: a study in reusable citations for the knowledge commons"),
      h("p", { class: "quiet" }, "The citations behind a few Wikipedia articles, and beyond them."),
      h("p", { class: "quiet" },
        // One paragraph with a line break, so the second question sits tight under the first.
        h("em", {}, "Where are they cited, are they safe, do their links converge on one work, and what versions exist?"),
        h("br"),
        h("em", {}, "Also, what does the URL history look like if available?"))),
    h("section", {}, h("h2", {}, "Start from a Wikipedia article"), h("div", { class: "grid-4 way-grid" }, cards)),
    h("section", { class: "browse-by" }, h("span", { class: "quiet" }, "Or browse by "),
      chip("Archive copy", "browse.html?copy=copy"), chip("Type", "browse.html#filters"),
      chip("Language", "browse.html#filters"), chip("Unprocessed", "browse.html?flag=Unprocessed")),
  );
}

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
 * Wikipedia sets are archive-pass finds, so they're coloured like a processed article.
 */
function renderArticle(snap, main) {
  const way = snap.ways.find((w) => w.id === param("id")) || snap.ways[0];
  const items = byKey(snap);
  const subject = SUBJECTS[way.id];
  const beyond = way.kind === "beyond";
  const processed = beyond || way.archiveChecked;
  document.title = `${way.name} · Explore Elinor`;
  // Tiles: refs in article order when we have a ref list (data/refs/*.tsv); else the way's items, by title.
  const tiles = way.refs
    ? way.refs.map((r) => ({ label: String(r.n), ref: r, item: items.get(r.item) }))
    : snap.items.filter((i) => i.ways.includes(way.id)).map((i, n) => ({ label: String(n + 1), item: i }));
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
  const grid = h("div", { class: `v2-tiles${tiles.length > 100 ? " v2-tiles-small" : ""}${processed ? "" : " v2-unprocessed"}` });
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
    grid.append(t.button);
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
          ? `An archive pass is looking for Archive copies of the ${what}; until it's done, the squares aren't coloured. Click any square for what we know about it.`
          : `No archive pass has looked for Archive copies of the ${what} yet, so the squares aren't coloured. Click any square for what we know about it.`),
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
      "Some sites block automated link checks, so a grey border means we couldn't tell, not that the link is broken.") : null,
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
    h("p", { class: "v2-browse" }, h("a", { href: `browse.html?way=${encodeURIComponent(way.id)}` }, "Browse all items as cards →")),
  );
  spotlight();
}

/** Browse: search box, facet filters and catalog cards. State lives in the URL. */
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

  /** Redraw the facets (counts reflect the other active filters) and the cards. */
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

    const hits = snap.items.filter((i) => passes(i));
    fill(results,
      h("p", { class: "quiet" }, `Showing ${Math.min(shown, hits.length)} of ${hits.length}`),
      h("div", { class: "grid-cards" }, hits.slice(0, shown).map((i) => itemCard(snap, i))),
      hits.length > shown ? h("button", { type: "button", class: "more", onclick: () => { shown += 60; draw(); } }, "Show more") : null,
    );
  }

  input.addEventListener("input", () => { query = input.value; shown = 60; syncUrl(); draw(); });
  main.append(
    h("h1", {}, "Browse the collection"),
    h("div", { class: "search", role: "search" }, h("label", { for: "q", class: "visually-hidden" }, "Search"), input),
    h("div", { class: "browse" }, aside, results));
  draw();
}

/** One catalog card for an item. */
function itemCard(snap, item) {
  const state = stateOf(item);
  // Article names only: "beyond Wikipedia" ways (Ostrom's, Westin's) aren't citations.
  const tagged = item.ways.map((w) => snap.ways.find((x) => x.id === w)).filter(Boolean);
  const ways = tagged.filter((w) => w.kind === "article").map((w) => w.name);
  return h("article", { class: "card item-card" },
    h("p", { class: "quiet" }, [item.flags.join(" · "), TYPE_LABELS[item.type] || item.type, item.year, item.language].filter(Boolean).join(" · ")),
    h("h3", {}, h("a", { href: `work.html?key=${encodeURIComponent(item.key)}` }, item.title)),
    item.creators || item.source ? h("p", { class: "quiet" }, [item.creators, item.source].filter(Boolean).join(" · ")) : null,
    h("p", {}, tagged.length ? `Cited in: ${ways.join(", ") || "no article (beyond Wikipedia)"}` : "Not tagged to an article"),
    item.refs.length > 1 ? h("p", {}, `Cited ${item.refs.length} times: refs ${item.refs.join(", ")}`) : null,
    h("p", {}, stateBadge(state), item.related.length ? ` · ${item.related.length} related` : ""),
    h("p", { class: "card-links" },
      h("a", { href: `work.html?key=${encodeURIComponent(item.key)}` }, "Open work →"), " ",
      extLink(ZOTERO_ITEM(snap, item.key), "Zotero")),
  );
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
 * @returns {{label: string, short: string, text: string, url: string, tone: string}[]} label
 *   for the work page, short for the record box summary, text to show as the link on the work
 *   page's fan (an Archive copy's attachment title, e.g. "Wayback Machine snapshot
 *   (2018-03-04); Wikipedia accessed 2015-04-15"; otherwise the short URL); tone is a CSS
 *   suffix: "copy" for Archive copies, "gone"/"live" for the original by its link check,
 *   "other" for the rest.
 */
function recordLinks(item) {
  const out = [];
  const seen = new Set();
  const add = (label, short, url, tone, text) => {
    if (!safeHref(url) || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ label, short: short || siteName(url) || label, text: text || shortUrl(url), url, tone });
  };
  if (item.url) {
    const status = item.link ? item.link.status : null;
    const label = status === "gone" ? "Original (gone)" : "Original";
    add(label, label, item.url, status === "gone" ? "gone" : status === "live" ? "live" : "other");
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

/**
 * True when a URL is on the Internet Archive: Wayback, an archive.org item or Open Library.
 * Mirrors build_snapshot.classify_link's "copy" kinds (scholar.archive.org is a search
 * engine, not a copy), so the work page can list an original link that is itself an archive
 * link alongside the attached copies.
 * @param {string} url
 * @returns {boolean}
 */
function isArchiveUrl(url) {
  const host = siteName(url).toLowerCase();
  return host === "archive.org" || (host.endsWith(".archive.org") && host !== "scholar.archive.org")
    || host === "openlibrary.org" || host.endsWith(".openlibrary.org");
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
 * This is the work page's Convergence section (the Convergence box links to #convergence).
 * Versions (Related editions, translations) are not drawn, to keep the figure narrow; the node
 * points down to the Versions table (#versions, relatedTable).
 * The rows, the SVG and the record node are all vertically centred in one grid row, so every
 * line meets the node's middle even when the node is taller than the list.
 * @param {Object} snap - the snapshot (for the Zotero link).
 * @param {Object} item - snapshot item.
 * @returns {HTMLElement} a <section id="convergence"> with the figure, or a short note when
 *   there are no links.
 */
function linkFan(snap, item) {
  const links = recordLinks(item);
  const heading = h("h2", {}, "Convergence: one work, its links");
  const nRel = item.related.length;
  const toVersions = nRel ? h("p", {}, h("a", { href: "#versions" }, `${nRel} version${nRel > 1 ? "s" : ""} (editions, translations) ↓`)) : null;
  if (!links.length) {
    return h("section", { id: "convergence" }, heading, h("p", { class: "quiet" }, "No URLs or attachments on this record yet."), toVersions);
  }
  const n = links.length;
  return h("section", { id: "convergence" }, heading,
    h("figure", { class: "fan" },
      h("ol", { class: "fan-rows" }, links.map((l) =>
        // fan-on-archive: the grey-green background for anything on the Archive, including an
        // original link that is itself an archive link (its line keeps the original's tone).
        h("li", { class: `fan-${l.tone}${isArchiveUrl(l.url) ? " fan-on-archive" : ""}` },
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
        "Bluish-green lines are Archive copies; a blue line is an original link that works; a dashed vermillion line is an original link that's gone.")));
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
 * @returns {HTMLElement} a <div id="link-history">, empty until the data arrives.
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

/**
 * The work page's Versions table: each Related record (editions, translations), with type and
 * year, language, Archive copies and other links. This record itself isn't a row: the link fan
 * above already shows it. Related keys that aren't in this collection get a row linking to
 * Zotero, as we have no details for them.
 * @param {Object} snap - the snapshot (for Zotero links).
 * @param {Object} item - snapshot item for this page.
 * @param {Map<string, Object>} items - all snapshot items by key (byKey).
 * @returns {HTMLElement} a <section id="versions"> (the Versions box and the link fan's "↓"
 *   links jump here), with a short note instead of the table when there are no versions.
 */
function relatedTable(snap, item, items) {
  const heading = h("h2", {}, "Versions: related editions and translations");
  if (!item.related.length) {
    return h("section", { id: "versions" }, heading,
      h("p", { class: "quiet" }, "None recorded yet. Other editions and languages not yet checked."));
  }
  const name = (f) => `${f.title}${f.year ? `, ${f.year}` : ""}`;
  const row = (f) => h("tr", {},
    h("td", {}, h("a", { href: `work.html?key=${encodeURIComponent(f.key)}` }, name(f))),
    h("td", {}, [TYPE_LABELS[f.type] || f.type, f.year].filter(Boolean).join(", ")),
    h("td", {}, f.language || "Not recorded"),
    // flatMap, not map: h() flattens only one level, so nested [link, " "] pairs printed as raw text.
    h("td", {}, f.copies.length ? f.copies.flatMap((c) => [extLink(c.url, ({ wayback: "Wayback", openlibrary: "Open Library" })[c.kind] || "archive.org"), " "]) : "None yet"),
    h("td", {}, f.links.length ? f.links.flatMap((l) => [extLink(l.url, l.title || l.kind), " "]) : "None"));
  const outsideRow = (key) => h("tr", {},
    h("td", {}, extLink(ZOTERO_ITEM(snap, key), `Zotero record ${key}`)),
    h("td", { colspan: "4", class: "quiet" }, "Outside this collection: details on Zotero"));
  return h("section", { id: "versions" }, heading,
    h("table", {},
      h("thead", {}, h("tr", {}, ["Edition", "Type, year", "Language", "Archive copy", "Other links"].map((t) => h("th", {}, t)))),
      h("tbody", {}, item.related.map((k) => (items.has(k) ? row(items.get(k)) : outsideRow(k))))),
    h("p", { class: "quiet" }, "Other editions and languages not yet checked."));
}

/**
 * Work: one record, through the project's four questions: Wikipedia citations, Preservation,
 * Convergence (the link fan) and Versions (the Related table); plus, where available, the URL
 * history (Link History, below the link fan, for native web sources).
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
  // Versions: the Related records (editions, translations); this record itself isn't counted.
  const versions = item.related.map((k) => items.get(k)).filter(Boolean);
  const nVersions = item.related.length;
  const vOutside = nVersions - versions.length;
  const languages = [...new Set(versions.map((f) => f.language).filter(Boolean))];
  const unrecorded = versions.filter((f) => !f.language).length;
  const langText = [languages.join(", "), unrecorded ? `${unrecorded} with no language recorded` : "",
    vOutside ? `${vOutside} outside this collection` : ""].filter(Boolean).join("; ");
  // Convergence: the links that all stand for this one record (the link fan's left column).
  const links = recordLinks(item);
  // Archive copies section: the original link first when it's an archive link, then the copies.
  // Newer snapshots already list such an original among the copies (marked original: true by
  // build_snapshot.py); the first line covers snapshots built before that rule.
  const archived = [
    ...(item.url && isArchiveUrl(item.url) && !item.copies.some((c) => c.url === item.url) ? [{ url: item.url, original: true }] : []),
    ...item.copies.map((c) => ({ url: c.url, original: Boolean(c.original) || c.url === item.url })),
  ];

  // Ref numbers per article, from the same ref-list matches the article page's map uses
  // (way.refs), so the two pages agree. Articles without a ref list have no numbers yet.
  const citations = citedIn.map((w) => ({ way: w, refs: w.refs ? w.refs.filter((r) => r.item === item.key).map((r) => r.n) : null }));
  const refTotal = citations.reduce((n, c) => n + (c.refs ? c.refs.length : 0), 0);

  // body.flat(): h() flattens only one level, and a tile part may itself be a list (one line per article).
  const tile = (name, ...body) => h("div", { class: "card measure" }, h("h3", {}, name), body.flat());
  // fill, not main.append: append would print the null parts (no flags, no issue) as "null".
  fill(main,
    h("p", { class: "crumbs" }, h("a", { href: "index.html" }, "Collection"),
      firstWay ? [" › ", h("a", { href: `article.html?id=${firstWay.id}` }, firstWay.name)] : null, " › ", item.title),
    item.flags.length ? h("p", {}, item.flags.map((f) => h("span", { class: "flag" }, f))) : null,
    h("h1", {}, item.title),
    h("p", { class: "quiet" }, [TYPE_LABELS[item.type] || item.type, item.year, item.creators, item.source].filter(Boolean).join(" · "),
      " · ", extLink(ZOTERO_ITEM(snap, item.key), "Zotero record")),
    // The four questions, in order: where it's cited (the starting point), whether it's safe,
    // how many paths converge on it, and what versions of it exist. URL history, where
    // available, sits under Convergence (linkHistory). See the README.
    h("div", { class: "grid-3" },
      tile("Wikipedia citations",
        citations.length
          // The article name links to the exact revision the refs were collected from, since
          // ref numbers shift as the live article is edited.
          ? citations.map(({ way, refs }) => h("p", {}, "Cited in ",
            revisionUrl(way) ? extLink(revisionUrl(way), `${way.name} (revision ${way.revision})`) : way.name,
            refs && refs.length ? `: ref ${refs.join(", ")}` : h("span", { class: "quiet" }, refs ? " (no ref matched yet)" : " (ref numbers not listed yet)")))
          : h("p", {}, "Not cited by an article in this collection"),
        refTotal > 1 ? h("p", { class: "quiet" }, `${refTotal} citations resolve to this one record.`) : null),
      tile("Preservation", stateBadge(stateOf(item)),
        h("p", { class: "quiet" }, STATE_MEANINGS[stateOf(item)]),
        linkLine(item, snap.linksCheckedOn) ? h("p", {}, linkLine(item, snap.linksCheckedOn)) : null,
        WEB_TYPES.has(item.type) ? h("p", { class: "quiet" }, "A web source: the original can vanish.") : null),
      tile("Convergence",
        links.length
          ? [h("p", {}, `${links.length} link${links.length > 1 ? "s" : ""} stand${links.length > 1 ? "" : "s"} for this one work`),
            h("p", { class: "quiet" }, links.map((l) => l.short).join(" · ")),
            h("p", {}, h("a", { href: "#convergence" }, "See them converge ↓"))]
          : h("p", { class: "quiet" }, "No URLs or attachments on this record yet.")),
      tile("Versions",
        nVersions
          ? [h("p", {}, `${nVersions} related edition${nVersions > 1 ? "s" : ""} or translation${nVersions > 1 ? "s" : ""}`),
            langText ? h("p", { class: "quiet" }, langText) : null,
            h("p", {}, h("a", { href: "#versions" }, "See the versions ↓"))]
          : h("p", { class: "quiet" }, "None recorded yet. Other editions and languages not yet checked."))),
    // Link History sits inside the Convergence section, below the link fan.
    (() => { const conv = linkFan(snap, item); conv.append(linkHistory(snap, item)); return conv; })(),
    hasIssue(item)
      ? h("section", { class: "issues" }, h("h2", {}, "Open issue: working notes"),
        item.notes && item.notes.length ? item.notes.map(noteBlock) : h("p", { class: "quiet" }, "No note yet; see the Zotero record."))
      : null,
    h("h2", {}, "Archive copies"),
    // Plain full URLs here (the Convergence diagram shows each copy's descriptive title), and
    // the original link too when it's itself on the Archive.
    archived.length
      ? h("ul", { class: "archive-urls" }, archived.map((a) => h("li", {}, extLink(a.url, a.url),
        a.original ? h("span", { class: "quiet" }, " (original link)") : null)))
      : h("p", { class: "quiet" }, item.archiveChecked ? "No Archive copy found." : "Not checked yet: no archive pass has looked for a copy of this record."),
    relatedTable(snap, item, items),
    item.url ? h("p", {}, "Original: ", extLink(item.url, item.url)) : null,
  );
}

// ---------------------------------------------------------------------------------------------
// Trial home and work pages (index-v2.html, work-v2.html; 2026-12-03): the article page's
// style and concision carried over. Same data as the live pages; not linked from the menu.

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

/** Trial home page: kicker, serif title, the questions, then one card per article in the article page's style. */
function renderHome2(snap, main) {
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
 * Trial work page: the record as one card (title, pills, the four answers in one strip),
 * open issue folded, then Convergence (with Link History) and Versions as cards. Drops the
 * Archive copies list and the closing "Original:" line: the Convergence diagram shows both.
 */
function renderWork2(snap, main) {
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
      : "Not cited by an article here"),
    cell("Is it safe?", item.copies.length ? `Yes: ${item.copies.length} Archive cop${item.copies.length === 1 ? "y" : "ies"}`
      : state === "unchecked" ? "Not checked yet" : "No Archive copy yet",
    h("p", { class: "quiet" }, link === "live" ? "Original link works" : link === "gone" ? "Original link gone" : item.url ? "Original link: couldn't tell" : "No original link")),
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

/** About: fill in the snapshot details; the rest of the page is static HTML. */
function renderAbout(snap) {
  const slot = document.getElementById("snapshot-facts");
  if (slot) slot.replaceChildren(`Counts come from a snapshot of the Zotero library as of ${snap.asOf} (library version ${snap.libraryVersion}): ${snap.items.length} items in the collection.`);
}

/** Entry point: load data, draw chrome, then the page named by <body data-page>. */
async function start() {
  const main = document.querySelector("main");
  try {
    const snap = await loadSnapshot();
    const page = document.body.dataset.page;
    renderChrome(snap, page);
    ({ home: renderHome, article: renderArticle, home2: renderHome2, work2: renderWork2, browse: renderBrowse, work: renderWork, about: renderAbout })[page](snap, main);
  } catch (err) {
    main.append(h("p", { class: "error" }, `Couldn't load the data snapshot (${err.message}).`));
  }
}

start();
