# TanStack Queries

This directory owns reusable server-state queries. Components and route loaders share the same `queryOptions()` factories so cache keys, fetch functions, and freshness rules cannot diverge.

## Modules

| Module | Cache key | Purpose |
| --- | --- | --- |
| `session.ts` | `['auth', 'session']` | Better Auth session and auth-state helpers |
| `account.ts` | `['account', 'deletionPreview', userId]` | Which organizations go with the account or block its deletion, plus deleting it |
| `billing.ts` | `['billing', 'subscription', { userId, organizationId }]` | Subscription state scoped to one organization, plus the Stripe checkout and portal redirects, and ending a subscription early |
| `config.ts` | `['config', 'socialProviders']` | Server-derived deployment capabilities |
| `organization.ts` | `['organization', 'list', userId]`, `['organization', 'members', { userId, organizationId }]`, `['organization', 'members', { userId, organizationId }, 'own-role']` | The user's organizations, and the name, members and own role of one, plus creating, updating and deleting |
| `member.ts` | – | Changing a member's role, removing a member, and leaving |
| `passkey.ts` | `['auth', 'passkeys', userId]` | The user's passkeys, plus adding and removing them |
| `invitation.ts` | `['invitation', 'pending', { userId, organizationId }]`, `['invitation', 'received', userId]`, `['invitation', 'detail', { userId, invitationId }]` | Pending invitations, the ones the user received and the one a link points to, plus inviting, canceling, accepting and declining |

Tests live beside the query modules.

## Module Shape

A query module normally exports a stable key, an options factory, and only the hooks or cache helpers its callers use. This one reads a public procedure; a protected one also needs the user, as in `billing.ts`:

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

- Include every value that changes the result in the query key. For a tenant read that is a `TenantScope`: the organization, which the request sends too, and the user, because the cache can outlive the session. Send the user too, with `forUser()` or tRPC's `context`, or another account's answer can land under this key.
- Use a stable prefix for intentional bulk invalidation.
- Normalize optional key parts when `undefined` and `null` mean the same thing.
- Let query functions throw meaningful errors; components and route boundaries decide how to present them.
- Override global freshness, retry, or refetch behavior only when the domain has a concrete reason. Social providers never go stale, because they are fixed for a deployment. Tenant reads use `staleTime: 0`, because the user can lose access at any time.
- Set `retry: retryUnlessDenied` on reads that need a session or a membership, so a 401, 403 or 409 shows at once. It is not a `QueryClient` default, because that would also turn on retries for `queryClient.query()`.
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
