# Infrastructure Terraform Specification

## Scope

Terraform is optional. A project that uses it manages the durable Cloudflare resources the workers consume in `infra/`, instead of creating them with [`bun hyperdrive:*`](../deployment/production-database.md#hyperdrive-configuration) and Wrangler. It never manages workers. See [ADR-0002](../adr/0002-terraform-wrangler-boundary.md) for the decision.

| Owned by Terraform | Owned by Wrangler |
| --- | --- |
| `cloudflare_hyperdrive_config` | Worker names, code, versions, deployments |
| `cloudflare_r2_bucket` + `_cors` (opt-in) | Routes, custom domains, service bindings, vars, secrets, assets |

The uploads bucket carries its own CORS policy, because browsers reject a presigned `PUT` to a bucket without one. It allows `PUT` with `Content-Type` from `uploads_cors_origins`, which must be exact: a wildcard, path or trailing slash is rejected at plan time.

**Invariant:** no field is configured by both tools. The only values crossing the boundary are stable, non-secret resource identifiers – the Hyperdrive ID, plus the R2 bucket name when uploads are enabled.

**Non-goals:** worker deployment, DNS, multi-region orchestration, blue-green deploys, autoscaling.

## Layout

```bash
infra/
  modules/cloudflare/   # Resources, validation, naming
  envs/{staging,production}/
```

One root per environment, one HCP Terraform workspace per root. Each root fixes its environment and workspace, and so the state it writes. The resource name prefix, Cloudflare account and database come from workspace variables, so keeping those apart is up to whoever sets them.

There is no `dev` root. Local development connects to `DATABASE_URL` and provisions nothing.

There is no `preview` root either. A single shared preview environment is not per-PR isolation – concurrent pull requests would overwrite each other's deployment and share one database – and it duplicates staging's role.

## Versions

| Component  | Constraint     |
| ---------- | -------------- |
| terraform  | `>= 1.12, < 2` |
| cloudflare | `~> 5.0`       |

Version constraints live in env roots; the module declares `source` only. Lock files are committed and cover linux, macOS and Windows.

## Hyperdrive

One configuration per environment, named `<slug>-<env>` and bound as `HYPERDRIVE` in `apps/api/`. `caching.disabled` is set explicitly because Cloudflare caches by default and does not invalidate on write.

`origin_connection_limit` is a soft maximum – Cloudflare may briefly exceed it. It defaults to 20, the Workers Free maximum, so it works on any plan. The module does not validate it: the provider enforces the minimum, and the maximum depends on the Cloudflare plan.

The origin is four variables – `database_host`, `database_name`, `database_user` and `database_password` – matching the fields Hyperdrive stores. They are not one connection URL because Terraform cannot decode percent-encoded credentials, and not one object because the HCP UI takes a plain string as is, while an object has to be written and escaped as HCL. The port is fixed at `5432`.

`database_host` is rejected at plan time if it is more than a lowercase hostname, or a Neon `-pooler` host: Hyperdrive is already the pool, and a second would compete for the same connections.

## Destroy protection

`prevent_destroy` protects both stateful resources. A replaced Hyperdrive configuration gets a new ID, which breaks deployed Workers until they are redeployed with it; `create_before_destroy` would not help, because Wrangler deploys separately. Only a changed `account_id` replaces it – renames and credential changes update it in place. The bucket holds user data, and a changed name, account or location would replace it.

## State

HCP Terraform, via a `cloud` block – runs, state, locking and version history in one place, with no bucket to provision first. See [ADR-0003](../adr/0003-hcp-terraform.md).

Each workspace must also set **Terraform Working Directory** to `envs/<env>`. A root references `../../modules/cloudflare`, outside its own directory, and Terraform uploads parent directories only to the depth of that setting. The upload is therefore all of `infra/`, both environments included, and ignores `.gitignore`; `infra/.terraformignore` keeps local state, variable files and saved plans out of it.

**State is credential-bearing.** Hyperdrive stores the origin password as a discrete field, so it is written to state. `sensitive = true` hides values from output; it does not encrypt them. HCP Terraform encrypts state at rest and keeps a version history.

## Credentials

Runs execute in HCP Terraform, which supplies these from the workspace. The two kinds behave differently under a CLI-driven run: a Terraform variable is a default that a local `TF_VAR_*` overrides for that run, while no other environment variable reaches the run, so the provider token can only come from the workspace.

| Kind                | Supplied as                                      |
| ------------------- | ------------------------------------------------ |
| Cloudflare provider | `CLOUDFLARE_API_TOKEN` workspace environment var |
| Origin database     | `database_*` workspace variables                 |
| Application secrets | `wrangler secret put` – never Terraform          |

The Cloudflare token needs **Account → Hyperdrive → Edit**, plus **Account → Workers R2 Storage → Edit** only when the uploads bucket is enabled. It needs no zone or worker scopes.

GitHub holds no Terraform credential. The worker-deploy workflow has its own Cloudflare token, from the **Edit Cloudflare Workers** template, which grants the worker and route permissions Terraform deliberately lacks.

Setting a workspace's execution mode to **Local** stores state remotely but runs Terraform on the caller's machine; HCP then ignores workspace variables, so values come from `TF_VAR_*` or a gitignored `terraform.tfvars`.

## Naming

Resource values use `{project_slug}-{environment}[-role]`. `project_slug` must match the worker name prefix in `apps/*/wrangler.jsonc`.

Resource identifiers name the concrete thing (`cloudflare_hyperdrive_config.database`); module names describe the architectural role (`module.edge`).

## Checks

CI runs `bun infra:check`: `terraform fmt -check`, then `init -backend=false -lockfile=readonly` and `validate` for each root. It never contacts HCP, so it needs no credentials. `-lockfile=readonly` means a provider change has to arrive as a reviewed lock-file diff; Dependabot proposes one for both roots together.

CI never plans. HCP executes the configuration it is handed with the workspace's variables and state, so planning an unmerged branch would run it against real credentials. `plan` and `apply` are run by a person, from a terminal.
