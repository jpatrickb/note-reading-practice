# Infrastructure

Terraform for hosting on Cloudflare (free tier). One root module, applied once per environment:

| Environment | Branch | Pages project | URL | State key |
|---|---|---|---|---|
| staging | `develop` | `notepractice-staging` | https://notepractice-staging.jpatrickbeal.com | `staging.tfstate` |
| production | `main` | `notepractice` | https://notepractice.jpatrickbeal.com | `production.tfstate` |

Each environment has: a Pages project (direct upload; GitHub Actions deploys with wrangler), its custom
domain, a proxied CNAME in the `jpatrickbeal.com` zone, and its own D1 database for the sync API (see
[D1 database](#d1-database-sync-storage)). State is stored in the R2 bucket
`notepractice-tfstate` through Terraform's S3 backend, with native lock files.

CI applies this automatically (`.github/workflows/deploy.yml`). You shouldn't need to run it by hand.

## One-time setup (repo owner)

### 1. R2 bucket for Terraform state

Cloudflare dashboard → **R2 Object Storage** → **Create bucket** → name `notepractice-tfstate`, location
Automatic. (R2 needs a payment method on file even on the free tier. State files are a few KB, far
inside the free 10 GB.)

### 2. R2 S3 credentials (Terraform state access)

R2 → **Manage API tokens** → **Create Account API token**:

- Permissions: **Object Read & Write**
- Specify bucket(s): **only `notepractice-tfstate`**
- TTL: forever (or rotate on a schedule you like)

This shows an **Access Key ID** and a **Secret Access Key** once.

### 3. Cloudflare API token (Terraform + deploys)

My Profile → **API Tokens** → **Create Token** → **Custom token**:

| Type | Permission | Access |
|---|---|---|
| Account | Cloudflare Pages | Edit |
| Account | D1 | Edit |
| Zone | DNS | Edit |
| Zone | Zone | Read |
| Zone | Zone WAF | Edit (only to enable the `/api/*` rate limit; see "WAF rate limit") |

- Account Resources: Include → *your account*
- Zone Resources: Include → Specific zone → **jpatrickbeal.com**
- (Optional) Client IP filtering: leave empty. GitHub runner IPs vary.

### 4. Store them in GitHub

Run these **in your own terminal**. Each prompts for the value without echoing it, so secrets never
land in shell history or a chat log:

```bash
gh secret set CLOUDFLARE_API_TOKEN
gh secret set R2_ACCESS_KEY_ID
gh secret set R2_SECRET_ACCESS_KEY
gh variable set CLOUDFLARE_ACCOUNT_ID --body "<account id>"   # dashboard → any zone → right sidebar
```

The account ID is a *variable*, not a secret: Cloudflare doesn't treat it as sensitive, and it's
needed to build the R2 endpoint URL.

## D1 database (sync storage)

| Environment | D1 database | Pages binding |
|---|---|---|
| staging | `notepractice-staging-sync` | `DB` |
| production | `notepractice-sync` | `DB` |

Each environment's Terraform state creates its own database and binds it to its own Pages project as `DB`
(`env.DB` in `functions/api/**`, for both the production and preview deployment configs). Staging and
production share nothing: different databases, different state files, different bindings. The database has
`prevent_destroy`, because recreating it would delete every synced record. It holds only anonymous progress
codes, versions and timestamps (design §6).

Terraform outputs `d1_database_name`, `d1_database_id` and `d1_binding`; the deploy workflow uses them below.
The binding name lives in one place (`local.d1_binding` in `main.tf`).

### Migrations

SQL files in `migrations/` (`NNNN_description.sql`, e.g. `0001_sync.sql`) are applied by
`.github/workflows/deploy.yml`, after Terraform and before the new code is deployed:
develop → the staging database, main → the production database. The step generates a throwaway
`wrangler.d1.json` (ignored by version control, and not discovered by `wrangler pages deploy`) from the
Terraform outputs and runs

```bash
npx wrangler d1 migrations apply DB --remote --config wrangler.d1.json
```

- **Idempotent.** Wrangler records applied files in the `d1_migrations` table and applies only new ones, in
  name order. A re-run or a re-deploy of the same commit applies nothing.
- **Forward-only.** Never edit, rename or delete an applied migration; fix mistakes with a new, higher-numbered
  file. CI enforces this (`D1 migrations are append-only` in `ci.yml`) and the `NNNN_name.sql` naming.
- **Expand, then contract.** Migrations run *before* the new Functions go live, so a migration has to keep the
  previous deploy's code working (add columns and tables first, remove old ones in a later release).
- **Staging first.** develop deploys before main, so every migration has already run against staging before it
  runs in production. Try a risky one on staging first.
- **Skipped when there is no `migrations/` directory.** PRs never apply anything: CI only runs
  `fmt`/`validate`/`plan` for Terraform and the append-only check.

To run one by hand (rarely needed): with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set, generate the
same `wrangler.d1.json` from `terraform output` and run the command above.

### Retention

Records untouched for **400 days** are deleted (decision #11). `.github/workflows/retention.yml` runs
`infra/retention.sql` daily against both databases (and on demand via *Run workflow*). It only logs a count,
never rows: a sync code is the only credential to a record.

Why a scheduled GitHub Actions workflow rather than the alternatives:

- **Cron Trigger Worker.** Needs a separate Worker deployed and bound to the same D1, and a `Workers Scripts:
  Edit` token scope we don't otherwise need. More infrastructure for a one-line DELETE.
- **Cleanup on write inside the Function.** Needs no scope, but only runs when somebody saves progress, and it
  adds work (and a failure path) to a kid's save request. A quiet period would leave expired data sitting there
  even though retention is a privacy promise.
- **GitHub Actions cron (chosen).** Reuses the token we already have (D1 → Edit), keeps the policy in a
  reviewed SQL file, runs independently of traffic, and costs nothing on this public repo. The trade-offs:
  scheduled workflows only run from the default branch (`main`), and GitHub pauses them after 60 days without
  repository activity (re-enable under the Actions tab; deploys count as activity, so this should not happen
  while the app is maintained).

`infra/retention.sql` compares `updated_at`, which the Function sets on every `PUT`. Reads don't extend
retention. It accepts epoch seconds or milliseconds.

Each run also deletes expired `rate_limit` rows (the second statement in `retention.sql`, after the
`-- @rate_limit` marker) when that table exists, so a flood of misses can't leave counters behind.

## Sync pepper and host

Each Pages project (production and preview configs) gets two environment variables from Terraform:

- `SYNC_PEPPER` (secret): the HMAC key for sync codes and client IPs. It is a `random_password` in that
  environment's state, so the value exists only in the private R2 state and as a Pages secret. It is never an
  output and never printed. **Never rotate it:** every record is looked up by an HMAC keyed with it, so a new
  value orphans all synced progress. The resource has `prevent_destroy`; don't `-replace` or `taint` it.
- `SYNC_HOST` (plain): the environment's custom hostname. The Functions refuse other hosts, so
  `<project>.pages.dev` can't be used to get around the zone's WAF rules.

The pepper must exist before the Functions that need it deploy; deploy applies Terraform first, so it does.
The sync code travels in the `X-Sync-Code` request header (never in the URL), so URL-based logs and WAF events
don't contain it: never enable capture of request *headers* in Logpush or Workers Logs for this zone.

## WAF rate limit

`cloudflare_ruleset.api_rate_limit` limits `/api/*` to 20 requests per 10 s per IP (block for 10 s), before a
Function and its D1 writes run. The Function itself no longer counts requests (a refused request costs no D1
write), so this rule is the only request-rate limit. Free-plan shape (Cloudflare docs: one rule, IP-based
counting, 10 s period, 10 s timeout, no minimum or maximum for requests per period). A zone has a
single ruleset per phase and both environments share the zone, so it is managed from the production state only
and matches both hostnames.

It is off by default (`enable_api_waf = false`) because the API token needs the zone permission **Zone > Zone
WAF > Edit** (shown as "Zone WAF" in the token UI). To enable: add it to the token, then set the repository
variable `ENABLE_API_WAF=true` (deploy passes it as `TF_VAR_enable_api_waf`). Tracked in a `human-only` issue.
**Turn the rule on before turning sync on.**

### Remaining risk: the free D1 write quota is shared

Staging and production live in one Cloudflare account, so they share its free D1 quota (100,000 rows written a
day). The Functions write only for requests that look up or create a code (a reservation against the miss
budget, then a refund for hits), never for requests that are refused, malformed, cross-site or over the budget.
But a client that stays under the WAF rule and its miss budget can still cause writes, and many addresses
together can use up the day's quota; then sync (not the game) fails until 00:00 UTC. Staging traffic counts
against the same quota as production. If that ever happens, the fixes are a lower WAF limit, a paid D1 plan, or
a Cloudflare Turnstile/challenge in front of `/api/*`.

## Caching of built files, and purging staging (#174)

`public/_headers` revalidates `/assets/*` and `/audio/*` (`no-cache`), serves `/sw.js` as `no-store`, and
`public/404.html` makes a missing file a real 404 (without it Pages answers the SPA fallback: HTML with status 200).
Before this fix a missing `/assets/x.js` was `200 text/html` with a one-year `immutable` rule, and the edge kept it
(`cf-cache-status: HIT`). A copy cached that way stays until it expires or is purged, even after the fix.

**One-off purge of staging (owner, only if someone is affected):** Cloudflare dashboard, the zone, Caching,
Configuration, Purge Cache, Custom Purge, choose Hostname, enter the staging hostname
(`<app>-staging.<zone>`), Purge. (Or "Purge Everything" if the zone is only used by this app; it also drops
production's edge copies, which only costs a few cold requests.) Production was not released at the time of
writing, so it needs no purge; do the same for it only if its `/assets/*` ever answered a missing file.
This needs no change to the API token (the deploy token cannot purge, by design).

**Optional, owner:** the zone's Browser Cache TTL (Caching, Configuration) raises a lower `max-age` to its value
(default 4 h = 14400 s, the number seen on `/sw.js`). Set it to "Respect Existing Headers" so our `no-cache`
headers reach browsers as written. A Terraform cache rule would also work but needs the token scope Zone,
Cache Rules, Edit, which we have not granted; not changed here.

## Running locally (optional)

```bash
cd infra
export CLOUDFLARE_API_TOKEN=… AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
export TF_VAR_account_id=<account id>
export AWS_ENDPOINT_URL_S3=https://$TF_VAR_account_id.r2.cloudflarestorage.com
terraform init -backend-config=backend.hcl -backend-config="key=staging.tfstate"
terraform plan -var environment=staging
```

Use `-reconfigure` when switching between `staging.tfstate` and `production.tfstate`.
