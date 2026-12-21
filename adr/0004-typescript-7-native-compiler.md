---
url: /adr/0004-typescript-7-native-compiler.md
---
# ADR-0004 One TypeScript 7 build checks everything, `.astro` included

## Context

TypeScript 7 is the native compiler, several times faster than TypeScript 6. Its JavaScript API is not the one earlier versions had, so tools built on that API, `@astrojs/check` and `typescript-eslint` among them, need a second, older TypeScript.

## Decision

Every workspace uses TypeScript 7, and the root `tsc --build` is the single source of truth for types. `.astro` files are part of that build through a content mapper, `@astrojs/ts-content-mapper`, registered in `apps/site/tsconfig.json`.

A content mapper runs code from `node_modules`, so `tsc` refuses to load one without `--runExternalCode`. The root and `apps/site` `typecheck` scripts pass the flag: run `bun typecheck`, not a bare `tsc --build`.

TypeScript 7 ships a native language server instead of the `tsserver.js` that VS Code's built-in extension loads, so `.vscode/` recommends the native extension and points it at the workspace install.

## Alternatives

* **`astro check` on a TypeScript 6 alias** – a second compiler and a separate CI step for what one build covers.
* **`bun check`** – faster, but not the checker editors use, so the two could disagree.

## Consequences

Tools that need the older API are ruled out, which is why Oxlint does the linting ([ADR-0005](/adr/0005-oxlint-oxfmt)). The content mapper is pre-1.0 and reports errors only, without the hints `astro check` prints, such as uses of deprecated APIs.
