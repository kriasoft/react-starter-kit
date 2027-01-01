# Add a Page

This recipe adds a page that lists an organization's projects and creates new ones, then checks it in a browser. All routes live in `apps/app/routes/` and are auto-discovered by [TanStack Router](https://tanstack.com/router/latest).

> [!TIP]
> **Prerequisites**
>
> The example uses the query module from [Add a tRPC Procedure](./new-procedure.md). For a page without data, take only the route and the heading.

## 1. Create the route file

Add a file under `(app)/$organizationSlug/`. It inherits the layout with the sidebar and the sign-in check, and belongs to the [organization in the URL](../auth/organizations.md#urls):

```
apps/app/routes/(app)/$organizationSlug/projects.tsx
```

```tsx
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Card, CardContent, Input, Label } from "@repo/ui";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useState } from "react";

import { useTenantScope } from "#components/workspace";
import { getUiMessage } from "#lib/error-messages";
import { translate } from "#lib/i18n";
import { useCreateProject, useProjectsQuery } from "#lib/queries/project";

export const Route = createFileRoute("/(app)/$organizationSlug/projects")({
  staticData: { title: msg`Projects` }, // In the document title, before the organization
  component: Projects,
});

function Projects() {
  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">
        <Trans>Projects</Trans>
      </h1>
      <Card>
        <CardContent className="flex flex-col gap-6">
          <CreateProjectForm />
          <ProjectList />
        </CardContent>
      </Card>
    </div>
  );
}

function CreateProjectForm() {
  const { t, i18n } = useLingui();
  const [name, setName] = useState("");
  const nameId = useId();
  const createProject = useCreateProject(useTenantScope());

  return (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        createProject.mutate({ name }, { onSuccess: () => setName("") });
      }}
    >
      <Label htmlFor={nameId}>
        <Trans>Project name</Trans>
      </Label>
      <div className="flex gap-2 max-md:flex-col">
        <Input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          readOnly={createProject.isPending} // Or a success would clear what was typed since
          // `required` alone accepts spaces
          required
          pattern=".*\S.*"
          title={t`Enter at least one non-space character.`}
          maxLength={100}
        />
        <Button type="submit" disabled={createProject.isPending}>
          {createProject.isPending ? t`Creating...` : t`Create project`}
        </Button>
      </div>
      {createProject.error && (
        <p role="alert" className="text-sm text-destructive">
          {translate(i18n, getUiMessage(createProject.error))}
        </p>
      )}
    </form>
  );
}

function ProjectList() {
  const { data, isPending, error } = useProjectsQuery(useTenantScope());

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        <Trans>Could not load projects.</Trans>
      </p>
    );
  }
  if (isPending) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>Loading projects...</Trans>
      </p>
    );
  }
  if (data.projects.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>No projects yet.</Trans>
      </p>
    );
  }

  return (
    <ul role="list" className="divide-y">
      {data.projects.map((project) => (
        <li key={project.id} className="py-3 text-sm wrap-anywhere">
          {project.name}
        </li>
      ))}
    </ul>
  );
}
```

- **Handle `error` and `isPending` before reading `data`.** The app mounts no Suspense boundary, so a suspending hook has nothing to fall back to.
- **Text goes through [Lingui](../frontend/i18n.md)**, so that it can be translated.
- **For a field with a format**, such as an email address, see [Error Display](../frontend/forms.md#error-display).
- **The list owns its query**, so the heading and a draft in the form stay while it loads or fails.
- **Switching the organization remounts every page under `$organizationSlug/`**, so a draft, an open dialog or a pending mutation does not end up under another one. Query data is kept, because the scope is part of its key.

Run `bun dev` – TanStack Router regenerates `lib/routeTree.gen.ts`, which you commit too, and the page is at `/<organization>/projects`. Sign in and add `/projects` to the URL of your workspace.

## 2. Add navigation

In `apps/app/components/layout/sidebar-nav.tsx`, add `Folder` to the `lucide-react` import, and a link to `ProductNav`:

```diff
               label={t`Dashboard`}
               onPick={onPick}
             />
           )}
+          {current && hasDashboard(current) && (
+            <NavLink
+              to="/$organizationSlug/projects"
+              params={{ organizationSlug: current.slug }}
+              icon={Folder}
+              label={t`Projects`}
+              onPick={onPick}
+            />
+          )}
```

`to` is type-safe – TypeScript will error if the route doesn't exist. A page that configures the account or the organization goes in `SettingsNav` instead, and in `routes/(app)/settings/` or `routes/(app)/$organizationSlug/settings/`.

Then add the text of the page and the link to the catalog, and commit it. The build fails without it:

```bash
bun i18n:extract
```

## 3. Check it in a browser

`apps/app/e2e/main-path.e2e.ts` already signs up a user with two workspaces. Add this test directly below "two tabs work in two workspaces", which creates the second one. A later test narrows the window, which hides the sidebar:

```ts
test("projects stay in their workspace", async () => {
  const page = ownerPage;
  const projectName = `Roadmap ${runId}`;
  const project = page.getByText(projectName, { exact: true });
  const empty = page.getByText("No projects yet.");

  await page.goto(`/${slugOf(acmeName)}`);
  await page.getByRole("link", { name: "Projects" }).click();
  await expect(empty).toBeVisible();
  await page.getByLabel("Project name").fill(projectName);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(project).toBeVisible();
  await expect(page.getByLabel("Project name")).toHaveValue("");

  await switchWorkspace(page, betaName);
  await expect(page).toHaveURL(`/${slugOf(betaName)}/projects`);
  await expect(empty).toBeVisible();
  await expect(project).toBeHidden();

  await switchWorkspace(page, acmeName);
  await page.reload();
  await expect(project).toBeVisible();
});
```

Stop your `bun dev`, then run the whole file. [Browser Tests](../testing.md#browser-tests) has the one-time setup:

```bash
bun run test:e2e
```

## 4. Add search params (optional)

Validate query string parameters with Zod:

```tsx
import { z } from "zod";

// `catch` drops a malformed value, which would show an error page
const searchSchema = z.object({
  page: z.int().positive().optional().catch(undefined),
  q: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/(app)/$organizationSlug/projects")({
  staticData: { title: msg`Projects` },
  validateSearch: searchSchema,
  component: Projects,
});

function Projects() {
  const { page = 1, q } = Route.useSearch(); // A default in the schema would add `?page=1` to the URL
  // ...
}
```

## 5. Pages outside an organization (optional)

A public page goes in the `(auth)` layout group, and a page for signed-in users who may not have an organization yet in `(setup)`:

```
apps/app/routes/(auth)/welcome.tsx
```

Neither renders the app shell layout. A new top-level path also needs two entries, though likely names are already reserved:

- `APP_PATHS` in `apps/site/worker.ts`, or it works when you click a link but 404s on direct load or refresh, because client-side navigation never reaches the edge
- `RESERVED_SLUGS` in `packages/shared/organization-slug.ts`, so that no organization gets a URL that the page takes over. [Look for one that has it](../auth/organizations.md#slugs) first

The path must not collide with a marketing page in `apps/site/pages/`, which the site worker serves itself. `apps/app/lib/edge-routing.test.ts` fails on each of these mistakes.

For a marketing page, add an Astro page to `apps/site/pages/` instead, and its name to `RESERVED_SLUGS` if it is missing there.

## Reference

- [State & Data Fetching](../frontend/state.md) – query modules, mutations and invalidation
- [Forms & Validation](../frontend/forms.md) – pending and error states of a form
- [Routing](../frontend/routing.md) – file conventions, layouts, and route guards
- [TanStack Router docs](https://tanstack.com/router/latest/docs/framework/react/guide/file-based-routing)
