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
/** A released version, such as 1.4.0 or 2.0.0-rc.1. public-cicd sets it after each publish. */
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const TEXT_FIELDS = ["id", "name", "kind", "status", "blurb", "url", "repo", "license", "note"];
const FIELDS = [...TEXT_FIELDS, "languages", "packages", "parts", "hidden"];
/** A part of a family entry, such as one library of several: what it is, and where it is published. */
const PART_TEXT_FIELDS = ["name", "blurb", "repo"];
const PART_FIELDS = [...PART_TEXT_FIELDS, "packages"];
/** Licenses that let people read the source but are not open source. */
const SOURCE_AVAILABLE = /^(FSL|BUSL)-/;

/** What an entry can be written in or for: the key goes in apps.yaml, the label on the page. */
export const LANGUAGES = {
  kotlin: "Kotlin",
  java: "Java",
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  "github-actions": "GitHub Actions",
};

/** Where an entry can be published: how its name must look, and the page that proves it is there. */
export const REGISTRIES = {
  "maven-central": {
    label: "Maven Central",
    name: /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$/,
    hint: "group:artifact",
    url: (name) => `https://central.sonatype.com/artifact/${name.replace(":", "/")}`,
  },
  npm: {
    label: "npm",
    name: /^(@[a-z0-9-][a-z0-9-._]*\/)?[a-z0-9-][a-z0-9-._]*$/,
    hint: "a package name",
    url: (name) => `https://www.npmjs.com/package/${name}`,
  },
  "gradle-plugin-portal": {
    label: "Gradle Plugin Portal",
    name: /^[A-Za-z0-9_.-]+$/,
    hint: "a plugin id",
    url: (name) => `https://plugins.gradle.org/plugin/${name}`,
  },
  github: {
    label: "GitHub",
    name: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,
    hint: "owner/repo",
    url: (name) => `https://github.com/${name}`,
  },
  "docker-hub": {
    label: "Docker Hub",
    name: /^[a-z0-9]+(?:[._-][a-z0-9]+)*\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/,
    hint: "namespace/image",
    url: (name) => `https://hub.docker.com/r/${name}`,
  },
  ghcr: {
    label: "GitHub Container Registry",
    name: /^[A-Za-z0-9-]+\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/,
    hint: "owner/image",
    url: (name) => {
      const [owner, image] = name.split("/");
      return `https://github.com/orgs/${owner}/packages/container/package/${image}`;
    },
  },
};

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

/** Check a `packages` list (an entry's or a part's), adding a line to `problems` for each mistake. */
function checkPackages(at, packages, problems) {
  if (packages === undefined) return;
  if (!Array.isArray(packages)) {
    problems.push(`${at}: \`packages\` must be a list`);
    return;
  }
  packages.forEach((pkg, j) => {
    const registry = Object.hasOwn(REGISTRIES, pkg?.registry) ? REGISTRIES[pkg.registry] : null;
    if (!registry) {
      problems.push(`${at}: packages[${j}] needs a \`registry\`, one of ${Object.keys(REGISTRIES).join(", ")}`);
    } else if (typeof pkg.name !== "string" || !registry.name.test(pkg.name)) {
      problems.push(`${at}: packages[${j}] \`name\` must be ${registry.hint} for ${pkg.registry}`);
    }
    if (pkg?.version !== undefined && !(typeof pkg.version === "string" && VERSION.test(pkg.version))) {
      problems.push(`${at}: packages[${j}] \`version\` must be a released version such as "1.4.0", in quotes`);
    }
  });
}

