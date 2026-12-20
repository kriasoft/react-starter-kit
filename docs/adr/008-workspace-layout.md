# ADR-008 `apps/` is deployed, `packages/` is imported

**Status:** Accepted

**Date:** 2026-12-20 **Tags:** monorepo, modules, conventions

## Problem

- The directory did not say what a workspace was. `apps/email` is a library the API imports, `db` sat at the root next to `docs` and `infra`, and `apps/web` held the marketing site while the web application lived in `apps/app`.
- `@repo/email` exported compiled output. Every consumer needed it built first: a `predev` hook, a slot in the root build, and a third directory in the CI deploy artifact.
- The shared `tsconfig` preset aliased `@repo/*` to directories. The alias resolved workspaces the importer never declared and files the target never exported, so `package.json` described neither.

## Decision

- `apps/*` are deployed on their own: `site` (marketing pages and edge router), `app`, `api`. `packages/*` are imported, `db` and `email` included. `docs`, `infra` and `scripts` stay at the root because nothing imports or deploys them as an app.
- The site worker is named `<project>-site`, and its local origin is `SITE_ORIGIN`.
- Packages export TypeScript source. Wrangler, Vite and Bun each compile what they import, so no package has a build step; `tsc --build` emits declarations for project references only.
- A workspace declares every `@repo/*` it imports, and `exports` is the whole public surface. No `tsconfig` aliases one workspace from another. Presets are `.json` so they can be extended by package name.
- A script belongs to the workspace whose code it imports. `generate-auth-schema.ts` reads the API's auth config, so it lives in `apps/api/scripts/`, where it is typechecked.

## Alternatives (brief)

- **Keep `db` at the root** – shorter paths, but a second rule for where a package lives.
- **Move `email` and keep its build** – the artifact's common root would shift from `apps/` to the repository, adding a step to preserve one that bundlers make unnecessary.
- **Keep the aliases** – nothing to declare when adding an import, at the cost of `package.json` no longer being true.

## Impact

- Positive: the directory answers "is this deployed?", and a fresh clone can start, test or deploy an app without building a package first.
- Negative/Risks: a project deployed as `<project>-web` should keep that name in `apps/site/wrangler.jsonc`. Renaming creates a second worker, and the custom domain has to move to it. A `WEB_ORIGIN` override in `.env.local` has to be renamed.

## Links

- Code/Docs: [Project structure](/getting-started/project-structure), `packages/typescript-config/`
- Related ADRs: [ADR-004](/adr/004-typescript-7-native-compiler), [ADR-006](/adr/006-subpath-imports)
