import type { APIRoute } from "astro";

// Not a static file, because the sitemap's address must be absolute, and `site` in
// `astro.config.mjs` holds the domain.
export const GET: APIRoute = ({ site }) =>
  new Response(`# Allow crawling of all content
User-agent: *
Disallow:

Sitemap: ${new URL("/sitemap-index.xml", site)}
`);
