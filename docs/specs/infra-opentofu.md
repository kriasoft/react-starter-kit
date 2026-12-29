# Infrastructure OpenTofu Specification

## Scope

OpenTofu is optional. A project that uses it manages the durable Cloudflare resources the workers consume in `infra/`, instead of creating them with [`bun hyperdrive:*`](../deployment/production-database.md#hyperdrive-configuration) and Wrangler. It never manages workers. See [ADR-0002](../adr/0002-opentofu-wrangler-boundary.md) for the decision.

| Owned by OpenTofu | Owned by Wrangler |
| --- | --- |
| `cloudflare_hyperdrive_config` | Worker names, code, versions, deployments |
| `cloudflare_r2_bucket` + `_cors` (opt-in) | Routes, custom domains, service bindings, vars, secrets, assets |

The uploads bucket carries its own CORS policy, because browsers reject a presigned `PUT` to a bucket without one. It allows `PUT` with `Content-Type` from `uploads_cors_origins`, which must be exact: a wildcard, path or trailing slash is rejected at plan time.

**Invariant:** no field is configured by both tools. The only values crossing the boundary are stable, non-secret resource identifiers – the Hyperdrive ID, plus the R2 bucket name when uploads are enabled.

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

One root per environment, one Scalr workspace per root. Each root fixes its environment and workspace, and so the state it writes. The resource name prefix, Cloudflare account and database come from workspace variables, so keeping those apart is up to whoever sets them.

There is no `dev` root. Local development connects to `DATABASE_URL` and provisions nothing.

There is no `preview` root either. A single shared preview environment is not per-PR isolation – concurrent pull requests would overwrite each other's deployment and share one database – and it duplicates staging's role.

## Versions

| Component  | Constraint     |
| ---------- | -------------- |
| tofu       | `>= 1.13, < 2` |
| cloudflare | `~> 5.0`       |

Version constraints live in env roots; the module declares `source` only. Lock files are committed and cover linux, macOS and Windows.

Each workspace pins an exact OpenTofu version, because Scalr's `auto` picks the newest release the constraint allows, and would try a new one on production without staging having run it.

## Hyperdrive

One configuration per environment, named `<slug>-<env>` and bound as `HYPERDRIVE` in `apps/api/`. `caching.disabled` is set explicitly because Cloudflare caches by default and does not invalidate on write.

`origin_connection_limit` is a soft maximum – Cloudflare may briefly exceed it. It defaults to 20, the Workers Free maximum, so it works on any plan. The module does not validate it: the provider enforces the minimum, and the maximum depends on the Cloudflare plan.

The origin is four variables – `database_host`, `database_name`, `database_user` and `database_password` – matching the fields Hyperdrive stores. They are not one connection URL because the password would have to be percent-encoded first, and not one object because Scalr's UI takes a plain string as is, while an object has to be written and escaped as HCL. The port is fixed at `5432`.

`database_host` is rejected at plan time if it is more than a lowercase hostname, or a Neon `-pooler` host: Hyperdrive is already the pool, and a second would compete for the same connections.

## Destroy protection

`prevent_destroy` protects both stateful resources. A replaced Hyperdrive configuration gets a new ID, which breaks deployed Workers until they are redeployed with it; `create_before_destroy` would not help, because Wrangler deploys separately. Only a changed `account_id` replaces it – renames and credential changes update it in place. The bucket holds user data, and a changed name, account or location would replace it.

## State

Scalr, via a `cloud` block – runs, state, locking and version history in one place, with no bucket to provision first. The block's `organization` is a Scalr environment. See [ADR-0003](../adr/0003-opentofu-scalr.md).

Each workspace must also set its **working directory** to `envs/<env>`. A root references `../../modules/cloudflare`, outside its own directory, and OpenTofu uploads parent directories only to the depth of that setting. The upload is therefore all of `infra/`, both environments included, and ignores `.gitignore`; `infra/.terraformignore` keeps local state, variable files and saved plans out of it. With `infra/envs/<env>` the upload would start at the repository root, where another `.terraformignore` excludes everything.

**State is credential-bearing.** Hyperdrive stores the origin password as a discrete field, so it is written to state. `sensitive = true` hides values from output; it does not encrypt them. Scalr encrypts state at rest and keeps a version history. Rolling back to an earlier version restores only the state, not the resources or the password in Postgres.

## Credentials

Runs execute in Scalr, which supplies these from the workspace. The two kinds behave differently under a CLI-driven run: a local `TF_VAR_*` overrides an OpenTofu variable for that run unless the workspace marks it **Final**, while no other environment variable reaches the run, so the provider token can only come from Scalr.

| Kind                | Supplied as                                     |
| ------------------- | ----------------------------------------------- |
| Cloudflare provider | `CLOUDFLARE_API_TOKEN` workspace shell variable |
| Origin database     | `database_*` workspace variables                |
| Application secrets | `wrangler secret put` – never OpenTofu          |

The Cloudflare token needs **Account → Hyperdrive → Edit**, plus **Account → Workers R2 Storage → Edit** only when the uploads bucket is enabled. It needs no zone or worker scopes.

GitHub holds no credential for OpenTofu. The worker-deploy workflow has its own Cloudflare token, from the **Edit Cloudflare Workers** template, which grants the worker and route permissions OpenTofu deliberately lacks.

## Naming

Resource values use `{project_slug}-{environment}[-role]`. `project_slug` must match the worker name prefix in `apps/*/wrangler.jsonc`.

Resource identifiers name the concrete thing (`cloudflare_hyperdrive_config.database`); module names describe the architectural role (`module.edge`).

## Checks

CI runs `bun infra:check`: `tofu fmt -check`, then `init -backend=false -lockfile=readonly` and `validate` for each root. It never contacts Scalr, so it needs no credentials. `-lockfile=readonly` means a provider change has to arrive as a reviewed lock-file diff; Dependabot proposes one for both roots together.

CI never plans. Scalr executes the configuration it is handed with the workspace's variables and state, so planning an unmerged branch would run it against real credentials. `plan` and `apply` are run by a person, from a terminal.

Between changes, Scalr's scheduled drift detection compares the resources with the state. It cannot see a changed database password, which Cloudflare never returns.
