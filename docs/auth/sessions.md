# Sessions & Protected Routes

Session state is managed exclusively through TanStack Query. The auth client fetches session data, TanStack Query caches it, and route guards use the cache to protect pages – no direct `auth.useSession()` calls or local storage.

## Session Query

The session query is defined in `apps/app/lib/queries/session.ts`:

```ts
export function sessionQueryOptions() {
  return queryOptions<SessionData | null>({
    queryKey: ["auth", "session"],
    queryFn: async () => {
      const response = await auth.getSession();
      if (response.error) throw response.error;
      return response.data;
    },
    staleTime: 30_000, // 30 seconds
    refetchOnWindowFocus: "always",
    retry: retryUnlessDenied,
  });
}
```

Key behaviors:

- Returns `null` when unauthenticated (not an error)
- 30-second stale time keeps auth state current without excessive requests
- Refetches each time the browser tab becomes visible again, even while fresh, because another tab can sign out, or in as someone else
- 401/403/409 errors are not retried – retrying won't help for auth failures. The organization, members and billing queries share the rule, `retryUnlessDenied` in `apps/app/lib/errors.ts`
- Everything else follows the shared `QueryClient` – see [State & Data Fetching](../frontend/state.md)

### Session Data Shape

```ts
interface SessionData {
  user: User; // id, name, email, emailVerified, image, ...
  session: Session; // id, token, expiresAt, ...
}
```

Both `user` and `session` must be present for valid auth state. Partial data (only user, only session) is treated as unauthenticated.

### Reading Session Data

```ts
// In components – triggers fetch if stale
const { data } = useSessionQuery();

// Sync check of cache only – no network request
const session = getCachedSession(queryClient);
const loggedIn = isValidSession(session);
```

### Session Refresh

A session lasts 7 days, and Better Auth extends it at most once a day, in the database and in the browser's cookie. If a response loses the renewed cookie, the browser misses that refresh, and an active user can be signed out. So only the session query's request, `/api/auth/get-session`, refreshes: `hooks.before` in `apps/api/lib/auth.ts` turns it off for the other auth endpoints, and server code that reads the session must do so itself:

```ts
await auth.api.getSession({ headers, query: { disableRefresh: true } });
```

## Several Accounts in One Browser

Tabs share a session cookie. When someone signs in as a different user in another tab, the current page can still display the previous account.

Requests that read or change a user's data therefore include `X-User-Id`, identifying the user displayed on the page. The API returns `409 Conflict` if that ID differs from the signed-in user, so an outdated tab cannot act on another account or cache its data under the wrong key. The API makes the comparison because application JavaScript cannot read the HttpOnly session cookie.

- **Better Auth client:** pass `fetchOptions: { headers: forUser(userId) }`, from `apps/app/lib/for-user.ts`. A middleware on `/api/auth/*` compares the users.
- **tRPC:** pass `{ context: { userId } }` as the second argument. `protectedProcedure` compares them. A batch has one header, so the client throws rather than send requests for different users together.

Take the user ID from what the page shows, such as the `TenantScope` in the query key, not from `getCachedSession()`: the cache can already have the next user while the page still shows the previous one.

A request without the header is not compared, so this is no authorization check. Signing in, signing out and reading the session leave it out. Signing out in an outdated tab therefore signs out whoever is signed in now.

## Protected Route Guard

