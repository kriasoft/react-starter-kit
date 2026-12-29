# Staging environment: the shared target for app deploys from main.
#
# This file fixes the environment and the workspace that holds its state. The
# Cloudflare account and database come from that workspace's variables. See
# docs/adr/0003-opentofu-scalr.md.

terraform {
  required_version = ">= 1.13, < 2.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }

  # Replace `example` in all three. Scalr's CLI integration calls a Scalr
  # environment, which groups workspaces, an organization.
  cloud {
    hostname     = "example.scalr.io"
    organization = "example"

    workspaces {
      name = "example-staging"
    }
  }
}

# Reads CLOUDFLARE_API_TOKEN from the workspace's shell variables. Runs execute
# in Scalr, which never receives a local one.
provider "cloudflare" {}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID."
  type        = string
}

variable "project_slug" {
  description = "Resource name prefix. Match the worker name prefix in apps/*/wrangler.jsonc."
  type        = string
}

variable "database_host" {
  description = "Unpooled PostgreSQL hostname."
  type        = string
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
  description = "Password of database_user, not percent-encoded. Mark this sensitive in the workspace."
  type        = string
  sensitive   = true
}

variable "origin_connection_limit" {
  description = "Soft maximum connections Hyperdrive opens to the origin; Cloudflare may briefly exceed it, so leave headroom in the database's max_connections."
  type        = number
  default     = 20 # Workers Free maximum
}

module "edge" {
  source = "../../modules/cloudflare"

  account_id              = var.cloudflare_account_id
  project_slug            = var.project_slug
  environment             = "staging"
  database_host           = var.database_host
  database_name           = var.database_name
  database_user           = var.database_user
  database_password       = var.database_password
  origin_connection_limit = var.origin_connection_limit
}

output "hyperdrive_id" {
  description = "ID for the HYPERDRIVE binding in env.staging of apps/api/wrangler.jsonc."
  value       = module.edge.hyperdrive_id
}

output "uploads_bucket_name" {
  description = "R2 uploads bucket name, or null when uploads are not enabled."
  value       = module.edge.uploads_bucket_name
}
