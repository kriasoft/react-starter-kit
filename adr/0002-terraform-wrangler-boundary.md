---
url: /adr/0002-terraform-wrangler-boundary.md
---
# ADR-0002 Terraform provisions dependencies, Wrangler owns Workers

## Context

Terraform and Wrangler can both configure a Worker. When both do, each undoes the other's settings.

## Decision

Terraform provisions only what the Workers consume; Wrangler owns everything about the Workers, including routes and the public hostname. No field is managed by both. The [infrastructure spec](/specs/infra-terraform#scope) lists what falls on each side.

The hostname is a Wrangler [Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), because the `site` worker is the origin for all of it. Wrangler creates the DNS record and certificate, so Terraform needs no zone permissions.

Only stable, non-secret identifiers cross the boundary: the Hyperdrive ID and, when uploads are enabled, the R2 bucket name.

## Alternatives

* **Terraform deploys Workers too** – every application deploy becomes an infrastructure apply, and the Wrangler config has to be repeated in Terraform.
* **No Terraform, only `wrangler hyperdrive create`** – simpler to set up, but loses reproducibility and drift detection for the resource that holds the database credentials.
* **Plain routes on a placeholder DNS record** – Terraform would have to create the record before Wrangler could attach a route.

## Consequences

Application deploys never run Terraform. The identifiers are copied into `wrangler.jsonc` by hand, once per environment.
