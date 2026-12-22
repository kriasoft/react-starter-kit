# Infrastructure

Terraform for the durable Cloudflare resources the Workers depend on.

[Deployment docs](https://reactstarter.com/deployment/cloudflare) | [Specification](https://reactstarter.com/specs/infra-terraform)

## What Terraform owns

> **Terraform provisions what the Workers consume. Wrangler owns the Workers.**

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

Runs and state live in [HCP Terraform](https://app.terraform.io); the Free tier is enough. [ADR-0003](https://reactstarter.com/adr/0003-hcp-terraform) explains why. Set up both environments together.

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

To rotate the database password, change it in Postgres, then update `database_password` in the workspace and apply right away: until then, new Hyperdrive connections fail. The Hyperdrive ID stays the same. Cloudflare never returns the password, so a plan cannot tell you that the two differ.

`prevent_destroy` makes Terraform refuse any plan that would delete the Hyperdrive configuration, whose ID deployed Workers use, or the uploads bucket. Deleting the whole resource block removes the protection with it, so read the plan when you refactor. To retire a bucket on purpose, follow the [file uploads recipe](https://reactstarter.com/recipes/file-uploads#retire-the-bucket).

To adopt an existing resource, add an [`import` block](https://developer.hashicorp.com/terraform/language/import) to the root. The `terraform import` command runs locally, without the workspace's sensitive variables.

The Cloudflare provider is large, and each root installs its own copy in every worktree that runs Terraform. To share one, set a [plugin cache](https://developer.hashicorp.com/terraform/cli/config/config-file#provider-plugin-cache) in your shell profile. Do not run several `init`s at once against it, because Terraform does not lock the cache:

```bash
export TF_PLUGIN_CACHE_DIR="$HOME/.terraform.d/plugin-cache"
mkdir -p "$TF_PLUGIN_CACHE_DIR"
```

## Secrets

Hyperdrive stores the origin credentials as separate fields, so **state contains the database password**. `sensitive = true` only hides it from output. HCP Terraform encrypts state at rest; treat any copy of it as a credential.

Terraform's Cloudflare token stays in the HCP workspace and needs no Workers, route or DNS access. Deploys use [a separate one](https://reactstarter.com/deployment/ci-cd#environments). Application secrets never enter Terraform; set them with [`wrangler secret put`](https://reactstarter.com/deployment/cloudflare#secrets).
