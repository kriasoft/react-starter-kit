---
outline: [2, 3]
---

# Organizations & Roles

Organizations provide multi-tenant isolation. Each organization is a separate tenant with its own members, roles, and billing. Users can belong to multiple organizations and switch between them.

## Server Configuration

The organization plugin is configured in `apps/api/lib/auth.ts`:

```ts
organization({
  allowUserToCreateOrganization: true,
  organizationLimit: 5,
  creatorRole: "owner",
  requireEmailVerificationOnInvitation: true,
  invitationExpiresIn: INVITATION_EXPIRES_IN_DAYS * 24 * 60 * 60,
  organizationHooks: invitationHooks(db),
  sendInvitationEmail: async ({ id, email, organization, inviter }) => {
    await sendInvitationEmail(env, {
      email,
      inviterEmail: inviter.user.email,
      organizationName: organization.name,
      invitationId: id,
      expiresInDays: INVITATION_EXPIRES_IN_DAYS,
    });
  },
}),
```

| Setting | Value | Description |
| --- | --- | --- |
| `allowUserToCreateOrganization` | `true` | Any user can create organizations |
| `organizationLimit` | `5` | A user who belongs to this many cannot create another, but can still join by invitation |
| `creatorRole` | `"owner"` | Creator automatically gets the owner role |
| `requireEmailVerificationOnInvitation` | `true` | Only a verified address can open, accept or decline an invitation |
| `invitationExpiresIn` | 7 days | Invitation lifetime, in seconds |
| `organizationHooks` | `invitationHooks(db)` | Checks before accepting, canceling and rejecting, and cancels the invitations of a removed member, see [Invitations](#invitations) |
| `sendInvitationEmail` | callback | Emails the [invitation link](/email) |

## Database Tables

### `organization`

Defined in `packages/db/schema/organization.ts`:

| Column             | Type   | Description                           |
| ------------------ | ------ | ------------------------------------- |
| `id`               | `text` | Prefixed ID (`org_...`)               |
| `name`             | `text` | Display name                          |
| `slug`             | `text` | URL-safe unique identifier            |
| `logo`             | `text` | Logo URL (optional)                   |
| `metadata`         | `text` | JSON string for custom data           |
| `stripeCustomerId` | `text` | Stripe customer for org-level billing |

### `member`

Links users to organizations with a role:

| Column           | Type   | Description                         |
| ---------------- | ------ | ----------------------------------- |
| `id`             | `text` | Prefixed ID (`mem_...`)             |
| `userId`         | `text` | References `user.id`                |
| `organizationId` | `text` | References `organization.id`        |
| `role`           | `text` | `"owner"`, `"admin"`, or `"member"` |

A unique constraint on `(userId, organizationId)` prevents duplicate memberships.

### `invitation`

Invitations, past ones included, defined in `packages/db/schema/invitation.ts`:

| Column | Type | Description |
| --- | --- | --- |
| `id` | `text` | Prefixed ID (`inv_...`) |
| `email` | `text` | Invitee's email address |
| `inviterId` | `text` | References `user.id` |
| `organizationId` | `text` | References `organization.id` |
| `role` | `text` | Role assigned upon acceptance – always `"member"` |
| `status` | `text` | `"pending"`, `"accepted"`, `"rejected"`, or `"canceled"` |
| `expiresAt` | `timestamp` | Invitation expiration |
| `acceptedAt` | `timestamp` | Optional app-owned acceptance timestamp; the plugin does not populate it |
| `rejectedAt` | `timestamp` | Optional app-owned rejection timestamp; the plugin does not populate it |

A partial unique index allows one `pending` row per `(organizationId, email)`, so concurrent invites cannot both land. Other rows are history: Better Auth creates a new row for each new invitation.

## Roles

Three built-in roles with hierarchical permissions:

| Role       | Can manage members | Can manage settings | Can delete org |
| ---------- | ------------------ | ------------------- | -------------- |
| **owner**  | Yes                | Yes                 | Yes            |
| **admin**  | Yes                | Yes                 | No             |
| **member** | No                 | No                  | No             |

### Role Checks in API Procedures

Take the organization ID as input (`organizationId: z.string().min(1)`), and look up the caller's role in that organization on every request. The session's `activeOrganizationId` would not do: another tab can switch it before the request arrives.

```ts
// Inside a protected tRPC procedure
const { organizationId } = input;

const [row] = await ctx.db
  .select({ role: Db.member.role })
  .from(Db.member)
  .where(
    and(
      eq(Db.member.organizationId, organizationId),
      eq(Db.member.userId, ctx.user.id),
    ),
  );

const isAdmin = row?.role === "owner" || row?.role === "admin";
```

## Active Organization

The session tracks which organization is currently active via `activeOrganizationId`:

```ts
export type AuthSession = SessionResponse["session"] & {
  activeOrganizationId?: string | null;
};
```

This field is stored in the `session` table and persists across requests. When the user switches organizations, Better Auth updates this field. It is null while the user is in their personal account, which is a normal state – always narrow it before use.

Better Auth leaves it null on every newly created session, so a `databaseHooks.session.create.before` hook in `apps/api/lib/auth.ts` seeds it through `findInitialOrganization()`. Without it every sign-in would start with no active organization, quietly emptying organization-scoped views and sending billing back to the personal reference.

The oldest membership wins, with `id` breaking `createdAt` ties so the choice cannot flip between sign-ins. Change the ordering if you want a different default – "last used", for example, means storing that choice yourself.

## Organization Switcher

The header menu lists **Personal**, the user's organizations sorted by name, and **Create organization**. It lives in `apps/app/components/organization/`, on top of the queries and mutations in `apps/app/lib/queries/organization.ts`.

**Personal** is not an organization: it is a session without an active one. The header shows it only when a loaded session confirms that. An active organization missing from the list, for example because the user was removed from it, reads "Unknown organization" instead.

### Switching

Switching keeps the user on the same page. `revalidateSession()` empties the session cache and reruns the route guards. Meanwhile the page shows its loading state, and the header keeps the previous name with a spinner.

A failed switch can still have changed the session: Better Auth clears the active organization before it refuses a former member, and the response to a successful switch can get lost. After a failure `useSwitchOrganization()` therefore refetches the session and the list. If the session could be read, still belongs to the same user and shows the picked organization, the switch counts as successful.

Otherwise a notice under the header names the organization the user could not switch to and, if known, the account they are in now. It offers **Try again** unless the user is no longer a member. It goes away when the user opens another page, or when another tab makes the same switch.

When a hidden browser tab becomes visible again, the session, the list, and any members and billing on the page are refetched, because another tab can switch and an owner can remove the user. Moving the focus between two visible windows refetches nothing. Members and billing are also refetched whenever a page shows them.

### Naming

Names are not unique, and an organization can be called "Personal". `apps/app/lib/organization-names.ts` adds the last 6 characters of the ID to such names, as in "Acme Inc (tz7a1c)". Use `getOrganizationLabel()`, or `useActiveOrganizationLabel()` for the active one, wherever you name an organization.

### Creating

One dialog, mounted in the layout, serves the header menu and the Members page. Better Auth makes a new organization active, so creating one also switches to it. The server enforces `organizationLimit`; at the limit the dialog says so and can only be closed.

A creation that reports a failure can have worked, because Better Auth activates the organization in a separate write and a response can get lost. `useCreateOrganization()` then looks for the slug in a fresh list and activates the organization if it is there. While the dialog stays open, retrying the same name reuses the slug, so it cannot create a duplicate.

### Page Actions

Any page inside the protected layout can open the menu or the dialog. Pass the button, which gets the focus back when the user cancels:

```tsx
import { Button } from "@repo/ui";
import { useOrganizationSwitcher } from "#components/organization";

function OrganizationActions() {
  const {
    organizationsQuery,
    openMenu,
    openCreateDialog,
    isMenuOpen,
    isSwitching,
  } = useOrganizationSwitcher();

  return (
    <>
      <Button
        disabled={isSwitching || !organizationsQuery.data}
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        onClick={(event) => openMenu(event.currentTarget)}
      >
        Switch organization
      </Button>
      <Button
        disabled={isSwitching}
        aria-haspopup="dialog"
        onClick={(event) => openCreateDialog(event.currentTarget)}
      >
        Create organization
      </Button>
    </>
  );
}
```

The menu needs the list of organizations, so `openMenu()` does nothing until `organizationsQuery.data` is there.

`isSwitching` is true while switching, creating an organization or accepting an invitation. Disable every action that belongs to the organization on the page while it is, as the billing buttons in Settings do.

## Members Page

`apps/app/routes/(app)/members.tsx` is the worked example. It reads `activeOrganizationId` from the session and lists members through `useMembersQuery()` in `apps/app/lib/queries/organization.ts`. In the personal account it offers to switch to an organization or, for a user without any, to create one – sign-up deliberately does not. Owners and admins also get [invitations](#invitations) there.

## Billing Integration

Subscriptions scope to the active organization, and two different owners enforce that.

**Stripe mutations** – checkout, portal, plan changes – go through the Better Auth plugin, whose `authorizeReference` hook in `apps/api/lib/auth.ts` allows personal billing for the caller and organization billing only for an `owner` or `admin`.

**Application reads** are not covered by that hook. `billing.subscription` in `apps/api/routers/billing.ts` takes the organization ID as input, so it verifies the membership before reading anything, and returns the caller's `canManage` from the same lookup so the UI does not offer actions the plugin will reject. See [Query Patterns > Multi-tenant Queries](/database/queries#multi-tenant-queries).

## Invitations

Better Auth's organization plugin provides the endpoints. `apps/api/lib/invitations.ts` adds the rules it does not enforce – see [ADR-0012](/adr/0012-organization-invitations).

### Inviting

Owners and admins invite from the Members page. The API requires a sender who is not anonymous and has a verified email address, and accepts only the `member` role.

In staging and production, invites and resends are limited to 5 per hour per recipient address and 20 per hour per sender, separately from the [limit on auth emails](/auth/#rate-limiting). A request can count even if it is then refused, for example because the person is already a member. The plugin also refuses new invitations once an organization has 100 pending ones (`invitationLimit`). It is not an exact cap, because expired ones can hide others from the count.

A successful invite means that the invitation exists, not that the email arrived: the plugin only logs a failed delivery. Resending is the way to recover.

The pending list comes from the `invitation.listPending` tRPC query, because the plugin's `listInvitations` mixes in past invitations and stops at 100. Owners and admins can resend or cancel each one.

### Resending

`inviteMember` with `resend: true` resets the expiry of a pending invitation to 7 days from now and emails the same link. The invitation keeps its original inviter. In its last minute it is replaced instead, like an expired one.

An invitation that has expired, whose inviter has left the organization, or that grants another role can no longer be accepted. The next invite or resend to that address cancels it and creates a new one, with a new link. Expiry alone leaves the status `pending`.

### The Invitation Link

The email links to `/invite/<id>`, where `<id>` is the invitation ID without its `inv_` prefix. The route adds the prefix back. The page is protected: a signed-out recipient logs in or signs up first, and `returnTo` leads back. The page offers **Accept invitation** and **Decline**.

| Problem | The page offers |
| --- | --- |
| Signed in with another address | **Use another account** – signs out and returns after the next login |
| Address not verified | **Log in again** with an emailed code, which verifies it |
| Invitation expired, canceled, used, or its inviter has left | A link to the dashboard |

### Accepting

Accepting creates the `member` row and makes the organization active. The app refetches the organization list and the session, then replaces the invitation page with `/members`. If the request reports a failure but the organization is in the user's list, `useAcceptInvitation()` activates it and counts it as success. The queries and mutations are in `apps/app/lib/queries/invitation.ts`.

::: warning

[Plan member limits](/billing/plans#how-limits-are-exposed) are not enforced, neither when inviting nor when accepting. Only Better Auth's `membershipLimit` applies on accept, 100 by default.

:::

The plugin does not populate the optional `acceptedAt` or `rejectedAt` columns. Add organization hooks if the application needs those audit timestamps.

## Client API

The `organizationClient()` plugin adds organization methods to the auth client. Name the user on the page in each call, so that the API can [refuse it if someone else has signed in](/auth/sessions#several-accounts-in-one-browser):

```ts
import { forUser } from "#lib/for-user";

const fetchOptions = { headers: forUser(userId) };

// Create an organization
await auth.organization.create({
  name: "Acme Inc",
  slug: "acme",
  fetchOptions,
});

// List user's organizations
const { data } = await auth.organization.list({ fetchOptions });

// Set active organization, or `null` for the personal account
await auth.organization.setActive({ organizationId: "org_...", fetchOptions });

// Invite a member. `member` is the only role accepted.
// Add `resend: true` to renew a pending invitation.
await auth.organization.inviteMember({
  email: "jane@example.com",
  role: "member",
  organizationId: "org_...",
  fetchOptions,
});
```

In the app, change the active organization through the switcher (see [Page Actions](#page-actions)), which also updates the cached session and list.

See the [Better Auth organization plugin docs](https://www.better-auth.com/docs/plugins/organization) for the complete client API.
