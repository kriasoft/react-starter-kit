# Add Teams

Teams let you create subgroups within organizations. This recipe enables Better Auth's [teams feature](https://www.better-auth.com/docs/plugins/organization#teams) and wires it into the existing schema.

## 1. Add the schema

Better Auth generates the IDs of its own models, so add both prefixes to `AUTH_PREFIX` in `packages/db/schema/id.ts`:

```typescript
const AUTH_PREFIX = {
  // ...existing prefixes
  team: "team",
  teamMember: "teammember",
} as const;
```

Create `packages/db/schema/team.ts`:

```typescript
import {
  index,
  integer,
  snakeCase,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { newAuthId } from "./id";
import { organization } from "./organization";
import { user } from "./user";

export const team = snakeCase.table(
  "team",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("team")),
    name: text().notNull(),
    memberCount: integer().default(0).notNull(), // Maintained by Better Auth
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
  (table) => [index("team_organization_id_idx").on(table.organizationId)],
);

export const teamMember = snakeCase.table(
  "team_member",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("teamMember")),
    teamId: text()
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    membershipKey: text().unique("team_member_membership_key_unique"), // Maintained by Better Auth
    createdAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("team_member_team_user_unique").on(table.teamId, table.userId),
    index("team_member_team_id_idx").on(table.teamId),
    index("team_member_user_id_idx").on(table.userId),
  ],
);
```

Add the relations in `packages/db/relations.ts`. Better Auth looks up `teams` and `teamMembers` by [these exact names](../auth/index.md#database-joins):

```typescript
export const relations = defineRelations(schema, (r) => ({
  // ...existing relations
  organization: {
    members: r.many.member(),
    invitations: r.many.invitation(),
    teams: r.many.team(),
  },
  team: {
    organization: r.one.organization({
      from: r.team.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    teamMembers: r.many.teamMember(),
  },
  teamMember: {
    team: r.one.team({
      from: r.teamMember.teamId,
      to: r.team.id,
      optional: false,
    }),
    user: r.one.user({
      from: r.teamMember.userId,
      to: r.user.id,
      optional: false,
    }),
  },
}));
```

Export the new file from `packages/db/schema/index.ts`:

```typescript
export * from "./team";
```

## 2. Extend session and invitation tables

Add `activeTeamId` to the session table in `packages/db/schema/user.ts`:

```typescript
export const session = snakeCase.table(
  "session",
  {
    // ...existing columns
    activeOrganizationId: text(),
    activeTeamId: text(),
  },
  // ...
);
```

Add `teamId` to the invitation table in `packages/db/schema/invitation.ts` for team-scoped invitations:

```typescript
export const invitation = snakeCase.table(
  "invitation",
  {
    // ...existing columns
    teamId: text(),
  },
  // ...
);
```

It has no foreign key, because Better Auth stores several comma-separated IDs when an invitation covers more than one team.

## 3. Enable teams

In `apps/api/lib/auth.ts`, add the new tables to the Drizzle adapter schema and enable teams in the organization plugin:

```typescript
database: drizzleAdapter(db, {
  provider: "pg",
  schema: {
    // ...existing mappings
    team: Db.team,
    teamMember: Db.teamMember,
  },
}),

// ...

plugins: [
  organization({
    // ...existing options
    teams: { enabled: true },
  }),
  // ...other plugins
],
```

In `apps/app/lib/auth.ts`, enable teams on the client:

```typescript
export const auth = createAuthClient({
  // ...
  plugins: [
    organizationClient({
      teams: { enabled: true },
    }),
    // ...other plugins
  ],
});
```

## 4. Apply the migration

```bash
bun db:generate
bun db:migrate
```

## 5. Use the teams API

Take both IDs from `useTenantScope()`. Without `organizationId` Better Auth uses the session's active organization, which [the app does not maintain](../auth/organizations.md#urls). The header lets the API [refuse the request](../auth/sessions.md#several-accounts-in-one-browser) if someone else has signed in:

```ts
import { useTenantScope } from "#components/organization";
import { auth } from "#lib/auth";
import { forUser } from "#lib/for-user";

// In the component
const { userId, organizationId } = useTenantScope();
const fetchOptions = { headers: forUser(userId) };

// In a mutation: a query can run again, and would create another team
await auth.organization.createTeam({
  name: "Engineering",
  organizationId,
  fetchOptions,
});
```

List teams and manage members:

```ts
const { data: teams } = await auth.organization.listTeams({
  query: { organizationId },
  fetchOptions,
});

// Add a member to a team
await auth.organization.addTeamMember({
  teamId: "team_...",
  userId: "usr_...",
  organizationId,
  fetchOptions,
});

// Remove a member from a team
await auth.organization.removeTeamMember({
  teamId: "team_...",
  userId: "usr_...",
  organizationId,
  fetchOptions,
});
```

Put the team on the page in the URL, such as `/$organizationSlug/teams/$teamId`, rather than using `setActiveTeam()`: all tabs share the session, and the call needs an active organization.

## Reference

- [Better Auth organization plugin – Teams](https://www.better-auth.com/docs/plugins/organization#teams)
- [Organizations & Roles](../auth/organizations.md) – base organization setup
