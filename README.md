<div align="center">

# React Starter Kit

<a href="https://reactstarter.com/getting-started/"><img src="https://img.shields.io/badge/Docs-007ec6" height="20"></a> <a href="https://demo.reactstarter.com"><img src="https://img.shields.io/badge/Live_Demo-6366f1" height="20"></a> <a href="https://github.com/kriasoft/react-starter-kit?sponsor=1"><img src="https://img.shields.io/badge/-GitHub-%23555.svg?logo=github-sponsors" height="20"></a> <a href="https://discord.gg/2nKEnKq"><img src="https://img.shields.io/discord/643523529131950086?label=Chat" height="20"></a> <a href="https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit.%20Give%20me%20a%20short%20overview%20of%20React%20Starter%20Kit%2C%20then%20ask%20what%20I%20want%20to%20build."><img src="https://img.shields.io/badge/Ask_ChatGPT-10a37f" height="20"></a> <a href="https://claude.ai/new?q=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit.%20Give%20me%20a%20short%20overview%20of%20React%20Starter%20Kit%2C%20then%20ask%20what%20I%20want%20to%20build."><img src="https://img.shields.io/badge/Ask_Claude-D97757?logo=claude&logoColor=white" height="20"></a> <a href="https://github.com/kriasoft/react-starter-kit/stargazers"><img src="https://img.shields.io/github/stars/kriasoft/react-starter-kit.svg?style=social&label=Star&maxAge=3600" height="20"></a> <a href="https://x.com/ReactStarter"><img src="https://img.shields.io/twitter/follow/ReactStarter.svg?style=social&label=Follow&maxAge=3600" height="20"></a>

</div>

