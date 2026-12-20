# Core Package

Home for code that more than one workspace needs. Empty until something is shared.

Export it from `index.ts`, then declare `"@repo/core": "workspace:*"` in each consumer and add the package to `references` in its `tsconfig.json`.
