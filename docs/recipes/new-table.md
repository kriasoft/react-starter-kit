# Add a Database Table

This recipe walks through adding a new database table, from schema definition to querying it in the API.

## 1. Define the schema

Create a file in `packages/db/schema/` with your table definition:

```ts
// packages/db/schema/project.ts
import { relations } from "drizzle-orm";
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { generateId } from "./id";
import { organization } from "./organization";

export const project = pgTable(
  "project",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => generateId("prj")),
    name: text().notNull(),
    description: text(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("project_organization_id_idx").on(table.organizationId)],
);

export const projectRelations = relations(project, ({ one }) => ({
  organization: one(organization, {
    fields: [project.organizationId],
    references: [organization.id],
  }),
}));

export type Project = typeof project.$inferSelect;
export type NewProject = typeof project.$inferInsert;
```

Key conventions:

- **IDs** – use `generateId("xxx")` with a unique 3-letter prefix (see [Schema](/database/schema) for existing prefixes)
- **Timestamps** – always include `createdAt` and `updatedAt` with timezone
- **Foreign keys** – use `onDelete: "cascade"` for owned resources
- **Indexes** – add indexes on columns used in `WHERE` or `JOIN` clauses
- **Casing** – write TypeScript in camelCase; Drizzle converts to snake_case automatically

## 2. Export from the barrel file

```ts
// packages/db/schema/index.ts
export * from "./project"; // [!code ++]
```

## 3. Generate and apply the migration

`bun db:generate` writes a SQL migration to `packages/db/migrations/`. Review it, then apply it to your local database with `bun db:migrate`.

## 4. Add seed data (optional)

Create a seed function:

```ts
// packages/db/seeds/projects.ts
import type { Database } from "../index";
import { project } from "../schema";

export async function seedProjects(db: Database) {
  const organizationId = "org_..."; // An existing organization
  // Fixed IDs, so that a second run conflicts instead of adding copies
  const projects = [
    { id: "prj_acmedashboard001", name: "Acme Dashboard", organizationId },
    { id: "prj_mobileapp0000001", name: "Mobile App", organizationId },
  ];

  await db.insert(project).values(projects).onConflictDoNothing();
  console.log(`Seeded ${projects.length} projects`);
}
```

Call it from `packages/db/scripts/seed.ts`:

```ts
import { seedProjects } from "../seeds/projects";

await seedProjects(db);
```

## 5. Query in a tRPC procedure

```ts
// apps/api/routers/project.ts
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../lib/trpc.js";

export const projectRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const organizationId = ctx.session.activeOrganizationId;
    if (!organizationId) {
      throw new TRPCError({ code: "PRECONDITION_FAILED" });
    }

    const membership = await ctx.db.query.member.findFirst({
      where: (m, { and, eq }) =>
        and(eq(m.userId, ctx.user.id), eq(m.organizationId, organizationId)),
    });
    if (!membership) throw new TRPCError({ code: "FORBIDDEN" });

    return ctx.db.query.project.findMany({
      where: (p, { eq }) => eq(p.organizationId, organizationId),
      orderBy: (p, { desc }) => desc(p.createdAt),
    });
  }),
});
```

See [Add a tRPC Procedure](/recipes/new-procedure) for the full frontend wiring.

## Reference

- [Schema](/database/schema) – column conventions, ID prefixes, entity reference
- [Migrations](/database/migrations) – migration workflow and best practices
- [Query Patterns](/database/queries) – multi-tenant queries, joins, transactions
