import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { LANGUAGES, REGISTRIES, escapeHtml, renderPage, renderTheatre, validateApps } from "../scripts/build.mjs";

const published = [{ registry: "maven-central", name: "org.khorum.oss.demo:demo-core" }];
const library = (extra = {}) => live({ id: "lib", name: "Lib", kind: "library", url: "https://github.com/khorum-tech/lib", packages: published, ...extra });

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
    const apps = validateApps({ apps: [live(), { id: "next", name: "Next", kind: "library", status: "coming-soon", blurb: "Soon." }, library()] });
    assert.equal(apps.length, 3);
  });

  const rejects = (apps, pattern) => assert.throws(() => validateApps({ apps }), pattern);

  it("needs a list", () => assert.throws(() => validateApps({}), /non-empty list/));
  it("needs the required fields", () => rejects([{ id: "x" }], /`name` is required/));
  it("rejects a hidden flag that is not true or false", () => rejects([live({ hidden: "yes" })], /`hidden` must be true or false/));
  it("needs at least one entry shown", () => rejects([live({ hidden: true })], /every entry is hidden/));
  it("rejects an unknown field", () => rejects([live({ homepage: "https://x.org" })], /unknown field `homepage`/));
  it("rejects a duplicate id", () => rejects([live(), live()], /used twice/));
  it("rejects an id the page uses for its own anchors", () => rejects([live({ id: "apps" })], /taken by the page/));
  it("rejects a bad id", () => rejects([live({ id: "Bad Id" })], /lowercase/));
  it("rejects an unknown kind", () => rejects([live({ kind: "tool" })], /`kind` must be one of/));
  it("rejects an unknown status", () => rejects([live({ status: "beta" })], /`status` must be one of/));
  it("needs a url or a repo when live", () => rejects([live({ url: undefined })], /needs a `url` or a `repo`/));
  it("accepts a live app with only a repo", () => {
    validateApps({ apps: [live({ url: undefined, repo: "https://github.com/khorum-tech/demo" })] });
  });
  it("rejects a Docker image name that doesn't fit", () => {
    rejects([library({ packages: [{ registry: "docker-hub", name: "Spektr" }] })], /namespace\/image/);
    rejects([library({ packages: [{ registry: "ghcr", name: "ghcr.io/khorum-tech/spektr" }] })], /owner\/image/);
  });
  describe("parts", () => {
    const part = (extra = {}) => ({ name: "Demo DSL", packages: published, ...extra });
    it("accepts a family whose packages are all on its parts", () => {
      validateApps({ apps: [library({ packages: undefined, parts: [part(), { name: "Demo server" }] })] });
    });
    it("still needs a package somewhere for a live library", () => {
      rejects([library({ packages: undefined, parts: [{ name: "Demo server" }] })], /needs a `packages` entry/);
    });
    it("rejects an empty parts list", () => rejects([library({ parts: [] })], /`parts` must be a non-empty list/));
    it("needs a name on each part", () => rejects([library({ parts: [part({ name: undefined })] })], /parts\[0\]: `name` is required/));
    it("rejects an unknown field on a part", () => rejects([library({ parts: [part({ url: "https://x.org" })] })], /unknown field `url`/));
    it("checks a part's repo and packages", () => {
      rejects([library({ parts: [part({ repo: "http://github.com/x/y" })] })], /`repo` must start with https/);
      rejects([library({ parts: [part({ packages: [{ registry: "npm", name: "Bad Name" }] })] })], /\(Demo DSL\): packages\[0\]/);
    });
  });
  it("has no url when coming soon", () => rejects([live({ status: "coming-soon" })], /has no `url` yet/));
  it("needs https", () => rejects([live({ url: "http://demo.khorum.org" })], /https/));
  it("rejects a non-URL", () => rejects([live({ repo: "khorum-tech/demo" })], /not a URL/));
  it("rejects javascript: links", () => rejects([live({ url: "javascript:alert(1)" })], /https/));
  it("rejects stage hostnames", () => {
    rejects([live({ url: "https://demo-stage.khorum.org" })], /stage hostname/);
    rejects([live({ url: "https://stage.khorum.org" })], /stage hostname/);
  });
  it("keeps an unpublished library off the list", () => rejects([library({ packages: undefined })], /needs a `packages` entry/));
  it("rejects an unknown language", () => rejects([live({ languages: ["cobol"] })], /unknown language `cobol`/));
  it("rejects languages that aren't a list", () => rejects([live({ languages: "kotlin" })], /must be a list/));
  it("rejects an unknown registry", () => rejects([library({ packages: [{ registry: "cpan", name: "x" }] })], /needs a `registry`/));
  it("rejects a package name that doesn't fit its registry", () => {
    rejects([library({ packages: [{ registry: "maven-central", name: "spektr-dsl" }] })], /group:artifact/);
    rejects([library({ packages: [{ registry: "npm", name: "Not A Package" }] })], /a package name/);
    rejects([library({ packages: [{ registry: "github", name: "khorum-tech" }] })], /owner\/repo/);
  });
  it("accepts a name on every registry", () => {
    const names = {
      "maven-central": "org.khorum:x",
      npm: "@khorum/x",
      "gradle-plugin-portal": "org.khorum.x",
      github: "khorum-tech/x",
      "docker-hub": "khorumtech/spektr",
      ghcr: "khorum-tech/spektr",
    };
    assert.deepEqual(Object.keys(names).sort(), Object.keys(REGISTRIES).sort());
    for (const [registry, name] of Object.entries(names)) validateApps({ apps: [library({ packages: [{ registry, name }] })] });
  });
  it("accepts a released version on a package", () => {
    for (const version of ["1.4.0", "2.0.0-rc.1", "0.1.0+build.5"]) {
      validateApps({ apps: [library({ packages: [{ ...published[0], version }] })] });
    }
  });
  it("rejects a version that isn't a release", () => {
    for (const version of ["1.4", "latest", "1.4.0-SNAPSHOT x", 1.4]) {
      rejects([library({ packages: [{ ...published[0], version }] })], /released version/);
    }
  });
  it("names every problem at once", () => {
    assert.throws(() => validateApps({ apps: [live({ kind: "x", status: "y" })] }), /2 problem\(s\)/);
  });
});

