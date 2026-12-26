# Core Package

Code that more than one workspace needs, such as the rules for emailed codes and what each plan includes.

Export it from `index.ts`, then declare `"@repo/core": "workspace:*"` in each consumer and add the package to `references` in its `tsconfig.json`.
