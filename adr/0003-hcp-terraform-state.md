---
url: /adr/0003-hcp-terraform-state.md
---
# ADR-0003 Terraform state and runs live in HCP Terraform

## Context

Hyperdrive stores the database password as a discrete field, so the password is written to Terraform state. Shared state therefore needs encryption, locking and a history to recover from.

## Decision

Each root commits a complete `cloud` block: hostname, organization and workspace name. Terraform refuses to run when `TF_WORKSPACE` disagrees with a committed name, and reads `TF_CLOUD_HOSTNAME` only when the hostname is omitted, so shell state cannot point a root at another environment. A check inside the configuration could not guarantee that, because `output`, `import` and the `state` subcommands skip output preconditions.

Runs execute remotely, so the Cloudflare token stays in the workspace and the infrastructure workflow needs only an HCP token.

## Alternatives

* **State in Cloudflare R2** – keeps everything with one vendor, but the bucket has to exist before Terraform can create anything, and R2 has no object versioning to roll back a corrupted state.
* **Local state** – both environments are shared, and the state holds a password.
* **HCP for state only, with local runs** – works, but puts production credentials on developer machines.

## Consequences

* Infrastructure needs an HCP Terraform account, and a `cloud` block cannot declare some workspace settings, so they live outside the repository. [`infra/README.md`](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#setup) lists them.
* Remote runs do not isolate inputs: a local `TF_VAR_*` overrides the workspace variable, so an exported `TF_VAR_project_slug` can propose renaming every resource. The plan is where to catch it.
