# TypeScript Configuration

Shared `tsconfig.json` presets for the monorepo.

```jsonc
// React and DOM
{ "extends": "@repo/typescript-config/react.json" }

// Bun scripts and servers
{ "extends": "@repo/typescript-config/bun.json" }
```

Both extend `base.json`, which is not exported. `apps/site` extends Astro's own preset instead.

The presets are `.json`, not `.jsonc`: TypeScript does not resolve a `.jsonc` file through a package's `exports`.
