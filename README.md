# khorum-website

[khorum.org](https://khorum.org): one page that lists Khorum's hosted apps and published libraries, open source and
source-available.

The list lives in [`apps.yaml`](apps.yaml). Adding an entry there is the whole job: the build draws an app as a
panel and a library as a row of the index, and marks a seat for it in the theatre at the top of the page. The page
is plain HTML and CSS with one small script, hosted as a Cloudflare Worker with static assets.

## What belongs on the list

Only what people can use today: an app people can run or open, or a library that is published. The build enforces
the second part, since a live library needs a `packages` entry naming where it is published (Maven Central, npm, the
Gradle Plugin Portal, Docker Hub, the GitHub Container Registry, or GitHub for things used straight from the
repository). Each entry also says what it is written in or for under `languages`; visitors filter the library index
by those.

An app with a `url` is hosted, and its main link opens it. An app with only a `repo`, like Daidal, links to its
source instead, and the page calls it an app to run yourself.

A family of several pieces, such as Spektr (server, DSL, test library and Gradle plugin) or Konstellation (the DSL
processor and its meta DSL), is one entry with `parts`. Each part has a name, a short blurb, its own repo if it has
one, and its own `packages`, so one part can list several places at once (Maven Central now, a Docker image later).
public-cicd's version update finds a part's packages the same way it finds an entry's.

`hidden: true` keeps an entry in `apps.yaml`, with its version still kept up to date, without showing it anywhere on
the page. A section with nothing shown drops off the page with its link, and the page only says "source-available"
while a shown entry is.

## Look

One typeface, Instrument Sans, served from [`site/fonts`](site/fonts) under the SIL Open Font License (the CSP
allows no third-party hosts): semibold for names and headings, regular for the rest. Colours and layout live in
[`site/styles.css`](site/styles.css), with a dark scheme that follows the reader's system setting. The page markup
comes from `renderPage` in [`scripts/build.mjs`](scripts/build.mjs); it can't use inline styles or inline scripts,
which the CSP in [`site/_headers`](site/_headers) blocks.

[`site/theatre.js`](site/theatre.js) is the only script, with no dependencies. It lifts the flat theatre plan into a
3D theatre that turns slowly and follows the pointer, lights up a seat and its entry together, and makes the language
buttons work. Once the list holds more than one app, the panels show one at a time, with a button per app to click
through them (nothing rotates on its own). With the script blocked the page still shows the flat plan and the whole list, and with reduced motion
requested the theatre stands still. The theatre also holds still while the page scrolls and picks up a moment after,
since redrawing it on every frame of a scroll made the Apps and Libraries links stutter.

The logo is the word in lowercase with a ring standing in for the o: one piece of the ring is missing, and a dot
completes it. The header, footer and 404 page draw it inline (`LOGO` in `scripts/build.mjs`), and the favicon shows
the ring alone. [`brand/`](brand) keeps the full set as standalone SVGs (symbol, wordmark and icon, for light, dark
and purple backgrounds), with the letters as outlines so they need no font.

## Add or change an entry

Edit `apps.yaml` (its header lists every field), then:

```sh
npm ci
npm test        # checks apps.yaml and the page
npm run dev     # builds dist/ and serves it at http://localhost:8787
```

The build refuses a broken entry: a missing field, a link that isn't `https://`, a `-stage` hostname, a live entry
with no link, a coming-soon entry with one, an unknown language, or a live library with no package. Coming-soon entries show greyed out, with no link.

## How it deploys

| When | What | Where |
| --- | --- | --- |
| Push to `main` | prod build | `khorum.org` (Worker `khorum-site`) |
| Push to a PR from this repository | stage build: a banner, and kept out of search | `stage.khorum.org` (Worker `khorum-site-stage`) |
| Actions → deploy → Run workflow | stage build of the chosen branch | `stage.khorum.org` |

Stage shows the last PR pushed. Fork PRs never deploy. See [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

Every push to `main` runs the tests first, except a push that is one commit changing only `apps.yaml`: that deploys
straight away, and the deploy's own build still checks the file.

## Versions

A package in `apps.yaml` can carry `version`, shown next to its name. You don't need to keep it by hand: after a
release, public-cicd's publish workflows (Maven Central and Gradle Plugin Portal) commit the new version of each
package they published to `main` here, which deploys `khorum.org` without a test run. A package that isn't listed in
`apps.yaml` is skipped. That commit needs the khorum-tech organization secret `KHORUM_WEBSITE_TOKEN` (a fine-grained
token with Contents read and write on this repository) to reach the publishing repository.

## Cloudflare credentials

The workflow reads the khorum-tech organization secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, the
same ones Daidal uses. Stage prefers `STAGE_CLOUDFLARE_API_TOKEN` and `STAGE_CLOUDFLARE_ACCOUNT_ID` where those exist.
If an organization secret is limited to selected repositories, khorum-website needs adding to its list; until then the
deploy jobs skip with a notice instead of failing.

The token needs *Workers Scripts: Edit* and *Zone → Workers Routes: Edit* on `khorum.org`.

## Hostnames

The first deploy attaches `khorum.org` and `stage.khorum.org` as custom domains of the Workers, and Cloudflare creates
their DNS records. If either name already has an A, AAAA or CNAME record, the deploy fails until it's removed. To add
`www.khorum.org` or another name, list it under `routes` in [`wrangler.jsonc`](wrangler.jsonc).
