# TanStack Queries

This directory owns reusable server-state queries. Components and route loaders share the same `queryOptions()` factories so cache keys, fetch functions, and freshness rules cannot diverge.

## Modules

| Module | Cache key | Purpose |
| --- | --- | --- |
| `session.ts` | `['auth', 'session']` | Better Auth session and auth-state helpers |
| `billing.ts` | `['billing', 'subscription', { userId, organizationId }]` | Subscription state scoped to the active organization, plus the Stripe checkout and portal redirects |
| `config.ts` | `['config', 'socialProviders']` | Server-derived deployment capabilities |
| `organization.ts` | `['organization', 'members', activeOrgId]` | Members of the active organization, plus organization creation |

Tests live beside the query modules.

## Module Shape

A query module normally exports a stable key, an options factory, and only the hooks or cache helpers its callers use:

```ts
export const widgetQueryKey = ["widget", "detail"] as const;

export function widgetQueryOptions(id: string) {
  return queryOptions({
    queryKey: [...widgetQueryKey, id] as const,
    queryFn: () => trpcClient.widget.byId.query({ id }),
  });
}

export function useWidget(id: string) {
  return useQuery(widgetQueryOptions(id));
}
```

Use the same options factory in route `beforeLoad`, component hooks, prefetches, and tests. Do not repeat an equivalent key or fetch function at each call site.

## Rules

- Include every value that changes the result in the query key. For a tenant read that is a `TenantScope`. The request sends its organization too. The API takes the user from the session, but the cache outlives the session, so the key needs the user as well.
- Use a stable prefix for intentional bulk invalidation.
- Normalize optional key parts when `undefined` and `null` mean the same thing.
- Let query functions throw meaningful errors; components and route boundaries decide how to present them.
- Override global freshness, retry, or refetch behavior only when the domain has a concrete reason. Social providers never go stale, because they are fixed for a deployment. Tenant reads are never fresh, because the user can lose access at any time. Reads that need a session or a membership use `retry: retryUnlessDenied` from `lib/errors.ts`, so a 401 or 403 shows at once. As a `QueryClient` default it would also turn on retries for `fetchQuery` and `prefetchQuery`.
- Better Auth resolves with `{ error }` instead of throwing. Rethrow it, or a failed request looks like a successful one.
- Do not put sessions or other server state in local storage.

## Testing

Tests that inspect cache behavior should create an isolated client with retries disabled:

```ts
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
```

Test key composition and cache helpers directly. Procedure response mapping belongs in API router tests; TanStack Query itself does not need to be retested.

See [State and Data Fetching](https://reactstarter.com/frontend/state) and [Testing](https://reactstarter.com/testing) for application-level patterns.
