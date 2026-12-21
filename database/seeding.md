---
url: /database/seeding.md
---
# Seeding

Seed scripts populate your database with test data for development. They live in `packages/db/seeds/` and are orchestrated by `packages/db/scripts/seed.ts`.

## Running Seeds

`bun db:seed` seeds the development database, and `bun db:seed:staging` seeds staging. They are safe to rerun: an existing email is skipped.

There is deliberately no `db:seed:production`, and the script refuses to seed production. These scripts create test accounts, and a command that inserts `alice@example.com` into a live database is a mistake waiting to happen. If you need real reference data in production – plan tiers, feature flags, a first admin account – write it as a migration, where it is reviewed and applied once.

## Project Structure

```
packages/db/
├── seeds/
│   └── users.ts          # Creates 10 test user accounts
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

export async function seedProducts(db: Database) {
  // Use the IDs of an existing organization and user
  const owner = { organizationId: "org_...", createdBy: "usr_..." };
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

  await db.insert(product).values(data).onConflictDoNothing();
  console.log(`Seeded ${data.length} products`);
}
```

**2. Register in the seed runner:**

```ts
// packages/db/scripts/seed.ts
import { seedUsers } from "../seeds/users";
import { seedProducts } from "../seeds/products"; // [!code ++]

// Inside the `try` block:
await seedUsers(db);
await seedProducts(db); // [!code ++]
```

## Guidelines

* Use realistic but obviously fake data (`alice@example.com`, not real addresses)
* Make seeds safe to rerun: use `onConflictDoNothing()`, and give each row a fixed ID or another unique value to conflict on
* Provide variety – mix of verified/unverified users, different roles, multiple orgs
* Keep seed datasets small but representative of real usage patterns
* Order seed calls by dependency – users before organizations before memberships
