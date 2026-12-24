# Add a tRPC Procedure

This recipe adds a new tRPC procedure with input validation and wires it up from the API to the frontend.

::: tip Prerequisites

The example continues the `project` table from [Add a Database Table](./new-table.md) – complete its steps 1–3 first, or the schema references below will not compile.

Projects belong to an organization, and signing up doesn't create one. Create or select one in the header first.

:::

## 1. Create the router file

Add a new router in `apps/api/routers/`:

```ts
// apps/api/routers/project.ts
import { z } from "zod";
import { schema } from "@repo/db";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../lib/trpc.js";

export const projectRouter = router({
  list: protectedProcedure
    .input(z.object({ organizationId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const { organizationId } = input;
      const membership = await ctx.db.query.member.findFirst({
        where: (m, { and, eq }) =>
          and(eq(m.userId, ctx.user.id), eq(m.organizationId, organizationId)),
      });
      if (!membership) throw new TRPCError({ code: "FORBIDDEN" });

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
      const membership = await ctx.db.query.member.findFirst({
        where: (m, { and, eq }) =>
          and(eq(m.userId, ctx.user.id), eq(m.organizationId, organizationId)),
      });
      if (!membership) throw new TRPCError({ code: "FORBIDDEN" });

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
  skipToken,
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
    queryFn:
      userId && organizationId
        ? () =>
            trpcClient.project.list.query(
              { organizationId },
              { context: { userId } },
            )
        : skipToken,
    staleTime: 0, // The user can lose access at any time
    retry: retryUnlessDenied,
  });
}

export function useProjectList(scope: TenantScope) {
  return useQuery(projectListOptions(scope));
}

export function useCreateProject(userId?: string) {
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
import { useProjectList } from "#lib/queries/project";
import { useSessionQuery } from "#lib/queries/session";

function ProjectList() {
  const { data: session } = useSessionQuery();
  const organizationId = session?.session.activeOrganizationId;
  const { data, isPending, error } = useProjectList({
    userId: session?.user.id,
    organizationId,
  });

  if (!organizationId) return <p>Select an organization in the header.</p>;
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

The module owns the invalidation, so the component only picks a hook. Pass it the organization on the page, and disable it while the user is switching to another one (`isSwitching`):

```tsx
import { useOrganizationSwitcher } from "#components/organization";
import { useCreateProject } from "#lib/queries/project";
import { useSessionQuery } from "#lib/queries/session";

function CreateProjectButton({ organizationId }: { organizationId: string }) {
  const { isSwitching } = useOrganizationSwitcher();
  const { data: session } = useSessionQuery();
  const createProject = useCreateProject(session?.user.id);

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