/** Every package an entry lists: its own, then each part's. */
const allPackages = (app) => [
  ...(Array.isArray(app.packages) ? app.packages : []),
  ...(Array.isArray(app.parts) ? app.parts.flatMap((part) => (Array.isArray(part?.packages) ? part.packages : [])) : []),
];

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
    for (const key of TEXT_FIELDS) {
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
    if (app.status === "live" && !app.url && !app.repo) problems.push(`${at}: a live entry needs a \`url\` or a \`repo\``);
    if (app.status === "coming-soon" && app.url) problems.push(`${at}: a coming-soon entry has no \`url\` yet`);
    for (const key of ["url", "repo"]) {
      if (typeof app[key] === "string") {
        const reason = checkUrl(app[key]);
        if (reason) problems.push(`${at}: \`${key}\` ${reason}`);
      }
    }
    if (app.hidden !== undefined && typeof app.hidden !== "boolean") problems.push(`${at}: \`hidden\` must be true or false`);
    if (app.languages !== undefined) {
      if (!Array.isArray(app.languages)) problems.push(`${at}: \`languages\` must be a list`);
      else {
        for (const language of app.languages) {
          if (!Object.hasOwn(LANGUAGES, language)) {
            problems.push(`${at}: unknown language \`${language}\`; use one of ${Object.keys(LANGUAGES).join(", ")}`);
          }
        }
      }
    }
    checkPackages(at, app.packages, problems);
    if (app.parts !== undefined) {
      if (!Array.isArray(app.parts) || app.parts.length === 0) problems.push(`${at}: \`parts\` must be a non-empty list`);
      else {
        app.parts.forEach((part, j) => {
          const where = `${at} parts[${j}]${part?.name ? ` (${part.name})` : ""}`;
          if (!part || typeof part !== "object" || Array.isArray(part)) {
            problems.push(`${where}: must be a mapping`);
            return;
          }
          for (const key of Object.keys(part)) {
            if (!PART_FIELDS.includes(key)) problems.push(`${where}: unknown field \`${key}\``);
          }
          for (const key of PART_TEXT_FIELDS) {
            if (part[key] !== undefined && typeof part[key] !== "string") problems.push(`${where}: \`${key}\` must be text`);
          }
          if (!part.name) problems.push(`${where}: \`name\` is required`);
          if (typeof part.repo === "string") {
            const reason = checkUrl(part.repo);
            if (reason) problems.push(`${where}: \`repo\` ${reason}`);
          }
          checkPackages(where, part.packages, problems);
        });
      }
    }
    if (app.kind === "library" && app.status === "live" && !allPackages(app).length) {
      problems.push(`${at}: a live library needs a \`packages\` entry; list it once it is published`);
    }
    if (typeof app.license === "string" && !SPDX.test(app.license)) {
      problems.push(`${at}: \`license\` should be an SPDX id such as MIT or Apache-2.0`);
    }
  });
  if (!problems.length && apps.every((a) => a.hidden)) problems.push("every entry is hidden; show at least one");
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

/** The Khorum wordmark, shared by the header, the footer and the 404 page: lowercase letters outlined from
 * Instrument Sans, with a ring and the dot that completes it standing in for the o. Colours come from styles.css. */
export const LOGO = `<svg class="logo" viewBox="-6.0 -78.7 369.7 86.7" aria-hidden="true" focusable="false"><path class="logo-ink" d="M6.66 0.0V-72.66H19.33V0.0ZM39.56 0.0 16.40 -26.5 38.89 -51.0H54.10L28.13 -24.20L28.76 -28.90L55.10 0.0Z M59.96 0.0V-72.0H72.63V0.0ZM95.79 0.0V-32.19Q95.79 -36.93 93.39 -39.29Q90.99 -41.66 86.36 -41.66Q82.36 -41.66 79.25 -39.86Q76.13 -38.06 74.38 -34.89Q72.63 -31.73 72.63 -27.46L71.33 -39.7Q73.86 -45.33 78.88 -48.66Q83.90 -52.0 90.90 -52.0Q99.23 -52.0 103.85 -47.31Q108.46 -42.63 108.46 -34.83V0.0Z M175.86 0.0V-51.0H188.16V-38.66H188.53V0.0ZM188.53 -26.6 187.23 -38.7Q189.03 -45.2 193.30 -48.6Q197.56 -52.0 203.63 -52.0Q205.73 -52.0 206.63 -51.6V-39.69Q206.13 -39.89 205.23 -39.94Q204.33 -39.99 203.03 -39.99Q195.70 -39.99 192.11 -36.78Q188.53 -33.56 188.53 -26.6Z M228.89 1.0Q223.63 1.0 219.76 -1.25Q215.89 -3.50 213.83 -7.38Q211.76 -11.26 211.76 -16.16V-51.0H224.43V-18.80Q224.43 -14.06 226.78 -11.70Q229.13 -9.33 233.43 -9.33Q237.30 -9.33 240.26 -11.13Q243.23 -12.93 244.98 -16.15Q246.73 -19.36 246.73 -23.53L248.03 -11.3Q245.53 -5.73 240.56 -2.36Q235.59 1.0 228.89 1.0ZM247.09 0.0V-12.0H246.73V-51.0H259.40V0.0Z M270.26 0.0V-51.0H282.56V-39.0H282.93V0.0ZM304.59 0.0V-32.86Q304.59 -37.39 302.36 -39.53Q300.13 -41.66 296.03 -41.66Q292.36 -41.66 289.36 -39.96Q286.36 -38.26 284.65 -35.19Q282.93 -32.13 282.93 -28.00L281.63 -39.7Q284.16 -45.33 289.06 -48.66Q293.96 -52.0 300.46 -52.0Q308.26 -52.0 312.76 -47.54Q317.26 -43.09 317.26 -36.10V0.0ZM338.93 0.0V-32.86Q338.93 -37.39 336.69 -39.53Q334.46 -41.66 330.36 -41.66Q326.70 -41.66 323.70 -39.96Q320.70 -38.26 318.98 -35.19Q317.26 -32.13 317.26 -28.00L315.06 -39.7Q317.60 -45.33 322.70 -48.66Q327.80 -52.0 334.53 -52.0Q342.53 -52.0 347.06 -47.44Q351.60 -42.89 351.60 -35.43V0.0Z M145.77 -51.71A26.50 26.50 0 1 0 168.08 -29.40L155.05 -27.46A13.33 13.33 0 1 1 143.83 -38.68Z"/><circle class="logo-dot" cx="155.95" cy="-39.58" r="7.90"/></svg>`;

