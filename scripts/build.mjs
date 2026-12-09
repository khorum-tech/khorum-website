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

const LICENSE_URL = (id) => `https://spdx.org/licenses/${encodeURIComponent(id)}.html`;

function card(app) {
  const live = app.status === "live";
  const host = app.url ? new URL(app.url).host : "";
  const isRepoLink = app.url && app.repo && app.url === app.repo;
  const links = [];
  if (live) {
    const label = app.kind === "app" ? `Open ${host}` : isRepoLink ? "View on GitHub" : `Open ${host}`;
    links.push(`<a class="primary" href="${escapeHtml(app.url)}">${escapeHtml(label)}</a>`);
  }
  if (app.repo && !isRepoLink) links.push(`<a href="${escapeHtml(app.repo)}">Source</a>`);
  const badges = [
    live ? "" : `<span class="badge soon">Coming soon</span>`,
    app.license ? `<a class="badge" href="${LICENSE_URL(app.license)}">${escapeHtml(app.license)}</a>` : "",
  ].join("");
  return `        <li class="card${live ? "" : " is-soon"}" id="${escapeHtml(app.id)}">
          <div class="card-head">
            <h3>${escapeHtml(app.name)}</h3>
            <div class="badges">${badges}</div>
          </div>
          <p class="blurb">${escapeHtml(app.blurb)}</p>
${app.note ? `          <p class="note">${escapeHtml(app.note)}</p>\n` : ""}${links.length ? `          <p class="links">${links.join("")}</p>\n` : ""}        </li>`;
}

function section(id, title, intro, apps) {
  if (!apps.length) return "";
  return `    <section aria-labelledby="${id}-title">
      <h2 id="${id}-title">${title}</h2>
      <p class="intro">${intro}</p>
      <ul class="grid">
${apps.map(card).join("\n")}
      </ul>
    </section>`;
}

/** Live entries first, then coming soon; within each, the order apps.yaml gives. */
const ordered = (apps) => [...apps.filter((a) => a.status === "live"), ...apps.filter((a) => a.status !== "live")];

/** The whole index.html. `channel` is "prod" or "stage"; `year` keeps the output reproducible in tests. */
export function renderPage(apps, { channel = "prod", year = new Date().getUTCFullYear() } = {}) {
  const stage = channel === "stage";
  const hosted = ordered(apps.filter((a) => a.kind === "app"));
  const libraries = ordered(apps.filter((a) => a.kind === "library"));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${stage ? "[stage] " : ""}Khorum</title>
  <meta name="description" content="Apps and open source libraries from Khorum.">
${stage ? `  <meta name="robots" content="noindex, nofollow">\n` : ""}  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
${stage ? `  <div class="stage-banner" role="note">Stage: a preview of the next khorum.org</div>\n` : ""}  <header class="hero">
    <div class="wrap">
      <p class="mark" aria-hidden="true">K</p>
      <h1>Khorum</h1>
      <p class="tagline">Apps and open source tools, built in the open.</p>
    </div>
  </header>
  <main class="wrap">
${[
  section("apps", "Apps", "Hosted and ready to open.", hosted),
  section("libraries", "Libraries", "Open source code to build with.", libraries),
]
  .filter(Boolean)
  .join("\n")}
  </main>
  <footer class="wrap">
    <p><a href="https://github.com/khorum-tech">github.com/khorum-tech</a> · © ${year} Khorum</p>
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
