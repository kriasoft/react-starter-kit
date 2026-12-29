# Add a Database Table

This recipe adds a table that belongs to an organization, from schema definition to seed data. It is the first step of [Add a Feature](./new-feature.md).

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
      .$defaultFn(() => newId("project")),
    name: text().notNull(),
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

- **IDs** – use `newId()` with an unused prefix of 3 to 12 lowercase letters that says what the row is, such as `project` or `invoice`. [Schema](../database/schema.md) lists the kit's; search for `newId(` to find yours
- **Timestamps** – always include `createdAt` and `updatedAt` with timezone
- **Foreign keys** – use `onDelete: "cascade"` for owned resources, and `"set null"` for a reference to the user who created one
- **Indexes** – add indexes on columns used in `WHERE` or `JOIN` clauses
- **Casing** – write TypeScript in camelCase; `snakeCase.table()` converts the columns to snake_case
- **Personal data** – list a column that holds some in [Personal Data](../security/personal-data.md)
- **Relations** – to load related rows with `db.query`, add them to `packages/db/relations.ts` (see [Schema](../database/schema.md#adding-a-new-table))

## 2. Export from the barrel file

```ts
// packages/db/schema/index.ts
export * from "./project";
```

## 3. Generate and apply the migration

```bash
bun db:generate --name add-project-table
```

This writes a folder to `packages/db/migrations/`. Read its `migration.sql`: it should create the table, its index and its foreign key, and change nothing else. Then apply it to your development database, which `DATABASE_URL` in `.env.local` or `.env` names:

```bash
bun db:migrate
```

Commit the whole folder. If `db:generate` finds no changes, check the export from step 2 first.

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
    { id: "project_acmedashboard001", name: "Acme Dashboard", organizationId },
    { id: "project_mobileapp0000001", name: "Mobile App", organizationId },
  ];

  await db
    .insert(project)
    .values(projects)
    .onConflictDoNothing({ target: project.id });
  console.log(`Seeded ${projects.length} projects`);
}
```

Call it from `packages/db/scripts/seed.ts`:

```diff
 import { seedOrganizations } from "../seeds/organizations";
+import { seedProjects } from "../seeds/projects";

 // Inside the `try` block:
 await seedOrganizations(db);
+await seedProjects(db);
```

Run `bun db:seed`. The projects are in the example organization, so sign in as [one of its members](../database/seeding.md#who-is-who) to see them.

## 5. Query it from the API

[Add a tRPC Procedure](./new-procedure.md) continues with this table: it lists and creates projects, and tests that organizations cannot see each other's.

## Reference

- [Schema](../database/schema.md) – column conventions, ID prefixes, entity reference
- [Migrations](../database/migrations.md) – migration workflow and best practices
- [Query Patterns](../database/queries.md) – multi-tenant queries, joins, transactions
