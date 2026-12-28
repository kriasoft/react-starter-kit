# Add a Database Table

This recipe walks through adding a new database table, from schema definition to seed data.

## 1. Define the schema

Create a file in `packages/db/schema/` with your table definition:

```ts
// packages/db/schema/project.ts
import { index, snakeCase, text, timestamp } from "drizzle-orm/pg-core";
import { newId } from "./id";
import { organization } from "./organization";

export const project = snakeCase.table(
  "project",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newId("prj")),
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

export type Project = typeof project.$inferSelect;
export type NewProject = typeof project.$inferInsert;
```

Key conventions:

- **IDs** – use `newId("xxx")` with an unused 3-letter lowercase prefix (see [Schema](../database/schema.md) for existing prefixes)
- **Timestamps** – always include `createdAt` and `updatedAt` with timezone
- **Foreign keys** – use `onDelete: "cascade"` for owned resources, and `"set null"` for a reference to the user who created one
- **Indexes** – add indexes on columns used in `WHERE` or `JOIN` clauses
- **Casing** – write TypeScript in camelCase; `snakeCase.table()` converts the columns to snake_case
- **Relations** – to load related rows with `db.query`, add them to `packages/db/relations.ts` (see [Schema](../database/schema.md#adding-a-new-table))

## 2. Export from the barrel file

```ts
// packages/db/schema/index.ts
export * from "./project";
```

## 3. Generate and apply the migration

`bun db:generate` writes a SQL migration to `packages/db/migrations/`. Review it, then apply it to your local database with `bun db:migrate`.

## 4. Add seed data (optional)

Create a seed function:

```ts
// packages/db/seeds/projects.ts
import type { Database } from "../index";
import { project } from "../schema";
import { EXAMPLE_ORGANIZATION_ID } from "./organizations";

export async function seedProjects(db: Database) {
  const organizationId = EXAMPLE_ORGANIZATION_ID;
  // Fixed IDs, so that a second run conflicts instead of adding copies
  const projects = [
    { id: "prj_acmedashboard001", name: "Acme Dashboard", organizationId },
    { id: "prj_mobileapp0000001", name: "Mobile App", organizationId },
  ];

  await db
    .insert(project)
    .values(projects)
    .onConflictDoNothing({ target: project.id });
  console.log(`Seeded ${projects.length} projects`);
}
```

Call it from `packages/db/scripts/seed.ts`, after `seedOrganizations(db)`:

```ts
import { seedProjects } from "../seeds/projects";

await seedProjects(db);
```

## 5. Query it from the API

[Add a tRPC Procedure](./new-procedure.md) continues with this table: it lists and creates projects, checks organization membership, and calls both from the frontend.

## Reference

- [Schema](../database/schema.md) – column conventions, ID prefixes, entity reference
- [Migrations](../database/migrations.md) – migration workflow and best practices
- [Query Patterns](../database/queries.md) – multi-tenant queries, joins, transactions
