# Infrastructure

**Optional.** Terraform for the durable Cloudflare resources the Workers depend on. By default you create them without it: [Hyperdrive](https://reactstarter.com/deployment/production-database#hyperdrive-configuration) with `bun hyperdrive:*`, and [an R2 bucket](https://reactstarter.com/recipes/file-uploads) for uploads. Until you choose Terraform, nothing here needs an edit or an account.

It is worth the setup when several people change infrastructure, or an audit asks who changed what:

- **Drift detection.** A plan shows what someone changed in the dashboard.
- **Reviewable changes.** Settings are code, so a pull request shows a change before it applies. The name prefix and connection details are workspace variables.

The cost is an HCP Terraform account, with a workspace and its variables per environment.

[Specification](https://reactstarter.com/specs/infra-terraform)

## What Terraform owns

> **Terraform manages what the Workers consume. Wrangler owns the Workers.**

| Terraform | Wrangler (`apps/*/wrangler.jsonc`) |
| --- | --- |
| Hyperdrive configuration | Worker names, code, routes, custom domains |
| R2 uploads bucket + CORS policy (opt-in) | Service bindings, Hyperdrive binding, vars, secrets, assets |

You run Terraform from your terminal when infrastructure changes; application deploys never do.

## Layout

```bash
infra/
  modules/cloudflare/   # The resources
  envs/staging/         # One root = one HCP Terraform workspace = one state
  envs/production/
```

There is no `dev` root: local development needs only a Postgres database at `DATABASE_URL`.

## Setup

Runs and state live in [HCP Terraform](https://app.terraform.io); the Free tier is enough. [ADR-0003](https://reactstarter.com/adr/0003-hcp-terraform) explains why. Set up both environments together. If you already created a Hyperdrive configuration or a bucket, [adopt it](#adopting-existing-resources) in the first apply. Otherwise, [create the app role](https://reactstarter.com/database/#database-roles) for each first.

**1. Name the workspaces.** Create an HCP Terraform organization. In both `infra/envs/*/main.tf` files, set `organization` to its name and replace the `example` prefix of the workspace name, keeping `-staging` and `-production`. Commit both files.

**2. Create them.** You need Terraform 1.12 or later:

```bash
terraform login
bun infra:staging init
bun infra:production init
```

If you connect a workspace that already exists, check that it runs Terraform 1.12 or later and has no version control link, which would block applies from the CLI.

**3. Configure each workspace** in HCP Terraform, under **Settings → General**:

| Setting | Value | Otherwise |
| --- | --- | --- |
| Execution Mode | **Remote** | Local mode ignores the workspace variables below |
| Terraform Working Directory | `envs/staging` or `envs/production`, without `infra/` | The run cannot find `modules/`, or uploads too much |

> The working directory also decides what a run uploads: with `envs/staging`, that is `infra/`, minus what `.terraformignore` excludes. With `infra/envs/staging` it would be the whole repository, `.env.local` included. Check the setting before the first run, because Terraform uploads without asking.

**4. Add each workspace's variables**, in its **Variables** tab:

| Variable | Category | Value |
| --- | --- | --- |
| `cloudflare_account_id` | Terraform | Your Cloudflare account ID |
| `project_slug` | Terraform | Worker name prefix in `apps/*/wrangler.jsonc`, e.g. `example` |
| `database_host` | Terraform | Neon's **unpooled** host, the one without `-pooler` |
| `database_name` | Terraform | Database name |
| `database_user` | Terraform | The [app role](https://reactstarter.com/database/#database-roles), not the owner |
| `database_password` | Terraform, **sensitive** | Its password as is, not the percent-encoded form in a connection URL |
| `CLOUDFLARE_API_TOKEN` | Environment, **sensitive** | [API token](https://dash.cloudflare.com/profile/api-tokens) with **Account → Hyperdrive → Edit**, plus **Workers R2 Storage → Edit** for uploads |

`origin_connection_limit` is optional. The default suits the Workers Free plan; raise it within [your plan's limit](https://developers.cloudflare.com/hyperdrive/platform/limits/) and your database's `max_connections`.

**5. Apply both:**

```bash
bun infra:staging apply &&
  bun infra:production apply
```

**6. Copy each `hyperdrive_id` output** into the `HYPERDRIVE` binding in `apps/api/wrangler.jsonc`, and commit them together. Staging's binding is under `env.staging`; production's is at the top level of the file.

## Making changes

`bun infra:<environment>` is shorthand for `terraform -chdir=infra/envs/<environment>`, so every subcommand works:

```bash
bun infra:check             # Validate both roots; no credentials or state
bun infra:staging plan      # Preview
bun infra:staging apply     # Shows the plan and asks before changing anything
```

- **Run only code you trust, `plan` included.** Both upload your working copy, uncommitted edits included, and execute it with the workspace's credentials. Never plan an unreviewed pull request; apply production from an up-to-date, clean `main`.
- **Read the plan.** A local `TF_VAR_*` overrides the workspace variable of the same name, so an unexpected rename usually means one is exported in your shell.

To rotate the database password, update `database_password` in the workspace and start `apply`. When it asks for approval, change the password in Postgres from another terminal, then approve at once: in between, new Hyperdrive connections fail. The Hyperdrive ID stays the same. Cloudflare never returns the password, so a plan cannot tell you that Postgres and Hyperdrive differ.

`prevent_destroy` makes Terraform refuse any plan that would delete the Hyperdrive configuration, whose ID deployed Workers use, or the uploads bucket. Deleting the whole resource block removes the protection with it, so read the plan when you refactor. To retire a bucket on purpose, see [Uploads bucket](#uploads-bucket).

The Cloudflare provider is large, and each root installs its own copy in every worktree that runs Terraform. To share one, set a [plugin cache](https://developer.hashicorp.com/terraform/cli/config/config-file#provider-plugin-cache) in your shell profile. Do not run several `init`s at once against it, because Terraform does not lock the cache:

```bash
export TF_PLUGIN_CACHE_DIR="$HOME/.terraform.d/plugin-cache"
mkdir -p "$TF_PLUGIN_CACHE_DIR"
```

## Adopting existing resources

A Hyperdrive configuration that `bun hyperdrive:*` created keeps its ID when Terraform adopts it, so nothing needs a deploy. Do this for each environment, instead of step 5 of the setup:

1. Check with `bun wrangler hyperdrive get <hyperdrive-id>` that the name is `<project_slug>-<environment>`, and that the workspace variables match the rest.

2. Add an [`import` block](https://developer.hashicorp.com/terraform/language/import) to the environment's `main.tf`. The `terraform import` command would run locally, without the workspace's sensitive variables.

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

   Use `app_production` for production, and approve the apply only if this prints `ALTER ROLE`. Once applied, remove the `import` block.

From then on, change the configuration only through Terraform, and do not run `bun hyperdrive:*`.

For an uploads bucket, turn it on as [below](#uploads-bucket) and import `module.edge.cloudflare_r2_bucket.uploads[0]` with the ID `<account-id>/<bucket-name>/default`. Its CORS policy has no import: the plan shows it as created, which is expected, and the apply replaces the existing one.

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

Apply it, and take the bucket name from `bun infra:staging output uploads_bucket_name`.

Terraform then refuses to delete the bucket, so setting `uploads_enabled` back to `false` fails the plan. To retire it, first follow the [recipe](https://reactstarter.com/recipes/file-uploads#retire-the-bucket) until the bucket is empty. Then:

1. Set `uploads_enabled = false` in the root, and remove the bucket's `prevent_destroy` in `modules/cloudflare/main.tf`.
2. Apply once the plan destroys only that bucket and its CORS policy.
3. Restore `prevent_destroy` before any other apply: both environments share the module.

## Secrets

Hyperdrive stores the origin credentials as separate fields, so **state contains the database password**. `sensitive = true` only hides it from output. HCP Terraform encrypts state at rest; treat any copy of it as a credential.

Terraform's Cloudflare token stays in the HCP workspace and needs no Workers, route or DNS access. Deploys use [a separate one](https://reactstarter.com/deployment/ci-cd#environments). Application secrets never enter Terraform; set them with [`wrangler secret put`](https://reactstarter.com/deployment/cloudflare#secrets).
