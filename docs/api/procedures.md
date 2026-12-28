# Procedures

tRPC procedures expose application-owned operations to the frontend. Each procedure is either a **query** (read data) or a **mutation** (write data), with optional input validation via Zod. Better Auth operations use its client instead, as described in [API Overview](./index.md).

## Procedure Types

The project defines three base procedures in `apps/api/lib/trpc.ts`:

### `publicProcedure`

Accessible to all callers, including unauthenticated users. Context carries the database clients and `env`; `session` and `user` may be `null`.

```ts
import { publicProcedure, router } from "../lib/trpc.js";

export const healthRouter = router({
  ping: publicProcedure.query(() => {
    return { status: "ok" };
  }),
});
```

### `protectedProcedure`

Requires an authenticated session. Throws `UNAUTHORIZED` if the user is not logged in, and `CONFLICT` if the client made the request [for another user](../auth/sessions.md#several-accounts-in-one-browser). Context narrows `session` and `user` to non-null types – no runtime null checks needed.

```ts
import { protectedProcedure, router } from "../lib/trpc.js";

export const apiKeyRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.query.apiKey.findMany({
      where: { userId: ctx.user.id }, // ✓ guaranteed non-null
    });
  }),
});
```

### `organizationProcedure`

For data scoped to an organization that the caller names in an `organizationId` input. It checks that the caller is a member, and adds the verified `organizationId` and the caller's `memberRole` to `ctx`. Non-members get `FORBIDDEN`. Scope each read and write by `ctx.organizationId`:

```ts
import { organizationProcedure, router } from "../lib/trpc.js";

export const projectRouter = router({
  list: organizationProcedure.query(({ ctx }) =>
    ctx.db.query.project.findMany({
      where: { organizationId: ctx.organizationId },
    }),
  ),
});
```

`billing.subscription`, `billing.end` and `invitation.listPending` use this procedure. [ADR-0014](../adr/0014-organization-procedure.md) explains why the client names the organization. See [Multi-tenant Queries](../database/queries.md#multi-tenant-queries) for how to scope database access.

When the caller supplies only an [upload key](../recipes/file-uploads.md), extract the organization ID from its prefix and call `findMemberRole()` directly. The key alone proves no membership.

## Router Files

Each domain gets its own router file in `apps/api/routers/`:

```
routers/
├── account.ts         # account.deletionPreview
├── billing.ts         # billing.subscription, .end
├── config.ts          # config.socialProviders
├── email-suppression.ts # emailSuppression.get, .set
└── invitation.ts      # invitation.listPending
```

The router set is deliberately small. Mutations that Better Auth already owns – profile updates, organization membership, Stripe checkout – are called through its client rather than wrapped in a procedure, because a wrapper would only re-implement authorization the plugin already enforces.

The queries show where the line falls. `billing.subscription` joins the local `subscription` table with this deployment's plan limits, which is application data Better Auth knows nothing about. `invitation.listPending` replaces the plugin's `listInvitations`, which mixes in past invitations and is capped. Add a router when you own the data or the plugin's read does not fit.

Routers are merged into the root `appRouter` in `apps/api/lib/app.ts`:

```ts
const appRouter = router({
  account: accountRouter,
  billing: billingRouter,
  config: configRouter,
  emailSuppression: emailSuppressionRouter,
  invitation: invitationRouter,
});
```

The client calls procedures using the namespace: `trpcClient.billing.subscription`, `trpcClient.config.socialProviders`, etc.

## Input Validation

Define inputs with Zod schemas. tRPC validates them automatically and returns structured errors on failure (see [Validation & Errors](./validation-errors.md)).

```ts
import { z } from "zod";

export const postRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        title: z.string().min(1).max(200),
        body: z.string().max(10_000),
      }),
    )
    .mutation(({ input }) => {
      // `input` is fully typed from the schema.
    }),
});
```

## Adding a New Procedure

**1. Create the router file** (or add to an existing one):

```ts
// apps/api/routers/post.ts
import { z } from "zod";
import { protectedProcedure, router } from "../lib/trpc.js";

export const postRouter = router({
  list: protectedProcedure
    .input(z.object({ limit: z.number().max(50).default(20) }))
    .query(async ({ ctx, input }) => {
      return ctx.db.query.post.findMany({ limit: input.limit });
    }),

  create: protectedProcedure
    .input(z.object({ title: z.string().min(1), body: z.string() }))
    .mutation(async ({ ctx, input }) => {
      // Insert into database
    }),
});
```

**2. Register the router** in `apps/api/lib/app.ts`:

```ts
import { postRouter } from "../routers/post.js";

const appRouter = router({
  // ...existing routers
  post: postRouter,
});
```

**3. Call from the frontend** – the types propagate automatically:

```ts
// apps/app/lib/queries/post.ts
export function postsQueryOptions(userId: string, limit: number) {
  return queryOptions({
    queryKey: ["post", "list", { userId, limit }] as const,
    queryFn: () =>
      trpcClient.post.list.query({ limit }, { context: { userId } }),
  });
}
```

`list` is a protected procedure, so the key and the request name the user. See [State & Data Fetching](../frontend/state.md) for that, and for why the query module owns the cache key.

## Naming Conventions

- **Router files**: singular noun matching the domain (`billing.ts`, `post.ts`, `project.ts`)
- **Router variables**: `{domain}Router` – `billingRouter`, `projectRouter`
- **Procedure names**: verb or short phrase – `me`, `list`, `create`, `update`
- **Namespace key**: matches the domain – `billing:`, `config:`, `post:`

## Testing Procedures

Call procedures with `createCallerFactory`, without HTTP, against the test database. Organization procedures need real membership rows, so a mocked lookup would not exercise them:

1. Create the database with `createTestDatabase()` from `@repo/db/testing`, and call its `reset()` before each test.
2. Insert the user, the organization, and a `member` row. Without the row, `organizationProcedure` refuses the call with `FORBIDDEN`.
3. Pass the context that `createTestContext(db, userId)` from `apps/api/lib/testing.ts` returns.

[Add a tRPC Procedure](../recipes/new-procedure.md#3-test-the-isolation) has a complete test to copy. See [Testing](../testing.md) for the test boundary and commands.
