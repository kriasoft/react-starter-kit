# Validation & Errors

Input validation and error handling follow one flow: Zod schemas validate procedure inputs, validation failures produce tRPC errors, and the error formatter attaches structured details for the client.

## Input Validation

Every tRPC procedure can define a Zod schema via `.input()`. tRPC runs validation automatically before the procedure body executes.

```ts
create: protectedProcedure
  .input(
    z.object({
      title: z.string().min(1),
      notify: z.email({ error: "Invalid email address" }).optional(),
    }),
  )
  .mutation(({ input }) => {
    // Only runs if input passes validation
  }),
```

When validation fails, tRPC returns a `BAD_REQUEST` error with the Zod error attached (see [Error Responses](#error-responses) below).

Query the database and call APIs in the procedure body, not in the schema, for example in an async `.refine()`. tRPC treats an exception thrown there as invalid input and sends its message to the client.

## Error Responses

The formatter in `apps/api/lib/trpc.ts` adds `error.data.zodError` to every error response. For a `BAD_REQUEST` caused by a Zod error, such as failed input validation, it holds the [flattened error](https://zod.dev/api?id=flattenerror); otherwise it is `null`. Stack traces are never sent.

An `INTERNAL_SERVER_ERROR` always reaches the client as `Internal Server Error`, because tRPC gives unexpected exceptions this code and keeps their messages, which can contain SQL and its parameters. The server log keeps the original error with its [request ID](./context.md#request-id).

Example error response for a failed validation:

```json
{
  "error": {
    "message": "...",
    "code": -32600,
    "data": {
      "code": "BAD_REQUEST",
      "httpStatus": 400,
      "path": "post.create",
      "zodError": {
        "formErrors": [],
        "fieldErrors": {
          "notify": ["Invalid email address"]
        }
      }
    }
  }
}
```

## Throwing Errors in Procedures

For business logic errors, throw `TRPCError` with the code that describes the failure and a message for the user. If you pass a `cause`, set `message` too: without one, tRPC sends the cause's message to the client.

```ts
import { TRPCError } from "@trpc/server";
import { organizationProcedure } from "../lib/trpc.js";

create: organizationProcedure
  .input(z.object({ name: z.string().min(1) }))
  .mutation(async ({ ctx, input }) => {
    const existing = await ctx.db.query.project.findFirst({
      where: { organizationId: ctx.organizationId, name: input.name },
    });

    if (existing) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "Project name already taken",
      });
    }

    // ... create project
  }),
```

Two concurrent requests can both pass this check. If project names must be unique within an organization, add a unique index on `(organizationId, name)` and return `CONFLICT` when an insert violates it.

Common tRPC error codes:

| Code | HTTP Status | When to Use |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | Invalid input (automatic from Zod) |
| `UNAUTHORIZED` | 401 | Not authenticated (automatic from `protectedProcedure`) |
| `FORBIDDEN` | 403 | Authenticated but lacking permission, including not a member of the organization (`organizationProcedure`) |
| `NOT_FOUND` | 404 | Resource doesn't exist |
| `CONFLICT` | 409 | Duplicate or conflicting state. `protectedProcedure` also uses it when [another account is signed in](../auth/sessions.md#several-accounts-in-one-browser) |
| `INTERNAL_SERVER_ERROR` | 500 | Unexpected server error |

See the full list in the [tRPC error codes reference](https://trpc.io/docs/server/error-handling#error-codes).

## HTTP Error Handling

`errorHandler` in `apps/api/lib/middleware.ts` handles errors thrown outside tRPC:

- **`HTTPException`** (from Hono) – returns the exception's own response, with the headers set by middleware.
- **Anything else** – logs the error and returns a generic 500.

## Client-Side Error Handling

The utilities in `apps/app/lib/errors.ts` work with errors from both tRPC and Better Auth:

### `getErrorStatus(error)`

Returns the HTTP status of the error, or of the nearest `cause` that has one. Returns `undefined` when the error carries no status, as when the network fails or tRPC cannot parse the response as JSON:

```ts
import { getErrorStatus } from "#lib/errors";

try {
  await trpcClient.post.create.mutate({ title: "", notify: "not-an-email" });
} catch (err) {
  const status = getErrorStatus(err); // 400
}
```

### `isUnauthenticatedError(error)`

Checks for HTTP 401, the status of tRPC's `UNAUTHORIZED`, for example to redirect to login. It does **not** match 403 (`FORBIDDEN`), which signing in may not fix:

```ts
import { isUnauthenticatedError } from "#lib/errors";

if (isUnauthenticatedError(error)) {
  navigate({ to: "/login" });
}
```

### `getErrorMessage(error)`

Gets what any thrown value tells the user: a string from the API, or a [message of the app](../frontend/i18n.md#messages-in-state-and-lookup-tables), which `translate()` shows in the current language:

```ts
import { getErrorMessage } from "#lib/errors";
import { translate } from "#lib/i18n";

const message = translate(i18n, getErrorMessage(error)); // `i18n` from `useLingui()`
// "Project name already taken" or "An unexpected error occurred"
```
