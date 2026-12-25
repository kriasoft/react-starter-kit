# Routing

The app uses [TanStack Router](https://tanstack.com/router/latest) with file-based routing. Routes are defined as files in `apps/app/routes/` and TanStack Router generates a typed route tree automatically.

## Route File Convention

Each file in `routes/` becomes a route. The file path determines the URL:

```bash
apps/app/routes/
├── __root.tsx              → Root layout (wraps everything)
├── (auth)/
│   ├── login.tsx           → /login
│   └── signup.tsx          → /signup
├── (setup)/
│   ├── route.tsx           → Layout for all (setup) routes
│   ├── invite.$invitationId.tsx → /invite/:invitationId
│   └── onboarding.tsx      → /onboarding
└── (app)/
    ├── route.tsx           → Layout for all (app) routes
    ├── index.tsx           → / (dashboard)
    ├── members.tsx         → /members (redirects to /settings/members)
    └── settings/
        ├── index.tsx       → /settings (redirects to /settings/account)
        ├── account.tsx     → /settings/account
        ├── billing.tsx     → /settings/billing
        └── members.tsx     → /settings/members
```

Parenthesized directories like `(app)` and `(auth)` are **route groups** – they create layout boundaries without affecting the URL. `/settings/account` is the URL, not `/(app)/settings/account`.

The generated route tree lives at `apps/app/lib/routeTree.gen.ts`. Don't edit it – run `bun app:dev` and TanStack Router regenerates it on file changes.

## Route Groups

The route groups differ in what they require:

| Group | Purpose | Auth behavior |
| --- | --- | --- |
| `(app)` | Pages of an organization | Redirects to `/login` without a session, and to `/onboarding` without an [active organization](/auth/organizations#onboarding) |
| `(setup)` | Onboarding and invitations | Redirects to `/login` without a session |
| `(auth)` | Login/signup pages | Redirects to `returnTo`, or `/`, if already authenticated |

## Root Route

The root route (`__root.tsx`) creates the router context and wraps the outlet in an error boundary:

```tsx
// apps/app/routes/__root.tsx
export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
}>()({
  component: Root,
});

function Root() {
  return (
    <>
      <AppErrorBoundary>
        <Outlet />
      </AppErrorBoundary>
      <Devtools />
    </>
  );
}
```

The `queryClient` in context is what makes `beforeLoad` guards possible – route guards can prefetch or read cached data before rendering.

## Devtools

`components/devtools.tsx` mounts [TanStack Devtools](https://tanstack.com/devtools/latest) with the Router and Query panels as plugins of one shell. It renders `null` outside development, so nothing reaches your production bundle.

::: tip

The trigger is invisible until you hover the bottom-right corner. `Ctrl+Shift+X` opens the panel without it.

:::

Position, theme, panel side, and the hotkey are settings the shell persists per browser. The `config` prop only seeds them – once you change one from the panel's settings tab, that value wins.

`Devtools` sits outside `AppErrorBoundary` and carries its own boundary, so a render failure in either subtree can't take down the other.

## Auth Guards

### Protecting app routes

The `(app)/route.tsx` layout guards every page under it, so a new page is protected by default:

```tsx
// apps/app/routes/(app)/route.tsx
export const Route = createFileRoute("/(app)")({
  beforeLoad: async (args) => {
    if (!(await canEnterApp(args))) {
      throw redirect({
        to: "/onboarding",
        search: { returnTo: args.location.href },
      });
    }
  },
  component: AppLayout,
  errorComponent: RouteError,
});
```

The check is cache-first, which makes later navigations instant. See [Sessions & Protected Routes](/auth/sessions#protected-route-guard).

### Redirecting authenticated users

Login and signup routes redirect authenticated users away:

```tsx
// apps/app/routes/(auth)/login.tsx
export const Route = createFileRoute("/(auth)/login")({
  validateSearch: returnToSearchSchema,
  beforeLoad: async ({ context, search }) => {
    try {
      const session = await context.queryClient.query(sessionQueryOptions());
      if (isValidSession(session)) {
        throw redirect({ href: search.returnTo ?? "/" });
      }
    } catch (error) {
      if (isRedirect(error)) throw error;
      // Show login form for fetch errors
    }
  },
  component: LoginPage,
});
```

## Search Params

Validate and transform search params with Zod. `returnToSearchSchema` in `apps/app/lib/auth-config.ts` drops an unsafe `returnTo`, which prevents open redirects:

```tsx
export const returnToSearchSchema = z.object({
  returnTo: z
    .string()
    .refine((url) => getSafeRedirectUrl(url) === url)
    .optional()
    .catch(undefined),
});
```

An explicit `/` is kept, because not every page defaults to it: an accepted invitation opens `/settings/members`.

Access validated search params in the component:

```tsx
function LoginPage() {
  const search = Route.useSearch();
  // search.returnTo is a safe path or undefined – validated at parse time
}
```

## Navigation

Use the `<Link>` component for type-safe navigation:

```tsx
import { Link } from "@tanstack/react-router";

<Link to="/settings/account">Settings</Link>

// Active styling
<Link
  to="/settings/account"
  activeProps={{ className: "font-bold text-primary" }}
>
  Settings
</Link>

// With search params
<Link to="/login" search={{ returnTo: "/settings/account" }}>
  Log in
</Link>
```

For programmatic navigation:

```tsx
const router = useRouter();
await router.navigate({ to: "/settings/account" });
```

## Adding a New Route

1. Create a route file:

```tsx
// apps/app/routes/(app)/projects.tsx
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/(app)/projects")({
  component: Projects,
});

function Projects() {
  return (
    <div className="p-6">
      <h2 className="text-2xl font-bold">Projects</h2>
    </div>
  );
}
```

2. The route tree regenerates automatically during `bun app:dev`. The new page is available at `/projects` and protected by the `(app)` layout guard.

3. Add `projects` to `APP_PATHS` in `apps/site/worker.ts`. The site worker forwards only the paths listed there, so an unlisted route reaches the app on client-side navigation but 404s on direct load. The path must not collide with a marketing page in `apps/site/pages/` – `apps/app/lib/edge-routing.test.ts` fails on either mistake.

4. Link to it from `ProductNav` in `apps/app/components/layout/sidebar-nav.tsx`, or from `SettingsNav` if it configures the account or the organization ([ADR-0016](/adr/0016-settings-in-the-app-shell)). See [State & Data Fetching](./state.md) for loading data in your new route.

For more on TanStack Router, see the [official docs](https://tanstack.com/router/latest/docs/framework/react/overview).
