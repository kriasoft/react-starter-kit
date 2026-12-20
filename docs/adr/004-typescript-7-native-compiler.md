# ADR-004 TypeScript 7 everywhere, including `.astro` files

**Status:** Accepted

**Date:** 2026-09-11, updated 2026-12-19 for TypeScript 7.1 **Tags:** typescript, toolchain, build

## Problem

- TypeScript 7 is the native compiler. At this migration a cold root `tsc --build` went from 6.5-8s to 1.5-2.5s, which changes what a pre-commit hook and a CI job can afford to run.
- The `typescript` package's main export is now a version stub, and the API that replaces it has a different shape. Anything that does `require("typescript")` breaks – here, `typescript-eslint` and `@astrojs/check`. `tsserver` is gone in favour of an LSP server (`tsc --lsp`).
- Removed outright: `baseUrl`, `downlevelIteration`, `target: es5`, `moduleResolution: node10` and `classic`. `strict` is now on by default.

## Decision

- Every workspace compiles with TypeScript 7. The root `tsc --build` walks the project-reference graph and is the single source of type-checking truth; per-workspace `typecheck` scripts are a convenience that runs the same compiler.
- `.astro` files are type-checked by the same root build. TypeScript 7.1 content mappers let a package translate other file types for `tsc`; `apps/site/tsconfig.json` registers `@astrojs/ts-content-mapper`. This replaces `astro check`, which needed a second, TypeScript 6 install.
- Content mappers execute code from `node_modules`, so `tsc` refuses to load one without `--runExternalCode`. The flag lives in the `typecheck` scripts: use `bun typecheck`, not a bare `tsc --build`, which fails with TS18068.
- Editors move with it. `typescript.tsdk` configured VS Code's built-in extension, which loads `tsserver.js` – a file TypeScript 7 does not ship. `.vscode/` now recommends `TypeScriptTeam.native-preview` and points `js/ts.tsdk.path` at the same workspace install.
- ESLint is replaced by Oxlint rather than pinned to TypeScript 6; see [ADR-005](/adr/005-oxlint-oxfmt).

## Alternatives (brief)

- **Keep `astro check` on a TypeScript 6 alias** – what this ADR first chose, while TypeScript 7.0 had no way to read `.astro`. It cost a second compiler and a separate CI step.
- **`bun check`** – faster than `tsc` and supports content mappers, but a second implementation of the checker editors use, and first released with Bun 1.4.3.

## Impact

- Positive: one compiler and one command check every workspace, fast enough to run on every commit. The removed options and stricter defaults were already satisfied here.
- Negative/Risks: `@astrojs/ts-content-mapper` is pre-1.0. It reports errors only; `astro check` also printed hints, such as uses of deprecated APIs.

## Links

- Code/Docs: `packages/typescript-config/`, `apps/site/tsconfig.json`, [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [7.1](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)
- Related ADRs: [ADR-005](/adr/005-oxlint-oxfmt)
