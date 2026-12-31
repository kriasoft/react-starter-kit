# State & Data Fetching

Server state is managed with [TanStack Query](https://tanstack.com/query/latest). Query modules call either the tRPC client or the Better Auth client, depending on which system owns the operation. Client state needs [no library](#client-state).

## tRPC Client

`apps/app/lib/trpc.ts` exports one thing – the tRPC client:

```tsx
import { trpcClient } from "#lib/trpc";
```

It sends requests to `/api/trpc` with batched HTTP transport and includes credentials for cookie-based auth. A logger link is added in development.

Call it from a query module rather than from a component, so each cache key is written once. That is the pattern the rest of this page follows.

## QueryClient Defaults

`apps/app/lib/query.ts` sets only what this project decided differently from [TanStack Query's own defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults), so nothing here goes stale when upstream changes its mind.

| Option | Value | Why |
| --- | --- | --- |
| `staleTime` | 2 min | Upstream defaults to `0`, which refetches on nearly every mount |
| `refetchOnReconnect` | `"always"` | Default `true` still honours `staleTime`; after connectivity loss, data age says nothing about correctness |
| `mutations.retry` | `false` | Matches upstream, stated because it is a safety invariant |
| `mutations.networkMode` | `"always"` | Send a mutation even when offline. By default it would wait for a connection, and could then run after the user or the organization has changed |

Mutations are never retried. A lost response looks exactly like a failed request, so retrying a create can run it twice on the server and still report failure. Opt in per mutation where the operation is idempotent.

## Session Query

The session query (`apps/app/lib/queries/session.ts`) is the canonical example of a query module. It overrides global defaults where auth requires different behavior:

```tsx
export function sessionQueryOptions() {
  return queryOptions<SessionData | null>({
    queryKey: ["auth", "session"],
    queryFn: async () => {
      const response = await auth.getSession();
      if (response.error) throw response.error;
      return response.data;
    },
    // Auth state should stay fresher than general data
    staleTime: 30_000,
    // Another tab can sign out, or sign in as someone else. Runs when this tab
    // becomes visible again, not when its window gets the focus.
    refetchOnWindowFocus: "always",
    // Don't retry 401/403/409 – retrying won't help
    retry: retryUnlessDenied,
  });
}
```

Returns `null` when unauthenticated – not an error. The module also exports helpers for cache access:

| Export | Purpose |
| --- | --- |
| `useSessionQuery()` | Basic hook |
| `getCachedSession(queryClient)` | Sync cache read (no network) |
| `isValidSession(session)` | Type guard – requires both `user` and `session` |
| `useSignOut()` | Mutation – ends the server session, then clears the cache and hard redirects |
| `revalidateSession(queryClient, router)` | Empties the cached query so `beforeLoad` fetches fresh |

## Query Modules

A query module owns the cache key and the freshness rules for one slice of server state. Components consume the module, never `trpcClient` directly. The billing module is the one to copy:

```tsx
// apps/app/lib/queries/billing.ts
export const billingQueryKey = ["billing", "subscription"] as const;

export function billingQueryOptions({ userId, organizationId }: TenantScope) {
  return queryOptions({
    queryKey: [...billingQueryKey, { userId, organizationId }] as const,
    queryFn: () =>
      trpcClient.billing.subscription.query(
        { organizationId },
        { context: { userId } },
      ),
    // The user can lose access at any time, so ask again on every mount and each
    // time the tab becomes visible.
    staleTime: 0,
    retry: retryUnlessDenied,
  });
}

export function useBillingQuery(scope: TenantScope) {
  return useQuery(billingQueryOptions(scope));
}
```

A `TenantScope` is a user and an organization, both required; pages of an organization get it from `useTenantScope()`. `billingQueryKey` is the prefix for bulk invalidation. `organizationId` is in the full key and in the request, so switching organizations selects another cache entry. The API does not take it from the session, which need not name the organization on the page. `userId` is in the key because the cache can outlive the session, and the next user needs an entry of their own. It is also sent, as `context`, so that the API can [refuse a request made for another user](../auth/sessions.md#several-accounts-in-one-browser). The same options factory works in a component, a route `beforeLoad`, a prefetch, and a test – which is what keeps the key from drifting.

Not every module wraps tRPC. `apps/app/lib/queries/organization.ts` calls the Better Auth client, because the organization plugin already enforces membership and roles server-side.

## Reading a Query in a Component

Handle `error` and `isPending` before reading `data`, so a failed request never renders as a known answer. Without those guards `BillingCard` (`apps/app/routes/(app)/$organizationSlug/settings/billing.tsx`) would tell a paying customer they are on the free plan:

```tsx
function BillingCard({ scope }: { scope: TenantScope }) {
  const { t } = useLingui();
  const {
    data: billing,
    isPending,
    error,
  } = useQuery({
    ...billingQueryOptions(scope),
    // Polls for a moment, in case Stripe's webhook is late
  });

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorStatus(error) === 403
          ? t`You don’t have access to this workspace. Switch to another one in the sidebar.`
          : t`Could not load billing.`}
      </p>
    );
  }
  if (isPending) {
    return (
      <BillingNotice>
        <Trans>Loading...</Trans>
      </BillingNotice>
    );
  }
  if (!billing.enabled) return <BillingNotSetUp />;

  // `billing` is known from here on
}
```

Guard on `isPending` rather than `isLoading`. `isLoading` is `isPending && isFetching`, so it reads false while a request is paused offline or skipped with `skipToken` – both cases where `data` is still unknown.

## Mutations

Mutations live in the query module too, next to the queries they invalidate – that is why `useCreateOrganization` sits in `organization.ts` and `useEndSubscription`, which calls a tRPC mutation, in `billing.ts`. [Add a tRPC Procedure](../recipes/new-procedure.md#4-add-the-query-module) builds one.

## Cache Invalidation

Invalidate by query key, or by a prefix of several, to refresh related data after mutations:

```tsx
// Invalidate one organization's projects. Cancel first after a create:
// invalidating reuses a first load under way, which could miss the new row.
const { queryKey } = projectsQueryOptions({ userId, organizationId });
await queryClient.cancelQueries({ queryKey });
await queryClient.invalidateQueries({ queryKey });

// Invalidate all billing queries (any org)
queryClient.invalidateQueries({ queryKey: ["billing", "subscription"] });
```

For session changes, call `revalidateSession(queryClient, router)`. It uses `resetQueries` instead of `invalidateQueries`, which forces `beforeLoad` guards to fetch fresh data rather than serving stale cache. `removeQueries` would not do: it leaves mounted components on the old data.

## Client State

Data from the server is not client state: it stays in TanStack Query. For the rest, start with component state, and move on only for the reason given:

1. **Component state** – `useState` in the component that needs it, or in the closest parent of those that do, passed down as props. The sidebar's state is in `apps/app/components/layout/index.tsx`, because only that subtree reads it.
2. **The URL** – when a reload, the Back button, or a shared link must keep it, such as a tab or a filter. Use a path or a [search param](https://tanstack.com/router/latest/docs/framework/react/guide/search-params).
3. **Context** – when it would have to pass through components that do not use it, such as the state of the workspace switcher in `apps/app/components/workspace/workspace-switcher-context.tsx`.
4. **A store** – when it can change outside React, such as a saved setting that another tab can edit, or the status of a connection. A module variable and [`useSyncExternalStore`](https://react.dev/reference/react/useSyncExternalStore) are enough, as in `apps/app/lib/theme.tsx`. Add a library only when stores derive from each other, or when components need to follow parts of a large one.

See [Forms & Validation](./forms.md) for mutation patterns in form submissions. For library reference, see the [TanStack Query docs](https://tanstack.com/query/latest/docs/framework/react/overview) and [tRPC docs](https://trpc.io/docs/client/react).
