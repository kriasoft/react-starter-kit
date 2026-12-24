# Add a tRPC Procedure

This recipe adds a new tRPC procedure with input validation and wires it up from the API to the frontend.

::: tip Prerequisites

The example continues the `project` table from [Add a Database Table](./new-table.md) – complete its steps 1–3 first, or the schema references below will not compile.

:::

## 1. Create the router file

Add a new router in `apps/api/routers/`:

```ts
// apps/api/routers/project.ts
import { z } from "zod";
import { schema } from "@repo/db";
import { TRPCError } from "@trpc/server";
import { findMemberRole } from "../lib/membership.js";
import { protectedProcedure, router } from "../lib/trpc.js";

export const projectRouter = router({
  list: protectedProcedure
    .input(z.object({ organizationId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const { organizationId } = input;
      const role = await findMemberRole(ctx.db, organizationId, ctx.user.id);
      if (!role) throw new TRPCError({ code: "FORBIDDEN" });

      const projects = await ctx.db.query.project.findMany({
        where: (p, { eq }) => eq(p.organizationId, organizationId),
        orderBy: (p, { desc }) => desc(p.createdAt),
      });
      return { projects };
    }),

  create: protectedProcedure
    .input(
      z.object({
        organizationId: z.string().min(1),
        name: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { organizationId } = input;
      const role = await findMemberRole(ctx.db, organizationId, ctx.user.id);
      if (!role) throw new TRPCError({ code: "FORBIDDEN" });

      const [project] = await ctx.db
        .insert(schema.project)
        .values(input)
        .returning();
      return project;
    }),
});
```

Use `protectedProcedure` for authenticated endpoints and `publicProcedure` for unauthenticated ones. Protected procedures guarantee `ctx.session` and `ctx.user` are non-null.

The organization is an input, not `ctx.session.activeOrganizationId`, because another tab can switch the session before the request arrives. The ID comes from the client, so both procedures check the membership.

## 2. Register the router

Import and add it to the app router in `apps/api/lib/app.ts`:

```ts
import { projectRouter } from "../routers/project.js";

const appRouter = router({
  billing: billingRouter,
  config: configRouter,
  invitation: invitationRouter,
  project: projectRouter, // [!code ++]
});
```

The procedure is now callable at `/api/trpc/project.list` and `/api/trpc/project.create`.

## 3. Call from the frontend

Create a query options helper in `apps/app/lib/queries/`:

```ts
// apps/app/lib/queries/project.ts
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { retryUnlessDenied } from "../errors";
import { trpcClient } from "../trpc";
import type { TenantScope } from "./session";

// Stable prefix so every project query can be invalidated at once.
export const projectQueryKey = ["project"] as const;

export function projectListOptions({ userId, organizationId }: TenantScope) {
  return queryOptions({
    queryKey: [...projectQueryKey, "list", { userId, organizationId }] as const,
    queryFn: () =>
      trpcClient.project.list.query(
        { organizationId },
        { context: { userId } },
      ),
    staleTime: 0, // The user can lose access at any time
    retry: retryUnlessDenied,
  });
}

export function useProjectList(scope: TenantScope) {
  return useQuery(projectListOptions(scope));
}

export function useCreateProject(userId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { organizationId: string; name: string }) =>
      trpcClient.project.create.mutate(input, { context: { userId } }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: projectQueryKey }),
  });
}
```

`context` names the user the request is made for, and the API [refuses it](/auth/sessions#several-accounts-in-one-browser) if another tab has since signed in as someone else.

Use in a component:

```tsx
import { useTenantScope } from "#components/organization";
import { useProjectList } from "#lib/queries/project";

function ProjectList() {
  const scope = useTenantScope(); // non-null in every (app) page
  const { data, isPending, error } = useProjectList(scope);

  if (error) return <p>Could not load projects.</p>;
  if (isPending) return <p>Loading...</p>;

  return (
    <ul>
      {data.projects.map((p) => (
        <li key={p.id}>{p.name}</li>
      ))}
    </ul>
  );
}
```

## 4. Call a mutation

The module owns the invalidation, so the component only picks a hook. Send the organization on the page, and disable the button while the user is switching to another one (`isSwitching`):

```tsx
import {
  useOrganizationSwitcher,
  useTenantScope,
} from "#components/organization";
import { useCreateProject } from "#lib/queries/project";

function CreateProjectButton() {
  const { userId, organizationId } = useTenantScope();
  const { isSwitching } = useOrganizationSwitcher();
  const createProject = useCreateProject(userId);

  return (
    <button
      onClick={() => createProject.mutate({ organizationId, name: "Roadmap" })}
      disabled={isSwitching || createProject.isPending}
    >
      {createProject.isPending ? "Creating..." : "Create Project"}
    </button>
  );
}
```

## Reference

- [Procedures](/api/procedures) – query vs mutation, public vs protected
- [Validation & Errors](/api/validation-errors) – Zod input schemas and error handling
- [State & Data Fetching](/frontend/state) – TanStack Query patterns
