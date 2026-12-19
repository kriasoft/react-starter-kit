# Outputs are the handoff to Wrangler: IDs are stable and non-secret, so they
# are safe to print, commit into wrangler.jsonc, and read from CI.

output "hyperdrive_id" {
  description = "Hyperdrive ID for the matching environment block of apps/api/wrangler.jsonc."
  value       = cloudflare_hyperdrive_config.database.id
}

output "uploads_bucket_name" {
  description = "R2 uploads bucket name, or null when uploads_enabled is false."
  value       = one(cloudflare_r2_bucket.uploads[*].name)
}
