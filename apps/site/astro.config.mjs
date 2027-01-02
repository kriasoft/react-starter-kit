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
  integrations: [react(), sitemap()],
  // Without a port in the origin, the default applies.
  server: { port: Number(new URL(env.SITE_ORIGIN).port) || undefined },
  vite: {
    // Astro recommends Tailwind v4's dedicated Vite plugin.
    plugins: [tailwindcss(), devAppRedirects],
    // The Content-Security-Policy in `public/_headers` blocks inline code, and the dev
    // server does not send it. 0 makes Astro write small scripts and styles to files.
    // It does not cover `is:inline` and `client:*`, which stay blocked in production.
    build: { assetsInlineLimit: 0 },
    // Fail when the port is taken instead of moving away from SITE_ORIGIN.
    server: { strictPort: true },
  },
});
