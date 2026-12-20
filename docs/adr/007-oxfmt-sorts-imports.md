# ADR-007 Oxfmt owns import order

**Status:** Accepted

**Date:** 2026-09-12 **Tags:** toolchain, formatting, conventions

## Problem

- Import order left to an editor action such as `source.organizeImports` reaches only files someone opens in that editor, and CI never checks it. Generated files, such as shadcn CLI output, stay unsorted.

## Decision

- `sortImports` in `.oxfmtrc.json` sorts imports, with defaults and nothing else. Markdown opts out: sorting a code sample moves the `// path/to/file.ts` line above its first import. Oxfmt already formats every file it owns in `bun run format`, checks them in CI, and checks the staged ones on commit, so import order costs no new dependency and no extra pass ([ADR-005](/adr/005-oxlint-oxfmt)).
- VS Code needs no import-sorting code action: `editor.defaultFormatter` is `oxc.oxc-vscode`, so format-on-save sorts.
- `internalPattern` is left at its default (`["~/", "@/", "#"]`), which puts `@repo/*` with the externals and `#*` in a group of its own. That distinction is the one [ADR-006](/adr/006-subpath-imports) draws: `@repo/ui` is another package, `#lib/…` is this package's own file.
- `sortSideEffects` is left off, its default. `packages/db/scripts/seed.ts` imports `../drizzle.config` last to load environment variables before anything reads `DATABASE_URL`; sorting side-effect imports would move it.

## Alternatives (brief)

- **An editor code action** – unenforced, as above.
- **A lint rule** – Oxlint ships no `import/order`, so this means a second tool reporting what the formatter can already fix.
- **A wider `internalPattern`** – it matches literal prefixes, not globs, so `["@repo/"]` puts workspace packages in the same group as `#*` and loses the package-versus-own-file distinction above.

## Impact

- Positive: import order is deterministic, identical for every developer, and enforced by `bun run format:check`.
- Negative/Risks: Oxfmt does not delete unused imports, as `source.organizeImports` does. `no-unused-vars` in `.oxlintrc.json` fails CI on them instead.

## Links

- Code/Docs: `.oxfmtrc.json`, `.vscode/settings.json`, `AGENTS.md`, [Oxfmt](https://oxc.rs/docs/guide/usage/formatter)
- Related ADRs: [ADR-005](/adr/005-oxlint-oxfmt), [ADR-006](/adr/006-subpath-imports)
