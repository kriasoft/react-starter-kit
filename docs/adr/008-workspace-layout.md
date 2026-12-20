# ADR-008 `apps/` is deployed, `packages/` is imported

**Status:** Accepted

**Date:** 2026-12-20 **Tags:** monorepo, modules, conventions

## Problem

- A workspace's directory should say whether it is deployed or imported, without opening its `package.json`.
- A package that exports compiled output has to be built before anything can use it: an extra step in development, in CI and in the deploy artifact.
- A `tsconfig` alias from `@repo/*` to a directory resolves workspaces the importer never declared and files the target never exported, so `package.json` describes neither.

## Decision

- `apps/*` are deployed on their own: `site` (marketing pages and edge router), `app`, `api`. `packages/*` are imported, `db` and `email` included. An app may import only types from another app, as `apps/app` does `AppRouter` from `@repo/api`; shared runtime code goes in a package. `docs`, `infra` and `scripts` stay at the root because nothing imports or deploys them as an app.
- The site worker is named `<project>-site`, and its local origin is `SITE_ORIGIN`.
- Code packages export TypeScript source. Wrangler, Vite and Bun each compile what they import, so no package has a build step; project references emit declarations for type checking only.
- A workspace declares every `@repo/*` it imports, and `exports` is the public surface. Both cover `@repo/*` specifiers only; a relative import into another workspace bypasses them, so do not write one. No `tsconfig` aliases one workspace from another.
- A script belongs to the workspace whose code it imports. `print-auth-schema.ts` reads the API's auth config, so it lives in `apps/api/scripts/`, where it is typechecked.

## Alternatives (brief)

- **`db` at the root** – shorter paths, but a second rule for where a package lives.
- **A compiled `email` package** – the API would depend on a build step that bundlers make unnecessary.
- **`@repo/*` aliases** – nothing to declare when adding an import, at the cost of a `package.json` that is not true.

## Impact

- Positive: the directory answers "is this deployed?", and a fresh clone can start, test or deploy an app without building a package first.
- Negative/Risks: nothing stops a relative import from crossing workspaces; the rule relies on review.

## Links

- Code/Docs: [Project structure](/getting-started/project-structure), `packages/typescript-config/`
- Related ADRs: [ADR-004](/adr/004-typescript-7-native-compiler), [ADR-006](/adr/006-subpath-imports)
