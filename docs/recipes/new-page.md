# Add a Page

This recipe walks through adding a new route to the app. All routes live in `apps/app/routes/` and are auto-discovered by [TanStack Router](https://tanstack.com/router/latest).

## 1. Create the route file

Add a file under `(app)/$organizationSlug/`. It inherits the shell layout and the guard, and belongs to the [organization in the URL](../auth/organizations.md#urls):

```
apps/app/routes/(app)/$organizationSlug/projects.tsx
```

```tsx
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/(app)/$organizationSlug/projects")({
  staticData: { title: "Projects" }, // In the document title, before the organization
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

Run `bun app:dev` – TanStack Router regenerates `lib/routeTree.gen.ts` automatically and the page is available at `/acme/projects`, for an organization with the slug `acme`. The edge needs no change.

## 2. Add navigation

In `apps/app/components/layout/sidebar-nav.tsx`, add `Folder` to the `lucide-react` import, and this link to `ProductNav`, below the one to the Dashboard:

```tsx
<>
  {/* … the Dashboard link */}
  {current && (
    <NavLink
      to="/$organizationSlug/projects"
      params={{ organizationSlug: current.slug }}
      icon={Folder}
      label="Projects"
      onPick={onPick}
    />
  )}
</>
```

`to` is type-safe – TypeScript will error if the route doesn't exist. A page that configures the account or the organization goes in `SettingsNav` instead, and in `routes/(app)/settings/` or `routes/(app)/$organizationSlug/settings/`.

## 3. Fetch data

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

### State of an organization

Switching the organization remounts the page, so a draft, an open dialog or a pending mutation does not end up under another one. That needs no code in your page: `OrganizationGate` does it for everything under `$organizationSlug/`. Data of queries is kept, because the scope is part of their key.

## 4. Add search params (optional)

Validate query string parameters with Zod:

```tsx
import { z } from "zod";

const searchSchema = z.object({
  page: z.number().default(1),
  q: z.string().optional(),
});

export const Route = createFileRoute("/(app)/$organizationSlug/projects")({
  staticData: { title: "Projects" },
  validateSearch: searchSchema,
  component: Projects,
});

function Projects() {
  const { page, q } = Route.useSearch();
  // ...
}
```

## 5. Pages outside an organization (optional)

A public page goes in the `(auth)` layout group, and a page for signed-in users who may not have an organization yet in `(setup)`:

```
apps/app/routes/(auth)/welcome.tsx
```

Neither renders the app shell layout. A new top-level path also needs two entries:

- `APP_PATHS` in `apps/site/worker.ts`, or it works when you click a link but 404s on direct load or refresh, because client-side navigation never reaches the edge
- `RESERVED_SLUGS` in `packages/core/organization-slug.ts`, so that no organization gets a URL that the page takes over. [Look for one that has it](../auth/organizations.md#slugs) first

The path must not collide with a marketing page in `apps/site/pages/`, which the site worker serves itself. `apps/app/lib/edge-routing.test.ts` fails on each of these mistakes.

For a marketing page, add an Astro page to `apps/site/pages/` instead, and its name to `RESERVED_SLUGS`.

## Reference

- [Routing](../frontend/routing.md) – file conventions, layouts, and route guards
- [TanStack Router docs](https://tanstack.com/router/latest/docs/framework/react/guide/file-based-routing)
