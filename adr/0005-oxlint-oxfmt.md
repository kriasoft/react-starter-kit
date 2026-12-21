---
url: /adr/0005-oxlint-oxfmt.md
---
# ADR-0005 Oxlint checks correctness, Oxfmt owns formatting and import order

## Context

`typescript-eslint` would pin linting to TypeScript 6 ([ADR-0004](/adr/0004-typescript-7-native-compiler)). Import order left to an editor action reaches only the files someone opens, never generated ones such as shadcn CLI output, and CI cannot check it.

## Decision

* **Oxlint** runs its `correctness` rules plus the few that `.oxlintrc.json` adds, each with its reason there. The baseline is narrow on purpose: downstream projects can widen it more easily than they can argue with it.
* **Oxfmt** formats every file type it supports and sorts imports, so one tool settles both in editors, on commit and in CI. `.oxfmtrc.json` holds only the departures from its defaults. Sorting keeps the default groups, which separate `@repo/*` (another package) from `#*` (this package's own files, [ADR-0006](/adr/0006-subpath-imports)), and leaves side-effect imports in place because their order can matter.
* **The pre-commit hook goes through `lint-staged`** even though both tools can check the whole tree in seconds. Git commits the index, so checking the working tree would judge a partially staged file by edits that are not being committed.

## Alternatives

* **ESLint and Prettier** – needs the second TypeScript, and is much slower.
* **Biome** – one binary for both jobs, but its formatting differs from Prettier's in more places than Oxfmt's does.
* **No linter** – `tsc` misses the React, accessibility and many other `correctness` rules.
* **A lint rule for import order** – a second tool reporting what the formatter already fixes.

## Consequences

* No rule flags an effect that leaks a listener, interval or observer, or the React 18 context patterns in shadcn CLI output. Both are left to review.
* In `.astro` files Oxlint checks the frontmatter and `<script>` blocks, but not template expressions, so it cannot tell what the template uses.
