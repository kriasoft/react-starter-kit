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
│   ├── oauth.consent.tsx   → /oauth/consent
│   └── onboarding.tsx      → /onboarding
├── unsubscribe.tsx         → /unsubscribe
└── (app)/
    ├── route.tsx           → Layout for all (app) routes
    ├── index.tsx           → / (redirects to the organization used last)
    ├── settings/
    │   ├── index.tsx       → /settings (redirects to /settings/account)
    │   └── account.tsx     → /settings/account
    └── $organizationSlug/
        ├── route.tsx       → Loads the organizations for the pages below
        ├── index.tsx       → /:organizationSlug (dashboard)
        └── settings/
            ├── index.tsx   → /:organizationSlug/settings (redirects to general)
            ├── general.tsx → /:organizationSlug/settings/general
            ├── billing.tsx → /:organizationSlug/settings/billing
            └── members.tsx → /:organizationSlug/settings/members
```

Parenthesized directories like `(app)` and `(auth)` are **route groups** – they create layout boundaries without affecting the URL. `/settings/account` is the URL, not `/(app)/settings/account`. A static segment wins over `$organizationSlug`, so `/settings` is never taken for an organization.

The generated route tree lives at `apps/app/lib/routeTree.gen.ts`. Don't edit it – run `bun app:dev` and TanStack Router regenerates it on file changes.

## Route Groups

The route groups differ in what they require:

| Group | Purpose | Auth behavior |
| --- | --- | --- |
| `(app)` | Pages in the app shell. Those of an organization go in `$organizationSlug/` | Redirects to `/login` without a session, and to `/onboarding` without an [organization](../auth/organizations.md#onboarding) |
| `(setup)` | Onboarding, invitations and the consent for [MCP clients](../recipes/mcp-server.md) | Redirects to `/login` without a session |
| `(auth)` | Login/signup pages | None for the group. Login and signup share a guard that redirects to `returnTo`, or `/`, if already authenticated |

## Root Route

The root route (`apps/app/routes/__root.tsx`) creates the router context and wraps the outlet in an error boundary. Around both, `DocumentTitle` names the tab after the `staticData.title` of the open page and, under `$organizationSlug`, the organization: "Members – Acme Inc – App".

The `queryClient` in context is what makes `beforeLoad` guards possible – route guards can prefetch or read cached data before rendering.

## Devtools

`components/devtools.tsx` mounts [TanStack Devtools](https://tanstack.com/devtools/latest) with the Router and Query panels as plugins of one shell. It renders `null` outside development, so nothing reaches your production bundle.

> [!TIP]
> The trigger is invisible until you hover the bottom-right corner. `Ctrl+Shift+X` opens the panel without it.

Position, theme, panel side, and the hotkey are settings the shell persists per browser. The `config` prop only seeds them – once you change one from the panel's settings tab, that value wins.

`Devtools` sits outside `AppErrorBoundary` and carries its own boundary, so a render failure in either subtree can't take down the other.

## Auth Guards

### Protecting app routes

The `(app)/route.tsx` layout guards every page under it, so a new page is protected by default:

```tsx
// apps/app/routes/(app)/route.tsx
export const Route = createFileRoute("/(app)")({
  beforeLoad: async (args) => {
    if (!(await hasOrganization(args))) throw redirect({ to: "/onboarding" });
  },
  component: AppLayout,
  errorComponent: RouteError,
});
```

The check is cache-first, which makes later navigations instant. See [Sessions & Protected Routes](../auth/sessions.md#protected-route-guard).

### Redirecting authenticated users

Login and signup routes redirect authenticated users away:

```tsx
// apps/app/routes/(auth)/login.tsx
export const Route = createFileRoute("/(auth)/login")({
  validateSearch: returnToSearchSchema,
  beforeLoad: redirectSignedInUser, // From apps/app/lib/guards.ts
  component: LoginPage,
});
```

## Search Params

Validate and transform search params with Zod. `returnToSearchSchema` in `apps/app/lib/return-to.ts` drops an unsafe `returnTo`, which prevents open redirects:

```tsx
export const returnToSearchSchema = z.object({
  returnTo: z
    .string()
    .refine((url) => getSafeRedirectUrl(url) === url)
    .optional()
    .catch(undefined),
});
```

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
import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

<Link to="/settings/account"><Trans>Settings</Trans></Link>

// Active styling
<Link
  to="/settings/account"
  activeProps={{ className: "font-bold text-primary" }}
>
  <Trans>Settings</Trans>
</Link>

// With search params
<Link to="/login" search={{ returnTo: "/settings/account" }}>
  <Trans>Log in</Trans>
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
// apps/app/routes/(app)/$organizationSlug/projects.tsx
import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/(app)/$organizationSlug/projects")({
  staticData: { title: msg`Projects` }, // The document title
  component: Projects,
});

function Projects() {
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold">
        <Trans>Projects</Trans>
      </h1>
    </div>
  );
}
```

2. The route tree regenerates automatically during `bun app:dev`. The new page is available at `/acme/projects` and protected by the `(app)` layout guard.

3. A page of an organization needs nothing at the edge. A new top-level path, such as `/reset-password`, goes in `APP_PATHS` in `apps/site/worker.ts` and, unless it is there already, in `RESERVED_SLUGS` in `packages/shared/organization-slug.ts`. It must not collide with a marketing page in `apps/site/pages/`. `apps/app/lib/edge-routing.test.ts` fails if any of it is missing.

4. Link to it from `ProductNav` in `apps/app/components/layout/sidebar-nav.tsx`, or from `SettingsNav` if it configures the account or the organization ([ADR-0016](../adr/0016-settings-in-the-app-shell.md)). See [State & Data Fetching](./state.md) for loading data in your new route.

5. Run `bun i18n:extract`, and commit the catalog with the page ([Text & Languages](./i18n.md)).

For more on TanStack Router, see the [official docs](https://tanstack.com/router/latest/docs/framework/react/overview).
