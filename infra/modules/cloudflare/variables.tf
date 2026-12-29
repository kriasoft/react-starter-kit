variable "account_id" {
  description = "Cloudflare account ID."
  type        = string
}

variable "project_slug" {
  description = "Resource name prefix. Match the worker name prefix in apps/*/wrangler.jsonc (\"example\" for example-api)."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?$", var.project_slug))
    error_message = "project_slug must be lowercase alphanumeric with inner hyphens, e.g. \"acme-app\"."
  }

  # R2 bucket names cap at 63 characters and the longest generated name is
  # "<slug>-production-uploads" (19 characters of suffix). Fail here rather
  # than in the provider once uploads are switched on.
  validation {
    condition     = length(var.project_slug) <= 44
    error_message = "project_slug must be 44 characters or fewer so generated resource names stay within Cloudflare's limits."
  }
}

variable "environment" {
  description = "Environment name, hard-coded by each root."
  type        = string
}

variable "database_host" {
  description = "Unpooled PostgreSQL hostname."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9.-]+$", var.database_host))
    error_message = "database_host must be a lowercase hostname only, without a scheme, credentials, port or path."
  }

  # Hyperdrive is itself the connection pool. Neon's pooled endpoint would stack
  # a second one competing for the same connection budget.
  validation {
    condition     = !strcontains(var.database_host, "-pooler.")
    error_message = "Use Neon's unpooled host with Hyperdrive: remove \"-pooler\" from the hostname."
  }
}

variable "database_name" {
  description = "PostgreSQL database name."
  type        = string
}

variable "database_user" {
  description = "PostgreSQL role the API worker connects as."
  type        = string
}

variable "database_password" {
  description = "Password of database_user, not percent-encoded."
  type        = string
  sensitive   = true
}

# Not validated here: the provider enforces the minimum of 5, and the maximum
# depends on the Cloudflare plan.
variable "origin_connection_limit" {
  description = "Soft maximum connections Hyperdrive opens to the origin; Cloudflare may briefly exceed it, so leave headroom in the database's max_connections."
  type        = number
}

variable "uploads_enabled" {
  description = "Provision R2 storage for user uploads (bucket plus CORS policy). See infra/README.md#uploads-bucket."
  type        = bool
  default     = false
}

variable "uploads_location_hint" {
  description = "Optional R2 location hint (wnam, enam, weur, eeur, apac, oc). Null lets Cloudflare choose. Ignored once the bucket exists."
  type        = string
  default     = null

  # No default region, because it would quietly apply to every clone.
  validation {
    condition     = var.uploads_location_hint == null || contains(["wnam", "enam", "weur", "eeur", "apac", "oc"], var.uploads_location_hint)
    error_message = "uploads_location_hint must be one of wnam, enam, weur, eeur, apac, oc - or null to let Cloudflare choose."
  }
}

variable "uploads_cors_origins" {
  description = "Origins allowed to upload directly to the bucket, e.g. [\"https://example.com\"]. Required when uploads_enabled is true."
  type        = list(string)
  default     = []

  # An empty list would deploy a bucket that rejects every browser upload, which
  # surfaces as an opaque CORS failure rather than an OpenTofu error.
  validation {
    condition     = !var.uploads_enabled || length(var.uploads_cors_origins) > 0
    error_message = "Set uploads_cors_origins to your application origin(s) when uploads_enabled is true, or browsers cannot upload to the bucket."
  }

  # R2 compares origins as exact strings, so a trailing slash or path would never
  # match. A wildcard would let any site upload with a presigned URL.
  validation {
    condition     = alltrue([for origin in var.uploads_cors_origins : can(regex("^https?://[a-z0-9.-]+(:[0-9]+)?$", origin))])
    error_message = "List exact origins such as \"https://example.com\", without a wildcard, path or trailing slash."
  }
}
