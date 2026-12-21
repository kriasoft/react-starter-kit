import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { loadEnv } from "vite";

// Astro does not expose the root .env to this config file, so load it explicitly.
const env = loadEnv(process.env.NODE_ENV || "development", "../..", "");

export default defineConfig({
  // Social tags name production on every build, staging included, so a shared
  // link never points at staging; `APP_ORIGIN` would give the dev server's.
  // `edge-routing.test.ts` holds it to a custom domain in `wrangler.jsonc`.
  site: "https://example.com",
  srcDir: ".",
  integrations: [react()],
  // Without a port in the origin, the default applies.
  server: { port: Number(new URL(env.SITE_ORIGIN).port) || undefined },
  vite: {
    // Astro recommends Tailwind v4's dedicated Vite plugin.
    plugins: [tailwindcss()],
    // Fail when the port is taken instead of moving away from SITE_ORIGIN.
    server: { strictPort: true },
  },
});
