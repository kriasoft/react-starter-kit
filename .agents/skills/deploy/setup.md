# First deploy

For missing infrastructure. The steps are "Deployment Checklist" in `docs/deployment/index.md`. Finish staging, sign-in included, before you start production.

## 1. Ask once

Check what is there, then ask for the rest in one message.

The user has to:

- Create the Cloudflare, Neon and Resend accounts, and add the domain to Cloudflare. They must not add DNS records for the app: Wrangler creates them, and existing ones conflict.
- Create the environment's own Neon project, and put its owner's **unpooled** connection string into `.env.<environment>.local` as `DATABASE_URL`.
- Install `psql`, if it is missing, and run `bun wrangler login`.

You need to know:

- The worker name prefix, the environment's hostname and the product name, if the files still have the kit's. Offer the `make-it-yours` skill for the whole rebrand; it is not needed for a staging trial.
- Whether they manage Hyperdrive with OpenTofu. If so, `infra/README.md` replaces step 3. Do not suggest it otherwise.

## 2. Names

With those answers, edit the files as the first checklist step describes. The target check does not look at worker names, so check yourself that all three top-level names are `<prefix>-api`, `<prefix>-app` and `<prefix>-site`, and that the site's service bindings match in every environment. Never rename workers that may be deployed: that creates new ones.

## 3. Database access

Run `bun hyperdrive:<environment>`, which only reads. Show the user the account, the database and the planned change, and ask before you add `--apply`. Put the ID it prints into `apps/api/wrangler.jsonc` with a small edit that keeps the comments, or into `DEPLOY_HYPERDRIVE_ID` if the project keeps its targets in GitHub.

`--reset-password` changes the password of a role that exists. Anything else that signs in with it loses access, so say that when you ask. If a run fails after it changed Postgres, the API may be without its database: solve the printed cause first, then repeat with the flags that the error names.

## 4. Secrets

Run `bun deploy:<environment> --preflight`. If secrets are missing, it stops before the build and prints a command for each, which the user runs in their own terminal. `bun -e "console.log(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'))"` generates the value for `BETTER_AUTH_SECRET`. If the preflight passes, do not repeat it in the release unless a file changed.

The preflight does not know targets that GitHub holds. With those, run `bun wrangler secret list` with the flags from "Secrets" in `docs/deployment/cloudflare.md`, and have the user set only what is missing: a new `BETTER_AUTH_SECRET` signs everyone out. Only "not found" means that there are none yet; stop on any other error.

An optional integration can wait. It needs its whole group in one `secret bulk`, as that section explains: a partial group makes every API request fail.

## 5. Release

Show the changed files and ask whether to commit them, so that the release matches a commit. Then release as [SKILL.md](SKILL.md) says, migration included.

If CI does not release yet, offer it afterwards: "Enabling Deployments" in `docs/deployment/ci-cd.md`. The user adds the credentials to GitHub.
