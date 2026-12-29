# Edge

Implementation details for the Cloudflare Workers deployment. Read the [Architecture Overview](./index.md) first for the mental model.

## Workers Configuration

Each worker has its own `wrangler.jsonc` in its workspace directory:

| Worker | Config | Needs Node.js compatibility | Static assets | Service bindings |
| --- | --- | :-: | :-: | :-: |
| site | `apps/site/wrangler.jsonc` | No | Marketing pages | APP_SERVICE, API_SERVICE |
| app | `apps/app/wrangler.jsonc` | No | SPA bundle | – |
| api | `apps/api/wrangler.jsonc` | Yes | – | – |

Node.js compatibility is on by default from compatibility date 2026-08-04. Only the API worker needs it, for packages such as `pg`, and sets `nodejs_compat` so that it also works with an older date. The site and app workers only serve static assets and proxy requests.

## Service Bindings

Service bindings are **non-inheritable** in Wrangler – the top-level declaration only applies to production. Each environment must redeclare its bindings with the correct worker names.

```jsonc
// apps/site/wrangler.jsonc
{
  // Production (top-level)
  "services": [
    { "binding": "APP_SERVICE", "service": "example-app" },
    { "binding": "API_SERVICE", "service": "example-api" },
  ],

  "env": {
    "staging": {
      "services": [
        { "binding": "APP_SERVICE", "service": "example-app-staging" },
        { "binding": "API_SERVICE", "service": "example-api-staging" },
      ],
    },
  },
}
```

Worker naming convention: `<project>-<worker>-<env>`. Production omits the environment suffix.

| Environment | Site | App | API |
| --- | --- | --- | --- |
| Production | `example-site` | `example-app` | `example-api` |
| Staging | `example-site-staging` | `example-app-staging` | `example-api-staging` |

## Hyperdrive

[Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/) pools connections between the API worker and Neon PostgreSQL. Like service bindings, `hyperdrive` is non-inheritable, so each environment declares its own:

```jsonc
// apps/api/wrangler.jsonc
"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "your-hyperdrive-id-here" }]
```

Each ID points to that environment's database. See [Production Database](../deployment/production-database.md#hyperdrive-configuration) to create one, [API Placement](../deployment/production-database.md#api-placement) to optionally run the worker near it, and [Connection Architecture](../database/index.md#connection-architecture) for the client built on it.

## Static Assets

### Site Worker

The site worker serves marketing pages from `apps/site/dist/`. The `run_worker_first` setting forces specific paths through the worker script before falling back to static assets:

```jsonc
// apps/site/wrangler.jsonc
"assets": {
  "directory": "./dist",
  "binding": "ASSETS",
  "html_handling": "drop-trailing-slash",
  "run_worker_first": ["/", "/api", "/api/*"]
}
```

On `/`, the worker checks the auth hint cookie to decide between the marketing page and the app. On `/api`, this keeps a static file from answering for the API. Everywhere else a matching static file is served first; otherwise the worker runs. It forwards the paths in `APP_PATHS` to the app, and also those whose first segment can be an organization's [slug](../auth/organizations.md#slugs), with `X-Robots-Tag: noindex`. `/mcp` and two `/.well-known/` paths go to the API, for [MCP clients](../recipes/mcp-server.md). The rest, such as `/pricing/typo` or `/wp-login.php`, gets `pages/404.astro` with status 404.

Do not set `not_found_handling` for that page. With a list in `run_worker_first`, it would answer every path without a file, `/login` and `/acme` included, before the worker runs.

The worker cannot know which organizations exist. A mistyped `/pricng` therefore opens the app, which asks a visitor to log in and tells a user that there is no such page. See [ADR-0020](../adr/0020-organization-urls.md).

Marketing pages have no trailing slash. Astro builds `about/index.html`, and `html_handling` serves it at `/about` and redirects `/about/` there. `trailingSlash: "never"` in `astro.config.mjs` gives the page's canonical link the same address. It also makes the dev server answer `/about/` with a 404, so a wrong link is noticed.

The build also generates a sitemap of the marketing pages, without the 404 page, and `pages/robots.txt.ts` points crawlers to its `sitemap-index.xml`. Both take the domain from `site` in `astro.config.mjs`, which you set with your [custom domain](../deployment/cloudflare.md#custom-domain). The dev server has no sitemap.

### App Worker

Cloudflare serves the files of the SPA bundle, and a small script answers the paths that match none:

```jsonc
// apps/app/wrangler.jsonc
"main": "./worker.ts",
"assets": {
  "directory": "./dist",
  "binding": "ASSETS"
}
```

For `GET` and `HEAD`, `apps/app/worker.ts` returns `index.html`, so that TanStack Router can handle the route. A path under `/_app/` is a missing bundle, for example one that a deploy replaced, and gets a 404 with `Cache-Control: no-store`. Other methods get a 405.

Do not set `not_found_handling: "single-page-application"` instead. It would answer a missing bundle with `index.html` too, which `public/_headers` then lets browsers keep for a year.

## Auth Hint Cookie Routing

The site worker's `/` route uses the auth hint cookie to choose between the app worker and its own marketing page:

```ts
// apps/site/worker.ts
app.on(["GET", "HEAD"], "/", async (c) => {
  const hasAuthHint =
    getCookie(c, "__Host-auth") === "1" || getCookie(c, "auth") === "1";

  const upstream = await (hasAuthHint ? c.env.APP_SERVICE : c.env.ASSETS).fetch(
    c.req.raw,
  );

  // Prevent caching – response varies by auth state
  const headers = new Headers(upstream.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Cookie");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
});
```

The `Cache-Control: private, no-store` and `Vary: Cookie` headers prevent CDN and browser caches from serving the wrong version (marketing page to a logged-in user or vice versa). See [ADR-0001](../adr/0001-auth-hint-cookie.md) for the full decision record.

## Infrastructure

Wrangler owns the workers themselves – names, code, routes, custom domains and bindings. What they consume, you create once from your terminal, then paste its ID or name into `wrangler.jsonc`: a [Hyperdrive configuration](../deployment/production-database.md#hyperdrive-configuration) per environment and, for [file uploads](../recipes/file-uploads.md), an R2 bucket.

[Optional OpenTofu](../deployment/cloudflare.md#infrastructure-with-opentofu) can manage those resources instead, but never the workers, so the two tools cannot disagree. See [ADR-0002](../adr/0002-opentofu-wrangler-boundary.md).

Worker names come from `wrangler.jsonc` alone: the top-level config deploys production, and `--env <name>` appends `-<name>`, which is what service bindings resolve against.

## Local Development

`bun dev` starts three local development servers:

| Service | Runtime | Port   | Notes                                      |
| ------- | ------- | ------ | ------------------------------------------ |
| app     | Vite    | `5173` | Main development entry point               |
| site    | Astro   | `4321` | Marketing site                             |
| api     | Bun     | `8787` | Hono server; the app proxies `/api/*` here |

These are the defaults; you can [change them](../getting-started/environment-variables.md#application) in `.env.local`.

The deployed service-binding topology is not reproduced locally. Vite proxies the API's paths, such as `/api/*` and `/mcp`, to the Bun server, while `apps/api/dev.ts` uses Wrangler's `getPlatformProxy()` only for the vars and the Hyperdrive binding, which it points at `DATABASE_URL`.
