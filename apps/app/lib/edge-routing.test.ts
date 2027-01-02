/**
 * @file Checks what the three workers assume about each other: the paths the
 * site worker forwards, the pages and files that win over them, the names,
 * domains and bindings in each `wrangler.jsonc`, and the origin and trailing
 * slash of the marketing pages.
 *
 * No build or dry run fails when these disagree. A path missing from
 * `APP_PATHS`, for example, 404s only on direct load or refresh, since
 * client-side navigation never hits the edge.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { getOrganizationSlugError } from "@repo/shared";
import JSON5 from "json5";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../..");
const workerSource = readFileSync(
  join(repoRoot, "apps/site/worker.ts"),
  "utf8",
);
const astroConfigSource = readFileSync(
  join(repoRoot, "apps/site/astro.config.mjs"),
  "utf8",
);

// The page and endpoint file types Astro turns into routes. Anything else under
// `pages/` is inert, so it must not be mistaken for a marketing URL.
// https://docs.astro.build/en/basics/astro-pages/
const ASTRO_ROUTE = /\.(astro|md|mdx|html|js|ts)$/;

/**
 * The first URL segment of every marketing page, read from `apps/site/pages`.
 * These must NOT be forwarded to the app.
 *
 * Astro drops `_`-prefixed names from routing at every level, and only the last
 * extension is stripped from the URL – `rss.xml.ts` serves /rss.xml.
 */
function marketingOwnedPaths(): Set<string> {
  const pagesDir = join(repoRoot, "apps/site/pages");

  const visible = (dir: string) =>
    readdirSync(dir, { withFileTypes: true }).filter(
      (entry) => !entry.name.startsWith("_"),
    );

  // A directory owns a URL only if a routable file survives underneath it.
  function containsRoute(dir: string): boolean {
    return visible(dir).some((entry) =>
      entry.isDirectory()
        ? containsRoute(join(dir, entry.name))
        : ASTRO_ROUTE.test(entry.name),
    );
  }

  const names = visible(pagesDir).flatMap((entry) => {
    // `pricing/index.astro` serves /pricing.
    if (entry.isDirectory()) {
      return containsRoute(join(pagesDir, entry.name)) ? [entry.name] : [];
    }
    return ASTRO_ROUTE.test(entry.name)
      ? [entry.name.replace(ASTRO_ROUTE, "")]
      : [];
  });

  // `[slug]` and `[...rest]` expand through `getStaticPaths` at build time, so
  // the set of URLs they own is not visible from the filename.
  const dynamic = names.filter((name) => name.includes("["));
  if (dynamic.length > 0) {
    throw new Error(
      `A top-level dynamic marketing page (${dynamic.join(", ")}) cannot be ` +
        "compared against APP_PATHS: its URLs are only known after the build. " +
        "Nest it under a static segment.",
    );
  }

  // `index` is "/", routed by the auth-hint handler rather than APP_PATHS.
  return new Set(names.filter((name) => name !== "index"));
}

const MARKETING_OWNED = marketingOwnedPaths();

