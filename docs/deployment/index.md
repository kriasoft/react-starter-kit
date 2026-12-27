# Deployment

React Starter Kit deploys as three Cloudflare Workers backed by a Neon PostgreSQL database. For an example of the result, see the [live demo](https://demo.reactstarter.com).

## What Gets Deployed

| Component | Target | Description |
| --- | --- | --- |
| **Site Worker** | Cloudflare Workers | Edge router – receives all traffic, routes to app/api via service bindings |
| **App Worker** | Cloudflare Workers | Serves the React SPA and static assets |
| **API Worker** | Cloudflare Workers | Hono + tRPC server, authentication, database access |
| **Database** | Neon PostgreSQL | Managed Postgres with Hyperdrive connection pooling |

See [Architecture Overview](../architecture/index.md) for how these components connect.

## Prerequisites

- **Cloudflare account** with Workers enabled
- **Neon account** for PostgreSQL hosting ([sign up](https://get.neon.com/HD157BR))
- **`psql`**, the PostgreSQL client, to create the API's database role
- **Resend account** for sign-in emails, with an [API key](https://resend.com/api-keys)
- **Domain** added to Cloudflare DNS

## Environments

| Environment | Intended trigger | URL pattern | Purpose |
| --- | --- | --- | --- |
| Development | `bun dev` | `localhost:5173` | Local development |
| Staging | Push to `main` | `staging.example.com` | Pre-production validation |
| Production | Manual dispatch | `example.com` | Live environment |

Staging and production each have their own Wrangler configuration, database, and Hyperdrive binding. Development is local and provisions no cloud resources. See [CI/CD](./ci-cd.md) for deployment triggers. Automated deploys stay off until you set the `DEPLOY_ENABLED` repository variable, so a fresh clone runs CI only.

## Deployment Checklist

1. **Name the workers and set the origins** – replace the `example` names and domains in each `apps/*/wrangler.jsonc`, and the domain in `apps/site/astro.config.mjs`. The name prefix can be up to 44 characters long: lowercase letters, digits and inner hyphens. Set `APP_NAME` to your product's name in `apps/api/wrangler.jsonc` and `.env`. See [Cloudflare Workers](./cloudflare.md#custom-domain)
2. **Create the databases** – for each environment, a Neon database, an app role for the API, and a Hyperdrive configuration whose ID goes into `apps/api/wrangler.jsonc`. See [Production Database](./production-database.md#neon-setup)
3. **Set secrets** – `BETTER_AUTH_SECRET` and `RESEND_API_KEY`, plus those of any optional integration you enable. See [Secrets](./cloudflare.md#secrets)
4. **Build and verify** – check the deployment target, build the apps, prove each worker bundles, and confirm the Cloudflare identity and account, all before anything changes
5. **Run migrations** – apply the schema to the environment's database. See [Running Migrations](./production-database.md#running-migrations)
6. **Deploy the workers** – `api`, then `app`, then `site`. Service bindings resolve by name at deploy time, so their targets go first. Wrangler creates the routes and the custom domain's DNS

CI can run steps 4 to 6 for you: once you [enable deployments](./ci-cd.md#enabling-deployments), a push to `main` releases staging and a manual dispatch releases production. After the first deploy to each environment, sign in to the app: that proves the API can reach its database, which `/api/health` does not check.

To release by hand, start with the preflight, which changes nothing in Cloudflare or the database. The commands are for production; for staging, which you should release first, replace `production` with `staging` and `--env=""` with `--env staging`, here and in the release command below. `whoami` is there because `--dry-run` never authenticates:

```bash
bun --no-env-file scripts/deploy-target.ts production

bun run build

bun wrangler deploy --config apps/api/wrangler.jsonc --env="" --dry-run
bun wrangler deploy --config apps/app/wrangler.jsonc --env="" --dry-run
bun wrangler deploy --config apps/site/wrangler.jsonc --env="" --dry-run

bun wrangler whoami
bun wrangler secret list --config apps/api/wrangler.jsonc --env=""
```

Stop unless every command succeeded, `whoami` lists the account you deploy to, and `secret list` names every secret in the API's `secrets.required`. If `CLOUDFLARE_ACCOUNT_ID` is set, it must be that account; export it if `whoami` lists several. These are two blocks rather than one because an interactive shell does not stop on error – pasted together, a failed dry-run would scroll past and the migration would still run.

The next command is the point of no return:

```bash
bun db:migrate:production && bun deploy:production --skip-build
```

`bun deploy:{staging,production}` is the same command CI runs, so both deploy in the same order. CI first applies any [deployment overrides](./ci-cd.md#deployment-overrides); a local deploy uses the Wrangler configs on disk. `--skip-build` reuses the build the preflight above already verified; without the flag it builds first.

The order matters for the same reason it does in CI: migrations run against workers that are still the old ones, so a schema change has to be [additive](./ci-cd.md#release-order) until the new workers are live. Deploying one worker at a time is not atomic – a failure partway leaves some workers new and some old, which the same additive rule is what makes survivable.

## Section Pages

- [Cloudflare Workers](./cloudflare.md) – Wrangler config, secrets, build and deploy
- [Production Database](./production-database.md) – Neon setup, Hyperdrive, running migrations
- [Container Image](./container.md) – the API as a Bun server, for hosts other than Workers
- [CI/CD](./ci-cd.md) – GitHub Actions pipelines, verifying pull requests
- [Monitoring](./monitoring.md) – Logs, analytics, rollbacks, troubleshooting
