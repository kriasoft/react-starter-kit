<div align="center">

# React Starter Kit

<a href="https://reactstarter.com/getting-started/"><img src="https://img.shields.io/badge/Docs-007ec6" height="20"></a> <a href="https://github.com/kriasoft/react-starter-kit?sponsor=1"><img src="https://img.shields.io/badge/-GitHub-%23555.svg?logo=github-sponsors" height="20"></a> <a href="https://discord.gg/2nKEnKq"><img src="https://img.shields.io/discord/643523529131950086?label=Chat" height="20"></a> <a href="https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit%2C%20then%20answer%20my%20questions%20about%20React%20Starter%20Kit."><img src="https://img.shields.io/badge/Ask_ChatGPT-10a37f" height="20"></a> <a href="https://claude.ai/new?q=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit%2C%20then%20answer%20my%20questions%20about%20React%20Starter%20Kit."><img src="https://img.shields.io/badge/Ask_Claude-D97757?logo=claude&logoColor=white" height="20"></a> <a href="https://github.com/kriasoft/react-starter-kit/stargazers"><img src="https://img.shields.io/github/stars/kriasoft/react-starter-kit.svg?style=social&label=Star&maxAge=3600" height="20"></a> <a href="https://x.com/ReactStarter"><img src="https://img.shields.io/twitter/follow/ReactStarter.svg?style=social&label=Follow&maxAge=3600" height="20"></a>

</div>

A full-stack monorepo template for building SaaS applications with React 19, tRPC, and Cloudflare Workers. Type-safe from database to UI, deployable to the edge in minutes.

## Highlights

- **Type-safe full stack** – TypeScript, tRPC, and Drizzle ORM create a single type contract from database to UI
- **Edge-native** – Three Cloudflare Workers (web, app, api) connected via service bindings
- **Auth + billing included** – Better Auth with email OTP, passkey, Google OAuth, organizations, and Stripe subscriptions
- **Modern React** – React 19, TanStack Router (file-based), TanStack Query, Jotai, Tailwind CSS v4, shadcn/ui
- **Database ready** – Drizzle ORM with Neon PostgreSQL, migrations, and seed data
- **Fast DX** – Bun toolchain, Vite, Vitest, Oxlint, Oxfmt, and pre-configured VS Code settings

React Starter Kit is proudly supported by these amazing sponsors:

