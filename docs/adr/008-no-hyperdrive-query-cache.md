# ADR-008 One database client, no Hyperdrive query cache

**Status:** Accepted

**Date:** 2026-12-19 **Tags:** database, cloudflare, hyperdrive, caching

## Problem

- The API exposed two clients over two Hyperdrive configurations: `ctx.db`, uncached, and `ctx.dbCached`, served from Hyperdrive's query cache. Every query became a choice between them, and the wrong one for a membership or billing check was an authorization hole: Hyperdrive does not invalidate on write, so a row could be up to 75 seconds old.
- Nothing used `ctx.dbCached`, and by Cloudflare's documentation it would not have cached anything: Hyperdrive [skips queries sent without prepared statements](https://developers.cloudflare.com/hyperdrive/observability/troubleshooting/#uncached-queries), and Drizzle's `postgres-js` driver sends every query through `sql.unsafe()`, which disables them.

## Decision

- One client, `ctx.db`, over one Hyperdrive configuration per environment, bound as `HYPERDRIVE`. Hyperdrive stays for connection pooling.
- Terraform sets `caching.disabled = true` explicitly, because Cloudflare caches by default.

## Alternatives (brief)

- **Keep both, with a driver that prepares statements** – makes the cache work, but keeps the choice on every query and a second pool drawing on the same database connections.
- **One cached configuration** – stale sessions, roles and read-after-write results.

## Impact

- Positive: reads are always current, and application code no longer depends on a Cloudflare feature.
- Negative/Risks: repeated reads always reach Postgres. Cache where the data can be invalidated or is public anyway: TanStack Query in the app, `Cache-Control` on public responses. Revisit only for a measured hot query that tolerates staleness.

## Links

- Code/Docs: `apps/api/lib/db.ts`, `infra/modules/cloudflare/main.tf`, [Query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)
- Related ADRs: [ADR-002](/adr/002-terraform-wrangler-boundary), which counts two Hyperdrive configurations per environment; there is now one
