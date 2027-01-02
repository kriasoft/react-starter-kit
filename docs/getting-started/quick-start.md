# Quick Start

> [!TIP]
> **TL;DR**
>
> ```bash
> git clone -o upstream -b main --single-branch \
>   https://github.com/kriasoft/react-starter-kit.git my-app
> cd my-app
> bun run setup
> bun dev
> ```
>
> This needs Docker running, or PostgreSQL on `localhost:5432` with user and password `postgres`. For any other server, or a second project made from the kit, [set up the database](#set-up-the-database) first. Then [sign in](#sign-in).

## Prerequisites

- **[Bun](https://bun.sh)** 1.4.0 or later
- **[PostgreSQL](https://www.postgresql.org/)** for local development – installed, hosted, or in [Docker](https://docs.docker.com/get-started/get-docker/), where setup starts it for you
- A **[Cloudflare](https://dash.cloudflare.com/sign-up)** account for deployment

Node.js is optional; if installed, it must be 22.23.4 or newer, because Astro's command runs on it. Only [`bun run coverage`](../testing.md) requires it.

## Create Your Project

### Option A: GitHub Template

1. Go to [github.com/kriasoft/react-starter-kit](https://github.com/kriasoft/react-starter-kit)
2. Click **"Use this template"** → **"Create a new repository"**
3. Clone your new repository:

```bash
git clone https://github.com/YOUR_USERNAME/YOUR_PROJECT.git
cd YOUR_PROJECT
```

> [!TIP]
> This creates a clean repository without the template's commit history.

### Option B: Git Clone

Clone with a custom remote name so you can pull template updates later:

```bash
git clone -o upstream -b main --single-branch \
  https://github.com/kriasoft/react-starter-kit.git my-app
cd my-app
```

Add your own repository as `origin`:

```bash
git remote add origin https://github.com/YOUR_USERNAME/YOUR_PROJECT.git
git push -u origin main
```

If you use the [GitHub CLI](https://cli.github.com), make your repository its default. Otherwise it prefers the remote named `upstream`, and could open your issues and pull requests in the kit's public repository:

```bash
gh repo set-default origin
```

## Keep Template Updates

Run the repository's `merge-upstream` skill when you want to bring newer React Starter Kit changes into your project (`/merge-upstream` in Claude Code or `$merge-upstream` in Codex). It reviews the kit's commits, merges them on a dedicated branch, preserves your product-specific behavior and configuration, and runs the project checks before landing the result. Commit or stash your work first – the workflow requires a clean working tree.

This works with both options above. The skill finds the kit's remote by its URL, whatever its name. If there is none, it adds one named `upstream`, or offers `rsk` if that name is taken. It never changes or merges an `upstream` that isn't the kit.

Updating is normally a maintainer's task. Contributors get kit updates from the project's own repository.

> [!WARNING]
> Treat changes to live-data semantics as decisions, not routine conflicts. The skill stops and asks for direction instead of guessing in those cases. If you merge by hand, follow [Merging Schema Changes](../database/migrations.md#merging-schema-changes) even when Git reports no conflict.

## Set Up the Database

The defaults in `.env` expect PostgreSQL on `localhost:5432` with user and password `postgres`. If a server is running there, setup uses it. If not, setup starts one in Docker, which must be running.

To use a different server or a hosted database, first set `DATABASE_URL` in `.env.local`, which is gitignored and overrides `.env`. For Neon, use the unpooled connection string. See [URL requirements](./environment-variables.md#database). A hosted database must already exist: setup migrates it but never creates it.

> [!WARNING]
> By default, all projects made from the kit use the same server. Two that both keep the database name `example` also share their data and migrations. Before you set up a second one, change the name at the end of `DATABASE_URL` in its `.env`.

Then install the dependencies, create the database and apply the migrations:

```bash
bun run setup
```

Optionally, add sample data with `bun db:seed`: an organization with [users to sign in as](../database/seeding.md#who-is-who).

If setup starts the server:

- The first time, it downloads the official Postgres image and creates a container and a volume for the data, both named `rsk-postgres`.
- The server starts again with Docker, also after a reboot, unless you stop it with `docker stop rsk-postgres`. After that, `docker start rsk-postgres` or the next `bun db:migrate` starts it.
- To remove the server with every project's databases, run `docker rm -f rsk-postgres && docker volume rm rsk-postgres`.

## Start the Dev Server

```bash
bun dev
```

This starts three services concurrently:

| Service | URL                     | Description               |
| ------- | ----------------------- | ------------------------- |
| App     | `http://localhost:5173` | React SPA with hot reload |
| API     | `http://127.0.0.1:8787` | Hono + tRPC server        |
| Site    | `http://localhost:4321` | Astro marketing site      |

If a port is taken, `bun dev` stops with an error. [Change the port](./environment-variables.md#application) in `.env.local`. A linked Git worktree gets its own ports and database; see [Worktrees](./worktrees.md).

You can also start services individually:

| Command         | Purpose                                           |
| --------------- | ------------------------------------------------- |
| `bun app:dev`   | React app only                                    |
| `bun api:dev`   | API server only                                   |
| `bun site:dev`  | Marketing site only                               |
| `bun email:dev` | Email template preview at `http://localhost:3001` |

## Sign In

Open `http://localhost:5173`, choose **Continue with email**, and enter any email address. Then enter the six-digit code printed in the terminal:

```txt
OTP code for you@example.com: 482901
```

A new account then asks for your name and a [workspace](../auth/organizations.md#onboarding).

When you invite someone, the terminal prints `Invitation link for …: /invite/…`. Open that path on `http://localhost:5173` in a private window, and sign in with the address you invited.

To receive these emails too, see [Local Delivery](../email.md#local-delivery).

## Explore the Stack

- **App** at `http://localhost:5173` – your React app with TanStack Router
- **API** at `http://127.0.0.1:8787` – open `/api/health` to check that it is running
- **Database GUI** – run `bun db:studio` to open Drizzle Studio
- **Email preview** – run `bun email:dev` for template preview at `http://localhost:3001`

## Make It Yours

Before you launch, replace the kit's identity with your own. Your coding agent can do it: run the repository's `make-it-yours` skill (`/make-it-yours` in Claude Code or `$make-it-yours` in Codex). It asks for your name, domain and product details, edits the files, runs the project checks and lists what only you can finish. It does not commit, deploy or change your accounts.

To do it by hand:

1. **App name** – set `APP_NAME` in `.env`, which names the app's pages, and in every `vars` block of `apps/api/wrangler.jsonc`, which names the deployed emails and passkey prompts. Do not set it in `.env.local`, which CI does not have when it builds the app.
2. **Marketing site** – set your name, company, links and contact email in `apps/site/brand.ts`. The text in `apps/site/pages/` and in the footer of `apps/site/layouts/BaseLayout.astro` describes the kit and links to its community and license: rewrite or delete it, and remove the header and footer links to any page you delete. The exception is `pricing.astro`, which lists the app's own plans: keep it if you use [billing](../billing/index.md). Keep a homepage, `index.astro`: a deploy fails without it.
3. **Icons and manifest** – in `apps/app/public/`, replace `favicon.ico`, `logo192.png` and `logo512.png`, and set both names in `site.manifest`. Copy all four to `apps/site/public/`, because production serves those. Link previews show `logo512.png`; for a wide image, change the default `image` in `BaseLayout.astro`.
4. **Email** – set `EMAIL_FROM` to [your own sender](../deployment/cloudflare.md#environment-variables) in `.env` and in every `vars` block of `apps/api/wrangler.jsonc`.
5. **Worker names and domains** – replace `example` and `example.com` as "Name the workers and set the origins" in the [deployment checklist](../deployment/index.md#deployment-checklist) describes. Leave the ones in `infra/` unless you use [OpenTofu](../deployment/cloudflare.md#infrastructure-with-opentofu).
6. **License** – keep the copyright and permission notice from `LICENSE` with the code, even if you license your own work differently. The MIT license does not ask for credit in your product's pages or emails.
7. **Repository** – rewrite `README.md` and, in `.github/`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` and `SECURITY.md`; the last two send reports to Kriasoft, and the schema instructions, MIT license grant and DCO sign-off in `CONTRIBUTING.md` are the kit's own. For `SECURITY.md`, start from the [policy template](../security/policy-template.md). Delete `FUNDING.yml`, which asks for sponsors for the kit, or list your own. In `AGENTS.md`, remove the mention of reactstarter.com, and in `packages/db/AGENTS.md`, the kit's own migration rule.
8. **Docs** – `docs/` can stay as your team's reference. To make it describe your product, edit the files that `git grep -liE 'kriasoft|react ?starter' -- docs` lists.

Then look for leftovers:

```bash
git grep -niE 'kriasoft|react ?starter|discord' -- apps packages ':!*.md'
```

Your users never see these, so they can stay: `appInfo`, which only Stripe receives, and the link to the billing guide, which only `bun dev` shows.

## Add Your First Feature

[Add a Feature](../recipes/new-feature.md) goes from a table to a tested page, by hand or with the `add-feature` skill. The app's homepage, which you will want to change too, is `apps/app/routes/(app)/$organizationSlug/index.tsx`.

## Development Commands

| Command | Purpose |
| --- | --- |
| `bun dev` | Start all services concurrently |
| `bun run test --run` | Run tests once (drop `--run` to watch) |
| `bun lint` | Lint with Oxlint |
| `bun run format:check` | Check formatting with Oxfmt (`bun run format` writes) |
| `bun typecheck` | TypeScript type checking (`tsc --build`) |
| `bun run build` | Production build for all deployable workspaces |

> [!NOTE]
> After modifying tRPC routes, types update automatically – no manual sync needed. After editing `packages/db/schema/`, run `bun db:generate` then `bun db:migrate` to apply changes.
