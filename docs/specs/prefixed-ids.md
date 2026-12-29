# Prefixed Database IDs

Entity tables use application-generated, prefixed random identifiers: `usr_ght4k2jxm7pqbv01`. The prefix encodes entity type, improving debuggability across logs, URLs, and support conversations. Same pattern as Stripe (`cus_`, `pi_`), Clerk (`user_`, `org_`). The exceptions are `rate_limit`, keyed by what it counts, and `email_suppression`, keyed by address and category. For the rationale and rejected alternatives, see [ADR-0011](../adr/0011-prefixed-random-ids.md).

## Format

```text
{prefix}_{body}        Example: usr_ght4k2jxm7pqbv01
 └──3──┘ └─16─┘        20 chars total, lowercase a-z0-9
```

- **Prefix:** 3 lowercase letters, unique across entity types. Uniqueness matters where a column can reference more than one type: the Stripe plugin allows a user or an organization ID in `subscription.referenceId`, although this app stores only organization IDs.
- **Body:** 16 characters from `0-9a-z`, drawn by Nano ID's `customAlphabet` from the platform CSPRNG (Web Crypto).
- **Storage:** Entity tables use application-generated `text` primary keys by default. Inserts that bypass Drizzle must supply IDs explicitly, because `$defaultFn()` runs in Drizzle, not PostgreSQL.

IDs are opaque: nothing may depend on the body, and a prefix proves neither type nor access, so ownership checks still apply. The body never contains `_`, so diagnostic tooling that needs the entity type reads the part before the `_`.

IDs identify records; they are not secrets. Session tokens, verification codes and credentials use their own generators.

**Collisions:** 16 base36 characters carry about 82.7 bits, so a billion IDs under one prefix collide with a chance of about 1 in 16 million; the primary key's uniqueness still rejects a collision.

**Human-friendly URLs** use a separate, mutable slug column, such as `organization.slug`, never a shorter ID.

**High-volume, append-only tables** (events, audit logs) may use native PostgreSQL `uuidv7()` (PostgreSQL 18+) or a `bigint` identity column instead.

## Prefix Map

Defined in `packages/db/schema/id.ts`. Keys are Better Auth model names.

| Model | Prefix | Notes |
| --- | --- | --- |
| `user` | `usr` |  |
| `session` | `ses` |  |
| `account` | `acc` |  |
| `verification` | `vfy` |  |
| `organization` | `org` |  |
| `member` | `mem` |  |
| `invitation` | `inv` |  |
| `passkey` | `pky` |  |
| `subscription` | `sub` | Both the local `id` and `stripeSubscriptionId` use `sub_` |

## API

```ts
import { newAuthId, newId } from "@repo/db";

// Auth tables – type-checked against the prefix map
newAuthId("user"); // "usr_ght4k2jxm7pqbv01"

// Non-auth tables – an unused 3-letter lowercase prefix
newId("upl"); // "upl_m8xk3jvqp2wnba09"
```

Throws on unknown auth models or invalid prefixes.

## Integration Points

**Better Auth** – `apps/api/lib/auth.ts`:

```ts
advanced: {
  database: {
    generateId: ({ model }) => newAuthId(model as AuthModel),
  },
},
```

**Drizzle schema** – `packages/db/schema/*.ts` use `.$defaultFn()` instead of `gen_random_uuid()`:

```ts
id: text().primaryKey().$defaultFn(() => newAuthId("user")),
```

## Adding a New Better Auth Model

1. Add the prefix to `AUTH_PREFIX` in `packages/db/schema/id.ts`
2. Use `.$defaultFn(() => newAuthId("modelName"))` in the schema
3. Re-generate migrations: `bun db:generate`

Domain tables need no registration: use `.$defaultFn(() => newId("xxx"))` with a 3-letter lowercase prefix unused by any other entity type, including those in `AUTH_PREFIX`.
