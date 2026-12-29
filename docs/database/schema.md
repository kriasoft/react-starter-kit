# Schema

The database schema lives in `packages/db/schema/`, with one file per entity group. `snakeCase.table()` maps camelCase TypeScript properties to snake_case database columns.

## Conventions

**Primary keys** – Entity tables use application-generated prefixed IDs (e.g., `usr_ght4k2jxm7pqbv01`). The prefix encodes the entity type for recognition in logs, URLs, and support tickets. For a new table, choose 3 to 12 lowercase letters that no other table uses: a word such as `product`, or an abbreviation that everyone knows, such as `org`. Keep it once the table has rows. `email_limit`, keyed by what it counts, and `email_suppression`, keyed by address and category, have natural keys instead, because no other table refers to their rows.

| Model                | Prefix        | Table                    |
| -------------------- | ------------- | ------------------------ |
| user                 | `usr`         | `user`                   |
| session              | `ses`         | `session`                |
| account              | `acc`         | `account`                |
| verification         | `vfy`         | `verification`           |
| organization         | `org`         | `organization`           |
| member               | `mem`         | `member`                 |
| invitation           | `inv`         | `invitation`             |
| passkey              | `pky`         | `passkey`                |
| subscription         | `sub`         | `subscription`           |
| jwks                 | `jwk`         | `jwks`                   |
| oauthClient          | `oaclient`    | `oauth_client`           |
| oauthResource        | `oaresource`  | `oauth_resource`         |
| oauthClientResource  | `oalink`      | `oauth_client_resource`  |
| oauthConsent         | `oaconsent`   | `oauth_consent`          |
| oauthRefreshToken    | `oarefresh`   | `oauth_refresh_token`    |
| oauthAccessToken     | `oaaccess`    | `oauth_access_token`     |
| oauthClientAssertion | `oaassertion` | `oauth_client_assertion` |

IDs are generated in the application, by Better Auth's `generateId` or the column's `$defaultFn()`, so inserts that bypass both must supply them. See `packages/db/schema/id.ts` for the implementation and [Prefixed Database IDs](../specs/prefixed-ids.md) for design rationale.

**Timestamps** – Every table has `createdAt` and `updatedAt` columns using `timestamp({ withTimezone: true, mode: "date" })`. `createdAt` defaults to `now()`; `updatedAt` auto-updates via `$onUpdate(() => new Date())`.

