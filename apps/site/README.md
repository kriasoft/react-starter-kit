# Edge Router

Astro-based edge worker that routes traffic to the app and API workers via Cloudflare service bindings.

[Documentation](https://reactstarter.com/architecture/edge) | [Deployment](https://reactstarter.com/deployment/)

## Development

```bash
bun site:dev       # Start dev server (http://localhost:4321)
bun site:build     # Build for production
bun site:deploy    # Deploy to Cloudflare Workers
```

The `dev` script sets `ASTRO_DEV_BACKGROUND=0` because Astro otherwise moves to the background when an AI agent starts it, and keeps running after `bun dev` stops.

## Routing

- `/api/*` → API worker
- App routes → App worker
- Static assets served directly from the edge
