# Durable Cloudflare resources that the Workers consume. The Workers themselves
# belong to Wrangler; managing them here too would make each tool undo the
# other's changes. See docs/adr/0002-terraform-wrangler-boundary.md.

terraform {
  required_providers {
    cloudflare = {
      source = "cloudflare/cloudflare"
    }
  }
}

# The pool the API worker connects through. Deployed Workers are bound to its ID,
# so replacing it breaks them until the new ID is deployed. Renaming it and
# rotating the password both update it in place.
resource "cloudflare_hyperdrive_config" "database" {
  account_id = var.account_id
  name       = "${var.project_slug}-${var.environment}"

  origin = {
    scheme   = "postgres"
    host     = var.database_host
    port     = 5432
    database = var.database_name
    user     = var.database_user
    password = var.database_password
  }

  origin_connection_limit = var.origin_connection_limit

  # Cloudflare caches query results unless told not to, and a write does not
  # invalidate them, so session and role checks could read stale rows.
  caching = {
    disabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Object storage for user uploads. Off by default – turn it on when you follow
# the file uploads recipe (docs/recipes/file-uploads.md).
#
# Protected because it holds user data: once created, turning uploads off or
# changing the name or location fails the plan instead of deleting the bucket.
resource "cloudflare_r2_bucket" "uploads" {
  count = var.uploads_enabled ? 1 : 0

  account_id = var.account_id
  name       = "${var.project_slug}-${var.environment}-uploads"
  location   = var.uploads_location_hint

  lifecycle {
    prevent_destroy = true
  }
}

# Without a CORS policy, browsers refuse even a correctly signed upload. PUT
# only, because files are read back through the API worker.
resource "cloudflare_r2_bucket_cors" "uploads" {
  count = var.uploads_enabled ? 1 : 0

  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.uploads[0].name

  rules = [{
    allowed = {
      origins = var.uploads_cors_origins
      methods = ["PUT"]
      headers = ["content-type"]
    }
    max_age_seconds = 3600
  }]
}
