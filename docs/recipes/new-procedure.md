# Add a tRPC Procedure

This recipe adds procedures that list and create an organization's projects, tests that organizations stay apart, and makes the procedures available to the frontend.

> [!TIP]
> **Prerequisites**
>
> The example continues the `project` table from [Add a Database Table](./new-table.md) – complete its steps 1–3 first, or the schema references below will not compile.

## 1. Create the router file

Add a new router in `apps/api/routers/`:

```ts
// apps/api/routers/project.ts
import { z } from "zod";
import { schema } from "@repo/db";
import { organizationProcedure, router } from "../lib/trpc.js";

export const projectRouter = router({
  list: organizationProcedure.query(async ({ ctx }) => {
    const projects = await ctx.db.query.project.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { createdAt: "desc" },
    });
    return { projects };
  }),

  create: organizationProcedure
    .input(z.object({ name: z.string().trim().min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const [project] = await ctx.db
        .insert(schema.project)
        .values({ name: input.name, organizationId: ctx.organizationId })
        .returning();
      return project;
    }),
});
```

Use `organizationProcedure` for organization data. It takes `organizationId` as input, checks the caller's membership before the handler runs, and puts the verified `organizationId` and `memberRole` in `ctx`. Use `protectedProcedure` for signed-in data that belongs to no organization, and `publicProcedure` for unauthenticated ones.

If a procedure can refuse a request for a reason that people should read, throw a [`RefusalError`](../api/validation-errors.md#throwing-errors-in-procedures). The app shows a generic text for any other error, never its message.

The organization is an input, not `ctx.session.activeOrganizationId`, because all tabs share the session, and each can show another organization. Both procedures scope their queries by `ctx.organizationId`, not by the input.

## 2. Register the router

Import and add it to the app router in `apps/api/lib/app.ts`:

```ts
import { projectRouter } from "../routers/project.js";

const appRouter = router({
  // ...existing routers
  project: projectRouter,
});
```

The procedure is now callable at `/api/trpc/project.list` and `/api/trpc/project.create`.

## 3. Test the isolation

A missing `where` shows every organization's rows to any member, and passes the type and membership checks, so test it. The test runs on an [in-process Postgres](../testing.md#database-tests) with your migration applied:

```ts
// apps/api/routers/project.test.ts
import { member, organization, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createTestContext } from "../lib/testing";
import { createCallerFactory } from "../lib/trpc";
import { projectRouter } from "./project";

const createCaller = createCallerFactory(projectRouter);

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

async function insertUser(email: string) {
  const [row] = await db
    .insert(user)
    .values({ name: "Test User", email, emailVerified: true })
    .returning();

  return row.id;
}

async function insertOrganizationWithMember(slug: string, userId: string) {
  const [row] = await db
    .insert(organization)
    .values({ name: slug, slug })
    .returning();
  await db
    .insert(member)
    .values({ organizationId: row.id, userId, role: "member" });

  return row.id;
}

describe("project", () => {
  it("keeps the projects of a member's organizations apart", async () => {
    const userId = await insertUser("jane@example.com");
    const acme = await insertOrganizationWithMember("acme", userId);
    const globex = await insertOrganizationWithMember("globex", userId);
    const caller = createCaller(createTestContext(db, userId));

    await caller.create({ organizationId: acme, name: "Roadmap" });
    await caller.create({ organizationId: globex, name: "Website" });

    await expect(caller.list({ organizationId: acme })).resolves.toMatchObject({
      projects: [{ name: "Roadmap", organizationId: acme }],
    });
    await expect(
      caller.list({ organizationId: globex }),
    ).resolves.toMatchObject({
      projects: [{ name: "Website", organizationId: globex }],
    });
  });

  it("refuses a non-member", async () => {
    const acme = await insertOrganizationWithMember(
      "acme",
      await insertUser("jane@example.com"),
    );
    const outsider = await insertUser("eve@example.com");
    await insertOrganizationWithMember("globex", outsider);
    const caller = createCaller(createTestContext(db, outsider));

    await expect(caller.list({ organizationId: acme })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller.create({ organizationId: acme, name: "Intruder" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await db.query.project.findMany()).toEqual([]);
  });
});
```

```bash
bun run test --run --project @repo/api project.test
```

To see that the test works, stop your `bun dev`, so that it does not serve the change, and remove the `where` from `list`. The first case must fail. Put the `where` back, and run the test again.

A procedure that takes the ID of a row needs a case of its own, with a row of the other organization.

## 4. Add the query module

The page does not call `trpcClient` itself. A module in `apps/app/lib/queries/` owns the cache key, the requests and the invalidation:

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

export function projectsQueryOptions({ userId, organizationId }: TenantScope) {
  return queryOptions({
    queryKey: ["project", "list", { userId, organizationId }] as const,
    queryFn: () =>
      trpcClient.project.list.query(
        { organizationId },
        { context: { userId } },
      ),
    staleTime: 0, // The user can lose access at any time
    retry: retryUnlessDenied,
  });
}

export function useProjectsQuery(scope: TenantScope) {
  return useQuery(projectsQueryOptions(scope));
}

export function useCreateProject({ userId, organizationId }: TenantScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ name }: { name: string }) =>
      trpcClient.project.create.mutate(
        { organizationId, name },
        { context: { userId } },
      ),
    onSuccess: async () => {
      const { queryKey } = projectsQueryOptions({ userId, organizationId });
      // A first load under way would be reused, and could miss the new project
      await queryClient.cancelQueries({ queryKey });
      return queryClient.invalidateQueries({ queryKey });
    },
  });
}
```

A `TenantScope` is the user and the organization on the page, `{ userId, organizationId }`. Both are in the key, so no list shows under another organization or account. `context` names the user the request is made for, and the API [refuses it](../auth/sessions.md#several-accounts-in-one-browser) if another tab has since signed in as someone else.

## 5. Build the page

[Add a Page](./new-page.md) continues with these hooks: it lists the projects and creates new ones.

## Reference

- [Procedures](../api/procedures.md) – query vs mutation, public vs protected
- [Validation & Errors](../api/validation-errors.md) – Zod input schemas and error handling
- [State & Data Fetching](../frontend/state.md) – TanStack Query patterns
