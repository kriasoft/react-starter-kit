# Infrastructure

Terraform for the durable Cloudflare resources the Workers depend on.

[Deployment docs](https://reactstarter.com/deployment/cloudflare) | [CI/CD](https://reactstarter.com/deployment/ci-cd)

## What Terraform owns

One rule governs everything here:

> **Terraform provisions what the Workers consume. Wrangler owns the Workers.**

| Terraform | Wrangler (`apps/*/wrangler.jsonc`) |
| --- | --- |
| Hyperdrive configuration | Worker names, code, routes, custom domains |
| R2 uploads bucket + CORS policy (opt-in) | Service bindings, Hyperdrive binding, vars, secrets, assets |

Nothing appears in both columns, so `terraform apply` and `wrangler deploy` cannot disagree about a field. Application deploys never run Terraform.

The only values crossing the boundary are stable, non-secret resource identifiers – the Hyperdrive ID, plus the R2 bucket name when uploads are enabled. They are copied into `wrangler.jsonc` once per environment.

## Layout

```bash
infra/
  modules/cloudflare/   # The resources. Connection parsing and naming live here.
  envs/staging/         # One root = one workspace = one state.
  envs/production/
```

Each root hard-codes its own `environment` and workspace name, so which resources it creates and which state it writes are fixed by the file rather than by the shell it runs in.

There is no `dev` root: local development needs only a Postgres database at `DATABASE_URL`.

To add an environment, copy a root, change the two names in it, and add a matching block to each `wrangler.jsonc`.

## Setup

State, locking and version history live in [HCP Terraform](https://app.terraform.io). [ADR-0003](https://reactstarter.com/adr/0003-hcp-terraform-state) explains why.

**1. Authenticate.** Create an organization if you do not have one, then:

```bash
terraform login
```

Then point both roots at your organization:

```hcl
# infra/envs/staging/main.tf
cloud {
  hostname     = "app.terraform.io"
  organization = "example"

  workspaces {
    name = "example-staging"
  }
}
```

Rename the `example` workspace prefix together with the worker names in `apps/*/wrangler.jsonc` and `project_slug` below. The organization name does not need to match it. None of this is secret, so commit it: with all three values in the file, a stray `TF_WORKSPACE` or `TF_CLOUD_HOSTNAME` cannot point a root at another state.

> Not on `app.terraform.io`? For HCP Terraform Europe or a Terraform Enterprise installation, change `hostname` in both roots, run `terraform login <that host>`, and rename the CI credential: Terraform [derives `TF_TOKEN_*` from the hostname](https://developer.hashicorp.com/terraform/cli/config/config-file#environment-variable-credentials) – periods become underscores, hyphens double underscores – so `.github/workflows/infra.yml` would need `TF_TOKEN_<your_host>`.

**2. Create both workspaces in HCP Terraform**, named exactly as the roots declare them. Create them in the UI, because `terraform init` would create them without these settings:

| Setting | Value | Otherwise |
| --- | --- | --- |
| Workflow | **CLI-Driven** | HCP refuses remote applies on a workspace linked to version control |
| Execution Mode | **Remote** | HCP ignores the workspace variables; check it, because the project sets the default |
| Terraform Version | `~> 1.12` | The workspace stays on the release that was current when you created it |

`~> 1.12` means any 1.x from 1.12 up, the same range as `>=1.12.0 <2.0.0` in `.github/workflows/`. Change them together with `required_version` in both roots.

**3. Set the workspace's Terraform Working Directory.** In the workspace's **Settings → General**, set:

| Workspace            | Terraform Working Directory |
| -------------------- | --------------------------- |
| `example-staging`    | `envs/staging`              |
| `example-production` | `envs/production`           |

The value is relative to `infra/`, the shared configuration directory uploaded by CLI-driven runs – not to the repository root. Setting it lets HCP include the `modules/` directory referenced by each root.

**4. Set the workspace variables.** Runs execute in HCP Terraform, which supplies these from the workspace. In the workspace's **Variables** tab add:

| Variable | Kind | Sensitive | Value |
| --- | --- | --- | --- |
| `cloudflare_account_id` | Terraform | no | Your Cloudflare account ID |
| `project_slug` | Terraform | no | Worker name prefix, e.g. `example` |
| `database_url` | Terraform | **yes** | Unpooled Postgres URL |
| `origin_connection_limit` | Terraform | no | _Optional._ Defaults to 20 |
| `CLOUDFLARE_API_TOKEN` | Environment | **yes** | See [Secrets](#secrets) |

With one Cloudflare account, a variable set shared by both workspaces saves entering the account ID and slug twice. With separate accounts, share only `project_slug`.

A local `TF_VAR_*` [overrides the workspace value](https://developer.hashicorp.com/terraform/cloud-docs/variables/managing-variables) of a Terraform variable, so check the plan for unexpected renames. No other local environment variable reaches a remote run, so `CLOUDFLARE_API_TOKEN` can only come from the workspace.

Give `database_url` Neon's **unpooled** host, the one without `-pooler`: Hyperdrive is already a connection pool. Raise `origin_connection_limit` once your Workers plan and database allow it; `modules/cloudflare/variables.tf` has the limits.

**5. Initialise each root**, after the settings above, because a changed working directory needs a new `init`:

```bash
bun infra:staging init
bun infra:production init
```

> Prefer running Terraform on your own machine? Set the workspace's execution mode to **Local**. HCP then stores state only, ignores workspace variables, and uploads nothing – so step 3 stops mattering and values come from `TF_VAR_*` or a gitignored `terraform.tfvars` instead.

## Usage

```bash
bun infra:staging plan
bun infra:staging apply
```

Both are shorthand for `terraform -chdir=infra/envs/<environment>`, so every subcommand works.

Then copy the Hyperdrive ID into the `HYPERDRIVE` binding for that environment in `apps/api/wrangler.jsonc`, and deploy the workers:

```bash
bun infra:staging output -raw hyperdrive_id
bun deploy:staging
```

`terraform import` runs locally and cannot read the workspace variables. To adopt an existing resource, add an [`import` block](https://developer.hashicorp.com/terraform/language/import) to the root instead, which a normal `plan` and `apply` resolve.

### From CI

Run the **Infrastructure** workflow from `main` in the Actions tab. It prints the plan to the run summary and, with **Apply** on, applies that saved plan once approved. The summary then shows the Hyperdrive ID.

> **Check that the approval exists before relying on it.** Required reviewers are unavailable on several GitHub plans; without them, the apply follows the plan immediately.

[CI/CD](https://reactstarter.com/deployment/ci-cd) covers the GitHub environments, their tokens and the [reviewer availability](https://reactstarter.com/deployment/ci-cd#required-reviewers). On HCP Terraform Free, which has no team tokens, run Terraform from a trusted machine instead.

Before merging, `bun infra:check` validates both roots without credentials.

## Secrets

Where a secret lives depends on who reads it:

| Lives in | Read by | Example |
| --- | --- | --- |
| HCP Terraform workspace variables | Terraform, to create infrastructure | `CLOUDFLARE_API_TOKEN` (Hyperdrive scope), `database_url` |
| `wrangler secret put` | The API worker, at runtime | `BETTER_AUTH_SECRET`, `STRIPE_*` |
| GitHub environment secrets | CI, to deploy and to run Terraform | `CLOUDFLARE_API_TOKEN` (Workers scope), `DATABASE_URL`, `TF_API_TOKEN` |

Application secrets never enter Terraform:

```bash
bun wrangler secret put BETTER_AUTH_SECRET \
  --config apps/api/wrangler.jsonc --env staging
```

The two Cloudflare tokens have different scopes:

| Token | Lives in | Scope |
| --- | --- | --- |
| Terraform | HCP workspace | Account → Hyperdrive → Edit (+ Workers R2 Storage → Edit for uploads) |
| Wrangler deploy | GitHub secret | The **Edit Cloudflare Workers** API token template |

Create the deploy token from Cloudflare's [template](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), scoped to your account and zone. Terraform's token needs no Workers, route or DNS access, because it manages none of them.

## State holds the database password

Hyperdrive stores the origin credentials as separate fields, so the password is written to state. `sensitive = true` only hides it from output. HCP Terraform encrypts state at rest; if you ever copy state elsewhere, treat it as a credential.
