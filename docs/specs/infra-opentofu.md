# Infrastructure OpenTofu Specification

## Scope

OpenTofu is optional. A project that uses it manages the durable Cloudflare resources the workers consume in `infra/`, instead of creating them with [`bun hyperdrive:*`](../deployment/production-database.md#hyperdrive-configuration) and Wrangler. It never manages workers. See [ADR-0002](../adr/0002-opentofu-wrangler-boundary.md) for the decision.

| Owned by OpenTofu | Owned by Wrangler |
| --- | --- |
| `cloudflare_hyperdrive_config` | Worker names, code, versions, deployments |
| `cloudflare_r2_bucket` + `_cors` (opt-in) | Routes, custom domains, bindings, vars, secrets, assets |

The uploads bucket carries its own CORS policy, because browsers reject a presigned `PUT` to a bucket without one. It allows `PUT` with `Content-Type` from `uploads_cors_origins`. Enabling uploads requires at least one origin, and each must be exact: a wildcard, path or trailing slash is rejected at plan time.

**Invariant:** no field is configured by both tools. The only values crossing the boundary are stable, non-secret resource identifiers – the Hyperdrive ID, plus the R2 bucket name when uploads are enabled.

**Parity:** the module uses the same names and settings as `scripts/hyperdrive.ts` and the [file uploads recipe](../recipes/file-uploads.md), so that a project can adopt what those created. Change them together.

**Non-goals:** worker deployment, DNS, multi-region orchestration, blue-green deploys, autoscaling.

Two workspaces with a few resources each also do without:

- **Scalr managed by its own provider** – another root, state and admin token to create two workspaces once.
- **VCS-driven runs** – each pull request would spend the run quota, and execute unreviewed code with the workspace's credentials.
- **Policies, run triggers, self-hosted agents** – made for many workspaces and teams.
- **Terragrunt, a module registry, one parameterized root** – two short roots and one local module show in a diff what each environment gets.
- **Database roles in OpenTofu** – the workspace would hold the owner's credentials, not only the app role's.

## Layout

```bash
infra/
  modules/cloudflare/   # Resources, validation, naming
  envs/{staging,production}/
```

One root per environment, one Scalr workspace per root. Each root fixes its environment and workspace, and so the state it writes. The two roots differ only in those and in values, such as uploads enabled in staging first.

The Cloudflare account, `project_slug` and database come from variables set on each workspace, not on the Scalr environment, which would reach both. Nothing checks that the two workspaces name different databases.

There is no `dev` root. Local development connects to `DATABASE_URL` and provisions nothing.

There is no `preview` root either. A single shared preview environment is not per-PR isolation – concurrent pull requests would overwrite each other's deployment and share one database – and it duplicates staging's role.

## Versions

Version constraints live in env roots; the module declares `source` only. Lock files are committed and cover linux, macOS and Windows.

Each workspace pins an exact OpenTofu version, because Scalr's `auto` picks the newest release the constraint allows, and would try a new one on production without staging having run it.

## Hyperdrive

One configuration per environment, named `<slug>-<env>` and bound as `HYPERDRIVE` in `apps/api/`. `caching.disabled` is set explicitly because Cloudflare caches by default and does not invalidate on write.

`origin_connection_limit` is a soft maximum – Cloudflare may briefly exceed it. It defaults to 20, the Workers Free maximum, so every Cloudflare plan accepts it; the database's `max_connections` needs headroom above it. The module does not validate it: the provider enforces the minimum, and the maximum depends on the Cloudflare plan.

The origin is four variables – `database_host`, `database_name`, `database_user` and `database_password` – matching the fields Hyperdrive stores. They are not one connection URL because the password would have to be percent-encoded first, and not one object because Scalr's UI takes a plain string as is, while an object has to be written and escaped as HCL. The port is fixed at `5432`.

`database_host` must be a lowercase hostname without a scheme, port or path. Neon's `-pooler` host is rejected too: Hyperdrive is already the pool, and a second would compete for the same connections.

## Destroy protection

`prevent_destroy` makes OpenTofu refuse a plan that deletes or replaces the Hyperdrive configuration or the uploads bucket. Removing the resource block removes the protection with it.

A replaced Hyperdrive configuration gets a new ID, which breaks deployed Workers until they are redeployed with it; `create_before_destroy` would not help, because Wrangler deploys separately. Only a changed `account_id` replaces it – renames and credential changes update it in place.

The bucket holds user data. A changed name or account would replace it, and `uploads_enabled = false` would delete it. A new location hint does nothing once the bucket exists.

## State

Scalr, via a `cloud` block – runs, state, locking and version history in one place, with no bucket to provision first. The block's `organization` is a Scalr environment. See [ADR-0003](../adr/0003-opentofu-scalr.md).

Each workspace must set its **working directory** to `envs/<env>`. A root references `../../modules/cloudflare`, outside its own directory, and OpenTofu uploads parent directories only to the depth of that setting. The upload is therefore all of `infra/`, both environments included. OpenTofu does not read `.gitignore`, so `infra/.terraformignore` keeps out `.env*`, local state, variable files and saved plans. With `infra/envs/<env>` the upload would start at the repository root and include `.env.*.local`; the `.terraformignore` there excludes everything on purpose, so the run fails instead.

**State is credential-bearing.** Hyperdrive stores the origin password as a discrete field, so it is written to state. `sensitive = true` hides values from output; it does not encrypt them. Scalr encrypts state at rest. Rolling back to an earlier version restores only the state, not the resources or the password in Postgres.

## Credentials

| Kind | Supplied as |
| --- | --- |
| Cloudflare provider | `CLOUDFLARE_API_TOKEN` workspace shell variable, sensitive |
| Origin database | `database_*` workspace variables, `database_password` sensitive |
| Application secrets | `wrangler secret put` – never OpenTofu |

Runs execute in Scalr. Of the local environment, only `TF_VAR_*` reaches a run, so the provider token can only come from the workspace. A local `TF_VAR_*` would override a workspace variable, so each one is marked **Final**: Scalr then refuses the run.

The Cloudflare token needs **Account → Hyperdrive → Edit**, plus **Account → Workers R2 Storage → Edit** only when the uploads bucket is enabled. It needs no zone or worker scopes.

GitHub holds no credential for OpenTofu. The worker-deploy workflow has its own Cloudflare token, from the **Edit Cloudflare Workers** template, which grants the worker and route permissions OpenTofu deliberately lacks.

## Naming

Resource names follow `{project_slug}-{environment}[-role]`. `project_slug` must match the worker name prefix in `apps/*/wrangler.jsonc`. It is limited to 44 characters, so that `-production-uploads` fits R2's 63-character limit; a longer suffix needs a lower limit.

Resource identifiers name the concrete thing (`cloudflare_hyperdrive_config.database`); module names describe the architectural role (`module.edge`).

## Checks

CI runs `bun infra:check`: `tofu fmt -check`, then `init -backend=false -lockfile=readonly` and `validate` for each root. It never contacts Scalr, so it needs no credentials, but cannot check the workspace's settings or values. `-lockfile=readonly` fails it when a provider change is missing from the lock file; Dependabot updates both roots in one pull request.

CI never plans. Scalr executes the configuration it is handed with the workspace's variables and state, so planning an unmerged branch would run it against real credentials. `plan` and `apply` are started from a terminal, by a person or at their request.

Between changes, Scalr's scheduled drift detection compares the resources with the state. It cannot see a changed database password, which Cloudflare never returns.
