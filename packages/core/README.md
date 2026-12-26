# Core Package

Code that more than one workspace needs, such as the lifetime of emailed codes: the API enforces it, and the app tells people about it.

Export it from `index.ts`, then declare `"@repo/core": "workspace:*"` in each consumer and add the package to `references` in its `tsconfig.json`.
