/**
 * Answers the requests that no file in `dist/` matches. Cloudflare serves the files
 * itself, before this worker runs.
 *
 * `not_found_handling: "single-page-application"` would need no script, but it returns
 * `index.html` with status 200 for a missing bundle too, and `public/_headers` lets
 * browsers keep that page at the bundle's URL for a year.
 */

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isRead = request.method === "GET" || request.method === "HEAD";

    if (isRead && /^\/_app(\/|$)/.test(url.pathname)) {
      // A 404 with the security headers of `public/_headers`, but also with its cache
      // rule for bundles, which cannot tell that the file is missing
      const upstream = await env.ASSETS.fetch(request);
      // Copied because the headers of `upstream` are read-only
      const response = new Response(upstream.body, upstream);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }

    // Any other path can be a route of the app. Other methods come here even for a
    // bundle: "/" is a file, so Cloudflare refuses them with a 405.
    url.pathname = "/";
    return env.ASSETS.fetch(new Request(url, request));
  },
};