function forwardedPaths(): string[] {
  const block = workerSource.match(
    /const APP_PATHS = \[([\s\S]*?)\] as const;/,
  );
  if (!block) throw new Error("APP_PATHS not found in apps/site/worker.ts");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/**
 * The first URL segment of every app route, read from the generated route tree.
 *
 * `routeTree.gen.ts` is TanStack Router's own resolution of the filename
 * grammar – route groups, pathless layouts, flat dotted routes and excluded
 * `-` modules are already applied. The router plugin in `vite.config.ts`
 * regenerates it when Vitest starts, so it matches the current route files.
 */
function topLevelRoutes(): string[] {
  const tree = readFileSync(
    join(repoRoot, "apps/app/lib/routeTree.gen.ts"),
    "utf8",
  );

  const union = tree.match(/\n {2}fullPaths:([\s\S]*?)\n {2}\w+:/);
  if (!union) {
    throw new Error("fullPaths not found in apps/app/lib/routeTree.gen.ts");
  }

  const paths = [...union[1].matchAll(/["']([^"']*)["']/g)];
  if (paths.length === 0) {
    throw new Error("No routes found in apps/app/lib/routeTree.gen.ts");
  }

  const segments = paths
    .map((match) => match[1].split("/")[1])
    // "/" yields an empty segment. The auth-hint handler routes it, not
    // APP_PATHS.
    .filter(Boolean);

  // Routed by the slug rule instead of APP_PATHS, see `worker.test.ts` of the site
  const names = segments.filter((segment) => segment !== "$organizationSlug");

  // `$slug` required, `{-$slug}` optional – both carry the parameter marker.
  const dynamic = names.filter((segment) => segment.includes("$"));
  if (dynamic.length > 0) {
    throw new Error(
      `A top-level dynamic route (${dynamic.join(", ")}) cannot be told apart ` +
        "from /$organizationSlug. Nest it under a static segment.",
    );
  }

  return [...new Set(names)];
}

type Environment = {
  name?: string;
  assets?: {
    binding?: string;
    html_handling?: string;
    not_found_handling?: string;
    run_worker_first?: boolean | string[];
  };
  routes?: (string | { pattern: string; custom_domain?: boolean })[];
  services?: { binding: string; service: string }[];
};
type Config = Environment & {
  name: string;
  env?: Record<string, Environment>;
};

function readConfig(app: string): Config {
  const path = join(repoRoot, "apps", app, "wrangler.jsonc");
  // Wrangler allows comments and trailing commas.
  return JSON5.parse(readFileSync(path, "utf8"));
}

/** Wrangler adds a suffix unless the environment sets its own name. */
function workerName(config: Config, environment?: string) {
  if (!environment) return config.name;
  return config.env?.[environment]?.name ?? `${config.name}-${environment}`;
}

describe("edge routing", () => {
  it("forwards every top-level app route to the app worker", () => {
    const forwarded = new Set(forwardedPaths());
    const missing = topLevelRoutes().filter((r) => !forwarded.has(r));

    expect(
      missing,
      `Add these to APP_PATHS in apps/site/worker.ts, or they will 404 on direct load: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("defines no app route that a marketing page shadows", () => {
    // Static files are served before the site worker runs, so on direct load the
    // marketing page wins even over APP_PATHS. Rename the route instead.
    const collisions = topLevelRoutes().filter((r) => MARKETING_OWNED.has(r));

    expect(
      collisions,
      `These app routes collide with apps/site/pages: ${collisions.join(", ")}`,
    ).toEqual([]);
  });

  it("reserves the names of routes, marketing pages and public files", () => {
    // They win over an organization's URL. No slug has a dot, so only folders and files
    // without an extension can fail here, and `acme.html`, which also answers `/acme`.
    const names = [
      "api",
      "home",
      "mcp",
      ...forwardedPaths(),
      ...topLevelRoutes(),
      ...MARKETING_OWNED,
      ...readdirSync(join(repoRoot, "apps/site/public")).map((name) =>
        name.replace(/\.html$/, ""),
      ),
    ];
    const possibleSlugs = names.filter((n) => !getOrganizationSlugError(n));

    expect(
      possibleSlugs,
      `Add these to RESERVED_SLUGS in packages/shared/organization-slug.ts, and check that no organization has one: ${possibleSlugs.join(", ")}`,
    ).toEqual([]);
  });

  it("does not forward paths the marketing site owns", () => {
    const forwarded = forwardedPaths();
    expect(forwarded.filter((p) => MARKETING_OWNED.has(p))).toEqual([]);
  });

  it("has no marketing page at /home, which the site worker answers", () => {
    // A page would answer before the worker, so signed-out visitors would not be
    // redirected to `/`
    expect([...MARKETING_OWNED]).not.toContain("home");
  });

  it("runs the site worker after the static files", () => {
    // `not_found_handling` would answer /login before the worker runs. Another path in
    // `run_worker_first` would get a 404 even if it has a file, because the worker
    // does not look for one. An environment can replace `assets`.
    const config = readConfig("site");
    for (const environment of [config, ...Object.values(config.env ?? {})]) {
      const assets = environment.assets ?? config.assets;
      expect(assets?.not_found_handling).toBeUndefined();
      expect(assets?.run_worker_first).toEqual(["/", "/api", "/api/*"]);
    }
    // Without this page, the worker's 404 is empty.
    expect(existsSync(join(repoRoot, "apps/site/pages/404.astro"))).toBe(true);
  });

  it("runs the app worker only for paths without a file", () => {
    // `not_found_handling` would answer for a missing bundle. With the worker first,
    // existing bundles would get the `no-store` of missing ones.
    const config = readConfig("app");
    for (const environment of [config, ...Object.values(config.env ?? {})]) {
      const assets = environment.assets ?? config.assets;
      expect(assets?.binding).toBe("ASSETS");
      expect(assets?.not_found_handling).toBeUndefined();
      expect(assets?.run_worker_first).toBeUndefined();
    }
  });

  it("keeps the app's bundles under /_app/", () => {
    // The tests of the site and app workers check this path too. In another one, the
    // site would not find the bundles, or browsers would ask again for each of them.
    const read = (file: string) =>
      readFileSync(join(repoRoot, "apps/app", file), "utf8");
    expect(read("vite.config.ts")).toMatch(/^ *assetsDir: "_app\//m);
    expect(read("public/_headers")).toMatch(/^\/_app\/\*$/m);
  });

  it.each(["api", "mcp"])("reserves /%s for the API worker", (name) => {
    // The site worker forwards both, so an app route there would never load. Nor would
    // a marketing page at `/api`. One at `/mcp` would win, and hide the endpoint.
    expect(topLevelRoutes()).not.toContain(name);
    expect([...MARKETING_OWNED]).not.toContain(name);
  });

  it("shares its public files with the marketing site", () => {
    // Root URLs such as /favicon.ico reach the app's own copy only in local
    // development. In production the site worker answers them from its assets.
    const appDir = join(repoRoot, "apps/app/public");
    const siteDir = join(repoRoot, "apps/site/public");

    const stale = readdirSync(appDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name !== "_headers")
      .map((entry) => relative(appDir, join(entry.parentPath, entry.name)))
      .filter((path) => {
        const copy = join(siteDir, path);
        return (
          !existsSync(copy) ||
          !readFileSync(copy).equals(readFileSync(join(appDir, path)))
        );
      });

    expect(
      stale,
      `Copy these from apps/app/public to apps/site/public, or production serves something else: ${stale.join(", ")}`,
    ).toEqual([]);
  });

  it("configures staging for every worker", () => {
    // With no `env` at all, Wrangler only warns, and a staging deploy takes the
    // production domain, bindings and database.
    for (const app of ["api", "app", "site"]) {
      expect(readConfig(app).env, `apps/${app}/wrangler.jsonc`).toHaveProperty(
        "staging",
      );
    }
  });

  it("gives every worker and environment its own name and custom domains", () => {
    // A deploy replaces the worker that has its name. In CI, it also takes a
    // domain from another worker without asking. An environment without `routes`
    // inherits the production ones; use `[]` for none.
    const owners: Record<string, string[]> = {};
    for (const app of ["api", "app", "site"]) {
      const config = readConfig(app);
      for (const key of [undefined, ...Object.keys(config.env ?? {})]) {
        const environment = key ? config.env![key] : config;
        const domains = (environment.routes ?? config.routes ?? []).flatMap(
          (route) =>
            typeof route !== "string" && route.custom_domain
              ? route.pattern
              : [],
        );
        for (const claim of [workerName(config, key), ...domains]) {
          (owners[claim] ??= []).push(`${app} (${key ?? "top level"})`);
        }
      }
    }
    const shared = Object.entries(owners).filter(([, by]) => by.length > 1);
    expect(shared, "names and domains used more than once").toEqual([]);
  });

  it("serves marketing pages without a trailing slash", () => {
    // `html_handling` decides which address answers without a redirect, `trailingSlash`
    // which one a page gives as its own. An environment can replace `assets`.
    const config = readConfig("site");
    const environments = { "top level": config, ...config.env };
    for (const [key, { assets = config.assets }] of Object.entries(
      environments,
    )) {
      expect(
        assets?.html_handling,
        `"html_handling" (${key}) in apps/site/wrangler.jsonc`,
      ).toBe("drop-trailing-slash");
    }
    const trailingSlash = astroConfigSource.match(
      /^[ \t]*trailingSlash:\s*["']([^"']+)["']/m,
    )?.[1];
    expect(trailingSlash, "trailingSlash in apps/site/astro.config.mjs").toBe(
      "never",
    );
  });

  it("sets Astro's site to a production custom domain", () => {
    const origins = (readConfig("site").routes ?? []).flatMap((route) =>
      typeof route !== "string" && route.custom_domain
        ? [`https://${route.pattern}`]
        : [],
    );
    const origin = astroConfigSource.match(
      /^[ \t]*site:\s*["']([^"']+)["']/m,
    )?.[1];
    expect(origins).toContain(origin);
  });

  it("binds the api and app workers in production and staging", () => {
    // Cloudflare does not inherit bindings into named environments, and a dry
    // run accepts any target. A missing, misspelled or swapped one fails only
    // once requests go through it.
    const site = readConfig("site");
    const api = readConfig("api");
    const app = readConfig("app");

    for (const environment of [undefined, "staging"]) {
      const { services } = environment ? site.env![environment] : site;
      expect(
        services,
        `"services" of ${workerName(site, environment)} in apps/site/wrangler.jsonc`,
      ).toEqual(
        expect.arrayContaining([
          { binding: "API_SERVICE", service: workerName(api, environment) },
          { binding: "APP_SERVICE", service: workerName(app, environment) },
        ]),
      );
    }
  });
});
