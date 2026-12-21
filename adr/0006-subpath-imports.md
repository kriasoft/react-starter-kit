---
url: /adr/0006-subpath-imports.md
---
# ADR-0006 Internal imports use `#` subpaths

## Context

A workspace needs a short way to import its own files. A `@/` alias in `tsconfig` is a TypeScript setting that works only in tools that read it, and one in a shared preset can resolve an import into the wrong workspace.

## Decision

`apps/app`, `apps/site` and `packages/ui` declare `#`-prefixed [subpath imports](https://nodejs.org/api/packages.html#subpath-imports) in `package.json`, where Node, Bun, Vite and TypeScript all read them. The other workspaces use relative imports, and `packages/typescript-config` defines no path mapping.

`apps/app` declares `#*` twice, in `package.json` and in its `tsconfig` `paths`, because its specifiers omit the extension: the bundler finds the file by trying `.ts` and `.tsx`, but TypeScript never does that for an `imports` target, only for `paths`. The other two need one declaration, because `apps/site` writes the extension in the specifier and `packages/ui` in the mapping.

## Alternatives

* **Per-directory mappings in `apps/app`, as in `packages/ui`** – the mapping has to name one extension, and the app's directories mix `.ts`, `.tsx` and `index` files.
* **A fallback array or a `types` condition in `imports`** – avoids the second declaration, but has to list every extension and `index` shape the app uses. The array also depends on order: TypeScript tries each entry, Rolldown only the first.

## Consequences

The two declarations in `apps/app` have to change together. Node does not try extensions either, so code that relies on that, as `apps/app` does, runs only through a bundler or Bun.
