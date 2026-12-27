# ADR-0002 A script creates Hyperdrive, Terraform is optional

## Context

The Workers consume a few durable Cloudflare resources: one Hyperdrive configuration per environment and, for file uploads, an R2 bucket. They are created once and rarely change. Terraform can manage them, but its shared state holds the database password, so it needs a hosted backend: an account, and a workspace with its variables per environment, before the first deploy.

Terraform and Wrangler can also both configure a Worker. When both do, each undoes the other's settings.

## Decision

By default, `scripts/hyperdrive.ts` creates the Hyperdrive configuration with its database role, and Wrangler commands create the bucket, so a first deploy needs no account or state for infrastructure.

Hyperdrive gets a script because Postgres and Cloudflare must receive the same password, and neither returns it. By hand, that means a secret held in a shell between commands, which coding agents cannot do, and passed as an argument that other processes can see. So the script calls the Cloudflare API itself, with Wrangler's login.

`infra/` holds the same resources in Terraform, for teams that want drift detection and reviewable changes. Its module, the script and the commands use the same names and settings, so a team can adopt what they created without a new Hyperdrive ID.

Wrangler always owns everything about the Workers, including routes and the public hostname. No field is managed by both tools: once Terraform manages a resource, change it only there. The [infrastructure spec](../specs/infra-terraform.md#scope) lists what falls on each side.

The hostname is a Wrangler [Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), because the `site` worker is the origin for all of it. Wrangler creates the DNS record and certificate, so Terraform needs no zone permissions.

Only stable, non-secret identifiers go into `wrangler.jsonc`: the Hyperdrive ID and, when uploads are enabled, the R2 bucket name.

## Alternatives

- **Terraform required** – reproducible and drift-checked from the start, but most of the first deploy becomes Terraform setup, for one resource per environment.
- **No Terraform at all** – less to maintain, but teams that need reviewable infrastructure would each have to write the module themselves.
- **Documented `psql` and Wrangler commands instead of the script** – no code to maintain, but a mistake between two of them leaves the API without database access.
- **A script that also writes the ID, migrates and deploys** – fewer steps, but it would hide the points where a person should look at the target.
- **Terraform deploys Workers too** – every application deploy becomes an infrastructure apply, and the Wrangler config has to be repeated in Terraform.
- **Plain routes on a placeholder DNS record** – something would have to create the record before Wrangler could attach a route.

## Consequences

- Application deploys never run Terraform. The identifiers are copied by hand, once per environment, into `wrangler.jsonc` or the GitHub variables that override it.
- Without Terraform, nothing reports a setting changed in the dashboard until someone runs `bun hyperdrive:<environment>`, which refuses a configuration that points to another database or caches queries.
- The settings exist twice, in the script or the docs and in the module, and must change together.
