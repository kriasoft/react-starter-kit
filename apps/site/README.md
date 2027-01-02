# Marketing Site and Edge Router

Marketing pages built with Astro, served by a Hono worker that forwards app and API requests through Cloudflare service bindings.

[Documentation](https://reactstarter.com/architecture/edge) | [Deployment](https://reactstarter.com/deployment/)

## Development

| Command          | Purpose                                    |
| ---------------- | ------------------------------------------ |
| `bun site:dev`   | Start dev server (<http://localhost:4321>) |
| `bun site:build` | Build for production                       |

The `dev` script sets `ASTRO_DEV_BACKGROUND=0` because Astro otherwise moves to the background when an AI agent starts it, and keeps running after `bun dev` stops.

In development, `/login` and `/signup` redirect to the app at `APP_ORIGIN`, so `bun app:dev` must be running too.

Style links as buttons with `class={buttonVariants()}`: `<Button asChild>` loses its classes in `.astro` files.

React components render to static HTML here. `client:*` components and inline scripts work in `bun dev` but fail the build, because the Content-Security-Policy in `public/_headers` blocks them. Instead:

- For small interactions, use a `<script>` without attributes in the `.astro` file. Astro writes it to a file. With `is:inline`, and with most other attributes, such as `async`, its code stays inline.
- For code that must run before the page is drawn, put a file in `public/` and load it in the `<head>` with `<script is:inline src="/theme.js"></script>`.
- Build interactive React in `apps/app`.

## Routing

- `/api/*`, and `/mcp` with its two `/.well-known/` paths → API worker
- App routes, and what can be an [organization's URL](https://reactstarter.com/adr/0020-organization-urls) → App worker
- `/` → App worker or the marketing page, by the [auth hint cookie](https://reactstarter.com/adr/0001-auth-hint-cookie)
- Everything else → marketing pages and static files, or `pages/404.astro` with status 404
