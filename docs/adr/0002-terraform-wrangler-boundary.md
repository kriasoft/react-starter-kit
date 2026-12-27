# ADR-0002 Wrangler creates dependencies, Terraform is optional

## Context

The Workers consume a few durable Cloudflare resources: one Hyperdrive configuration per environment and, for file uploads, an R2 bucket. They are created once and rarely change. Terraform can manage them, but its shared state holds the database password, so it needs a hosted backend: an account, and a workspace with its variables per environment, before the first deploy.

Terraform and Wrangler can also both configure a Worker. When both do, each undoes the other's settings.

## Decision

The documented default creates the resources with Wrangler commands, so a first deploy needs no account or state for infrastructure. `infra/` holds the same resources in Terraform, for teams that want drift detection and reviewable changes. Its module and the commands use the same names and settings, so a team can adopt what Wrangler created without a new Hyperdrive ID.

Wrangler always owns everything about the Workers, including routes and the public hostname. No field is managed by both tools: once Terraform manages a resource, change it only there. The [infrastructure spec](../specs/infra-terraform.md#scope) lists what falls on each side.

The hostname is a Wrangler [Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), because the `site` worker is the origin for all of it. Wrangler creates the DNS record and certificate, so Terraform needs no zone permissions.

Only stable, non-secret identifiers go into `wrangler.jsonc`: the Hyperdrive ID and, when uploads are enabled, the R2 bucket name.

## Alternatives

- **Terraform required** – reproducible and drift-checked from the start, but most of the first deploy becomes Terraform setup, for one resource per environment.
- **No Terraform at all** – less to maintain, but teams that need reviewable infrastructure would each have to write the module themselves.
- **A setup script around the Wrangler commands** – hides a handful of commands, and has to handle credentials and partial failures itself.
- **Terraform deploys Workers too** – every application deploy becomes an infrastructure apply, and the Wrangler config has to be repeated in Terraform.
- **Plain routes on a placeholder DNS record** – something would have to create the record before Wrangler could attach a route.

## Consequences

- Application deploys never run Terraform. The identifiers are copied into `wrangler.jsonc` by hand, once per environment.
- Without Terraform, nothing reports a setting changed in the dashboard. The one that matters most is query caching, which must stay off.
- Wrangler takes the database password only as an argument, so other processes on the machine can see it while the command runs.
- The settings exist twice, in the docs and in the module, and must change together.
