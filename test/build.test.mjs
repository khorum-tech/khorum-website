import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { escapeHtml, renderPage, renderTheatre, validateApps } from "../scripts/build.mjs";

const live = (extra = {}) => ({
  id: "demo",
  name: "Demo",
  kind: "app",
  status: "live",
  blurb: "A demo app.",
  url: "https://demo.khorum.org",
  ...extra,
});

describe("apps.yaml", () => {
  it("is valid as committed", async () => {
    const apps = validateApps(parse(await readFile(new URL("../apps.yaml", import.meta.url), "utf8")));
    assert.ok(apps.length > 0);
  });
});

describe("validateApps", () => {
  it("accepts a live app and a coming-soon one", () => {
    const apps = validateApps({ apps: [live(), { id: "next", name: "Next", kind: "library", status: "coming-soon", blurb: "Soon." }] });
    assert.equal(apps.length, 2);
  });

  const rejects = (apps, pattern) => assert.throws(() => validateApps({ apps }), pattern);

  it("needs a list", () => assert.throws(() => validateApps({}), /non-empty list/));
  it("needs the required fields", () => rejects([{ id: "x" }], /`name` is required/));
  it("rejects an unknown field", () => rejects([live({ homepage: "https://x.org" })], /unknown field `homepage`/));
  it("rejects a duplicate id", () => rejects([live(), live()], /used twice/));
  it("rejects an id the page uses for its own anchors", () => rejects([live({ id: "apps" })], /taken by the page/));
  it("rejects a bad id", () => rejects([live({ id: "Bad Id" })], /lowercase/));
  it("rejects an unknown kind", () => rejects([live({ kind: "tool" })], /`kind` must be one of/));
  it("rejects an unknown status", () => rejects([live({ status: "beta" })], /`status` must be one of/));
  it("needs a url when live", () => rejects([live({ url: undefined })], /needs a `url`/));
  it("has no url when coming soon", () => rejects([live({ status: "coming-soon" })], /has no `url` yet/));
  it("needs https", () => rejects([live({ url: "http://demo.khorum.org" })], /https/));
  it("rejects a non-URL", () => rejects([live({ repo: "khorum-tech/demo" })], /not a URL/));
  it("rejects javascript: links", () => rejects([live({ url: "javascript:alert(1)" })], /https/));
  it("rejects stage hostnames", () => {
    rejects([live({ url: "https://demo-stage.khorum.org" })], /stage hostname/);
    rejects([live({ url: "https://stage.khorum.org" })], /stage hostname/);
  });
  it("names every problem at once", () => {
    assert.throws(() => validateApps({ apps: [live({ kind: "x", status: "y" })] }), /2 problem\(s\)/);
  });
});

