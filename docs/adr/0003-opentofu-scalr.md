# ADR-0003 OpenTofu runs in Scalr, started from the CLI

## Context

OpenTofu is optional ([ADR-0002](./0002-opentofu-wrangler-boundary.md)). This record covers projects that use it.

Hyperdrive stores the database password as a discrete field, and the Cloudflare provider has no write-only variant of it, so the password is written to state. Shared state therefore needs encryption, locking and a history to recover from. Infrastructure here is a few resources that rarely change.

## Decision

`plan` and `apply` are started from a terminal, by a person or at their request, and [Scalr](https://scalr.com) executes them. The Cloudflare token and database password are set in the workspace, so nobody needs them to run OpenTofu, and GitHub has neither. Whoever may read the state can still read the password. CI only validates, without credentials.

OpenTofu rather than Terraform, because Scalr runs no Terraform newer than 1.5, and because its license lets any host run it, so changing the host does not mean changing the tool.

Each root commits a complete `cloud` block: hostname, organization and workspace name. OpenTofu refuses to run when `TF_WORKSPACE` disagrees with a committed name, and uses `TF_CLOUD_HOSTNAME` only when the hostname is omitted, so those variables cannot point a root at another environment. A check inside the configuration could not guarantee that, because `output` and the `state` subcommands skip output preconditions.

Both workspaces share one Scalr environment, and every variable is set on a workspace. A variable set on the environment would reach staging and production alike.

A remote run uploads the directory that remains once the workspace's working directory is removed from the root's path. `infra/envs/staging` instead of `envs/staging` would therefore upload the whole repository, `.env.*.local` included. The `.terraformignore` at the repository root excludes everything, so that mistake uploads nothing.

## Alternatives

- **HCP Terraform** – the same CLI workflow, but it does not run OpenTofu, and drift detection needs a paid plan.
- **Apply from GitHub Actions** – GitHub would hold a credential that can change production, and an approval step needs required reviewers, which most private repositories lack. Worth adding once several people change infrastructure every week.
- **State in Cloudflare R2** – one vendor fewer, but the bucket has to exist before OpenTofu can create anything, R2 has no object versioning to roll back a corrupted state, and runs need the credentials locally.
- **Local state** – both environments are shared, and the state holds a password.
- **Scalr for state only, with local runs** – works, but puts production credentials on developer machines.
- **OpenTofu's state encryption** – hides the password from Scalr's state storage, but not from its runs, which need the key. Losing the key loses the state.

## Consequences

- Using `infra/` needs a Scalr account; the Free plan is enough. A `cloud` block cannot declare the platform, version, working directory or variables, so they live outside the repository. [`infra/README.md`](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#setup) lists them.
- Nothing enforces that an apply uses reviewed code: a run uploads the working copy. Applying production from a clean `main` is a convention.
- Remote runs do not isolate inputs: OpenTofu sends a local `TF_VAR_*` along with the run, so an exported `TF_VAR_project_slug` could rename the Hyperdrive configuration. Marking the workspace variables **Final** makes Scalr refuse such a run, and the plan is where to notice if one is not.
