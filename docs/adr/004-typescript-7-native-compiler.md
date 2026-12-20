# ADR-004 TypeScript 7 everywhere, including `.astro` files

**Status:** Accepted

**Date:** 2026-09-11, updated 2026-12-19 for TypeScript 7.1 **Tags:** typescript, toolchain, build

## Problem

- TypeScript 7 is the native compiler. A cold root `tsc --build` is three to four times faster than with TypeScript 6, enough to run it on every commit.
- The `typescript` package's main export is only a version stub, so tools that `require("typescript")` break, `typescript-eslint` and `@astrojs/check` among them. Editors get an LSP server (`tsc --lsp`) instead of `tsserver`.

## Decision

- Every workspace compiles with TypeScript 7. The root `tsc --build` walks the project-reference graph and is the single source of type-checking truth; per-workspace `typecheck` scripts are a convenience that runs the same compiler.
- `.astro` files are type-checked by the same root build. TypeScript 7.1 content mappers let a package translate other file types for `tsc`; `apps/site/tsconfig.json` registers `@astrojs/ts-content-mapper`.
- Content mappers execute code from `node_modules`, so `tsc` refuses to load one without `--runExternalCode`. The flag lives in the `typecheck` scripts: use `bun typecheck`, not a bare `tsc --build`, which fails with TS18068.
- VS Code's built-in extension loads `tsserver.js`, which TypeScript 7 does not ship, so `.vscode/` recommends `TypeScriptTeam.native-preview` and points `js/ts.tsdk.path` at the workspace install.
- Oxlint does the linting, since ESLint would need a TypeScript 6 install; see [ADR-005](/adr/005-oxlint-oxfmt).

## Alternatives (brief)

- **`astro check` on a TypeScript 6 alias** – a second compiler and a separate CI step, for what one `tsc` covers.
- **`bun check`** – faster than `tsc` and supports content mappers, but a second implementation of the checker editors use.

## Impact

- Positive: one compiler and one command check every workspace.
- Negative/Risks: `@astrojs/ts-content-mapper` is pre-1.0. It reports errors only, without the hints `astro check` prints, such as uses of deprecated APIs.

## Links

- Code/Docs: `packages/typescript-config/`, `apps/site/tsconfig.json`, [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [7.1](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)
- Related ADRs: [ADR-005](/adr/005-oxlint-oxfmt)