describe("renderPage", () => {
  const apps = validateApps({
    apps: [
      live({ repo: "https://github.com/khorum-tech/demo", license: "MIT", note: "Invite-only" }),
      { id: "lib", name: "Lib", kind: "library", status: "live", blurb: "A lib.", url: "https://github.com/khorum-tech/lib", repo: "https://github.com/khorum-tech/lib" },
      { id: "soon", name: "Soon", kind: "app", status: "coming-soon", blurb: "Later." },
    ],
  });
  const html = renderPage(apps, { year: 2026 });

  it("lists every entry under its section", () => {
    const appsAt = html.indexOf('id="apps-title"');
    const libsAt = html.indexOf('id="libraries-title"');
    assert.ok(appsAt > 0 && libsAt > appsAt);
    assert.ok(html.indexOf('id="demo"') > appsAt && html.indexOf('id="demo"') < libsAt);
    assert.ok(html.indexOf('id="lib"') > libsAt);
  });

  it("links live apps and their source", () => {
    assert.match(html, /<a class="primary" href="https:\/\/demo\.khorum\.org">Open demo\.khorum\.org<\/a>/);
    assert.match(html, /<a href="https:\/\/github\.com\/khorum-tech\/demo">Source<\/a>/);
    assert.match(html, /spdx\.org\/licenses\/MIT\.html/);
    assert.match(html, /Invite-only/);
  });

  it("shows one GitHub link when a library's url is its repo", () => {
    const card = html.slice(html.indexOf('id="lib"'), html.indexOf("</li>", html.indexOf('id="lib"')));
    assert.match(card, /View on GitHub/);
    assert.doesNotMatch(card, />Source</);
  });

  it("marks coming-soon entries and gives them no link", () => {
    const card = html.slice(html.indexOf('id="soon"'), html.indexOf("</li>", html.indexOf('id="soon"')));
    assert.match(card, /Coming soon/);
    assert.doesNotMatch(card, /<a /);
    assert.ok(html.indexOf('id="soon"') > html.indexOf('id="demo"'), "live entries come first");
  });

  it("escapes text from apps.yaml", () => {
    const page = renderPage(validateApps({ apps: [live({ name: "<script>x</script>", blurb: 'say "hi" & go' })] }), { year: 2026 });
    assert.doesNotMatch(page, /<script>/);
    assert.match(page, /&lt;script&gt;/);
    assert.match(page, /say &quot;hi&quot; &amp; go/);
    assert.equal(escapeHtml("'"), "&#39;");
  });

  it("leaves out an empty section", () => {
    const page = renderPage(validateApps({ apps: [live()] }), { year: 2026 });
    assert.doesNotMatch(page, /libraries-title/);
  });

  it("keeps prod indexable and stage out of search", () => {
    assert.doesNotMatch(html, /noindex/);
    const stage = renderPage(apps, { channel: "stage", year: 2026 });
    assert.match(stage, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(stage, /stage-banner/);
  });

  it("draws apps as panels and libraries as rows", () => {
    assert.match(html, /<li class="panel" id="demo">/);
    assert.match(html, /<li class="row" id="lib">/);
    assert.match(html, /<li class="panel is-soon" id="soon">/);
  });

  it("links the header to each section that exists", () => {
    assert.match(html, /<a href="#apps">Apps<\/a><a href="#libraries">Libraries<\/a>/);
    assert.match(html, /<section id="apps"/);
    const page = renderPage(validateApps({ apps: [live()] }), { year: 2026 });
    assert.doesNotMatch(page, /href="#libraries"/);
  });

  it("counts the entries in the legend", () => {
    assert.match(html, /2 apps<\/li>/);
    assert.match(html, /1 library<\/li>/);
  });

  it("gives prod a canonical link and stage none", () => {
    assert.match(html, /<link rel="canonical" href="https:\/\/khorum\.org\/">/);
    assert.doesNotMatch(renderPage(apps, { channel: "stage", year: 2026 }), /rel="canonical"/);
  });

  it("uses no inline styles or scripts, which the CSP would block", () => {
    assert.doesNotMatch(html, / style=|<style|<script/);
  });
});

describe("renderTheatre", () => {
  const entry = (i, extra = {}) => live({ id: `e${i}`, name: `Entry <${i}>`, ...extra });

  it("marks one seat per entry, named and escaped", () => {
    const svg = renderTheatre([entry(1), entry(2, { kind: "library" }), entry(3, { status: "coming-soon" })]);
    assert.equal(svg.match(/<circle class="seat /g).length, 3);
    assert.match(svg, /class="seat app"/);
    assert.match(svg, /class="seat library"/);
    assert.match(svg, /class="seat app soon"/);
    assert.match(svg, /Entry &lt;1&gt;/);
    assert.match(svg, /aria-hidden="true"/);
  });

  it("drops the names once they would collide", () => {
    const svg = renderTheatre(Array.from({ length: 9 }, (_, i) => entry(i)));
    assert.equal(svg.match(/<circle class="seat /g).length, 9);
    assert.doesNotMatch(svg, /<text/);
  });

  it("draws a single entry without dividing by zero", () => {
    assert.doesNotMatch(renderTheatre([entry(1)]), /NaN/);
  });
});
