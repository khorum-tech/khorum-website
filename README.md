# khorum-website

[khorum.org](https://khorum.org): one page that lists Khorum's apps and open source libraries.

The list lives in [`apps.yaml`](apps.yaml). Adding an entry there is the whole job: the build draws an app as a
panel and a library as a row of the index, and marks a seat for it in the theatre plan at the top of the page. Plain
HTML and CSS, no client-side JavaScript, hosted as a Cloudflare Worker with static assets.

## Look

One typeface, Instrument Sans, served from [`site/fonts`](site/fonts) under the SIL Open Font License (the CSP
allows no third-party hosts): semibold for names and headings, regular for the rest. Colours and layout live in
[`site/styles.css`](site/styles.css), with a dark scheme that follows the reader's system setting. The page markup
comes from `renderPage` in [`scripts/build.mjs`](scripts/build.mjs); it can't use inline styles or scripts, which the
CSP in [`site/_headers`](site/_headers) blocks.

## Add or change an entry

Edit `apps.yaml` (its header lists every field), then:

```sh
npm ci
npm test        # checks apps.yaml and the page
npm run dev     # builds dist/ and serves it at http://localhost:8787
```

The build refuses a broken entry: a missing field, a link that isn't `https://`, a `-stage` hostname, a live entry
with no link, or a coming-soon entry with one. Coming-soon entries show greyed out, with no link.

## How it deploys

| When | What | Where |
| --- | --- | --- |
| Push to `main` | prod build | `khorum.org` (Worker `khorum-site`) |
| Push to a PR from this repository | stage build: a banner, and kept out of search | `stage.khorum.org` (Worker `khorum-site-stage`) |
| Actions → deploy → Run workflow | stage build of the chosen branch | `stage.khorum.org` |

Stage shows the last PR pushed. Fork PRs never deploy. See [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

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
