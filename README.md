# khorum-website

[khorum.org](https://khorum.org): one page that lists Khorum's apps and open source libraries.

The list lives in [`apps.yaml`](apps.yaml). Adding an app is one entry there; the build turns it into a card. Plain
HTML and CSS, no client-side JavaScript, hosted as a Cloudflare Worker with static assets.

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

## One-time setup

1. **Cloudflare API token.** In the Cloudflare dashboard, create a token from the *Edit Cloudflare Workers* template,
   limited to the account and the `khorum.org` zone. One token can serve both, or make one per environment.
2. **GitHub environments** (Settings → Environments):
   - `Prod`: deployment branches limited to `main`. Secret `CLOUDFLARE_API_TOKEN`; `CLOUDFLARE_ACCOUNT_ID` as a
     secret or variable.
   - `stage`: allow all branches. Secret `STAGE_CLOUDFLARE_API_TOKEN`; `STAGE_CLOUDFLARE_ACCOUNT_ID` as a secret or
     variable.
3. **Hostnames.** The first deploy attaches `khorum.org` and `stage.khorum.org` as custom domains of the Workers and
   Cloudflare creates their DNS records. If either name already has an A, AAAA or CNAME record, remove it first or the
   deploy fails. To add `www.khorum.org` or another name, list it under `routes` in [`wrangler.jsonc`](wrangler.jsonc).

Until the secrets exist, the deploy jobs skip with a notice instead of failing.
