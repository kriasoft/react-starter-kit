# ADR-008 `apps/` is deployed, `packages/` is imported

**Status:** Accepted

**Date:** 2026-12-20 **Tags:** monorepo, modules, conventions

## Problem

- The directory did not say what a workspace was. `apps/email` is a library the API imports, `db` sat at the root next to `docs` and `infra`, and `apps/web` held the marketing site while the web application lived in `apps/app`.
- `@repo/email` exported compiled output. Every consumer needed it built first: a `predev` hook, a slot in the root build, and a third directory in the CI deploy artifact.
- The shared `tsconfig` preset aliased `@repo/*` to directories. The alias resolved workspaces the importer never declared and files the target never exported, so `package.json` described neither.

## Decision

- `apps/*` are deployed on their own: `site` (marketing pages and edge router), `app`, `api`. `packages/*` are imported, `db` and `email` included. An app may import only types from another app, as `apps/app` does `AppRouter` from `@repo/api`; shared runtime code goes in a package. `docs`, `infra` and `scripts` stay at the root because nothing imports or deploys them as an app.
- The site worker is named `<project>-site`, and its local origin is `SITE_ORIGIN`.
- Code packages export TypeScript source. Wrangler, Vite and Bun each compile what they import, so no package has a build step; project references emit declarations for type checking only.
- A workspace declares every `@repo/*` it imports, and `exports` is the public surface. Both cover `@repo/*` specifiers only; a relative import into another workspace bypasses them, so do not write one. No `tsconfig` aliases one workspace from another.
- A script belongs to the workspace whose code it imports. `print-auth-schema.ts` reads the API's auth config, so it lives in `apps/api/scripts/`, where it is typechecked.

## Alternatives (brief)

- **Keep `db` at the root** – shorter paths, but a second rule for where a package lives.
- **Move `email` and keep its build** – the API would still depend on a step that bundlers make unnecessary.
- **Keep the aliases** – nothing to declare when adding an import, at the cost of `package.json` no longer being true.

## Impact

- Positive: the directory answers "is this deployed?", and a fresh clone can start, test or deploy an app without building a package first.
- Negative/Risks: nothing stops a relative import from crossing workspaces; the rule relies on review.

## Upgrading

- Deployed as `<project>-web`? Keep that `name` in `apps/site/wrangler.jsonc`. With a new one, the next deploy creates a second worker, and the custom domain has to move to it.
- Rename a `WEB_ORIGIN` override in `.env.local` to `SITE_ORIGIN`, and `bun web:*` to `bun site:*`. `bun email:build` is gone; `bun db:typecheck` is now `bun --filter @repo/db typecheck`.
- Import from the root of `@repo/db` and `@repo/email`; `@repo/db/schema` and `@repo/email/templates/*` are gone. `@repo/api` exports the app and its types only. Its `AppContext` type is now `HonoEnv`.
- Extend `@repo/typescript-config/react.json` or `bun.json` instead of the `.jsonc` presets.
- Existing dumps stay in `db/backups/`, still ignored. New ones go to `packages/db/backups/`.

## Links

- Code/Docs: [Project structure](/getting-started/project-structure), `packages/typescript-config/`
- Related ADRs: [ADR-004](/adr/004-typescript-7-native-compiler), [ADR-006](/adr/006-subpath-imports)
