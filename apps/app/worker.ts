/**
 * Answers the requests that no file in `dist/` matches. Cloudflare serves the files
 * itself, before this worker runs.
 *
 * `not_found_handling: "single-page-application"` would need no worker, but it also
 * answers for a missing bundle: with `index.html`, status 200 and the year-long cache
 * that `public/_headers` gives `/_app/*`. A browser that asks for a bundle during a
 * deploy would then keep the page in its place.
 */

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isRead = request.method === "GET" || request.method === "HEAD";

    if (isRead && url.pathname.startsWith("/_app/")) {
      // A 404 with the headers of `public/_headers`, whose rules cannot depend on the
      // status, so it also has the year-long cache
      const missing = await env.ASSETS.fetch(request);
      // Copied because the headers of `missing` are read-only
      const response = new Response(missing.body, missing);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }

    // Any other path can be a route of the app. Other methods come here even for a
    // bundle, because "/" exists and so refuses them with a 405.
    url.pathname = "/";
    return env.ASSETS.fetch(new Request(url, request));
  },
};