/** Where an entry's main link goes: the hosted app, or else its source. */
const mainUrl = (app) => app.url ?? app.repo;
const mainLabel = (app) => {
  const isRepoLink = app.repo && mainUrl(app) === app.repo;
  return isRepoLink ? "View on GitHub" : `Open ${new URL(app.url).host}`;
};

/** Package links, each with its registry and, once released, its version. */
function packageLinks(packages) {
  return (packages ?? [])
    .map((pkg) => {
      const registry = REGISTRIES[pkg.registry];
      const version = pkg.version ? `<span class="version">${escapeHtml(pkg.version)}</span>` : "";
      return `<a class="package" href="${escapeHtml(registry.url(pkg.name))}"><span class="registry">${registry.label}</span><code>${escapeHtml(pkg.name)}</code>${version}</a>`;
    })
    .join("");
}

/** A family's parts: each one's name, what it does, and where to get it. */
function partList(app) {
  if (!app.parts?.length) return "";
  const items = app.parts.map((part) => {
    const packages = packageLinks(part.packages);
    const source = part.repo && part.repo !== app.repo ? `<a class="part-source" href="${escapeHtml(part.repo)}">Source</a>` : "";
    return `<li class="part"><div class="part-head"><h4>${escapeHtml(part.name)}</h4>${source}</div>${part.blurb ? `<p class="part-blurb">${escapeHtml(part.blurb)}</p>` : ""}${packages ? `<p class="packages">${packages}</p>` : ""}</li>`;
  });
  return `<ul class="parts" aria-label="${escapeHtml(app.name)} is made of">${items.join("")}</ul>`;
}

/** The links and license of one entry: the same pieces whether it is drawn as a panel or a row. */
function parts(app) {
  const live = app.status === "live";
  const isRepoLink = app.repo && mainUrl(app) === app.repo;
  const links = [];
  if (live) links.push(`<a class="primary" href="${escapeHtml(mainUrl(app))}">${escapeHtml(mainLabel(app))}</a>`);
  if (app.repo && !isRepoLink) links.push(`<a href="${escapeHtml(app.repo)}">Source</a>`);
  const badges = [
    live ? "" : `<span class="badge soon">Coming soon</span>`,
    app.license ? `<a class="badge" href="${LICENSE_URL(app.license)}">${escapeHtml(app.license)}</a>` : "",
  ].join("");
  const languages = app.languages ?? [];
  const langs = languages.length
    ? `<ul class="langs" aria-label="Languages">${languages.map((l) => `<li class="lang lang-${l}">${LANGUAGES[l]}</li>`).join("")}</ul>`
    : "";
  const packages = packageLinks(app.packages);
  const data = ` data-languages="${languages.join(" ")}"`;
  return { live, links, badges, langs, packages: packages ? `<p class="packages">${packages}</p>` : "", family: partList(app), data };
}

/** A hosted app: a full panel, the loudest thing on the page. */
function panel(app) {
  const { live, links, badges, langs, packages, family, data } = parts(app);
  return `        <li class="panel${live ? "" : " is-soon"}" id="${escapeHtml(app.id)}"${data}>
          <div class="panel-head">
            <h3>${escapeHtml(app.name)}</h3>
            <div class="badges">${langs}${badges}</div>
          </div>
          <p class="blurb">${escapeHtml(app.blurb)}</p>
${app.note ? `          <p class="note">${escapeHtml(app.note)}</p>\n` : ""}${packages ? `          ${packages}\n` : ""}${family ? `          ${family}\n` : ""}${links.length ? `          <p class="links">${links.join("")}</p>\n` : ""}        </li>`;
}

