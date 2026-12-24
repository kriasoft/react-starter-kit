---
outline: [2, 3]
---

# Query Patterns

Common patterns for querying the database in tRPC procedures.

## Multi-tenant Queries

Every query that returns tenant data must be scoped to one organization. Take its ID as input, the same one the client puts in the [query key](/frontend/state#query-modules), because another tab can switch the session before the request arrives. The ID does not prove that the user is a member, so use `organizationProcedure` from `apps/api/lib/trpc.ts`, which checks membership before the handler runs:

```ts
export const productRouter = router({
  list: organizationProcedure.query(({ ctx }) =>
    ctx.db.query.product.findMany({
      where: eq(product.organizationId, ctx.organizationId),
    }),
  ),
});
```

Scope by `ctx.organizationId`, not by the input. A `.input()` added later in the chain replaces the input's value, but not the verified organization.

::: warning

Forgetting either the membership check or the organization filter leaks data across tenants. Treat both as security invariants – every table with an `organizationId` column must filter by it.

:::

## Relations

Drizzle's `with` clause loads related records in a single query:

```ts
const org = await ctx.db.query.organization.findFirst({
  where: eq(organization.id, orgId),
  with: {
    members: {
      with: { user: true },
    },
  },
});
```

Select only the columns you need to reduce payload size:

```ts
const products = await ctx.db.query.product.findMany({
  where: eq(product.organizationId, orgId),
  columns: { id: true, name: true, price: true },
  with: {
    creator: {
      columns: { id: true, name: true },
    },
  },
});
```

## Avoiding N+1 Queries

Fetching related rows one at a time inside a loop issues one query per row. Drizzle's `with` clause (above) resolves relations in a single round trip, and a single `inArray` lookup covers the rest:

```ts
const creators = await ctx.db.query.user.findMany({
  columns: { id: true, name: true },
  where: (u, { inArray }) =>
    inArray(
      u.id,
      products.map((p) => p.createdBy),
    ),
});
```

If a procedure grows past what those two cover, reach for a batching library such as [DataLoader](https://github.com/graphql/dataloader) then – not before.

## Transactions

Inside a `db.transaction()` callback, query only through `tx`. On Workers and in development the client has a single connection, which the transaction holds, so awaiting `ctx.db` there fails with `timeout exceeded when trying to connect` and rolls the transaction back. The [container image](/deployment/container) has a pool, five connections by default, so the same mistake silently runs the query outside the transaction whenever another connection is free.

## Access Control

`organizationProcedure` verifies organization membership before returning data, and puts the caller's role in `ctx.role`. Check roles for privileged operations:

```ts
if (ctx.role !== "owner" && ctx.role !== "admin") {
  throw new TRPCError({ code: "FORBIDDEN" });
}
```

Call `findMemberRole()` from `apps/api/lib/membership.ts` directly only where the organization does not come from the input, such as an upload key.

## Design Patterns

### Multi-tenant Data Isolation

Every domain table should reference an organization with cascade delete:

```ts
export const yourTable = pgTable("your_table", {
  id: text()
    .primaryKey()
    .$defaultFn(() => newId("xxx")),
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
  where: and(
    eq(product.organizationId, orgId),
    isNull(product.deletedAt),
  ),
});

// Soft delete
await ctx.db
  .update(product)
  .set({ deletedAt: new Date() })
  .where(eq(product.id, productId));
```

### Audit Fields

Track who created and modified records:

```ts
createdBy: text().references(() => user.id),
updatedBy: text().references(() => user.id),
```

### Batch Inserts

Use array values for bulk operations:

```ts
await ctx.db.insert(product).values([
  { name: "Product A", price: 1000, organizationId: orgId },
  { name: "Product B", price: 2000, organizationId: orgId },
]);
```
