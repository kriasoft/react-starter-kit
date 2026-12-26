# Seeding

Seed scripts populate your database with test data for development. They live in `packages/db/seeds/` and are orchestrated by `packages/db/scripts/seed.ts`.

## Running Seeds

`bun db:seed` seeds the development database, and `bun db:seed:staging` seeds staging. They are safe to rerun: they add what is missing and overwrite nothing you edited.

There is deliberately no `db:seed:production`, and the script refuses to seed production. These scripts create test users, and a command that inserts `alice@example.com` into a live database is a mistake waiting to happen. If you need real reference data in production – plan tiers, feature flags, a first admin account – write it as a migration, where it is reviewed and applied once.

## Who Is Who

To start in a working app, [sign in](../getting-started/quick-start.md#sign-in) locally as `alice@example.com`. To try onboarding, sign in as someone without an organization, such as `diana@example.com`.

| User | Organization | Role |
| --- | --- | --- |
| `alice@example.com` | Acme Inc | Owner |
| `bob@example.com` | Acme Inc | Admin |
| `charlie@example.com` | Acme Inc | Member |
| `diana@example.com` and everyone else in `seeds/users.ts` | None |  |

Acme Inc has three members so that every role is there to try. With Stripe configured, that is over the [member limit](../billing/plans.md#member-limit) of the free plan: all three keep access, but nobody can be added.

With Stripe configured, test billing with an organization you create, not with Acme Inc. Its ID is the same in every database, so all databases on one Stripe test account share its Stripe customer, and a reset database gets the old one back. A subscription started in one database then blocks checkout in the others, and can show up there.

## Project Structure

```
packages/db/
├── seeds/
│   ├── users.ts          # Creates 10 test users
│   └── organizations.ts  # Creates Acme Inc and its members
└── scripts/
    └── seed.ts           # Entry point – connects to DB, calls seed functions
```

The seed runner imports your Drizzle config for environment resolution, connects to the database, and calls each seed function in sequence.

## Writing a Custom Seed

**1. Create a seed file** in `packages/db/seeds/`:

```ts
// packages/db/seeds/products.ts
import type { Database } from "../index";
import { product } from "../schema";
import { EXAMPLE_ORGANIZATION_ID } from "./organizations";

export async function seedProducts(db: Database) {
  // User IDs are random, so look the user up by email
  const alice = await db.query.user.findFirst({
    where: (u, { eq }) => eq(u.email, "alice@example.com"),
  });
  if (!alice) throw new Error("Seed user alice@example.com not found");

  const owner = {
    organizationId: EXAMPLE_ORGANIZATION_ID,
    createdBy: alice.id,
  };
  // Fixed IDs, so that a second run conflicts instead of adding copies
  const data = [
    {
      id: "prd_starterguide0001",
      name: "Starter Plan Guide",
      price: 0,
      ...owner,
    },
    {
      id: "prd_proonboarding001",
      name: "Pro Onboarding Kit",
      price: 4900,
      ...owner,
    },
  ];

  await db
    .insert(product)
    .values(data)
    .onConflictDoNothing({ target: product.id });
  console.log(`Seeded ${data.length} products`);
}
```

**2. Register in the seed runner:**

```diff
 // packages/db/scripts/seed.ts
 import { seedOrganizations } from "../seeds/organizations";
+import { seedProducts } from "../seeds/products";
 import { seedUsers } from "../seeds/users";

 // Inside the `try` block:
 await seedUsers(db);
 await seedOrganizations(db);
+await seedProducts(db);
```

## Guidelines

- Use realistic but obviously fake data (`alice@example.com`, not real addresses)
- Make seeds safe to rerun: give each row a fixed ID, or use a unique value that nobody edits, and pass that column as the `target` of `onConflictDoNothing()`. A conflict on any other unique column then fails instead of skipping the row silently
- Provide variety – mix of verified/unverified users, different roles
- Keep seed datasets small but representative of real usage patterns
- Order seed calls by dependency – users before organizations, and organizations before the tables that belong to them