A full-stack React template for multi-tenant SaaS with sign-in, team workspaces, and Stripe subscriptions. It is built with TypeScript, tRPC, Drizzle ORM, PostgreSQL, and shadcn/ui, and runs on Cloudflare Workers. Each Git worktree gets [its own database and ports](https://reactstarter.com/getting-started/worktrees), so you can run AI coding agents in parallel. See the [live demo](https://demo.reactstarter.com).

## Highlights

- **Sign-in** – Email codes, passkeys, and Google OAuth through Better Auth
- **Workspaces** – Switch between workspaces (organizations in the code), invite members by email, and manage owner, admin, and member roles
- **Billing** – Free, Starter, and Pro plans per workspace, with Stripe Checkout and the customer portal
- **AI assistants** – An optional [MCP server](https://reactstarter.com/recipes/mcp-server) lets users connect an assistant to one of their workspaces
- **Typed end to end** – Drizzle types the database queries, and the React app infers its API types from the tRPC router, with no client to generate
- **One domain** – A single public Worker serves the Astro marketing site and routes to the app and API
- **Parallel development** – Each worktree also keeps its own sign-in sessions, and [`AGENTS.md`](./AGENTS.md) gives coding agents the project's commands and conventions
- **Tests and CI** – Database tests run on in-process PostgreSQL, and GitHub Actions runs the sign-up, workspace, and invitation flows in a real browser

React Starter Kit is proudly supported by these amazing sponsors:

<a href="https://reactstarter.com/s/1"><img src="https://reactstarter.com/s/1.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/s/2"><img src="https://reactstarter.com/s/2.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/s/3"><img src="https://reactstarter.com/s/3.png" height="60" /></a>

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Runtime** | [Cloudflare Workers](https://workers.cloudflare.com/) |
| **Frontend** | [React 19](https://react.dev/), [TanStack Router](https://tanstack.com/router), [TanStack Query](https://tanstack.com/query), [Tailwind CSS v4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/) |
| **Marketing** | [Astro](https://astro.build/) |
| **Backend** | [Hono](https://hono.dev/), [tRPC](https://trpc.io/), [Better Auth](https://www.better-auth.com/), [Stripe](https://stripe.com/) |
| **Database** | [Drizzle ORM](https://orm.drizzle.team/), [Neon PostgreSQL](https://get.neon.com/HD157BR) |
| **Toolchain** | [Bun](https://bun.sh/), [TypeScript](https://www.typescriptlang.org/) 7.1, [Vite](https://vite.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/), [Oxlint](https://oxc.rs/docs/guide/usage/linter), [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) |

## Monorepo Architecture

```
├── apps/
│   ├── site/               Astro marketing site (edge router, serves static + proxies to app/api)
│   ├── app/                React 19 SPA (TanStack Router, Tailwind CSS v4)
│   └── api/                Hono + tRPC API server (Better Auth, Cloudflare Workers)
├── packages/
│   ├── ui/                 shadcn/ui components (Vega style)
│   ├── db/                 Drizzle ORM schemas, migrations, and seed data
│   ├── email/              React Email templates
│   ├── shared/             Code shared at runtime, such as the rules for emailed codes and organization slugs
│   ├── ws-protocol/        WebSocket message template, not used by the apps
│   └── typescript-config/  Shared tsconfig.json presets
├── infra/                  Optional OpenTofu (Hyperdrive, R2 storage)
├── docs/                   Documentation and architecture decision records
└── scripts/                Repository scripts, such as the deploy
```

Each app is its own Cloudflare Worker. The site worker routes API requests to the API worker and app routes to the app worker via service bindings.

## Prerequisites

- [Bun](https://bun.sh/) v1.4+ (replaces npm)
- [PostgreSQL](https://www.postgresql.org/) for local development – installed, hosted, or in [Docker](https://docs.docker.com/get-started/get-docker/), where setup starts it for you
- [Cloudflare account](https://dash.cloudflare.com/sign-up) for deployment

Node.js is optional; if installed, it must be 22.23.4 or newer. Only `bun run coverage` requires it.

Recommended: [VS Code](https://code.visualstudio.com/) with our [extensions](.vscode/extensions.json), and [React Developer Tools](https://chromewebstore.google.com/detail/react-developer-tools/fmkadmapgofadopljbjfkapdkoienihi).

## Quick Start

### 1. Create Your Project

[Generate a new repository](https://github.com/kriasoft/react-starter-kit/generate) from this template, then clone it locally:

```bash
git clone https://github.com/your-username/your-project-name.git
cd your-project-name
```

### 2. Set Up

The defaults in [`.env`](./.env) expect PostgreSQL on `localhost:5432` with user and password `postgres`. If nothing is running there, setup [starts it in Docker](https://reactstarter.com/getting-started/quick-start#set-up-the-database), which must be running.

To use a different database, first set `DATABASE_URL` in `.env.local`, which is git-ignored and overrides `.env`. The local API and the development `db:*` commands both use that URL. The API won't start unless the URL includes a username and password. For Neon, use the unpooled connection string of an existing database: setup creates only local ones.

For a second project made from the kit, first change the database name in `.env`, or both share one database.

Then install the dependencies, create the database and apply the migrations:

```bash
bun run setup
```

Optionally, add sample data with `bun db:seed`: an organization with [users to sign in as](https://reactstarter.com/database/seeding#who-is-who).

Put any other credentials, such as Google or Stripe keys, in `.env.local` as well: `.env` is committed and holds only shared defaults.

To browse the data, run `bun db:studio` in another terminal. See the [database guide](https://reactstarter.com/database/) for schema changes and other environments, and [`apps/api/wrangler.jsonc`](./apps/api/wrangler.jsonc) for the API Worker's configuration and bindings.

### 3. Start Development

```bash
bun dev
```

This starts all three apps. To start one, use `bun app:dev`, `bun api:dev` or `bun site:dev`.

| App            | URL                                |
| -------------- | ---------------------------------- |
| React app      | <http://localhost:5173>            |
| Marketing site | <http://localhost:4321>            |
| API server     | <http://127.0.0.1:8787/api/health> |

If a port is taken, `bun dev` stops with an error. [Change the port](https://reactstarter.com/getting-started/environment-variables#application) in `.env.local`. A linked Git worktree gets its own ports and database; see [Worktrees](https://reactstarter.com/getting-started/worktrees).

To sign in, open the React app, choose **Continue with email**, and enter any email address. Then enter the six-digit code printed in the terminal (`OTP code for …`).

## Make It Yours

Ask your coding agent to run the `make-it-yours` skill (`/make-it-yours` in Claude Code or `$make-it-yours` in Codex). It replaces the kit's name, domains, marketing copy and repository files with your own, and lists what only you can finish. The [Quick Start guide](https://reactstarter.com/getting-started/quick-start#make-it-yours) has the same steps to follow by hand.

## Add a Feature

Describe it to your coding agent and ask for the `add-feature` skill (`/add-feature` in Claude Code or `$add-feature` in Codex). It builds the table, API and page, and tests that one organization cannot see another's data. The [Add a Feature guide](https://reactstarter.com/recipes/new-feature) has the same steps to follow by hand.

## Keep Your Project Updated

When you want to bring in newer React Starter Kit changes, ask your coding agent to run the `merge-upstream` skill (`/merge-upstream` in Claude Code or `$merge-upstream` in Codex). It merges upstream changes while preserving your project's identity and configuration. Start with a clean working tree; the [Quick Start guide](https://reactstarter.com/getting-started/quick-start#keep-template-updates) explains the workflow and its safety boundary.

## Production Deployment

The site, app and API each deploy as a Cloudflare Worker, backed by Neon PostgreSQL. The [deployment guide](https://reactstarter.com/deployment/) walks through infrastructure, secrets, migrations and CI.

Once an environment is set up and migrated, build and deploy to it with one command, `bun deploy:staging` or `bun deploy:production`.

## Backers

<a href="https://reactstarter.com/b/1"><img src="https://reactstarter.com/b/1.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/2"><img src="https://reactstarter.com/b/2.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/3"><img src="https://reactstarter.com/b/3.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/4"><img src="https://reactstarter.com/b/4.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/5"><img src="https://reactstarter.com/b/5.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/6"><img src="https://reactstarter.com/b/6.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/7"><img src="https://reactstarter.com/b/7.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/b/8"><img src="https://reactstarter.com/b/8.png" height="60" /></a>

## Contributors

<a href="https://reactstarter.com/c/1"><img src="https://reactstarter.com/c/1.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/2"><img src="https://reactstarter.com/c/2.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/3"><img src="https://reactstarter.com/c/3.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/4"><img src="https://reactstarter.com/c/4.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/5"><img src="https://reactstarter.com/c/5.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/6"><img src="https://reactstarter.com/c/6.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/7"><img src="https://reactstarter.com/c/7.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/8"><img src="https://reactstarter.com/c/8.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/9"><img src="https://reactstarter.com/c/9.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/10"><img src="https://reactstarter.com/c/10.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/11"><img src="https://reactstarter.com/c/11.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/12"><img src="https://reactstarter.com/c/12.png" height="60" /></a>&nbsp;&nbsp;<a href="https://reactstarter.com/c/13"><img src="https://reactstarter.com/c/13.png" height="60" /></a>

## Need Help?

**[Documentation](https://reactstarter.com/)** covers auth, database, billing, deployment, and more.

You can also ask [ChatGPT](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit.%20Give%20me%20a%20short%20overview%20of%20React%20Starter%20Kit%2C%20then%20ask%20what%20I%20want%20to%20build.) or [Claude](https://claude.ai/new?q=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit.%20Give%20me%20a%20short%20overview%20of%20React%20Starter%20Kit%2C%20then%20ask%20what%20I%20want%20to%20build.). These questions open in ChatGPT with links to the relevant docs:

- [Is React Starter Kit a good fit for my project?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fgetting-started%2F%20and%20https%3A%2F%2Fgithub.com%2Fkriasoft%2Freact-starter-kit.%20Ask%20me%20what%20I%27m%20building%2C%20then%20assess%20whether%20React%20Starter%20Kit%20is%20a%20good%20fit.%20Explain%20the%20trade-offs%2C%20what%20I%20can%20reuse%2C%20and%20what%20I%27d%20need%20to%20change.)
- [How do I build my first full-stack feature?](https://chatgpt.com/?prompt=Read%20the%20React%20Starter%20Kit%20recipes%20at%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-feature%2C%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-table%2C%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-procedure%20and%20https%3A%2F%2Freactstarter.com%2Frecipes%2Fnew-page.%20Ask%20me%20what%20feature%20I%20want%20to%20build%2C%20then%20walk%20me%20through%20it%20using%20the%20project%27s%20conventions.%20Include%20prerequisites%2C%20file%20paths%2C%20commands%2C%20and%20how%20to%20verify%20each%20step.)
- [How does a request travel from the browser to the database?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Farchitecture%2F%2C%20https%3A%2F%2Freactstarter.com%2Farchitecture%2Fedge%20and%20https%3A%2F%2Freactstarter.com%2Ffrontend%2Fstate.%20Trace%20a%20signed-in%20user%27s%20request%20in%20React%20Starter%20Kit%20from%20a%20React%20component%20through%20TanStack%20Query%2C%20tRPC%2C%20Cloudflare%20Workers%20and%20Drizzle%20to%20PostgreSQL.%20Name%20the%20files%20involved%20and%20explain%20what%20changes%20in%20local%20development.)
- [How do I add subscription plans with Stripe?](https://chatgpt.com/?prompt=Read%20https%3A%2F%2Freactstarter.com%2Fbilling%2F%2C%20https%3A%2F%2Freactstarter.com%2Fbilling%2Fplans%20and%20https%3A%2F%2Freactstarter.com%2Fbilling%2Fcheckout.%20Ask%20me%20which%20plans%20and%20limits%20I%20want%2C%20then%20walk%20me%20through%20adding%20them%20to%20React%20Starter%20Kit%2C%20in%20both%20Stripe%20and%20the%20code.%20Include%20file%20paths%2C%20commands%2C%20and%20how%20to%20test%20in%20Stripe%20test%20mode.)

## Contributing

See the [Contributing Guide](.github/CONTRIBUTING.md) to get started. Check [good first issues](https://github.com/kriasoft/react-starter-kit/issues?q=label:"good+first+issue") or join [Discord](https://discord.gg/2nKEnKq) for discussion.

## License

Copyright © 2014-present Kriasoft. This source code is licensed under the MIT license found in the [LICENSE](https://github.com/kriasoft/react-starter-kit/blob/main/LICENSE) file.

---

<sup>Made with ♥ by Konstantin Tarkus ([@koistya](https://x.com/koistya), [blog](https://medium.com/@koistya)) and [contributors](https://github.com/kriasoft/react-starter-kit/graphs/contributors).</sup>
