# Alchemy prototype

The resources of [`infra/`](../infra/README.md) – a Hyperdrive configuration and an optional R2 bucket for uploads – declared with [Alchemy](https://alchemy.run) v2 instead of Terraform. It is an evaluation, not a replacement: the real resources still come from `bun hyperdrive:*` and Wrangler commands, or from the optional Terraform, and Wrangler owns the Workers. [EVALUATION.md](./EVALUATION.md) has the findings and the recommendation.

- `alchemy.run.ts` – your settings, per stage
- `infra.ts` – validation, the two resources and the state store
- `cli.ts` – runs one Alchemy command against one stage

## Check

```bash
bun infra-alchemy:check
```

Runs Alchemy's planner and Cloudflare provider against a fake API. It needs no credentials and is part of `bun run test`, so CI runs it.

## Commands

```bash
bun infra-alchemy:staging plan
bun infra-alchemy:staging deploy
bun infra-alchemy:staging drift
bun infra-alchemy:staging destroy     # Refused: both resources are protected
```

`infra-alchemy:production` takes the same commands. Other commands and all flags are refused, `--stage` and `--yes` included.

**State stays on your machine**, in `infra-alchemy/.alchemy/`, which is gitignored and readable only by you. It contains the database password in plain form. Each checkout has its own state, so deploy from one place only. If the files are lost, `deploy` finds the resources again by name, but protection does not cover a rename made in between.

**`drift` offers to repair** what it finds. A repair writes the last deployed values back, an old database password included, so accept it only if those are still current. Otherwise cancel, fix the setting in the dashboard and run `drift` again. `deploy` does not fix drift: it compares the code with state, and finds nothing to change.

Every value below must be exported in the shell; `.env` files are ignored. Nothing ties the database values to a stage, so check them before each command.

| Variable | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Target account |
| `CLOUDFLARE_API_TOKEN` | See [token permissions](./EVALUATION.md#3-token-permissions) |
| `DATABASE_HOST` | Neon's **unpooled** host |
| `DATABASE_NAME`, `DATABASE_USER` | Database and app role |
| `DATABASE_PASSWORD` | As is, not percent-encoded |

The two Cloudflare variables are required, because without them Alchemy uses the login stored in `~/.alchemy`, which may be for another account.

## Live test

Nothing here has run against Cloudflare. To try it, use an **empty, disposable Cloudflare account** and a throwaway database, from an interactive terminal.

```bash
export DO_NOT_TRACK=1                 # Alchemy sends telemetry by default
export ALCHEMY_HOME=$(mktemp -d)      # Keeps your own Alchemy login out of it
export CLOUDFLARE_ACCOUNT_ID=... DATABASE_HOST=... DATABASE_NAME=... DATABASE_USER=...
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
read -rs DATABASE_PASSWORD && export DATABASE_PASSWORD
```

The token needs only **Hyperdrive Edit** and **Workers R2 Storage Edit**. Stop if a step differs from the table.

| # | Do | Expect |
| --- | --- | --- |
| 1 | `bun infra-alchemy:staging plan` | 1 resource to create: `Database`. Nothing appears in the Cloudflare account |
| 2 | `bun infra-alchemy:staging deploy` | Prints `hyperdrive_id`, and `uploads_bucket_name` as `null`. The dashboard shows `<slug>-staging-alchemy` with caching disabled, and no Worker |
| 3 | `plan` again | No changes |
| 4 | Set `staging: { uploads: { corsOrigins: ["https://example.com"] } }` in `alchemy.run.ts`, then `deploy` | Creates `<slug>-staging-alchemy-uploads`; `hyperdrive_id` is unchanged |
| 5 | Set `staging` back to `{}`, then `plan` | Refused: `Uploads` is protected |
| 6 | Restore `uploads`, then `destroy` | Refused: both are protected |
| 7 | Change the database password, export the new one, then `deploy` | Updates `Database`; `hyperdrive_id` is unchanged |

To clean up, delete the Hyperdrive configuration, the bucket and the API token in the dashboard, then the `$ALCHEMY_HOME` directory and this test's state, `infra-alchemy/.alchemy/state/<stackName>/staging`.