describe("renderPage", () => {
  it("links a repo-only app to its source, with no hosted link", () => {
    const html = renderPage([live({ url: undefined, repo: "https://github.com/khorum-tech/demo" }), library()], { year: 2026 });
    assert.match(html, /<a class="primary" href="https:\/\/github.com\/khorum-tech\/demo">View on GitHub<\/a>/);
    assert.doesNotMatch(html, /demo\.khorum\.org/);
    assert.match(html, /Whole applications to run yourself, from their source\./);
    assert.match(html, /Apps to run yourself, and published libraries/);
  });
  it("lists a family's parts with their packages and versions", () => {
    const parts = [
      { name: "Demo server", blurb: "Runs the mocks." },
      { name: "Demo DSL", repo: "https://github.com/khorum-tech/demo-dsl", packages: [{ ...published[0], version: "1.1.0" }] },
      { name: "Demo image", packages: [{ registry: "docker-hub", name: "khorumtech/demo" }] },
    ];
    const html = renderPage([live(), library({ packages: undefined, parts })], { year: 2026 });
    assert.match(html, /<ul class="parts" aria-label="Lib is made of">/);
    assert.equal(html.match(/<li class="part">/g).length, 3);
    assert.match(html, /<h4>Demo server<\/h4><\/div><p class="part-blurb">Runs the mocks\.<\/p><\/li>/);
    assert.match(html, /<a class="part-source" href="https:\/\/github.com\/khorum-tech\/demo-dsl">Source<\/a>/);
    assert.match(html, /demo-core<\/code><span class="version">1\.1\.0<\/span>/);
    assert.match(html, /href="https:\/\/hub.docker.com\/r\/khorumtech\/demo"><span class="registry">Docker Hub<\/span>/);
  });
  it("leaves a hidden entry off the page entirely", () => {
    const html = renderPage([live({ hidden: true, license: "FSL-1.1-ALv2" }), library({ license: "MIT" })], { year: 2026 });
    assert.ok(!html.includes("Demo"));
    assert.ok(!html.includes("demo.khorum.org"));
    assert.ok(!html.includes('href="#apps"'));
    assert.ok(!html.includes('id="apps"'));
    assert.match(html, /<h1>Libraries for people who build software\.<\/h1>/);
    assert.ok(!html.includes("source-available"));
  });
  it("says source-available only when a shown entry is", () => {
    const html = renderPage([live({ license: "FSL-1.1-ALv2" }), library({ license: "MIT" })], { year: 2026 });
    assert.match(html, /open source and source-available/);
    assert.match(html, /<h1>Apps and libraries for people who build software\.<\/h1>/);
  });

  const apps = validateApps({
    apps: [
      live({ repo: "https://github.com/khorum-tech/demo", license: "MIT", note: "Invite-only" }),
      library({ blurb: "A lib.", repo: "https://github.com/khorum-tech/lib", languages: ["kotlin", "java"] }),
      library({ id: "ts", name: "Ts", languages: ["typescript"], packages: [{ registry: "npm", name: "@khorum/ts" }] }),
      { id: "soon", name: "Soon", kind: "app", status: "coming-soon", blurb: "Later." },
    ],
  });
  const html = renderPage(apps, { year: 2026 });

  it("lists every entry under its section", () => {
    const appsAt = html.indexOf('id="apps-title"');
    const libsAt = html.indexOf('id="libraries-title"');
    assert.ok(appsAt > 0 && libsAt > appsAt);
    assert.ok(html.indexOf('" id="demo"') > appsAt && html.indexOf('" id="demo"') < libsAt);
    assert.ok(html.indexOf('" id="lib"') > libsAt);
  });

  it("links live apps and their source", () => {
    assert.match(html, /<a class="primary" href="https:\/\/demo\.khorum\.org">Open demo\.khorum\.org<\/a>/);
    assert.match(html, /<a href="https:\/\/github\.com\/khorum-tech\/demo">Source<\/a>/);
    assert.match(html, /spdx\.org\/licenses\/MIT\.html/);
    assert.match(html, /Invite-only/);
  });

  it("shows one GitHub link when a library's url is its repo", () => {
    const card = html.slice(html.indexOf('" id="lib"'), html.indexOf("\n        </li>", html.indexOf('" id="lib"')));
    assert.match(card, /View on GitHub/);
    assert.doesNotMatch(card, />Source</);
  });

  it("marks coming-soon entries and gives them no link", () => {
    const card = html.slice(html.indexOf('" id="soon"'), html.indexOf("\n        </li>", html.indexOf('" id="soon"')));
    assert.match(card, /Coming soon/);
    assert.doesNotMatch(card, /<a /);
    assert.ok(html.indexOf('" id="soon"') > html.indexOf('" id="demo"'), "live entries come first");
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
    assert.match(html, /<li class="panel" id="demo" data-languages="">/);
    assert.match(html, /<li class="row" id="lib" data-languages="kotlin java">/);
    assert.match(html, /<li class="panel is-soon" id="soon" data-languages="">/);
  });

  it("links the header to each section that exists", () => {
    assert.match(html, /<a href="#apps">Apps<\/a><a href="#libraries">Libraries<\/a>/);
    assert.match(html, /<section id="apps"/);
    const page = renderPage(validateApps({ apps: [live()] }), { year: 2026 });
    assert.doesNotMatch(page, /href="#libraries"/);
  });

  it("counts the entries in the legend", () => {
    assert.match(html, /2 apps<\/li>/);
    assert.match(html, /2 libraries<\/li>/);
  });

  it("gives prod a canonical link and stage none", () => {
    assert.match(html, /<link rel="canonical" href="https:\/\/khorum\.org\/">/);
    assert.doesNotMatch(renderPage(apps, { channel: "stage", year: 2026 }), /rel="canonical"/);
  });

  it("uses no inline styles or scripts, which the CSP would block", () => {
    assert.doesNotMatch(html, / style=|<style|<script(?! src="\/theatre\.js" defer><\/script>)| on[a-z]+="/);
  });

  it("shows several apps one at a time, with a button each, and leaves a single app alone", () => {
    assert.match(html, /<ul class="panels is-carousel">/);
    assert.match(html, /<div class="pager" role="group" aria-label="Show app" hidden>/);
    assert.match(html, /data-show="demo" aria-pressed="true">Demo</);
    assert.match(html, /data-show="soon" aria-pressed="false">Soon</);
    const one = renderPage(validateApps({ apps: [live()] }), { year: 2026 });
    assert.match(one, /<ul class="panels">/);
    assert.doesNotMatch(one, /class="pager"/);
  });

  it("names each entry's languages", () => {
    const card = html.slice(html.indexOf('" id="lib"'), html.indexOf("\n        </li>", html.indexOf('" id="lib"')));
    assert.match(html, /<li class="row" id="lib" data-languages="kotlin java">/);
    assert.match(card, /<li class="lang lang-kotlin">Kotlin/);
    assert.equal(LANGUAGES.typescript, "TypeScript");
  });

  it("shows a package's version when it has one", () => {
    const page = renderPage(validateApps({ apps: [library({ packages: [{ ...published[0], version: "1.4.0" }] })] }), { year: 2026 });
    assert.match(page, /<code>org\.khorum\.oss\.demo:demo-core<\/code><span class="version">1\.4\.0<\/span><\/a>/);
    assert.doesNotMatch(html, /class="version"/);
  });

  it("links each package to its registry", () => {
    assert.match(html, /href="https:\/\/central\.sonatype\.com\/artifact\/org\.khorum\.oss\.demo\/demo-core"/);
    assert.match(html, /href="https:\/\/www\.npmjs\.com\/package\/@khorum\/ts"/);
  });

  it("offers a language filter when the libraries span languages, hidden until the script runs", () => {
    assert.match(html, /<div class="filter" role="group" aria-label="Show libraries for" hidden>/);
    assert.match(html, /data-language="" aria-pressed="true">All</);
    assert.match(html, /data-language="typescript" aria-pressed="false">TypeScript</);
    const one = renderPage(validateApps({ apps: [library({ languages: ["kotlin"] })] }), { year: 2026 });
    assert.doesNotMatch(one, /class="filter"/);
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
    assert.match(svg, /<g class="seat-at" data-id="e1" data-deg="150" data-tier="0" data-languages="">/);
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