The `(app)/route.tsx` layout route requires a session and an [organization](./organizations.md#onboarding):

```ts
// apps/app/routes/(app)/route.tsx
export const Route = createFileRoute("/(app)")({
  beforeLoad: async (args) => {
    if (!(await hasOrganization(args))) throw redirect({ to: "/onboarding" });
  },
  component: AppLayout,
  errorComponent: RouteError,
});
```

Both checks live in `apps/app/lib/guards.ts`:

- `requireSession()` redirects to `/login` with `returnTo`, so users land back after login. It is all the `(setup)` group asks for.
- `hasOrganization()` calls it, then checks the list of organizations. A cached organization is enough, so navigation is instant. If the cached list is empty, it fetches both again before it denies entry, because another tab can have created or joined an organization.

The `$organizationSlug` route uses the same `loadOrganizations()`, so that a slug missing from the cached list is looked up in a fresh one before the page says that it does not exist.

A failed request is not an answer: `RouteError` offers a retry instead of sending the user to onboarding.

`beforeLoad` returns nothing: pages read the session through `useSessionQuery()`, and a copy placed in route context would go stale the moment the session is revalidated.

`isValidSession()` is the single definition of "authenticated". `requireSession()`, `SessionGate` below, and `redirectSignedInUser()` all call it, so the partial-data rule can't drift between them.

### Mounted-Page Gates

`beforeLoad` runs when the router loads or invalidates a route, not when a mounted query changes on its own. That leaves a gap: `revalidateSession()` empties the cached session while the app stays mounted, and a background refetch can discover an expired one with no navigation in flight. Both leave mounted pages reading a missing session as a signed-out one. `SessionGate`, used by the `(app)` and `(setup)` layouts, closes that gap:

```tsx
function AppLayout() {
  return (
    <AuthErrorBoundary>
      <Layout>
        <SessionGate>
          <MembershipGate>
            <Outlet />
          </MembershipGate>
        </SessionGate>
      </Layout>
    </AuthErrorBoundary>
  );
}

function SessionGate({ children }: { children: ReactNode }) {
  const { data: session, isPending, error } = useSessionQuery();
  const router = useRouter();
  const valid = isValidSession(session);

  // Nothing else would move the user off a page that is already mounted.
  useEffect(() => {
    if (!isPending && !valid) void router.invalidate();
  }, [isPending, valid, router]);

  // A failed background refetch must not take a working page down.
  if (error && (!valid || isUnauthenticatedError(error))) throw error;
  if (isPending || !valid)
    return (
      <p>
        <Trans>Loading...</Trans>
      </p>
    );

  return children;
}
```

`beforeLoad` owns redirects; `SessionGate` owns the mounted subtree and hands an invalid session back to the router rather than redirecting itself, so `returnTo` is built in one place. Errors go to `AuthErrorBoundary`, or in `(setup)` to `RouteError`, and both offer sign-in recovery on a 401. A failed background refetch is the exception: it leaves the valid cached session in place, so only a 401 replaces the page. A session that has ended is not an error – the API answers `null`, and the gate sends the user to the login page.

Because the gate withholds children until the session is known, pages below it read `useSessionQuery()` directly and never handle its pending or error state.

Two more gates cover a refetch that finds that the user was removed. `MembershipGate` reruns the guard when no organization is left. `OrganizationGate`, in the `$organizationSlug` route, says "Page not found" when the one in the URL is gone. Pages under `$organizationSlug` call `useTenantScope()` from `#components/workspace` for `{ userId, organizationId }`, both non-null.

## Login Page

The login and signup routes handle the inverse – redirecting authenticated users away:

```ts
// apps/app/routes/(auth)/login.tsx
export const Route = createFileRoute("/(auth)/login")({
  validateSearch: returnToSearchSchema,
  beforeLoad: redirectSignedInUser,
});
```

`redirectSignedInUser()` in `apps/app/lib/guards.ts` sends a signed-in user to `returnTo`, or to `/` without one. If the session check fails, the form still shows.

After successful authentication, the login page revalidates the session. `beforeLoad` then redirects to the destination, unless its request failed, in which case the page navigates itself and the next guard offers a retry:

```ts
async function handleSuccess() {
  await revalidateSession(queryClient, router);
  if (router.state.location.pathname === "/login") {
    await router.navigate({ href: search.returnTo ?? "/" });
  }
}
```

`revalidateSession` resets the session query (forcing a fresh fetch) and invalidates the router so `beforeLoad` re-runs with new data. It resets rather than removes, because removing a query does not notify mounted components, which would go on showing the old session.

## Sign Out

`useSignOut()` ends the server session, then clears the cache and hard-redirects:

```ts
// apps/app/lib/queries/session.ts
export function useSignOut() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (_: { returnTo: string } | void) => {
      const { error } = await auth.signOut();
      if (error) throw error;
    },
    onSuccess: (_, options) => {
      queryClient.setQueryData(sessionQueryKey, null);
      window.location.href = options
        ? `/login?returnTo=${encodeURIComponent(options.returnTo)}`
        : "/login";
    },
  });
}
```

Pass `returnTo` for a user who has to change accounts to use the page. Everything local happens in `onSuccess`, never unconditionally. Better Auth resolves with `{ error }` rather than throwing, so a discarded error would clear the session locally while the server still honours it – and the login guard would find that session and send the user straight back into the app. `SignOutAlert` shows `signOut.error` for the same reason.

The hard redirect drops all in-memory state – component state, TanStack Query cache – so nothing carries over to the next user. `setQueryData(null)` beats `invalidateQueries` because a session is binary state: there is nothing worth refetching.

## Auth Error Boundary

The `AuthErrorBoundary` wraps the `(app)` layout and catches authentication errors that occur during rendering (e.g., a tRPC call returns 401):

```ts
// apps/app/components/auth/auth-error-boundary.tsx
export function AuthErrorBoundary({ children }) {
  return (
    <ErrorBoundary
      FallbackComponent={AuthAwareErrorFallback}
      onError={(error) => {
        if (isUnauthenticatedError(error)) {
          queryClient.removeQueries({ queryKey: sessionQueryKey });
        }
      }}
    >
      {children}
    </ErrorBoundary>
  );
}
```

The fallback UI shows two options:

- **Try again** – resets the error boundary and refetches the session
- **Sign in** – clears session cache and redirects to `/login` with `returnTo`

Auth errors (401) get the auth-specific fallback. Other errors (500, network) get a generic error fallback with a retry button. If the bundle of a page did not load, the button reloads the page instead, because the router keeps the failed import.

## Auth Hint Cookie

The API worker manages a lightweight routing cookie alongside the session. It is `__Host-auth=1` (HTTPS) or `auth=1` (HTTP dev).

The site worker reads this cookie to decide how to route `/`:

```ts
// apps/site/worker.ts
const hasAuthHint =
  getCookie(c, "__Host-auth") === "1" || getCookie(c, "auth") === "1";

const upstream = hasAuthHint ? c.env.APP_SERVICE : c.env.ASSETS;
```

This cookie is **not a security boundary** – it's a performance optimization. False positives (stale cookie after session expiry) cause one extra redirect to `/login`. The API worker is always the authority for session validation.

Better Auth's `after` hook copies what a response does to the session cookie:

| Event | Action |
| --- | --- |
| New session (sign-in, sign-up, OAuth) | Set the hint for as long as the session cookie |
| Session refresh | Renew it |
| Sign-out, revoked session, deleted account | Clear it |
| Session check with no valid session | Clear it, even if there is no session cookie |

See [ADR-0001](../adr/0001-auth-hint-cookie.md) for the design rationale.
