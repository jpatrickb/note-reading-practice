output "project_name" {
  description = "Pages project to deploy to (wrangler pages deploy --project-name)."
  value       = cloudflare_pages_project.app.name
}

output "d1_database_name" {
  description = "D1 database for the sync API."
  value       = cloudflare_d1_database.sync.name
}

output "d1_database_id" {
  description = "D1 database ID, used to generate the wrangler config for migrations."
  value       = cloudflare_d1_database.sync.id
}

output "d1_binding" {
  description = "Binding name of the D1 database in Pages Functions (env.<name>)."
  value       = local.d1_binding
}

output "url" {
  description = "Public URL of this environment."
  value       = "https://${local.hostname}"
}
