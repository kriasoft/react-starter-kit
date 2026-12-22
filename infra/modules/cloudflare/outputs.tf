# The handoff to Wrangler: stable, non-secret identifiers, safe to commit to
# wrangler.jsonc.

output "hyperdrive_id" {
  description = "ID for the environment's HYPERDRIVE binding in apps/api/wrangler.jsonc."
  value       = cloudflare_hyperdrive_config.database.id
}

output "uploads_bucket_name" {
  description = "R2 uploads bucket name, or null when uploads_enabled is false."
  value       = one(cloudflare_r2_bucket.uploads[*].name)
}