/** A library: one row of the index (name and license, what it does, where to get it). */
function row(app) {
  const { live, links, badges, langs, packages, family, data } = parts(app);
  return `        <li class="row${live ? "" : " is-soon"}" id="${escapeHtml(app.id)}"${data}>
          <div class="row-name">
            <h3>${escapeHtml(app.name)}</h3>
            <div class="badges">${langs}${badges}</div>
          </div>
          <div class="row-body">
            <p class="blurb">${escapeHtml(app.blurb)}</p>
${app.note ? `            <p class="note">${escapeHtml(app.note)}</p>\n` : ""}${packages ? `            ${packages}\n` : ""}${family ? `            ${family}\n` : ""}          </div>
${links.length ? `          <p class="links">${links.join("")}</p>\n` : ""}        </li>`;
}

/** Buttons that narrow the library index to one language. Hidden until theatre.js, which makes them work, runs. */
function filter(apps) {
  const present = Object.keys(LANGUAGES).filter((l) => apps.some((a) => a.languages?.includes(l)));
  if (present.length < 2) return "";
  const chip = (key, label, on) =>
    `<button type="button" class="chip" data-language="${key}" aria-pressed="${on}">${label}</button>`;
  return `      <div class="filter" role="group" aria-label="Show libraries for" hidden>${chip("", "All", true)}${present.map((l) => chip(l, LANGUAGES[l], false)).join("")}</div>\n`;
}

/**
 * With more than one app, the panels sit side by side and show one at a time: swipe or scroll between them, or use
 * these buttons, one per app. Nothing rotates on its own. Hidden until theatre.js, which makes them work, runs.
 */
function pager(apps) {
  if (apps.length < 2) return "";
  const chip = (app, i) =>
    `<button type="button" class="chip" data-show="${escapeHtml(app.id)}" aria-pressed="${i === 0}">${escapeHtml(app.name)}</button>`;
  return `      <div class="pager" role="group" aria-label="Show app" hidden>${apps.map(chip).join("")}</div>\n`;
}

function section(id, title, intro, apps, listClass, draw, extra = "") {
  if (!apps.length) return "";
  return `    <section id="${id}" aria-labelledby="${id}-title">
      <div class="section-head">
        <h2 id="${id}-title">${title}</h2>
        <p class="intro">${intro}</p>
      </div>
${extra}      <ul class="${listClass}">
${apps.map(draw).join("\n")}
      </ul>
    </section>`;
}

/** Live entries first, then coming soon; within each, the order apps.yaml gives. */
const ordered = (apps) => [...apps.filter((a) => a.status === "live"), ...apps.filter((a) => a.status !== "live")];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const round = (n) => Math.round(n * 10) / 10;

/**
 * The hero drawing: the plan of a theatre, with one seat marked per entry (apps at the front, libraries further
 * back). Decorative, since the lists below say the same thing, so it is hidden from screen readers. It uses
 * presentation attributes and classes only, because the CSP allows no inline styles. Past LABEL_LIMIT entries the
 * names would collide, so the seats go unlabelled.
 */
