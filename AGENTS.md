## Monorepo Structure

- `apps/site/` – Astro marketing site, served by an edge worker that also routes traffic to the app/api workers via service bindings
- `apps/app/` – Main SPA (React, TanStack Router file-based routing)
- `apps/api/` – API server (Hono + tRPC + Better Auth)
- `packages/ui/` – shadcn/ui components (new-york style)
- `packages/shared/` – Code shared at runtime, such as the rules for emailed codes and organization slugs, and what each plan includes
- `packages/db/` – Drizzle ORM schemas and migrations (Neon PostgreSQL)
- `packages/email/` – React Email templates, imported by the API
- `packages/ws-protocol/` – WebSocket message template, not used by the apps
- `packages/typescript-config/` – Shared `tsconfig.json` presets
- `scripts/` – Repository scripts, such as the deploy
- `infra/` – Optional OpenTofu for Hyperdrive and R2, which `bun hyperdrive:*` and Wrangler create by default; Wrangler always owns Workers and DNS
- `docs/` – Documentation in GitHub Markdown, also published at reactstarter.com; `docs/adr/` for architecture decision records
- `docs/features/` – What users of the app can already do; check before adding a feature, and update in the same change

## Tech Stack

- **Toolchain:** Bun >=1.4.0 (package manager, scripts, local API server), TypeScript 7.1 (native compiler), Oxlint + Oxfmt, ESM (`"type": "module"`)
- **Production runtime:** Cloudflare Workers (workerd) – not Bun. Code that ships must run on Workers APIs.
- **Frontend:** React 19, TanStack Router, TanStack Query, shadcn/ui (new-york), Tailwind CSS v4
- **Backend:** Hono, tRPC 11, Better Auth (email OTP, passkey, Google OAuth, organizations), Stripe billing
- **Database:** Neon PostgreSQL, Drizzle ORM 1.0 release candidate, pinned (`snake_case` columns), Cloudflare Hyperdrive
- **Email:** React Email, Resend
- **Testing:** Vitest, Happy DOM, PGlite (in-process Postgres, no service to start); Playwright for the browser flows in `apps/app/e2e/`
- **Deployment:** Cloudflare Workers (Wrangler), OpenTofu optional

## Commands

```bash
bun run setup                  # Install, start Postgres in Docker if needed, create and migrate the database
bun dev                        # Start site + api + app concurrently
bun run build                  # Build the site, api, and app workspaces
bun run test --run             # Vitest, single run (omit --run to watch)
bun run test:e2e               # Playwright on the local database; stop this worktree's bun dev first
bun lint                       # Oxlint
bun run format:check           # Oxfmt (bun run format writes)
bun typecheck                  # tsc --build, .astro included
bun docs:check                 # Dead links and anchors in docs/, ADR numbers
bun i18n:extract               # Update apps/app/locales/ after changing text in the app; i18n:check only compares
bun infra:check                # OpenTofu fmt + validate, no credentials or state
bun mcp:client                 # Register an MCP client (docs/recipes/mcp-server.md)
bun ui:add <component>         # Add shadcn/ui component to packages/ui
bun deploy:{staging,production} # Build and deploy api → app → site; no migrations. --preflight only checks
bun hyperdrive:{staging,production} # Show the database role and Hyperdrive; --apply creates them

# Per-app: bun {site,app,api}:{dev,build}; test for app/api
# Database: bun db:{push,generate,check,migrate,studio,seed,dump,drop}
#   :staging / :production on migrate, studio, dump; seed stops at :staging;
#   generate and check never touch a database, push refuses a non-local one,
#   and drop refuses any but a linked worktree's own
```

## Verification

- Run the narrowest checks covering what you changed, then report what you ran. Never imply verification you did not perform.
- To sign in locally, enter any `@example.com` address, then the code the API prints as `OTP code for <email>: <code>`. No email is sent unless `RESEND_API_KEY` is set.
- The API also prints `Invitation link for <email>: <path>`. Open the path on your `APP_ORIGIN`, in a separate browser context for the recipient. `Unsubscribe link for <email>: <path>` works the same way. With `STRIPE_*` set, a new organization is on the Free plan, which has room for one more person.
- Do not run migrations, deployments, `bun hyperdrive:*` with `--apply`, or OpenTofu `plan`/`apply` unless explicitly asked – they change databases and shared environments. The one exception is a worktree's own database, below.
- Before any deploy, release or hosting setup, read `.agents/skills/deploy/SKILL.md`, also if your tool did not load it: it says what to ask first and which secrets not to touch.

### Browser tests

