# API Server

Hono + tRPC API server with Better Auth, Drizzle ORM, and Stripe billing. Runs on Cloudflare Workers.

[Documentation](https://reactstarter.com/api/) | [Auth](https://reactstarter.com/auth/) | [Database](https://reactstarter.com/database/) | [Deployment](https://reactstarter.com/deployment/)

## Development

| Command | Purpose |
| --- | --- |
| `bun api:dev` | Start dev server (<http://127.0.0.1:8787>) |
| `bun api:build` | Bundle `server.ts` for the image; Wrangler bundles the worker |
| `bun api:test` | Run the tests |

## Structure

```bash
routers/          # tRPC routers organized by domain
lib/              # Context, middleware, auth config
worker.ts         # Cloudflare Worker entry point
server.ts         # Bun server entry point, for the container image
dev.ts            # Local server, run by Bun
index.ts          # The types its clients import
```