**Foreign keys** – FKs use `onDelete: "cascade"`, except `session_id` of the [OAuth tokens](#oauth-tables), which uses `"set null"`: an assistant stays connected after sign-out. In your own tables, use `"set null"` for a reference to the `user` who created something that belongs to an organization, or [deleting their account](../auth/index.md#deleting-an-account) deletes it too. Every FK column gets a btree index named `{table}_{column}_idx`.

**No enums** – `member.role` and `invitation.status` are plain `text` columns, not `pgEnum`. This avoids fragile coupling with Better Auth's role values.

## Entity Relationship Diagram

```mermaid
erDiagram
    user ||--o{ session : "has"
    user ||--o{ account : "authenticates with"
    user ||--o{ passkey : "registers"
    user ||--o{ member : "belongs to"
    user ||--o{ invitation : "invited by"
    organization ||--o{ member : "has members"
    organization ||--o{ invitation : "receives"
    organization ||--o{ subscription : "subscribes"

    user {
        text id PK "usr_..."
        text name
        text email UK
        boolean email_verified
        text image
        boolean is_anonymous
        text stripe_customer_id
    }

    session {
        text id PK "ses_..."
        timestamp expires_at
        text token UK
        text ip_address
        text user_agent
        text user_id FK
        text active_organization_id
    }

    account {
        text id PK "acc_..."
        text account_id
        text provider_id
        text user_id FK
        text access_token
        text refresh_token
        text id_token
        timestamp access_token_expires_at
        timestamp refresh_token_expires_at
        text scope
        text password
    }

    verification {
        text id PK "vfy_..."
        text identifier
        text value
        timestamp expires_at
    }

    passkey {
        text id PK "pky_..."
        text name
        text public_key
        text credential_id UK
        text user_id FK
        integer counter
        text device_type
        boolean backed_up
        text transports
        text aaguid
        timestamp last_used_at
        text device_name
        text platform
    }

    organization {
        text id PK "org_..."
        text name
        text slug UK
        text logo
        text metadata
        text stripe_customer_id
    }

    member {
        text id PK "mem_..."
        text user_id FK
        text organization_id FK
        text role
    }

    invitation {
        text id PK "inv_..."
        text email
        text inviter_id FK
        text organization_id FK
        text role
        text status
        timestamp expires_at
        timestamp accepted_at
        timestamp rejected_at
    }

    subscription {
        text id PK "sub_..."
        text plan
        text reference_id
        text stripe_customer_id
        text stripe_subscription_id UK
        text status
        timestamp period_start
        timestamp period_end
        timestamp trial_start
        timestamp trial_end
        boolean cancel_at_period_end
        timestamp cancel_at
        timestamp canceled_at
        timestamp ended_at
        integer seats
        text billing_interval
        text stripe_schedule_id
    }
```

## Table Groups

### Authentication Tables

Managed by [Better Auth](https://www.better-auth.com/docs/concepts/database). Extend with care – changes must stay compatible with the auth framework.

| Table | File | Purpose |
| --- | --- | --- |
| `user` | `schema/user.ts` | Users – name, email, verification status |
| `session` | `schema/user.ts` | Active sessions with device tracking and [the plugin’s active organization](../auth/organizations.md#urls), which the app does not use |
| `account` | `schema/user.ts` | Linked OAuth provider accounts |
| `verification` | `schema/user.ts` | Emailed codes and OAuth state |
| `passkey` | `schema/passkey.ts` | WebAuthn credentials for [passwordless auth](../auth/passkeys.md) |

`email_limit` (`schema/email-limit.ts`) is not a Better Auth table: it counts requests for auth and invitation emails, keyed by kind and subject – see [Rate Limiting](../auth/index.md#rate-limiting). Neither is `email_suppression` (`schema/email-suppression.ts`), the optional emails that an address has turned off, by category – see [ADR-0024](../adr/0024-email-suppression.md).

An account is keyed on `(providerId, accountId)`, enforced by the `account_provider_account_unique` constraint. Better Auth refuses an account lookup that matches more than one row, so the pair has to be unique. `accountId` alone is not the key: one person can hold the same subject identifier at two providers.

> [!WARNING]
> Authentication tables follow [Better Auth's schema requirements](https://www.better-auth.com/docs/concepts/database). When adding columns, register them in the auth config's `additionalFields` to ensure proper data handling.

<details>
<summary>user table – TypeScript definition</summary>

```ts
// packages/db/schema/user.ts
export const user = snakeCase.table("user", {
  id: text()
    .primaryKey()
    .$defaultFn(() => newAuthId("user")),
  name: text().notNull(),
  email: text().notNull().unique("user_email_unique"),
  emailVerified: boolean().default(false).notNull(),
  image: text(),
  isAnonymous: boolean().default(false).notNull(),
  stripeCustomerId: text(),
  createdAt: timestamp({ withTimezone: true, mode: "date" })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp({ withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});
```

</details>

### Organization Tables

Multi-tenancy via Better Auth's [organization plugin](https://www.better-auth.com/docs/plugins/organization).

| Table | File | Purpose |
| --- | --- | --- |
| `organization` | `schema/organization.ts` | Tenants / workspaces – name, slug, logo, metadata |
| `member` | `schema/organization.ts` | User ↔ organization membership with roles (owner, admin, member) |
| `invitation` | `schema/invitation.ts` | Org invitations with status lifecycle, past ones included |

Key constraints:

- `member(userId, organizationId)` is unique – one membership per user per org
- `invitation(organizationId, email)` is unique among `pending` rows – one pending [invitation](../auth/organizations.md#invitations) per email per org
- `session.activeOrganizationId` has an index but no FK constraint (Better Auth design)
- `organization.metadata` is `text`, not JSONB – Better Auth serializes it as a string

### Billing Tables

Managed by the [`@better-auth/stripe`](https://www.better-auth.com/docs/plugins/stripe) plugin. Do not insert or update records manually – [webhooks](../billing/webhooks.md) keep them as they are in Stripe.

| Table | File | Purpose |
| --- | --- | --- |
| `subscription` | `schema/subscription.ts` | Stripe subscription state, plan, billing period |

The `referenceId` column is an `organization.id`. It has no foreign key, because the plugin also allows user IDs, which the API refuses ([ADR-0013](../adr/0013-every-user-has-an-organization.md)).

### OAuth Tables

Managed by the [`@better-auth/mcp`](https://www.better-auth.com/docs/plugins/mcp) plugin for the [MCP server](../recipes/mcp-server.md). All are in `schema/oauth.ts`.

| Table | Purpose |
| --- | --- |
| `jwks` | Keys that sign access tokens |
| `oauth_client`, `oauth_resource`, `oauth_client_resource` | Registered applications, and what they may ask access to |
| `oauth_consent`, `oauth_refresh_token` | What a user has granted, for one organization |
| `oauth_access_token`, `oauth_client_assertion` | Required by the plugin, but unused: access tokens are signed, not stored, and clients have no keys |

`reference_id` is the `member.id` that a grant belongs to. Its foreign key ends the grant with the membership ([ADR-0031](../adr/0031-mcp-server.md)). `oauth_consent(client_id, user_id, reference_id)` is unique, so disconnecting ends the whole connection.

## Extended Fields

Several tables include columns beyond Better Auth's defaults:

- **passkey:** `lastUsedAt`, `deviceName`, `platform` ("platform" or "cross-platform"); neither the plugin nor the app writes them yet
- **invitation:** optional `acceptedAt` / `rejectedAt` fields for application hooks; Better Auth does not populate them

## Adding a New Table

**1. Create a schema file** in `packages/db/schema/`:

```ts
// packages/db/schema/product.ts
import {
  index,
  integer,
  snakeCase,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { newId } from "./id";
import { organization } from "./organization";
import { user } from "./user";

export const product = snakeCase.table(
  "product",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newId("product")),
    name: text().notNull(),
    description: text(),
    price: integer().notNull(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // Null once that user has deleted their account
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("product_organization_id_idx").on(table.organizationId),
    index("product_created_by_idx").on(table.createdBy),
  ],
);
```

**2. Export from the barrel file:**

```ts
// packages/db/schema/index.ts
export * from "./product";
```

**3. Add its relations**, if you load related rows with `db.query`:

```ts
// packages/db/relations.ts
export const relations = defineRelations(schema, (r) => ({
  // ... existing relations ...
  product: {
    organization: r.one.organization({
      from: r.product.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    creator: r.one.user({
      from: r.product.createdBy,
      to: r.user.id,
    }),
  },
}));
```

**4. Generate and apply the migration:**

```bash
bun db:generate
bun db:migrate
```

See [Migrations](./migrations.md) for the full workflow.

## Extending Auth Tables

To add custom columns to authentication tables, update both the Drizzle schema and the Better Auth config:

```ts
// packages/db/schema/user.ts – add the column
export const user = snakeCase.table("user", {
  // ... existing fields ...
  phoneNumber: text(),
});
```

```ts
// apps/api/lib/auth.ts – register with Better Auth
betterAuth({
  user: {
    additionalFields: {
      phoneNumber: { type: "string", required: false },
    },
  },
});
```

Then [generate and apply migrations](./migrations.md) as usual. End the name of a date field in `At`, such as `approvedAt`, or the auth client returns a string: see [Client Configuration](../auth/index.md#client-configuration).
