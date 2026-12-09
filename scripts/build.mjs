/**
 * Build khorum.org into dist/: index.html from apps.yaml, plus the static files in site/.
 *
 *   node scripts/build.mjs              # prod
 *   SITE_CHANNEL=stage node scripts/build.mjs   # stage: a banner, and no search indexing
 *
 * The pure parts (checking the apps, drawing the page) are exported for the tests; only main() touches files.
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const KINDS = ["app", "library"];
export const STATUSES = ["live", "coming-soon"];
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Ids the page uses for its own anchors; an entry with one would break the in-page links. */
const RESERVED_IDS = ["main", "apps", "libraries", "apps-title", "libraries-title"];
const SPDX = /^[A-Za-z0-9.+-]+$/;
const FIELDS = ["id", "name", "kind", "status", "blurb", "url", "repo", "license", "note"];

/** An https URL whose host isn't a stage twin (the site lists prod only). Returns a reason, or "" when fine. */
function checkUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return "is not a URL";
  }
  if (url.protocol !== "https:") return "must start with https://";
  if (url.username || url.password) return "must not carry a user name or password";
  if (url.hostname.split(".").some((label) => label === "stage" || label.endsWith("-stage"))) {
    return "points at a stage hostname; list prod only";
  }
  return "";
}

/**
 * Check apps.yaml's parsed contents. Returns the apps list, or throws one error naming every problem, so a
 * broken entry fails the build and the tests instead of reaching the site.
 */
