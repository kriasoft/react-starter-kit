# Shared Package

Code that more than one workspace needs, such as the rules for emailed codes, email senders and organization slugs, and what each plan includes. The API enforces the slug rule, the app's forms suggest by it, and the site worker routes by it.

Export it from `index.ts`, then declare `"@repo/shared": "workspace:*"` in each consumer and add the package to `references` in its `tsconfig.json`.
