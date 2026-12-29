Optional OpenTofu for the durable Cloudflare resources the Workers consume; by default a script and Wrangler commands create them. [`README.md`](./README.md) covers setup and usage, [ADR-0002](../docs/adr/0002-opentofu-wrangler-boundary.md) the ownership decision, [ADR-0003](../docs/adr/0003-opentofu-scalr.md) where runs and state live, and [`docs/specs/infra-opentofu.md`](../docs/specs/infra-opentofu.md) the full specification. This file lists only the constraints that matter while editing `infra/`.

## Ownership Boundary

- OpenTofu manages only what the Workers consume: one Hyperdrive configuration per environment and the opt-in R2 uploads bucket. Nothing else. Worker names, code, routes, custom domains, bindings, vars, secrets, and assets belong to `apps/*/wrangler.jsonc` – a `cloudflare_workers_*` or DNS resource here breaks the design, and nothing reports the conflict until a deploy overwrites something.
- The module creates the same resources as `scripts/hyperdrive.ts` and the Wrangler commands in the [file uploads recipe](../docs/recipes/file-uploads.md). A changed name or setting belongs in both.
- The handoff is manual and non-secret: the Hyperdrive ID and the R2 bucket name are pasted into `wrangler.jsonc` once per environment; `DEPLOY_HYPERDRIVE_ID` in GitHub can replace the first. A change to a handoff output is incomplete until that copy is updated.

## Layout and Naming

- The two roots stay structurally parallel: same provider constraints, same module interface, same variable and output names. A structural change to one belongs in the other.
- Their _values_ may differ on purpose. Enabling an optional resource in staging before production is a supported rollout, not drift – see [Uploads bucket](./README.md#uploads-bucket).
- Resource logic lives in `modules/cloudflare`. Each root holds its environment identity, provider and `cloud` configuration, root variables and outputs, and the module call.
- Resource values follow `{project_slug}-{environment}[-role]`. `project_slug` must match the worker name prefix in `apps/*/wrangler.jsonc`, so a project's Workers and resources share one prefix.
- Resource identifiers name the concrete thing (`cloudflare_hyperdrive_config.database`); module names describe the role (`module.edge`).

## Destroy Protection

- Keep `prevent_destroy` on the Hyperdrive configuration and the uploads bucket, and add it to any new resource that holds data or whose ID a Worker is bound to.

## Variables and Outputs

- Encode structural constraints in `validation` blocks so they fail the plan rather than the apply, and write the `error_message` as the fix rather than the rule – see `uploads_cors_origins`. Leave out what the provider already checks, and limits that depend on the Cloudflare plan. `bun infra:check` does not run them against real values, which live in Scalr.
- Inputs holding credentials are `sensitive = true` (`database_password`). Outputs are stable, non-secret identifiers only – they are committed to `wrangler.jsonc`.

## Running OpenTofu

Validate locally with the same credential-free check CI runs:

```bash
bun infra:check
```

- **Run `plan` or `apply` only when the user explicitly asks, for the environment they name.** `plan` is not harmless: Scalr executes the uploaded configuration with the workspace's real credentials and state. Show the plan and get approval before you apply it, and never pass `-auto-approve`. Otherwise use `bun infra:check`.
- Never run `destroy`, `import`, or a `state` command that writes; a person does.
- Never commit state, `.terraform/`, credentials, or `.tfvars` – state holds the database password. `infra/.gitignore` and, for remote runs, `infra/.terraformignore` exclude the usual files; do not narrow either. The `.terraformignore` at the repository root excludes everything on purpose, so that a workspace with the wrong working directory cannot upload the repository.
