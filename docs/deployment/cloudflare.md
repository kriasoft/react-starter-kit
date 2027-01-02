# Cloudflare Workers

Each app has its own `wrangler.jsonc` with per-environment configuration for variables, service bindings, and Hyperdrive.

## Wrangler Configuration

The **site** worker is the edge router. It receives all traffic on the public hostname and forwards requests to **app** and **api** workers through service bindings:

```jsonc
// apps/site/wrangler.jsonc (simplified)
{
  "name": "example-site",
  "routes": [{ "pattern": "example.com", "custom_domain": true }],
  "services": [
    { "binding": "APP_SERVICE", "service": "example-app" },
    { "binding": "API_SERVICE", "service": "example-api" },
  ],
  "assets": {
    "directory": "./dist",
    "html_handling": "drop-trailing-slash",
    "run_worker_first": ["/", "/api", "/api/*"],
  },
}
```

The **api** worker has `nodejs_compat` enabled and connects to Neon through a Hyperdrive binding:

```jsonc
// apps/api/wrangler.jsonc (simplified)
{
  "name": "example-api",
  "compatibility_flags": ["nodejs_compat"],
  "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "your-hyperdrive-id-here" }],
}
```

The **app** worker serves the files of the SPA. For a path without one, its script, `apps/app/worker.ts`, returns `index.html`, or a 404 if a bundle is missing.

> [!NOTE]
> Service bindings are non-inheritable in Wrangler – each named environment must declare its own `services` array with the correct worker names (e.g., `example-app-staging`).

> [!WARNING]
> Wrangler is the only source of worker names – each app's `name`, plus `-{environment}` for a named environment that doesn't set its own. A deploy replaces any worker in the account with the same name, so never repeat one. Keep all three names and the site worker's service targets aligned, or a service binding will resolve to the wrong worker. Use the same prefix for the Hyperdrive configurations. All defaults use `example`; rename them together.

See [Architecture: Edge](../architecture/edge.md) for details on the service binding model.

## Environment Variables

Only the API worker has variables. `apps/api/wrangler.jsonc` declares them per environment:

| Variable | Description |
| --- | --- |
| `ENVIRONMENT` | `development`, `staging`, `production` |
| `APP_NAME` | Display name in emails and passkey prompts |
| `APP_ORIGIN` | Full origin URL (e.g., `https://example.com`) |
| `EMAIL_FROM` | Sender of transactional emails: `hello@acme.dev` or `Acme <hello@acme.dev>` |

> [!CAUTION]
> Change `EMAIL_FROM` before your first real users. Every environment ships with `onboarding@resend.dev`, Resend's shared testing sender. It only delivers to the address that owns your API key – any other recipient gets a `403`. A deploy that leaves it in place looks completely healthy while only you can receive a sign-in code. [Verify a domain](https://resend.com/domains), then set the sender to an address on it, with a name if you like: `"EMAIL_FROM": "Acme <hello@acme.dev>"`.

There is no CORS configuration because there are no cross-origin requests: the browser only ever talks to the site worker, which reaches the API over a service binding. Sending no CORS headers is what keeps another origin from reading API responses – the browser's same-origin policy does the work.

Better Auth additionally validates `Origin` and `callbackURL` against `trustedOrigins` (set from `APP_ORIGIN`), but only for its own `/api/auth/*` endpoints. tRPC routes have no origin check of their own. If you move the API to a separate hostname, adding CORS is not sufficient – the tRPC routes then need CSRF protection too, since they rely on being same-origin today.

See [Environment Variables](../getting-started/environment-variables.md) for the complete reference.

## Secrets

Secrets are set per worker via the Wrangler CLI. The commands are for staging; for production, use `--env=""` instead of `--env staging`. The API worker requires two. Generate a value for `BETTER_AUTH_SECRET`:

```bash
bun -p "crypto.getRandomValues(new Uint8Array(32)).toHex()"
```

Then set both:

```bash
bun wrangler secret put BETTER_AUTH_SECRET --config apps/api/wrangler.jsonc --env staging
bun wrangler secret put RESEND_API_KEY --config apps/api/wrangler.jsonc --env staging
```

Google sign-in and billing are optional. Each needs its whole group, set in one request:

