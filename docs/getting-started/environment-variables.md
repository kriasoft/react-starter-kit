# Environment Variables

## Local Env Files

Different tools read different files; staging and production application Workers never load these files.

| File | Committed | Consumer and purpose |
| --- | --- | --- |
| `.env` | Yes | Shared local-development placeholders, and the `APP_NAME` that CI builds the app with |
| `.env.local` | No | Overrides for Vite, Astro, the local API, and development `db:*` commands |
| `.env.staging.local` | No | Staging `db:*` commands, which require `DATABASE_URL`, and Wrangler with `--env staging` |
| `.env.production.local` | No | Production `db:*` commands; must contain `DATABASE_URL` |

In local development, `.env.local` overrides `.env`. The file is optional and needs only the values you change:

```bash
# .env.local
APP_ORIGIN=http://localhost:5174
```

> [!WARNING]
> Never put real secrets in `.env` – it is committed to git. Use the applicable gitignored `.local` file for anything sensitive. Database commands named for staging or production read only their matching file and fail if it is absent.

## Cloudflare Worker Bindings

In production, environment variables are set as Worker secrets or bindings – not from `.env` files. Configure them in the Cloudflare dashboard or via Wrangler:

```bash
bun wrangler secret put BETTER_AUTH_SECRET --config apps/api/wrangler.jsonc --env=""
```

The API worker connects to the database through a [Hyperdrive](https://developers.cloudflare.com/hyperdrive/) binding, `HYPERDRIVE`, instead of a raw connection string. See [Deployment](../deployment/index.md) for production setup. The [container image](../deployment/container.md#run) reads `DATABASE_URL` and its own server variables instead.

In local development, the API dev server points that binding at `DATABASE_URL`, overwriting any `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` value.

## Variable Reference

### Application

| Variable | Required | Description |
| --- | --- | --- |
| `APP_NAME` | Yes | Display name in emails, passkey prompts, page titles, and on the login and onboarding pages |
| `APP_ORIGIN` | Yes | Full origin URL (e.g., `http://localhost:5173`) |
| `SITE_ORIGIN` | Yes | Local marketing site URL (e.g., `http://localhost:4321`); deployed, the site is at `APP_ORIGIN` |
| `API_ORIGIN` | Dev only | API URL that Vite proxies `/api` to (e.g., `http://127.0.0.1:8787`) |
| `ENVIRONMENT` | Yes | `development`, `staging`, or `production` |

In development, the app, marketing site and API listen on the ports in `APP_ORIGIN`, `SITE_ORIGIN` and `API_ORIGIN`. To change a port, edit its URL in `.env.local` and restart. A server whose port is taken fails to start instead of moving to the next one.

The development API listens on `127.0.0.1` only. `API_ORIGIN` must include a port, and should say `127.0.0.1`: on macOS, `localhost` can reach another server that listens on all interfaces on the same port.

### Database

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Local API, container and `db:*` | PostgreSQL connection string. The container uses the [app role](../database/index.md#database-roles)'s |

Use an **unpooled** connection string – the Neon host without `-pooler`. [Neon advises against](https://neon.com/docs/connect/connection-pooling) running migrations through its pooler.

Include a username and password, even if your Postgres doesn't ask for them: Wrangler's local Hyperdrive requires both. Percent-encode special characters in the password, such as `%24` for `$`, which Bun would otherwise expand as a variable.

Neon's connection strings include `sslmode=require`, which makes `pg` 8 print a security warning. You can ignore it: version 8 verifies the server's certificate, and the warning is that version 9 won't. Don't switch to `verify-full` to silence it, because `bun db:dump` would then need a [root certificate file](https://www.postgresql.org/docs/current/libpq-ssl.html). If your server uses a private CA, add `sslrootcert=/path/to/ca.pem`.

### Authentication

| Variable | Required | Description |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | Yes | Secret for signing sessions and tokens. Generate with `bun -e "console.log(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'))"` |
| `GOOGLE_CLIENT_ID` | No | Google OAuth client ID ([console](https://console.cloud.google.com/apis/credentials)) |
| `GOOGLE_CLIENT_SECRET` | No | Google OAuth client secret |

Google sign-in is optional – email OTP and passkeys work without it. Set both variables or neither; supplying one is a configuration error rather than a silent half-enabled provider.

See [Authentication](../auth/index.md) for provider setup details.

### Email

| Variable | Required | Description |
| --- | --- | --- |
| `RESEND_API_KEY` | Staging and production | [Resend](https://resend.com) API key for sending emails; in development, sign-in codes and invitation links are printed to the terminal |
| `EMAIL_FROM` | Yes | Sender: `hello@acme.dev`, or `Acme <hello@acme.dev>` for inboxes to show a name |

In `.env.local` and in a shell, put quotes around a sender with a name. If the name has a comma, it needs double quotes of its own. A file for [`docker run --env-file`](../deployment/container.md#run) takes no outer quotes.

```bash
EMAIL_FROM="Acme <hello@acme.dev>"
EMAIL_FROM='"Acme, Inc." <hello@acme.dev>'
```

### Billing (Optional)

Stripe billing is optional – with none of these set the app works normally, the subscription query reports `enabled: false`, and the Stripe plugin's endpoints return 404. Setting only some of the first four throws when authentication initializes, naming what is missing; `STRIPE_PRO_ANNUAL_PRICE_ID` is independently optional.

| Variable | Required | Description |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | No | Stripe API secret key |
| `STRIPE_WEBHOOK_SECRET` | No | Stripe webhook signing secret |
| `STRIPE_STARTER_PRICE_ID` | No | Stripe Price ID for the Starter plan (monthly) |
| `STRIPE_PRO_MONTHLY_PRICE_ID` | No | Stripe Price ID for the Pro plan (monthly) |
| `STRIPE_PRO_ANNUAL_PRICE_ID` | No | Stripe Price ID for the Pro plan (annual) |

See [Billing](../billing/index.md) for Stripe configuration.

### AI Assistants (Optional)

| Variable | Required | Description |
| --- | --- | --- |
| `MCP_ENABLED` | No | `true` turns on the [MCP server](../recipes/mcp-server.md) at `/mcp`. Otherwise its endpoints answer 404 |

### Cloudflare

| Variable                | Required    | Description                        |
| ----------------------- | ----------- | ---------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | Deploy only | Cloudflare account ID              |
| `CLOUDFLARE_API_TOKEN`  | Deploy only | API token for Wrangler deployments |

Wrangler reads both from `.env.local`, and for staging `.env.staging.local` overrides it; an exported value beats both. It does not read `.env.production.local`, because production is its unnamed environment.
