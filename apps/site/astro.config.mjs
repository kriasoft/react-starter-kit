import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { loadEnv } from "vite";

// Astro does not expose the root .env to this config file, so load it explicitly.
const env = loadEnv(process.env.NODE_ENV || "development", "../..", "");

/**
 * Sends sign-in links to the app's dev server. Deployed, `worker.ts` serves both
 * from one origin. Not Astro `redirects`: those would also be built into `dist`.
 */
const devAppRedirects = {
  name: "dev-app-redirects",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const { pathname, search } = new URL(req.url, env.SITE_ORIGIN);
      if (pathname !== "/login" && pathname !== "/signup") return next();
      res.writeHead(302, {
        Location: new URL(pathname + search, env.APP_ORIGIN).href,
      });
      res.end();
    });
  },
};

/**
 * Fails the build on inline scripts, which the Content-Security-Policy in
 * `public/_headers` blocks. The dev server does not send it, so they would stop working
 * only once deployed. Astro starts `client:*` components with inline scripts, and an
 * upgrade can change them, so the policy does not list their hashes.
 */
const noInlineScripts = {
  name: "no-inline-scripts",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      // JSON, such as structured data, does not run, so the policy allows it.
      const inlineScript =
        /<script(?![^>]*\s(?:src=|type="application\/(?:ld\+)?json"))[\s>]/i;
      const root = fileURLToPath(dir);
      const blocked = [];
      for (const file of await readdir(root, { recursive: true })) {
        if (!file.endsWith(".html")) continue;
        const html = await readFile(join(root, file), "utf8");
        if (inlineScript.test(html)) blocked.push(file);
      }
      if (blocked.length > 0) {
        throw new Error(
          `The Content-Security-Policy in public/_headers blocks the inline scripts in ${blocked.join(", ")}. ` +
            "They come from `client:*` or from a <script> with an attribute such as `is:inline` or `async`. apps/site/README.md says what to use instead.",
        );
      }
    },
  },
};

export default defineConfig({
  // The origin in canonical links, social tags, `robots.txt` and the sitemap. It is
  // production's on every build, so a shared link never points at staging;
  // `APP_ORIGIN` would give the dev server's. `edge-routing.test.ts` holds it to a
  // custom domain in `wrangler.jsonc`.
  site: "https://example.com",
  // Pages name `/about` as their address, and `html_handling` in `wrangler.jsonc`
  // serves them there. In development `/about/` is a 404, so a wrong link is noticed.
  trailingSlash: "never",
  srcDir: ".",
  // React components render to static HTML only: see `noInlineScripts`.
  integrations: [react(), sitemap(), noInlineScripts],
  // Without a port in the origin, the default applies.
  server: { port: Number(new URL(env.SITE_ORIGIN).port) || undefined },
  vite: {
    // Astro recommends Tailwind v4's dedicated Vite plugin.
    plugins: [tailwindcss(), devAppRedirects],
    // 0 makes Astro write small scripts and styles to files. Inline, the
    // Content-Security-Policy in `public/_headers` would block them.
    build: { assetsInlineLimit: 0 },
    // Fail when the port is taken instead of moving away from SITE_ORIGIN.
    server: { strictPort: true },
  },
});