```bash
bun wrangler secret bulk --config apps/api/wrangler.jsonc --env staging
```

Paste the lines of the group, press Enter, then Ctrl+D:

```ini
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

```ini
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_STARTER_PRICE_ID=price_...
STRIPE_PRO_MONTHLY_PRICE_ID=price_...
```

`STRIPE_PRO_ANNUAL_PRICE_ID` is independently optional. See [Billing: Plans](../billing/plans.md).

> [!WARNING]
> Do not add a group with one `secret put` per value. Each one [deploys immediately](https://developers.cloudflare.com/workers/configuration/secrets/), and the API refuses a partial group, naming the missing keys: every API request fails until the last value is set.

Every Wrangler command carries `--config` because a secret binds to whichever worker the config names – run one from the repository root without it and Wrangler has no worker to attach it to.

Only `BETTER_AUTH_SECRET` and `RESEND_API_KEY` are mandatory – the default email sign-in flow requires both. `apps/api/wrangler.jsonc` lists exactly those two under `secrets.required` for staging and production, and CI's preflight, `--preflight` and Wrangler all enforce it. Set both before the first release. Google sign-in and Stripe are optional and stay out of that list, because requiring them would block deploys for anyone not using them. Running `secret put` against a worker that does not exist yet is fine – Wrangler offers to create an empty placeholder to hold the secret, which the deploy then overwrites.

## Build and Deploy

`bun deploy:staging` and `bun deploy:production` each build and deploy all three workers. The command checks the [deployment target](./ci-cd.md#release-order), builds, checks that each `dist/index.html` is present and not empty, then deploys `api` → `app` → `site`. `--preflight` checks the target, the Cloudflare login, the API's required secrets and the builds, then stops before changing anything. It does not connect to the database. Add `--skip-build` to reuse the site and app already in `dist/`; Wrangler still bundles the worker scripts from source.

CI runs the same command, but a local deploy does not run tests, migrations or, without `--preflight`, the rest of the preflight. To redeploy one worker after a config change, call Wrangler directly. Add `--dry-run` to build it and print its bindings without deploying, and for production replace `--env staging` with `--env=""`:

```bash
bun run build && bun wrangler deploy --config apps/site/wrangler.jsonc --env staging
```

## Custom Domain

1. Add your domain to Cloudflare and update nameservers at your registrar
2. Update `routes` in `apps/site/wrangler.jsonc` with your domain, and set `site` in `apps/site/astro.config.mjs` to its HTTPS origin, without a trailing slash; staging uses it too, so that search engines and link previews always get the production address
3. Set `APP_ORIGIN` in `apps/api/wrangler.jsonc` to the HTTPS origin of the same hostname, in each environment. CI and `bun deploy:*` check that they match; direct Wrangler commands do not.
4. Set SSL/TLS encryption mode to **Full (strict)** in the Cloudflare dashboard
5. Enable **Always Use HTTPS**

The `site` worker is the origin for the whole hostname, so it uses a [Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) rather than a route:

```jsonc
"routes": [{ "pattern": "example.com", "custom_domain": true }]
```

Wrangler creates the DNS record and certificate on deploy. The pattern must be a bare hostname – no `/*` and no `zone_name`.

> [!WARNING]
> If the hostname has a conflicting DNS record or belongs to another worker, Wrangler asks before taking it over in a terminal, but does so without asking in CI. Check the existing records before the first deploy.

To serve a second worker from a path on the same hostname, give that worker a route such as `example.com/blog/*` with `zone_name`. Routes run [in front of a custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), so `site` keeps the rest. See [ADR-0002](../adr/0002-opentofu-wrangler-boundary.md).

## Infrastructure with OpenTofu

Optional. A deployment needs one [Hyperdrive configuration](./production-database.md#hyperdrive-configuration) per environment, and an R2 bucket if you add [file uploads](../recipes/file-uploads.md). A few commands create both, and they rarely change.

OpenTofu can manage them instead, but never the workers themselves ([ADR-0002](../adr/0002-opentofu-wrangler-boundary.md)). [`infra/README.md`](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md) says when that is worth it, and covers the setup and how to adopt what those commands created.
