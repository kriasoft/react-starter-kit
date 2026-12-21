---
url: /adr/0008-workspace-layout.md
---
# ADR-0008 `apps/` is deployed, `packages/` is imported

## Context

A workspace's directory should say whether it is deployed or imported. Two common monorepo habits blur its boundary: a package that exports compiled output has to be built before anything can use it, and a `tsconfig` alias for `@repo/*` resolves workspaces the importer never declared and files the target never exported.

## Decision

* `apps/*` are deployed on their own and `packages/*` are imported. An app may import only types from another app, as `apps/app` does `AppRouter` from `@repo/api`; shared runtime code goes in a package.
* Code packages export TypeScript source. Wrangler, Vite and Bun each compile what they import, so no package has a build step; project references emit declarations for type checking only.
* A workspace declares every `@repo/*` it imports, and `exports` is the public surface. No `tsconfig` aliases one workspace from another.
* A script belongs to the workspace whose code it imports, so that it is type-checked there: `print-auth-schema.ts` reads the API's auth config and lives in `apps/api/scripts/`. A script for the whole repository lives in `scripts/` and imports only what packages export.

## Alternatives

* **`db` at the root** – shorter paths, but a second rule for where a package lives.
* **A compiled `email` package** – the API would depend on a build step its bundler makes unnecessary.
* **`@repo/*` aliases** – nothing to declare when adding an import, at the cost of a `package.json` that is not true.

## Consequences

A fresh clone can start, test or deploy an app without building a package first. Nothing stops a relative import from crossing workspaces and bypassing `exports`, so that rule relies on review.