const LABEL_LIMIT = 8;
export function renderTheatre(entries) {
  const tiers = [70, 100, 130, 160, 190, 220];
  const outer = tiers.at(-1);
  const arcs = tiers.map((r) => `<path d="M${-r} 0A${r} ${r} 0 0 1 ${r} 0"/>`).join("");
  const aisleAngles = [36, 72, 108, 144];
  const aisles = aisleAngles
    .map((deg) => {
      const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      return `<path d="M${round(tiers[0] * c)} ${round(-tiers[0] * s)}L${round(outer * c)} ${round(-outer * s)}"/>`;
    })
    .join("");
  const labelled = entries.length <= LABEL_LIMIT;
  // Apps share the front of the house and libraries the back, each group spread evenly across its own rows.
  const spread = (n, from, to) => (i) => (n === 1 ? 90 : round(from - (i * (from - to)) / (n - 1)));
  const front = entries.filter((e) => e.kind === "app");
  const rear = entries.filter((e) => e.kind !== "app");
  const [frontAt, rearAt] = [spread(front.length, 150, 30), spread(rear.length, 160, 20)];
  const seats = entries
    .map((app) => {
      const isApp = app.kind === "app";
      const i = (isApp ? front : rear).indexOf(app);
      const deg = isApp ? frontAt(i) : rearAt(i);
      const tier = isApp ? (front.length > 2 ? 1 : 0) : i % 2 ? 4 : 2;
      const r = tiers[tier];
      const [x, y] = [round(r * Math.cos((deg * Math.PI) / 180)), round(-r * Math.sin((deg * Math.PI) / 180))];
      const kind = `${app.kind}${app.status === "live" ? "" : " soon"}`;
      const label = labelled
        ? `<text class="seat-name ${kind}" x="${x}" y="${round(y - 16)}" text-anchor="middle">${escapeHtml(app.name)}</text>`
        : "";
      return `<g class="seat-at" data-id="${escapeHtml(app.id)}" data-deg="${deg}" data-tier="${tier}" data-languages="${(app.languages ?? []).join(" ")}"><circle class="seat ${kind}" cx="${x}" cy="${y}" r="${app.kind === "app" ? 9 : 7}"/>${label}</g>`;
    })
    .join("");
  return `<svg class="theatre" viewBox="-290 -236 580 276" aria-hidden="true" focusable="false" data-tiers="${tiers.join(",")}" data-aisles="${aisleAngles.join(",")}">
        <g class="plan" fill="none">${arcs}${aisles}<circle r="42"/><path d="M-96 16h192v16h-192z"/></g>
        ${seats}
      </svg>`;
}

/** The whole index.html. `channel` is "prod" or "stage"; `year` keeps the output reproducible in tests. */
export function renderPage(apps, { channel = "prod", year = new Date().getUTCFullYear() } = {}) {
  const stage = channel === "stage";
  apps = apps.filter((a) => !a.hidden);
  const hosted = ordered(apps.filter((a) => a.kind === "app"));
  const libraries = ordered(apps.filter((a) => a.kind === "library"));
  const title = "Khorum: apps and libraries for people who build software";
  const mixed = apps.some((a) => SOURCE_AVAILABLE.test(a.license ?? ""));
  const offer = [hosted.length ? (hosted.some((a) => a.url) ? "hosted apps" : "apps") : "", libraries.length ? "published libraries" : ""].filter(Boolean).join(" and ");
  const description = `${offer[0].toUpperCase()}${offer.slice(1)} from Khorum, ${mixed ? "open source and source-available" : "open source"}, each with its license.`;
  const lede = [
    hosted.length && libraries.length
      ? `${hosted.some((a) => a.url) ? "Hosted apps to open in a browser" : "Apps to run yourself"}, and published libraries to add to your own build.`
      : hosted.length
        ? `${hosted.some((a) => a.url) ? "Hosted apps to open in a browser" : "Apps to run yourself"}.`
        : "Published libraries to add to your own build.",
    mixed
      ? "Some are open source and some are source-available, so each entry names its license."
      : "All of them are open source, and each entry names its license.",
  ].join(" ");
  const heading = hosted.length && libraries.length
    ? "Apps and libraries for people who build software."
    : hosted.length
      ? "Apps for people who build software."
      : "Libraries for people who build software.";
  const appsIntro = hosted.every((a) => a.url)
    ? "Hosted by Khorum. Open one in a browser."
    : hosted.some((a) => a.url)
      ? "Open a hosted one in a browser, or run one yourself from its source."
      : "Whole applications to run yourself, from their source.";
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
  <script src="/theatre.js" defer></script>
</head>
<body>
  <a class="skip" href="#main">Skip to the list</a>
${stage ? `  <div class="stage-banner" role="note">Stage: a preview of the next khorum.org</div>\n` : ""}  <header class="top wrap">
    <a class="wordmark" href="/" aria-label="Khorum, home">${LOGO}</a>
    <nav aria-label="Sections">${nav}</nav>
  </header>
  <div class="hero wrap">
    <div class="hero-text">
      <h1>${heading}</h1>
      <p class="lede">${lede}</p>
    </div>
    <div class="hero-plan">
      ${renderTheatre([...hosted, ...libraries])}
      <ul class="legend">${legend}</ul>
    </div>
  </div>
  <main id="main" class="wrap">
${[
  section("apps", "Apps", appsIntro, hosted, hosted.length > 1 ? "panels is-carousel" : "panels", panel, pager(hosted)),
  section("libraries", "Libraries", "Published and ready to add to your build.", libraries, "rows", row, filter(libraries)),
]
  .filter(Boolean)
  .join("\n")}
  </main>
  <footer>
    <div class="wrap foot">
      <a class="wordmark" href="/" aria-label="Khorum, home">${LOGO}</a>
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
