# Infrastructure

**Optional.** [OpenTofu](https://opentofu.org) for the durable Cloudflare resources the Workers depend on. By default you create them without it: [Hyperdrive](https://reactstarter.com/deployment/production-database#hyperdrive-configuration) with `bun hyperdrive:*`, and [an R2 bucket](https://reactstarter.com/recipes/file-uploads) for uploads. Until you choose OpenTofu, nothing here needs an edit or an account.

It is worth the setup when several people change infrastructure, or an audit asks who changed what:

- **Drift detection.** A plan, or a scheduled check, shows what someone changed in the dashboard.
- **Reviewable changes.** Settings are code, so a pull request shows a change before it applies. The name prefix and connection details are workspace variables.

The cost is a [Scalr](https://scalr.com) account, with a workspace and its variables per environment.

[Specification](https://reactstarter.com/specs/infra-opentofu)

## What OpenTofu owns

> **OpenTofu manages what the Workers consume. Wrangler owns the Workers.**

| OpenTofu | Wrangler (`apps/*/wrangler.jsonc`) |
| --- | --- |
| Hyperdrive configuration | Worker names, code, routes, custom domains |
| R2 uploads bucket + CORS policy (opt-in) | Service bindings, Hyperdrive binding, vars, secrets, assets |

You run OpenTofu from your terminal when infrastructure changes; application deploys never do.

## Layout

```bash
infra/
  modules/cloudflare/   # The resources
  envs/staging/         # One root = one Scalr workspace = one state
  envs/production/
```

There is no `dev` root: local development needs only a Postgres database at `DATABASE_URL`.

## Setup

Runs and state live in Scalr; [ADR-0003](https://reactstarter.com/adr/0003-opentofu-scalr) explains why. Its [Free plan](https://scalr.com/pricing) has 50 runs a month. A `plan` counts like an `apply`, so check edits with `bun infra:check` first, which runs locally.

You need a Scalr account and [OpenTofu](https://opentofu.org/docs/intro/install/) 1.13 or a later 1.x. Go through the steps for staging, and repeat them for production once staging works.

[Create the app role](https://reactstarter.com/database/#database-roles) first: `app_staging` for staging, `app_production` for production, each with its own password. If `bun hyperdrive:*` already created it with a Hyperdrive configuration, read [Adopting existing resources](#adopting-existing-resources) before you start: it changes steps 2 and 5.

**1. Create a workspace** in Scalr, named `<project_slug>-staging` or `<project_slug>-production`. Both go in the same Scalr environment. Do not leave it to `tofu init`, which creates a workspace without these settings:

| Setting | Value | Otherwise |
| --- | --- | --- |
| Configuration source | **CLI** | A linked repository starts runs on its own |
| IaC platform | **OpenTofu** | The default can be Terraform, at most 1.5 |
| Version | An exact one, such as the one `tofu version` prints | `auto` can take a new release straight to production |
| Working directory | `envs/staging` or `envs/production`, without `infra/` | The run fails: it cannot find `modules/`, or any configuration at all |
| Execution mode | **Remote**, the default | With **State storage only**, runs ignore the workspace variables below |
| Auto-apply | **Off** | A run can apply without asking |

**2. Add the workspace's variables.** Set them on the workspace: a variable of the Scalr environment would reach both. Scalr's **Terraform** type is for OpenTofu variables too.

| Variable | Type | Value |
| --- | --- | --- |
| `cloudflare_account_id` | Terraform | Your Cloudflare account ID |
| `project_slug` | Terraform | Worker name prefix in `apps/*/wrangler.jsonc`, e.g. `example` |
| `database_host` | Terraform | Neon's **unpooled** host, the one without `-pooler` |
| `database_name` | Terraform | Database name |
| `database_user` | Terraform | The [app role](https://reactstarter.com/database/#database-roles), not the owner |
| `database_password` | Terraform, **sensitive** | Its password as is, not the percent-encoded form in a connection URL |
| `CLOUDFLARE_API_TOKEN` | Shell, **sensitive** | [API token](https://dash.cloudflare.com/profile/api-tokens) with **Account → Hyperdrive → Edit**, plus **Workers R2 Storage → Edit** for uploads |

Mark every variable of the Terraform type **Final** too. Scalr then refuses a run that would override one (`declared as FINAL at a higher scope`): `unset` the `TF_VAR_*` exported in your shell. Without **Final**, the exported value wins.

`origin_connection_limit` is optional. The default suits the Workers Free plan; raise it within [your plan's limit](https://developers.cloudflare.com/hyperdrive/platform/limits/) and your database's `max_connections`.

**3. Name the workspace in the code.** In the environment's `main.tf`, set `hostname` to `<account>.scalr.io`, `organization` to the Scalr environment, and `name` to the workspace. If the environment's name contains a space, use its ID. Commit the file.

**4. Connect.** The login is needed only once per machine:

```bash
tofu login <account>.scalr.io
bun infra:staging init
```

**5. Apply:**

```bash
bun infra:staging apply
```

**6. Copy the `hyperdrive_id` output** into the `HYPERDRIVE` binding in `apps/api/wrangler.jsonc`, and commit it. Staging's binding is under `env.staging`; production's is at the top level of the file. If you keep deployment targets in GitHub instead, set [`DEPLOY_HYPERDRIVE_ID`](https://reactstarter.com/deployment/ci-cd#deployment-overrides) there, which overrides the file.

After production, **schedule drift detection** in the Scalr environment's settings, weekly for example. These runs are free. Scalr pauses the schedule of a workspace after five results in a row that nobody acted on.

## Making changes

`bun infra:<environment>` is shorthand for `tofu -chdir=infra/envs/<environment>`, so every subcommand works:

```bash
bun infra:check             # Validate both roots; no credentials or state
bun infra:staging plan      # Preview
bun infra:staging apply     # Shows the plan and asks before changing anything
```

- **Run only code you trust, `plan` included.** Both upload your working copy, uncommitted edits included, and execute it with the workspace's credentials. Never plan an unreviewed pull request; apply production from an up-to-date, clean `main`.
- **Read the plan.** An unexpected rename usually means that a `TF_VAR_*` is exported in your shell and the workspace variable is not **Final**.
- **Upgrade staging first.** Change the version in its workspace and apply, then do the same for production. `import` and `state` commands that write also need a local OpenTofu of the same minor version.

To rotate the database password, update `database_password` in the workspace and start `apply`. When it asks for approval, change the password in Postgres from another terminal, then approve at once: in between, new Hyperdrive connections fail. If the apply fails, run it again at once; if your terminal disconnects first, approve the waiting run in Scalr. Afterwards, sign in to the app to check that the API reaches its database; if it does not, rotate again with a new password. The Hyperdrive ID stays the same. Cloudflare never returns the password, so a plan cannot tell you that Postgres and Hyperdrive differ.

`prevent_destroy` makes OpenTofu refuse any plan that would delete the Hyperdrive configuration, whose ID deployed Workers use, or the uploads bucket. Deleting the whole resource block removes the protection with it, so read the plan when you refactor. To retire a bucket on purpose, see [Uploads bucket](#uploads-bucket).

The Cloudflare provider is large, and each root installs its own copy in every worktree that runs OpenTofu. To share one, set a [plugin cache](https://opentofu.org/docs/cli/config/config-file/#provider-plugin-cache) in your shell profile:

```bash
export TF_PLUGIN_CACHE_DIR="$HOME/.terraform.d/plugin-cache"
mkdir -p "$TF_PLUGIN_CACHE_DIR"
```

## Adopting existing resources

A Hyperdrive configuration that `bun hyperdrive:*` created keeps its ID when OpenTofu adopts it, so nothing needs a deploy. Do this for each environment. For step 2 of the setup, take the password from step 3 here, and do these steps instead of step 5:

1. Check with `bun wrangler hyperdrive get <hyperdrive-id>` that the name is `<project_slug>-<environment>`, and that the workspace variables match the rest.

2. Add an [`import` block](https://opentofu.org/docs/language/import/) to the environment's `main.tf`. The `tofu import` command would run locally, without the workspace's sensitive variables.

   ```hcl
   import {
     to = module.edge.cloudflare_hyperdrive_config.database
     id = "<account-id>/<hyperdrive-id>"
   }
   ```

3. Put the app role's password in `database_password`. The default setup stores it nowhere, so generate a new one with `openssl rand -hex 24`, but leave Postgres unchanged for now.

4. Run `apply`, and stop at its prompt. The plan must show one import, and nothing to create or destroy. An update of the password is expected, because Cloudflare does not return the current one. If it shows a create, the import block is missing or wrong: approving would make a second configuration.

5. Leave the prompt open, and set the same password in Postgres from another terminal. From then until the apply is done, new Hyperdrive connections fail. Paste the owner's connection string at the first prompt and the new password at the second; neither shows:

   ```bash
   read -rs OWNER_URL
   ```

   ```bash
   read -rs APP_PASSWORD
   ```

   ```bash
   psql "$OWNER_URL" <<< "ALTER ROLE app_staging PASSWORD '${APP_PASSWORD:?is empty}'"
   ```

   Use `app_production` for production, and approve the apply only if this prints `ALTER ROLE`. If the apply fails, run it again at once; if your terminal disconnects first, approve the waiting run in Scalr. Once applied, sign in to the app to check that the API reaches its database, and remove the `import` block.

From then on, change the configuration only through OpenTofu, and do not run `bun hyperdrive:*`.

For an uploads bucket, turn it on as [below](#uploads-bucket) and import `module.edge.cloudflare_r2_bucket.uploads[0]` with the ID `<account-id>/<bucket-name>/default`. Its CORS policy has no import: the plan shows it as created, which is expected, and the apply replaces the existing one. Remove the `import` block afterwards.

## Uploads bucket

The [file uploads recipe](https://reactstarter.com/recipes/file-uploads) needs an R2 bucket. To create it here, check that the workspace's Cloudflare token has the [R2 permission](#setup), and set in the environment's `main.tf`:

```hcl
module "edge" {
  source = "../../modules/cloudflare"

  # …existing arguments
  uploads_enabled      = true
  uploads_cors_origins = ["https://staging.example.com"]
}
```

Apply it, and take the bucket name from `bun infra:<environment> output uploads_bucket_name`.

OpenTofu then refuses to delete the bucket, so setting `uploads_enabled` back to `false` fails the plan. To retire it, first follow the [recipe](https://reactstarter.com/recipes/file-uploads#retire-the-bucket) until the bucket is empty. Then:

1. Set `uploads_enabled = false` in the root, and remove the bucket's `prevent_destroy` in `modules/cloudflare/main.tf`.
2. Apply once the plan destroys only that bucket and its CORS policy.
3. Restore `prevent_destroy` before any other apply: both environments share the module.

## Secrets

Hyperdrive stores the origin credentials as separate fields, so **state contains the database password**. `sensitive = true` only hides it from output. Scalr encrypts state at rest; treat any copy of it as a credential.

OpenTofu's Cloudflare token stays in the Scalr workspace and needs no Workers, route or DNS access. Deploys use [a separate one](https://reactstarter.com/deployment/ci-cd#environments). Application secrets never enter OpenTofu; set them with [`wrangler secret put`](https://reactstarter.com/deployment/cloudflare#secrets).
