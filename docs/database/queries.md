# Query Patterns

Common patterns for querying the database in tRPC procedures.

## Multi-tenant Queries

Every query that returns tenant data must be scoped to one organization. Take its ID as input, the same one the client puts in the [query key](../frontend/state.md#query-modules), because all tabs share the session, which need not name the organization on the page. The ID does not prove that the user is a member, so use `organizationProcedure` from `apps/api/lib/trpc.ts`, which checks membership before the handler runs:

```ts
export const productRouter = router({
  list: organizationProcedure.query(({ ctx }) =>
    ctx.db.query.product.findMany({
      where: { organizationId: ctx.organizationId },
    }),
  ),
});
```

Scope by `ctx.organizationId`, not the input: a `.input()` added later can overwrite the `organizationId` input, but not the verified context value.

> [!WARNING]
> Forgetting either the membership check or the organization filter leaks data across tenants. Treat both as security invariants – every table with an `organizationId` column must filter by it.

## Relations

Drizzle's `with` clause loads related rows in the same query. Select the columns a caller needs: a member list should not return the user's whole row, which includes fields such as `stripeCustomerId`.

```ts
const members = await ctx.db.query.member.findMany({
  where: { organizationId: ctx.organizationId },
  columns: { role: true },
  with: {
    user: { columns: { id: true, name: true } },
  },
});
```

`where` in `db.query` is an object, and throws if a value is `undefined`. `db.select()`, `db.update()` and `db.delete()` take conditions such as `eq()` instead.

In `db.query`, compare a date with `{ createdAt: { eq: date } }`: the type check refuses a bare `Date`, and Drizzle ignores it at run time.

> [!WARNING]
> Don't pass a function as `where` in `db.query`. The type check refuses it, but at run time Drizzle ignores it and returns the rows of every tenant.

## Avoiding N+1 Queries

Fetching related rows one at a time inside a loop issues one query per row. Use `with`, as above, when the related rows are reachable through a relation. When you already hold a list of IDs from an earlier query, one `inArray` lookup on those IDs fetches them all in one round trip.

If a procedure grows past those two, reach for a batching library such as [DataLoader](https://github.com/graphql/dataloader) then – not before.

## Transactions

Inside a `db.transaction()` callback, query only through `tx`. On Workers and in development the client has a single connection, which the transaction holds, so awaiting `ctx.db` there fails with `timeout exceeded when trying to connect` and rolls the transaction back. The [container image](../deployment/container.md) has a pool, five connections by default, so the same mistake silently runs the query outside the transaction whenever another connection is free.

## Access Control

`organizationProcedure` verifies organization membership before returning data, and puts the caller's role in `ctx.memberRole`. Check roles for privileged operations:

```ts
if (ctx.memberRole !== "owner" && ctx.memberRole !== "admin") {
  throw new RefusalError({
    code: "FORBIDDEN",
    reason: "ADMIN_ROLE_REQUIRED",
    message: "Only owners and admins can do this",
  });
}
```

The `reason` is a code of your own, which [the app words](../api/validation-errors.md#throwing-errors-in-procedures).

Call `findMemberRole()` from `apps/api/lib/membership.ts` directly only where the organization does not come from the input, such as an upload key.

## Design Patterns

### Multi-tenant Data Isolation

Every domain table should reference an organization with cascade delete:

```ts
export const yourTable = snakeCase.table("your_table", {
  id: text()
    .primaryKey()
    .$defaultFn(() => newId("yourtable")),
  organizationId: text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  // ...
});
```

### Soft Deletes

When you need to preserve records for auditing:

```ts
// Schema
deletedAt: timestamp({ withTimezone: true, mode: "date" }),

// Query – exclude soft-deleted records
const active = await ctx.db.query.product.findMany({
  where: {
    organizationId: ctx.organizationId,
    deletedAt: { isNull: true },
  },
});

// Soft delete – the ID comes from the client, so the organization filter is
// required too
await ctx.db
  .update(product)
  .set({ deletedAt: new Date() })
  .where(
    and(
      eq(product.organizationId, ctx.organizationId),
      eq(product.id, productId),
    ),
  );
```

### Audit Fields

Track who created and modified records:

```ts
createdBy: text().references(() => user.id, { onDelete: "set null" }),
updatedBy: text().references(() => user.id, { onDelete: "set null" }),
```

Without `onDelete`, the reference stops people from [deleting their account](../auth/index.md#deleting-an-account). With `cascade`, their account would take the record with it.

### Batch Inserts

Use array values for bulk operations:

```ts
const { organizationId } = ctx;
await ctx.db.insert(product).values([
  { name: "Product A", price: 1000, organizationId, createdBy: ctx.user.id },
  { name: "Product B", price: 2000, organizationId, createdBy: ctx.user.id },
]);
```
