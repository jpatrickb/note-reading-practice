# Hosting for one environment (staging or production): a Cloudflare Pages project (direct upload,
# deployed by GitHub Actions with wrangler), its custom domain, the DNS record pointing at it, and
# the D1 database behind the sync API (bound to the Pages project as DB).
#
# State lives in Cloudflare R2 through the S3 backend; one state file per environment (see README).

terraform {
  required_version = ">= 1.10"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.29"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Configured at init time:
  #   terraform init -backend-config=backend.hcl -backend-config="key=<environment>.tfstate"
  # with AWS_ENDPOINT_URL_S3=https://<account_id>.r2.cloudflarestorage.com and R2 S3 credentials in
  # AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.
  backend "s3" {}
}

provider "cloudflare" {
  # Reads CLOUDFLARE_API_TOKEN from the environment.
}

locals {
  is_prod  = var.environment == "production"
  project  = local.is_prod ? var.app_name : "${var.app_name}-staging"
  hostname = "${local.project}.${var.zone_name}"

  # Name the Functions code reads the database through: `env.DB` in functions/api/**.
  d1_binding = "DB"
}

data "cloudflare_zone" "site" {
  filter = {
    name    = var.zone_name
    account = { id = var.account_id }
  }
}

# Sync storage (anonymous progress codes only; see docs/design.md). One database per environment, in
# that environment's own state, so staging can never read or write production data.
resource "cloudflare_d1_database" "sync" {
  account_id = var.account_id
  name       = "${local.project}-sync"

  lifecycle {
    # Renaming or recreating the database would delete every synced progress record.
    prevent_destroy = true
  }
}

# Secret key for hashing sync codes and client IPs (SYNC_PEPPER, read by functions/_lib/keys.ts).
# NEVER ROTATE: every stored record is looked up by an HMAC keyed with it, so a new value orphans all
# synced progress. The value lives only in the private R2 state (and the Pages secret); it is not an
# output and never printed.
resource "random_password" "sync_pepper" {
  length  = 48
  special = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_pages_project" "app" {
  account_id        = var.account_id
  name              = local.project
  production_branch = "main"

  # Deploys use `--branch main`, so they are production deployments. Preview is bound to the same
  # (per-environment) database so a stray preview deployment can't hit a missing binding.
  deployment_configs = {
    production = {
      env_vars = {
        SYNC_PEPPER = { type = "secret_text", value = random_password.sync_pepper.result }
        # Functions refuse any other Host, so *.pages.dev can't bypass the zone's WAF rules.
        SYNC_HOST = { type = "plain_text", value = local.hostname }
      }
      d1_databases = {
        (local.d1_binding) = { id = cloudflare_d1_database.sync.id }
      }
    }
    preview = {
      env_vars = {
        SYNC_PEPPER = { type = "secret_text", value = random_password.sync_pepper.result }
        # Functions refuse any other Host, so *.pages.dev can't bypass the zone's WAF rules.
        SYNC_HOST = { type = "plain_text", value = local.hostname }
      }
      d1_databases = {
        (local.d1_binding) = { id = cloudflare_d1_database.sync.id }
      }
    }
  }
}

resource "cloudflare_pages_domain" "app" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.app.name
  name         = local.hostname
}

resource "cloudflare_dns_record" "app" {
  zone_id = data.cloudflare_zone.site.zone_id
  name    = local.hostname
  type    = "CNAME"
  content = cloudflare_pages_project.app.subdomain
  proxied = true
  ttl     = 1
  comment = "Managed by Terraform (note-reading-practice, ${var.environment})"
}

# Rate limit for the sync API at the edge, before a Function (and its D1 writes) runs. A zone has one
# ruleset per phase, and staging and production share the zone, so it is managed from the production
# state only and matches both hostnames. Free plan: one rule, IP characteristic, 10 s period, 10 s
# block. Off until the API token has the zone ruleset scope (see README, "WAF rate limit").
resource "cloudflare_ruleset" "api_rate_limit" {
  count = local.is_prod && var.enable_api_waf ? 1 : 0

  zone_id     = data.cloudflare_zone.site.zone_id
  name        = "Sync API rate limit"
  description = "Managed by Terraform (note-reading-practice)"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules = [{
    description = "Limit /api/* to 60 requests per 10 s per IP"
    action      = "block"
    expression  = "starts_with(http.request.uri.path, \"/api/\") and http.host in {\"${var.app_name}.${var.zone_name}\" \"${var.app_name}-staging.${var.zone_name}\"}"
    enabled     = true
    ratelimit = {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 10
      requests_per_period = 60
      mitigation_timeout  = 10
    }
  }]
}
