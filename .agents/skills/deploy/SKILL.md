---
name: deploy
description: Release the app to staging or production on Cloudflare, or set up what a first deploy needs. Use when asked to deploy, release, ship or go live, to set up hosting or a staging environment, or to find out why a deploy fails. Not for opening or merging a pull request.
---

# Deploy

The steps and commands are in `docs/deployment/index.md` and the sections it links to. Read it first. This file adds only what an agent needs to know.

## Boundaries

- Being asked to deploy is permission to check, not to change. Ask before you migrate a database, deploy, push or dispatch a release to CI, or run `bun hyperdrive:*` with `--apply`. Name the environment, the Cloudflare account, and what changes. Leave Terraform `apply` to the user.
- A yes for staging is not a yes for production. Release staging first, and let the user look at it.
- Never read, print or ask for a secret. That covers `.env.*.local`, `wrangler auth token`, connection strings and API keys. To learn whether a value is set, run a command that only checks: `bun hyperdrive:*` without `--apply` for `DATABASE_URL`, the preflight for the API's secrets.
- Do not run `scripts/deploy-target.ts --apply-overrides`: it deletes the comments in `wrangler.jsonc`.

## Choose the path

1. Run `bun --no-env-file scripts/deploy-target.ts <environment>`. It reads only files.
2. Run `gh variable list` if `gh` works. With `DEPLOY_ENABLED` set to `true`, CI releases. It can also take the domain, Hyperdrive ID and sender from `DEPLOY_*` variables, which `gh variable list --env <environment>` shows. A placeholder in the files is no error only if its variable is set.
3. If something is missing, or nothing was ever deployed, follow [setup.md](setup.md) first.
4. If CI releases, use it, and release by hand only if the user asks. Otherwise release by hand.

## Release through CI

- **Staging:** every push to `main` releases it.
- **Production:** `gh workflow run ci.yml --ref main -f deploy_production=true`. Without that input, the run only checks. It releases what `main` is now, so confirm that this is still the commit the user saw on staging.

Migrations are part of both. Read the new ones first, as below, and watch the run to its end.

## Release by hand

1. Check that the working tree is clean and on the commit the user means. A deploy ships whatever is on disk. If there are changes, ask whether to commit them or release them as they are.
2. Run `bun deploy:<environment> --preflight`. Stop on any error.
3. Read the migrations this release adds, and say if one drops, renames or rewrites something: the old workers run against the new schema until the deploy ends.
4. Ask, then run `bun db:migrate:<environment> && bun deploy:<environment> --skip-build`.

If the migration fails, do not deploy. If the deploy fails partway, some workers are new and some old: fix the cause and run the deploy again. Neither rolls back the other. See "Rollback" in `docs/deployment/monitoring.md` before you suggest one, also before you re-run an old workflow.

## Verify

Request `/api/health` and the home page on the environment's origin, which is `DEPLOY_APP_ORIGIN` if CI has it. The health check makes no queries, so also ask the user to sign in: only that proves the database, the secrets and email work together. With the sender `onboarding@resend.dev`, codes reach only the owner of the Resend account.

Report what was released, from which commit, where, and what you did not check.
