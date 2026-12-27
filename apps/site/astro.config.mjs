import react from "@astrojs/react";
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

export default defineConfig({
  // Canonical links and social tags name production on every build, staging
  // included, so a shared link never points at staging; `APP_ORIGIN` would give
  // the dev server's. `edge-routing.test.ts` holds `site` to a custom domain in
  // `wrangler.jsonc`.
  site: "https://example.com",
  // Pages name `/about` as their address, and `html_handling` in `wrangler.jsonc`
  // serves them there. In development `/about/` is a 404, so a wrong link is noticed.
  trailingSlash: "never",
  srcDir: ".",
  integrations: [react()],
  // Without a port in the origin, the default applies.
  server: { port: Number(new URL(env.SITE_ORIGIN).port) || undefined },
  vite: {
    // Astro recommends Tailwind v4's dedicated Vite plugin.
    plugins: [tailwindcss(), devAppRedirects],
    // Fail when the port is taken instead of moving away from SITE_ORIGIN.
    server: { strictPort: true },
  },
});
