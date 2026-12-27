# ADR-0003 Terraform runs in HCP Terraform, started from the CLI

## Context

Terraform is optional ([ADR-0002](./0002-terraform-wrangler-boundary.md)). This record covers projects that use it.

Hyperdrive stores the database password as a discrete field, so the password is written to Terraform state. Shared state therefore needs encryption, locking and a history to recover from. Infrastructure here is a few resources that rarely change.

## Decision

People run `plan` and `apply` from a terminal, and HCP Terraform executes them. The Cloudflare token and database password stay in the workspace, off developer machines and out of GitHub. CI only validates, without credentials.

Each root commits a complete `cloud` block: hostname, organization and workspace name. Terraform refuses to run when `TF_WORKSPACE` disagrees with a committed name, and reads `TF_CLOUD_HOSTNAME` only when the hostname is omitted, so shell state cannot point a root at another environment. A check inside the configuration could not guarantee that, because `output`, `import` and the `state` subcommands skip output preconditions.

## Alternatives

- **Apply from GitHub Actions** – keeping an ungated job from applying production takes separately scoped HCP tokens, and those need a paid plan: on Free, the only team token is the owners'. An approval step needs required reviewers, which most private repositories lack. Worth adding once several people change infrastructure every week.
- **State in Cloudflare R2, with Terraform or OpenTofu** – one vendor fewer, but the bucket has to exist before Terraform can create anything, R2 has no object versioning to roll back a corrupted state, and runs need the credentials locally.
- **Local state** – both environments are shared, and the state holds a password.
- **HCP for state only, with local runs** – works, but puts production credentials on developer machines.

## Consequences

- Using `infra/` needs an HCP Terraform account; the Free tier is enough. A `cloud` block cannot declare the execution mode, working directory or variables, so they live outside the repository. [`infra/README.md`](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#setup) lists them.
- Nothing enforces that an apply uses reviewed code: a run uploads the working copy. Applying production from a clean `main` is a convention.
- Remote runs do not isolate inputs: a local `TF_VAR_*` overrides the workspace variable, so an exported `TF_VAR_project_slug` can propose renaming every resource. The plan is where to catch it.
