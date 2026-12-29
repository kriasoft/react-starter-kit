# API Server

Hono + tRPC API server with Better Auth, Drizzle ORM, and Stripe billing. Runs on Cloudflare Workers, or as a [container](https://reactstarter.com/deployment/container).

[Documentation](https://reactstarter.com/api/) | [Auth](https://reactstarter.com/auth/) | [Database](https://reactstarter.com/database/) | [Deployment](https://reactstarter.com/deployment/)

## Development

| Command | Purpose |
| --- | --- |
| `bun api:dev` | Start the dev server at `API_ORIGIN` |
| `bun api:build` | Bundle `server.ts` for the image; Wrangler bundles the worker |
| `bun api:test` | Run the tests |

## Structure

```bash
routers/          # tRPC routers organized by domain
mcp/              # MCP server for AI assistants, with a file per tool in tools/
lib/              # Context, middleware, auth config
worker.ts         # Cloudflare Worker entry point
server.ts         # Bun server entry point, for the container image
dev.ts            # Local server, run by Bun
index.ts          # The types its clients import
```
