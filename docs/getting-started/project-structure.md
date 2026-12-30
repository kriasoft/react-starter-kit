# Project Structure

The project is a Bun monorepo with three applications, the packages they share, and infrastructure configuration. `apps/` holds what is deployed; `packages/` holds what is imported.

```bash
my-app/
├── apps/
│   ├── site/          # Edge router + Astro marketing site
│   ├── app/           # React 19 SPA (TanStack Router)
│   └── api/           # Hono + tRPC API server
├── packages/
│   ├── db/            # Drizzle ORM schemas and migrations
│   ├── email/         # React Email templates
│   ├── ui/            # shadcn/ui component library
│   ├── shared/        # Code shared at runtime
│   ├── ws-protocol/   # WebSocket protocol template
│   └── typescript-config/  # Shared tsconfig presets
├── infra/             # Optional OpenTofu (Hyperdrive, R2)
├── docs/              # Documentation
├── scripts/           # Build and utility scripts
└── package.json       # Monorepo root
```

## Applications

### `apps/site` – Marketing Site and Edge Router

Cloudflare Worker that serves as the public-facing entry point. Routes API requests to the API worker and app routes (`/login`, `/settings`, etc.) to the app worker via [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/). Also serves the Astro-built marketing pages. Uses an [auth hint cookie](../adr/0001-auth-hint-cookie.md) to decide whether `/` shows the app or the landing page.

### `apps/app` – Frontend SPA

React 19 single-page application built with Vite. Uses TanStack Router for file-based routing (`apps/app/routes/`), TanStack Query for server state, and shadcn/ui components. Deployed as a Cloudflare Worker with static assets.

### `apps/api` – API Server

Cloudflare Worker running [Hono](https://hono.dev) for HTTP routing and [tRPC](https://trpc.io) for type-safe RPC. Handles authentication (Better Auth), database queries (Drizzle ORM via Hyperdrive), and Stripe webhooks. Needs Node.js compatibility – the other workers do not. The same API also runs as a Bun server in a [container image](../deployment/container.md).

## Packages

| Package | Description |
| --- | --- |
| `packages/db` | Drizzle ORM table definitions (`schema/`), migrations (`migrations/`) and seed scripts (`seeds/`) for Neon PostgreSQL. See [Database Overview](../database/index.md). |
| `packages/email` | [React Email](https://react.email) templates for OTP codes and other transactional emails. Preview with `bun email:dev`. See [Email](../email.md). |
| `packages/ui` | [shadcn/ui](https://ui.shadcn.com) components (new-york style) with Tailwind CSS v4. Add components with `bun ui:add <name>`. |
| `packages/shared` | Code that more than one workspace needs, such as the rules for emailed codes and organization slugs. |
| `packages/ws-protocol` | WebSocket message protocol template for real-time features. |
| `packages/typescript-config` | Shared `tsconfig.json` presets for consistent compiler settings. |

Code packages export TypeScript source, so none has a build step. To use one, declare it in the consumer's `package.json` as `"@repo/<name>": "workspace:*"` and add it to `references` in the consumer's `tsconfig.json`; only what the package lists under `exports` can be imported. Add every new app or code package to `references` in the root `tsconfig.json` too, or `bun typecheck` can miss it. See [ADR-0008](../adr/0008-workspace-layout.md).

## Key Configuration Files

| File | Purpose |
| --- | --- |
| `infra/` | Optional OpenTofu for Hyperdrive and R2 (not the workers) |
| `apps/*/wrangler.jsonc` | Cloudflare Worker configuration per app |
| `packages/db/drizzle.config.ts` | Drizzle ORM migration configuration |
| `.env` | Shared environment defaults (committed to git) |
| `.env.local` | Local secrets and overrides (git-ignored) |
| `tsconfig.json` | Root TypeScript project references |
| `package.json` | Monorepo root – workspaces, scripts, dev dependencies |