- `bun run test:e2e` needs this worktree's Postgres and migrated database. Install Chromium once, and again after a Playwright update: `bun --cwd apps/app run playwright install chromium`.
- Playwright starts the API and app itself, so both origins in `.env.local` must be free. If it reports a URL "is already used", stop only a server you started in this worktree. Never stop another checkout's process or one you cannot identify, and never set `reuseExistingServer`.
- Run one suite at a time per worktree: two runs can truncate each other's log.
- Read the evidence before rerunning: `.cache/e2e/results/` (screenshots, page snapshots) and `.cache/e2e/dev.log`. Print the log without the codes: `grep -Ev 'OTP code for|Invitation link for|Unsubscribe link for' .cache/e2e/dev.log | tail -100`.
- The tests run in order and share state. Run the file, not one test: `--grep` on a later test skips the flow it depends on.

## Worktrees

- Before any other command in a new worktree, wait for the tool's automatic setup, or run `bun run setup` if there is none. If it fails, report why; work that needs no running Postgres, such as Vitest tests, can go on.
- In a linked worktree, you may run `bun db:migrate`: its check allows only that worktree's local database. If the check refuses, stop and report it. Any other database needs explicit permission. If the default Postgres server isn't running, the command starts one in Docker, shared by all worktrees.
- Before you remove a worktree, run `bun db:drop` in it.
- Open the `APP_ORIGIN` in `.env.local`. Never assume `localhost:5173`.
- If a port is taken, never stop another checkout's processes: stop this worktree's `bun dev`, change the port in its `.env.local` block and restart.
- Do not read or copy another checkout's `.env*.local` files yourself.

## Architecture

- The site worker is the only public one. It sends `/api/*`, `/mcp` and its two `/.well-known/` paths to the API worker, the paths in `APP_PATHS` (`apps/site/worker.ts`) and what can be an organization's URL (`/<slug>/…`) to the app worker, and `/` to either the app or the marketing page by the auth hint cookie. Marketing pages and static files win over organization URLs.
- It reaches the other two through service bindings, which every Wrangler environment declares itself.
- Only the API worker needs Node.js compatibility.
- `apps/*` are deployed; `packages/*` are imported, export TypeScript source (config presets aside) and have no build step. An app may import only types from another app, as `apps/app` does from `@repo/api`; shared runtime code goes in a package. See `docs/adr/0008-workspace-layout.md`.
- A workspace declares every `@repo/*` it imports, and only what a package lists in `exports` is public – do not bypass it with a relative import or a `tsconfig` path alias.
- A new workspace with TypeScript code goes in the root `tsconfig.json` references, or `bun typecheck` can miss it.
- An organization is a "workspace" in everything the app's users read and in the names of components and hooks that present it, and an organization in the rest of the code, APIs, the database and technical docs. They are one and the same (`docs/adr/0032-workspace-in-the-ui.md`). Here, "workspace" alone can also mean a package of this repository.

## Agent Tooling

- `AGENTS.md` files are the canonical instructions; `CLAUDE.md` and `.gemini/settings.json` point at them and add only what is specific to the tool.
- `apps/api/`, `apps/app/`, `packages/db/`, `packages/ui/` and `infra/` have their own `AGENTS.md`. Read it before changing files there; not every tool loads it for you.
- **Every `AGENTS.md` needs a sibling `CLAUDE.md` containing `@AGENTS.md`.** Claude Code ignores `AGENTS.md` files when there is a `CLAUDE.md` at or above the working directory, and the root has one.
- **Skills live in `.agents/skills/<name>/`, symlinked into `.claude/skills/<name>`**, because Codex scans the first path and Claude Code the second. Do not hand-edit the ones in `skills-lock.json`; the `skills` CLI installs them.
- Make a workflow the model should reach for on its own a skill; its `description` is the trigger. A prompt you invoke deliberately is a Claude Code command in `.claude/commands/<name>.md`.
- `*.local.md` and `*.local.json` are gitignored – personal prompts and settings stay out of the repo.

## Design Philosophy

- Simplest correct solution. No speculative abstractions – add them only when a real second use case exists; a few similar lines are fine.
- No superficial work: no coverage-only tests, no redundant comments, no wrappers that just forward calls.
- Fail loudly in core logic. Do not silently swallow errors or mask incorrect state.
- Prefer explicit, readable code over clever or compressed patterns.
- Use precise TypeScript types. Avoid `any` and unnecessary type assertions – let the compiler enforce correctness.
- Document non-obvious trade-offs and decisions. Explain why, not what – every word must add value. Record one that a contributor could undo without knowing why as an ADR, from `docs/adr/template.md`. A change that reverses or alters a recorded decision updates or deletes its ADR in the same change.

## Formatting

- Oxfmt owns formatting, import order included (`sortImports`). Do not sort imports with an editor action or a lint rule.
- Markdown prose is not hard-wrapped: keep each paragraph on one line.
- In `docs/`, use only what GitHub renders: relative links that name the `.md` file, and alerts (`> [!WARNING]`) for callouts, with a title as a first paragraph in bold. List a new page in `docs/README.md`, unless it is an ADR or a spec. See `docs/adr/0022-docs-are-github-markdown.md`.
