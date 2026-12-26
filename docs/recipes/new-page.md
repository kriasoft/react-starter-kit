# Add a Page

This recipe walks through adding a new route to the app. All routes live in `apps/app/routes/` and are auto-discovered by [TanStack Router](https://tanstack.com/router/latest).

## 1. Create the route file

Add a file under the `(app)` layout group so it inherits the shell layout and the guard, which requires a session and an active organization:

```
apps/app/routes/(app)/projects.tsx
```

```tsx
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/(app)/projects")({
  staticData: { title: "Projects" }, // The document title
  component: Projects,
});

function Projects() {
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">Projects</h1>
      <p className="text-muted-foreground">Your projects will appear here.</p>
    </div>
  );
}
```

Run `bun app:dev` – TanStack Router regenerates `lib/routeTree.gen.ts` automatically and the page is available at `/projects`.

## 2. Let the edge route it

The site worker forwards a fixed list of top-level paths to the app worker. Add every new top-level path to `APP_PATHS` in `apps/site/worker.ts`:

```ts
const APP_PATHS = [
  "_app",
  "invite",
  "login",
  "members",
  "onboarding",
  "projects", // [!code ++]
  "settings",
  "signup",
] as const;
```

Skip this and the page works when you click a link but 404s on direct load or refresh – client-side navigation never reaches the edge. The path must also not collide with a marketing page in `apps/site/pages/`, which the site worker serves itself. `apps/app/lib/edge-routing.test.ts` fails on both mistakes.

## 3. Add navigation

Add a link to `ProductNav` in `apps/app/components/layout/sidebar-nav.tsx`:

```tsx
<NavLink to="/" icon={Home} label="Dashboard" onPick={onPick} />
<NavLink to="/projects" icon={Folder} label="Projects" onPick={onPick} /> // [!code ++]
```

`to` is type-safe – TypeScript will error if the route doesn't exist. A page that configures the account or the organization goes in `routes/(app)/settings/` and `SettingsNav` instead, and needs no new entry in `APP_PATHS`. If it is about the account, also add it to `useSettingsScope()` in `apps/app/components/layout/use-settings-scope.ts`, so that the header does not name the organization there.

## 4. Fetch data

Call a query module rather than `trpcClient`, so the cache key has one owner. `useProjectList` comes from [Add a tRPC Procedure](./new-procedure.md), which builds both the procedure and the module:

```tsx
import { useTenantScope } from "#components/organization";
import { useProjectList } from "#lib/queries/project";

function Projects() {
  const scope = useTenantScope(); // { userId, organizationId }
  const { data, isPending, error } = useProjectList(scope);

  if (error) return <p className="p-6">Could not load projects.</p>;
  if (isPending) return <p className="p-6">Loading...</p>;

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">Projects</h1>
      <ul>
        {data.projects.map((p) => (
          <li key={p.id}>{p.name}</li>
        ))}
      </ul>
    </div>
  );
}
```

Handle `error` and `isPending` before reading `data` – the app mounts no Suspense boundary, so a suspending hook has nothing to fall back to.

See [State & Data Fetching](../frontend/state.md) for more patterns.

## 5. Add search params (optional)

Validate query string parameters with Zod:

```tsx
import { z } from "zod";

const searchSchema = z.object({
  page: z.number().default(1),
  q: z.string().optional(),
});

export const Route = createFileRoute("/(app)/projects")({
  validateSearch: searchSchema,
  component: Projects,
});

function Projects() {
  const { page, q } = Route.useSearch();
  // ...
}
```

## 6. Pages outside `(app)` (optional)

A public page goes in the `(auth)` layout group, and a page for signed-in users who may not have an organization yet in `(setup)`:

```
apps/app/routes/(auth)/reset-password.tsx
```

Neither renders the app shell layout. Both still need their path in `APP_PATHS`.

For a marketing page, add an Astro page to `apps/site/pages/` instead.

## Reference

- [Routing](../frontend/routing.md) – file conventions, layouts, and route guards
- [TanStack Router docs](https://tanstack.com/router/latest/docs/framework/react/guide/file-based-routing)
