# Prefixed Database IDs

Entity tables use application-generated, prefixed random identifiers: `usr_ght4k2jxm7pqbv01`. The prefix encodes entity type, improving debuggability across logs, URLs, and support conversations. Same pattern as Stripe (`cus_`, `pi_`), Clerk (`user_`, `org_`). Tables that nothing references can use a [natural key](../database/schema.md#conventions) instead. For the rationale and rejected alternatives, see [ADR-0011](../adr/0011-prefixed-random-ids.md).

## Format

```text
{prefix}_{body}        Example: usr_ght4k2jxm7pqbv01
 └─3–12─┘ └─16─┘       lowercase a-z0-9
```

- **Prefix:** 3 to 12 lowercase letters, unique across entity types. Choose a word that says what the row is, such as `project`, or an abbreviation that everyone knows, such as `org`. A future invoice is `invoice`, because `inv` is an invitation. Once a table has rows, keep its prefix. Uniqueness matters where a column can reference more than one type: the Stripe plugin allows a user or an organization ID in `subscription.referenceId`, although this app stores only organization IDs.
- **Body:** 16 characters from `0-9a-z`, drawn by Nano ID's `customAlphabet` from the platform CSPRNG (Web Crypto).
- **Storage:** Entity tables use application-generated `text` primary keys by default. Inserts that bypass Drizzle must supply IDs explicitly, because `$defaultFn()` runs in Drizzle, not PostgreSQL.

IDs are opaque: nothing may depend on the body or the length, and a prefix proves neither type nor access, so ownership checks still apply. The body never contains `_`, so diagnostic tooling that needs the entity type reads the part before the `_`.

IDs identify records; they are not secrets. Session tokens, verification codes and credentials use their own generators.

**Collisions:** 16 base36 characters carry about 82.7 bits, so a billion IDs under one prefix collide with a chance of about 1 in 16 million; the primary key's uniqueness still rejects a collision.

**Human-friendly URLs** use a separate, mutable slug column, such as `organization.slug`, never a shorter ID.

**High-volume, append-only tables** (events, audit logs) may use native PostgreSQL `uuidv7()` (PostgreSQL 18+) or a `bigint` identity column instead.

## Prefix Map

`AUTH_PREFIX` in `packages/db/schema/id.ts` maps Better Auth model names to prefixes. [Schema](../database/schema.md#conventions) lists them with their tables.

The OAuth prefixes start with `oa`, which leaves words such as `client` and `resource` to your own tables. They mark rows: `oarefresh_…` is the ID of a stored refresh token, not the token, and `oaclient_…` is not the public `client_id`.

A subscription has two IDs that start with `sub_`: the local `id`, and Stripe's in `stripeSubscriptionId`. Go by the name of the field, not the prefix, and name your own fields and log entries as clearly. In Stripe's dashboard, `subscriptionId` in the metadata is the local one.

## API

```ts
import { newAuthId, newId } from "@repo/db";

// Auth tables – type-checked against the prefix map
newAuthId("user"); // "usr_ght4k2jxm7pqbv01"

// Your own tables – an unused prefix, as it appears in the ID
newId("invoice"); // "invoice_m8xk3jvqp2wnba09"
```

`newId()` takes a prefix, not a model name: `newId("user")` returns `user_…`, a second prefix for users. Use `newAuthId()` for every model in `AUTH_PREFIX`.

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

**Drizzle schema** – for inserts without Better Auth, `packages/db/schema/*.ts` use `.$defaultFn()` instead of `gen_random_uuid()`:

```ts
id: text().primaryKey().$defaultFn(() => newAuthId("user")),
```

## Adding a New Better Auth Model

1. Add the prefix to `AUTH_PREFIX` in `packages/db/schema/id.ts`
2. Use `.$defaultFn(() => newAuthId("modelName"))` in the schema
3. Add it to the table in [Schema](../database/schema.md#conventions)
4. Re-generate migrations: `bun db:generate`

Domain tables need no registration: use `.$defaultFn(() => newId("project"))` with a prefix that no other entity type uses, including those in `AUTH_PREFIX`. A test in `packages/db/schema/index.test.ts` fails when two tables share one.