export function validateApps(data) {
  const problems = [];
  const apps = data?.apps;
  if (!Array.isArray(apps) || apps.length === 0) throw new Error("apps.yaml: `apps` must be a non-empty list");
  const seen = new Set();
  apps.forEach((app, i) => {
    const at = `apps[${i}]${app?.id ? ` (${app.id})` : ""}`;
    if (!app || typeof app !== "object") {
      problems.push(`${at}: must be a mapping`);
      return;
    }
    for (const key of Object.keys(app)) {
      if (!FIELDS.includes(key)) problems.push(`${at}: unknown field \`${key}\``);
    }
    for (const key of FIELDS) {
      if (app[key] !== undefined && typeof app[key] !== "string") problems.push(`${at}: \`${key}\` must be text`);
    }
    for (const key of ["id", "name", "kind", "status", "blurb"]) {
      if (!app[key]) problems.push(`${at}: \`${key}\` is required`);
    }
    if (app.id && !ID.test(app.id)) problems.push(`${at}: \`id\` must be lowercase letters, digits and dashes`);
    if (RESERVED_IDS.includes(app.id)) problems.push(`${at}: \`id\` ${app.id} is taken by the page itself`);
    if (app.id && seen.has(app.id)) problems.push(`${at}: \`id\` is used twice`);
    seen.add(app.id);
    if (app.kind && !KINDS.includes(app.kind)) problems.push(`${at}: \`kind\` must be one of ${KINDS.join(", ")}`);
    if (app.status && !STATUSES.includes(app.status)) {
      problems.push(`${at}: \`status\` must be one of ${STATUSES.join(", ")}`);
    }
    if (app.status === "live" && !app.url) problems.push(`${at}: a live entry needs a \`url\``);
    if (app.status === "coming-soon" && app.url) problems.push(`${at}: a coming-soon entry has no \`url\` yet`);
    for (const key of ["url", "repo"]) {
      if (typeof app[key] === "string") {
        const reason = checkUrl(app[key]);
        if (reason) problems.push(`${at}: \`${key}\` ${reason}`);
      }
    }
    if (typeof app.license === "string" && !SPDX.test(app.license)) {
      problems.push(`${at}: \`license\` should be an SPDX id such as MIT or Apache-2.0`);
    }
  });
  if (problems.length) throw new Error(`apps.yaml has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  return apps;
}

/** Escape text for HTML element content and double-quoted attributes. */
export function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const SITE_URL = "https://khorum.org";
const ORG_URL = "https://github.com/khorum-tech";
const LICENSE_URL = (id) => `https://spdx.org/licenses/${encodeURIComponent(id)}.html`;

/** The K mark, shared by the header and the 404 page. Colours come from styles.css. */
export const MARK = `<svg class="mark" viewBox="0 0 64 64" width="32" height="32" aria-hidden="true"><rect class="mark-bg" width="64" height="64" rx="14"/><path class="mark-k" d="M20 14h8v15l13-15h10L37 30l15 20H42L31 35l-3 3v12h-8z"/></svg>`;

const mainLabel = (app) => {
  const isRepoLink = app.repo && app.url === app.repo;
  return isRepoLink ? "View on GitHub" : `Open ${new URL(app.url).host}`;
};

/** The links and license of one entry: the same pieces whether it is drawn as a panel or a row. */
function parts(app) {
  const live = app.status === "live";
  const isRepoLink = app.url && app.repo && app.url === app.repo;
  const links = [];
  if (live) links.push(`<a class="primary" href="${escapeHtml(app.url)}">${escapeHtml(mainLabel(app))}</a>`);
  if (app.repo && !isRepoLink) links.push(`<a href="${escapeHtml(app.repo)}">Source</a>`);
  const badges = [
    live ? "" : `<span class="badge soon">Coming soon</span>`,
    app.license ? `<a class="badge" href="${LICENSE_URL(app.license)}">${escapeHtml(app.license)}</a>` : "",
  ].join("");
  return { live, links, badges };
}

/** A hosted app: a full panel, the loudest thing on the page. */
function panel(app) {
  const { live, links, badges } = parts(app);
  return `        <li class="panel${live ? "" : " is-soon"}" id="${escapeHtml(app.id)}">
          <div class="panel-head">
            <h3>${escapeHtml(app.name)}</h3>
            <div class="badges">${badges}</div>
          </div>
          <p class="blurb">${escapeHtml(app.blurb)}</p>
${app.note ? `          <p class="note">${escapeHtml(app.note)}</p>\n` : ""}${links.length ? `          <p class="links">${links.join("")}</p>\n` : ""}        </li>`;
}

/** A library: one row of the index (name and license, what it does, where to get it). */
function row(app) {
  const { live, links, badges } = parts(app);
  return `        <li class="row${live ? "" : " is-soon"}" id="${escapeHtml(app.id)}">
          <div class="row-name">
            <h3>${escapeHtml(app.name)}</h3>
            <div class="badges">${badges}</div>
          </div>
          <div class="row-body">
            <p class="blurb">${escapeHtml(app.blurb)}</p>
${app.note ? `            <p class="note">${escapeHtml(app.note)}</p>\n` : ""}          </div>
${links.length ? `          <p class="links">${links.join("")}</p>\n` : ""}        </li>`;
}

function section(id, title, intro, apps, listClass, draw) {
  if (!apps.length) return "";
  return `    <section id="${id}" aria-labelledby="${id}-title">
      <div class="section-head">
        <h2 id="${id}-title">${title}</h2>
        <p class="intro">${intro}</p>
      </div>
      <ul class="${listClass}">
${apps.map(draw).join("\n")}
      </ul>
    </section>`;
}

/** Live entries first, then coming soon; within each, the order apps.yaml gives. */
const ordered = (apps) => [...apps.filter((a) => a.status === "live"), ...apps.filter((a) => a.status !== "live")];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const round = (n) => Math.round(n * 10) / 10;

/**
 * The hero drawing: the plan of a theatre, with one seat marked per entry (apps in the front tier, libraries
 * further back). Decorative, since the lists below say the same thing, so it is hidden from screen readers. It uses
 * presentation attributes and classes only, because the CSP allows no inline styles. Past LABEL_LIMIT entries the
 * names would collide, so the seats go unlabelled.
 */
const LABEL_LIMIT = 8;
export function renderTheatre(entries) {
  const tiers = [70, 100, 130, 160, 190, 220];
  const outer = tiers.at(-1);
  const arcs = tiers.map((r) => `<path d="M${-r} 0A${r} ${r} 0 0 1 ${r} 0"/>`).join("");
  const aisles = [36, 72, 108, 144]
    .map((deg) => {
      const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      return `<path d="M${round(tiers[0] * c)} ${round(-tiers[0] * s)}L${round(outer * c)} ${round(-outer * s)}"/>`;
    })
    .join("");
  const labelled = entries.length <= LABEL_LIMIT;
  const seats = entries
    .map((app, i) => {
      const deg = entries.length === 1 ? 90 : 160 - (i * 140) / (entries.length - 1);
      const r = app.kind === "app" ? tiers[1] : tiers[3 + (i % 2)];
      const [x, y] = [round(r * Math.cos((deg * Math.PI) / 180)), round(-r * Math.sin((deg * Math.PI) / 180))];
      const kind = `${app.kind}${app.status === "live" ? "" : " soon"}`;
      const dot = `<circle class="seat ${kind}" cx="${x}" cy="${y}" r="${app.kind === "app" ? 9 : 7}"/>`;
      if (!labelled) return dot;
      return `${dot}<text class="seat-name ${kind}" x="${x}" y="${round(y - 16)}" text-anchor="middle">${escapeHtml(app.name)}</text>`;
    })
    .join("");
  return `<svg class="theatre" viewBox="-290 -236 580 276" aria-hidden="true" focusable="false">
        <g class="plan" fill="none">${arcs}${aisles}<circle r="42"/><path d="M-96 16h192v16h-192z"/></g>
        ${seats}
      </svg>`;
}

/** The whole index.html. `channel` is "prod" or "stage"; `year` keeps the output reproducible in tests. */
export function renderPage(apps, { channel = "prod", year = new Date().getUTCFullYear() } = {}) {
  const stage = channel === "stage";
  const hosted = ordered(apps.filter((a) => a.kind === "app"));
  const libraries = ordered(apps.filter((a) => a.kind === "library"));
  const title = "Khorum: apps and open source libraries";
  const description = "Hosted apps and open source libraries from Khorum, each with its license and source.";
  const nav = [
    hosted.length ? `<a href="#apps">Apps</a>` : "",
    libraries.length ? `<a href="#libraries">Libraries</a>` : "",
    `<a href="${ORG_URL}">GitHub</a>`,
  ].join("");
  const legend = [
    hosted.length ? `<li><span class="key app"></span>${plural(hosted.length, "app", "apps")}</li>` : "",
    libraries.length ? `<li><span class="key library"></span>${plural(libraries.length, "library", "libraries")}</li>` : "",
  ].join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${stage ? "[stage] " : ""}${title}</title>
  <meta name="description" content="${description}">
${stage ? `  <meta name="robots" content="noindex, nofollow">\n` : `  <link rel="canonical" href="${SITE_URL}/">\n`}  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Khorum">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${SITE_URL}/">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#66023c">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="/fonts/instrument-sans-latin-wght.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <a class="skip" href="#main">Skip to the list</a>
${stage ? `  <div class="stage-banner" role="note">Stage: a preview of the next khorum.org</div>\n` : ""}  <header class="top wrap">
    <a class="wordmark" href="/" aria-label="Khorum, home">${MARK}<span>Khorum</span></a>
    <nav aria-label="Sections">${nav}</nav>
  </header>
  <div class="hero wrap">
    <div class="hero-text">
      <h1>Apps and open source libraries for people who build software.</h1>
      <p class="lede">Hosted apps to open in a browser, and libraries to add to your own build. Each entry names its license and links its source where the source is public.</p>
    </div>
    <div class="hero-plan">
      ${renderTheatre([...hosted, ...libraries])}
      <ul class="legend">${legend}</ul>
    </div>
  </div>
  <main id="main" class="wrap">
${[
  section("apps", "Apps", "Hosted by Khorum. Open one in a browser.", hosted, "panels", panel),
  section("libraries", "Libraries", "Open source. Add one to your build, or read the code.", libraries, "rows", row),
]
  .filter(Boolean)
  .join("\n")}
  </main>
  <footer>
    <div class="wrap foot">
      <a class="wordmark" href="/" aria-label="Khorum, home">${MARK}<span>Khorum</span></a>
      <p>Khorum's public source lives at <a href="${ORG_URL}">github.com/khorum-tech</a>, this site included.</p>
      <p class="copy">© ${year} Khorum</p>
    </div>
  </footer>
</body>
</html>
`;
}

async function main() {
  const channel = process.env.SITE_CHANNEL === "stage" ? "stage" : "prod";
  const apps = validateApps(parse(await readFile(join(ROOT, "apps.yaml"), "utf8")));
  const dist = join(ROOT, "dist");
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(join(ROOT, "site"), dist, { recursive: true });
  await writeFile(join(dist, "index.html"), renderPage(apps, { channel }));
  if (channel === "stage") {
    // Keep stage out of search results, whatever a crawler makes of the meta tag.
    await writeFile(join(dist, "robots.txt"), "User-agent: *\nDisallow: /\n");
    const headers = await readFile(join(dist, "_headers"), "utf8");
    await writeFile(join(dist, "_headers"), headers.replace("/*\n", "/*\n  X-Robots-Tag: noindex, nofollow\n"));
  }
  console.log(`Built dist/ for ${channel}: ${apps.length} entries.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