<a href="https://reactstarter.com/s/1"><img src="https://reactstarter.com/s/1.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/s/2"><img src="https://reactstarter.com/s/2.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/s/3"><img src="https://reactstarter.com/s/3.png" height="60" /></a>

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Runtime** | [Cloudflare Workers](https://workers.cloudflare.com/) |
| **Frontend** | [React 19](https://react.dev/), [TanStack Router](https://tanstack.com/router), [Tailwind CSS v4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/), [Jotai](https://jotai.org/) |
| **Marketing** | [Astro](https://astro.build/) |
| **Backend** | [Hono](https://hono.dev/), [tRPC](https://trpc.io/), [Better Auth](https://www.better-auth.com/), [Stripe](https://stripe.com/) |
| **Database** | [Drizzle ORM](https://orm.drizzle.team/), [Neon PostgreSQL](https://get.neon.com/HD157BR) |
| **Toolchain** | [Bun](https://bun.sh/), [TypeScript](https://www.typescriptlang.org/) 7.1, [Vite](https://vite.dev/), [Vitest](https://vitest.dev/), [Oxlint](https://oxc.rs/docs/guide/usage/linter), [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) |

## Monorepo Architecture

```
├── apps/
│   ├── web/          Astro marketing site (edge router, serves static + proxies to app/api)
│   ├── app/          React 19 SPA (TanStack Router, Jotai, Tailwind CSS v4)
│   ├── api/          Hono + tRPC API server (Better Auth, Cloudflare Workers)
│   └── email/        React Email templates
├── packages/
│   ├── ui/           shadcn/ui components (new-york style)
│   ├── core/         Shared types and utilities
│   └── ws-protocol/  WebSocket protocol with type-safe messaging
├── db/               Drizzle ORM schemas, migrations, and seed data
├── infra/            Terraform (Hyperdrive connection pools, R2 storage)
├── docs/             VitePress documentation
└── scripts/          Build automation and dev tools
```

Each app deploys independently to Cloudflare Workers. The web worker routes `/api/*` to the API worker and app routes to the app worker via service bindings.

## Prerequisites

- [Bun](https://bun.sh/) v1.4+ (replaces Node.js and npm)
- [PostgreSQL](https://www.postgresql.org/) for local development – installed, hosted, or in [Docker](https://docs.docker.com/get-started/get-docker/)
- [VS Code](https://code.visualstudio.com/) with our [recommended extensions](.vscode/extensions.json)
- [React Developer Tools](https://chromewebstore.google.com/detail/react-developer-tools/fmkadmapgofadopljbjfkapdkoienihi) browser extension (recommended)
- [Cloudflare account](https://dash.cloudflare.com/sign-up) for deployment

## Quick Start

### 1. Create Your Project

[Generate a new repository](https://github.com/kriasoft/react-starter-kit/generate) from this template, then clone it locally:

```bash
git clone https://github.com/your-username/your-project-name.git
cd your-project-name
```

### 2. Install Dependencies

```bash
bun install
```

### 3. Configure Environment

This project follows [Vite env conventions](https://vite.dev/guide/env-and-mode#env-files):

- [`.env`](./.env) is committed and contains shared defaults/placeholders only (no real secrets)
- `.env.local` is git-ignored and should contain your real credentials
- `.env.local` values override `.env`

```bash
cp .env .env.local  # the defaults work for local development
```

Also check [`wrangler.jsonc`](./apps/api/wrangler.jsonc) for Worker configuration and bindings.

### 4. Initialize Database

The defaults expect PostgreSQL at `postgres://postgres:postgres@localhost:5432/example`. If you don't have it running, start one in Docker and give it a few seconds to accept connections:

```bash
docker run -d --name example-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=example postgres:18
```

To use a different database, change `DATABASE_URL` in `.env.local`; the API and the `db:*` commands both use it. The API won't start unless the URL includes a username and password. For Neon, use the unpooled connection string.

```bash
bun db:migrate           # Create the tables
bun db:seed              # Seed with sample data (optional)
```

To browse the data, run `bun db:studio` in another terminal. See the [database guide](https://reactstarter.com/database/) for schema changes and other environments.

### 5. Start Development

```bash
# Launch all apps in development mode (web, api, and app)
bun dev

# Or, start specific apps individually
bun web:dev  # Marketing site
bun app:dev  # Main application
bun api:dev  # API server
```

| App            | URL                     |
| -------------- | ----------------------- |
| React app      | <http://localhost:5173> |
| Marketing site | <http://localhost:4321> |
| API server     | <http://127.0.0.1:8787> |

If a port is taken, `bun dev` stops with an error. [Change the port](https://reactstarter.com/getting-started/environment-variables#application) in `.env.local`.

To sign in, open the React app, choose **Continue with email**, and enter any email address. Then enter the six-digit code printed in the terminal (`OTP code for …`). With the placeholder `RESEND_API_KEY`, a delivery error appears next to the code; the code still works.

## Keep Your Project Updated

When you want to bring in newer React Starter Kit changes, ask your coding agent to run the `merge-seed` skill (`/merge-seed` in Claude Code or `$merge-seed` in Codex). It merges upstream changes while preserving your project's identity and configuration. Start with a clean working tree; the [Quick Start guide](https://reactstarter.com/getting-started/quick-start#keep-template-updates) explains the workflow and its safety boundary.

## Production Deployment

The short version. The [deployment guide](https://reactstarter.com/deployment/) covers each step in full.

### 1. Provision Infrastructure

Terraform creates the Hyperdrive configuration the API worker connects through:

```bash
bun infra:production apply
```

Paste the `hyperdrive_id` it prints into the `hyperdrive` block of `apps/api/wrangler.jsonc`.

### 2. Environment Setup

Configure your production secrets in Cloudflare Workers:

```bash
# Required – the API refuses to deploy without these
bun wrangler secret put BETTER_AUTH_SECRET --config apps/api/wrangler.jsonc --env=""
bun wrangler secret put RESEND_API_KEY --config apps/api/wrangler.jsonc --env=""

# Google sign-in (optional – email OTP and passkeys work without it)
bun wrangler secret put GOOGLE_CLIENT_ID --config apps/api/wrangler.jsonc --env=""
bun wrangler secret put GOOGLE_CLIENT_SECRET --config apps/api/wrangler.jsonc --env=""

# Stripe billing (optional – set all four to enable, or none; annual is extra)
bun wrangler secret put STRIPE_SECRET_KEY --config apps/api/wrangler.jsonc --env=""
bun wrangler secret put STRIPE_WEBHOOK_SECRET --config apps/api/wrangler.jsonc --env=""
bun wrangler secret put STRIPE_STARTER_PRICE_ID --config apps/api/wrangler.jsonc --env=""
bun wrangler secret put STRIPE_PRO_PRICE_ID --config apps/api/wrangler.jsonc --env=""
bun wrangler secret put STRIPE_PRO_ANNUAL_PRICE_ID --config apps/api/wrangler.jsonc --env="" # optional
```

All of these belong to the API worker, which is what `--config` selects – without it Wrangler has no worker to attach the secret to. Use `--env staging` for staging; production is the top-level config, selected explicitly with `--env=""`. Non-sensitive vars like `RESEND_EMAIL_FROM` go in `wrangler.jsonc` directly.

Set `RESEND_EMAIL_FROM` to an address on a domain you have verified with Resend. The default `onboarding@resend.dev` only delivers to your own inbox, and sign-in is email OTP – leave it and no one else can sign in.

### 3. Migrate the Production Database

```bash
bun db:migrate:production   # reads .env.production.local, and only that file
```

### 4. Build and Deploy

```bash
# Builds, then deploys api -> app -> web (service-binding targets first)
bun deploy:staging
bun deploy:production
```

CI runs the same script, so a release from your machine and one from GitHub Actions cannot drift.

## Backers

<a href="https://reactstarter.com/b/1"><img src="https://reactstarter.com/b/1.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/2"><img src="https://reactstarter.com/b/2.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/3"><img src="https://reactstarter.com/b/3.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/4"><img src="https://reactstarter.com/b/4.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/5"><img src="https://reactstarter.com/b/5.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/6"><img src="https://reactstarter.com/b/6.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/7"><img src="https://reactstarter.com/b/7.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/8"><img src="https://reactstarter.com/b/8.png" height="60" /></a>

## Contributors

<a href="https://reactstarter.com/c/1"><img src="https://reactstarter.com/c/1.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/2"><img src="https://reactstarter.com/c/2.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/3"><img src="https://reactstarter.com/c/3.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/4"><img src="https://reactstarter.com/c/4.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/5"><img src="https://reactstarter.com/c/5.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/6"><img src="https://reactstarter.com/c/6.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/7"><img src="https://reactstarter.com/c/7.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/8"><img src="https://reactstarter.com/c/8.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/9"><img src="https://reactstarter.com/c/9.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/10"><img src="https://reactstarter.com/c/10.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/11"><img src="https://reactstarter.com/c/11.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/12"><img src="https://reactstarter.com/c/12.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/13"><img src="https://reactstarter.com/c/13.png" height="60" /></a>

## Need Help?

**[Documentation](https://reactstarter.com/)** covers auth, database, billing, deployment, and more.

You can also ask [ChatGPT](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit%2C%20then%20answer%20my%20questions%20about%20React%20Starter%20Kit.) or [Claude](https://claude.ai/new?q=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit%2C%20then%20answer%20my%20questions%20about%20React%20Starter%20Kit.). These questions open in ChatGPT with a link to the relevant docs page:

- [How do I add a new tRPC endpoint?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-procedure%20and%20explain%20how%20to%20add%20a%20new%20tRPC%20endpoint%20in%20React%20Starter%20Kit.)
- [Help me create a database table](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-table%20and%20help%20me%20create%20a%20database%20table%20in%20React%20Starter%20Kit.)
- [How does authentication work?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fauth%2F%20and%20explain%20how%20authentication%20works%20in%20React%20Starter%20Kit.)
- [Explain the project structure](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2Fproject-structure%20and%20explain%20the%20project%20structure%20of%20React%20Starter%20Kit.)
- [How do I deploy to Cloudflare?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fdeployment%2F%20and%20explain%20how%20to%20deploy%20to%20Cloudflare%20in%20React%20Starter%20Kit.)
- [Add a new page with routing](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-page%20and%20help%20me%20add%20a%20new%20page%20with%20routing%20in%20React%20Starter%20Kit.)
- [How do I send emails?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Femail%20and%20explain%20how%20to%20send%20emails%20in%20React%20Starter%20Kit.)

## Contributing

See the [Contributing Guide](.github/CONTRIBUTING.md) to get started. Check [good first issues](https://github.com/kriasoft/react-starter-kit/issues?q=label:"good+first+issue") or join [Discord](https://discord.gg/2nKEnKq) for discussion.

## License

Copyright © 2014-present Kriasoft. This source code is licensed under the MIT license found in the [LICENSE](https://github.com/kriasoft/react-starter-kit/blob/main/LICENSE) file.

---

<sup>Made with ♥ by Konstantin Tarkus ([@koistya](https://x.com/koistya), [blog](https://medium.com/@koistya)) and [contributors](https://github.com/kriasoft/react-starter-kit/graphs/contributors).</sup>
