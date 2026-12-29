# ADR-0011 Use prefixed random base36 IDs

## Context

Every entity table needs a primary key that works before the row reaches the database (Better Auth and Drizzle generate IDs in the application), survives copy-paste through logs, support tickets and Stripe metadata, and runs on Workers and Bun alike. Sequential integers leak counts and need the database to assign them; bare UUIDs say nothing about what they point to.

## Decision

Primary keys of entity tables are application-generated `text` IDs: a lowercase prefix of 3 to 12 letters, `_`, and 16 random characters from `0-9a-z`, e.g. `usr_ght4k2jxm7pqbv01`. See `packages/db/schema/id.ts` and the [spec](../specs/prefixed-ids.md).

- **Prefix** – makes local entity types recognizable in logs and support tickets. A short word, or an abbreviation that everyone knows. A prefix never changes once its table has rows, not even `sub`, which Stripe uses too: one entity with two prefixes is harder to recognize than a shared one.
- **Lowercase alphanumeric body** – avoids hyphens that can interrupt double-click selection, keeps `_` as the only separator, and removes case distinctions when copying or dictating IDs.
- **16 characters** – about 82.7 random bits, enough for a starter. A fork that expects billions of rows per type can lengthen the body.

## Alternatives

- **UUIDv7** – time-ordered, but carries no entity type.
- **TypeID** – 30 characters and a second encoding to support.
- **Nano ID's default alphabet** – `-` can interrupt double-click selection, and `_` in the body makes the separator non-unique.
- **Base62** – mixed case, so IDs are harder to read aloud and compare.
- **Exactly three letters for every prefix** – IDs of one length, which nothing needs, but codes that nobody recognizes for tables such as `oauth_client_resource`.
- **A body length per entity** – more rules to remember for little gain.
- **Separate internal and public IDs** – two keys to keep in sync for every entity.

## Consequences

Random IDs insert in random index order, which is fine at starter scale. A high-volume, append-only table (events, audit logs) may use native PostgreSQL `uuidv7()` (PostgreSQL 18+) or a `bigint` identity column instead. Human-friendly URLs use a separate, mutable slug column, never a shorter ID. Prefixes must stay unique across entity types, because a column can hold IDs of several types, as the Stripe plugin allows in `subscription.referenceId`.
