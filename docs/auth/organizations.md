# Organizations & Roles

Organizations provide multi-tenant isolation. Each organization is a separate tenant with its own members, roles, and billing. Users can belong to multiple organizations and switch between them. Every signed-in user works in one: billing and application data belong to organizations, not to users ([ADR-0013](../adr/0013-every-user-has-an-organization.md)).

## Server Configuration

The organization plugin is configured in `apps/api/lib/auth.ts`:

```ts
organization({
  allowUserToCreateOrganization: (user) => !user.isAnonymous,
  organizationLimit: 5,
  creatorRole: "owner",
  requireEmailVerificationOnInvitation: true,
  invitationExpiresIn: INVITATION_EXPIRES_IN_DAYS * 24 * 60 * 60,
  membershipLimit: MAX_MEMBERS,
  organizationHooks: {
    ...invitationHooks(db, { enforcePlanLimits }),
    ...organizationHooks(db, stripeSettings?.client),
  },
  sendInvitationEmail: async ({ id, email, organization, invitation }) => {
    // Emails the link, naming the original inviter
  },
}),
```

| Setting | Value | Description |
| --- | --- | --- |
| `allowUserToCreateOrganization` | not a guest | Signing in for real deletes a guest, which would leave the organization without an owner |
| `organizationLimit` | `5` | A user who belongs to this many cannot create another, but can still join by invitation |
| `creatorRole` | `"owner"` | Creator automatically gets the owner role |
| `requireEmailVerificationOnInvitation` | `true` | Only a verified address can open, accept or decline an invitation |
| `invitationExpiresIn` | 7 days | Invitation lifetime, in seconds |
| `membershipLimit` | 100 | Most members on any plan, and without billing. The plan's own [limit](../billing/plans.md#member-limit) is in the hooks |
| `organizationHooks` | `invitationHooks(…)`, `organizationHooks(…)` | Rules for [invitations](#invitations), the plan's member limit and one role per member, and for [names](#renaming) and [deletion](#deleting) |
| `sendInvitationEmail` | callback | Emails the [invitation link](../email.md) |

## Database Tables

### `organization`

Defined in `packages/db/schema/organization.ts`:

| Column             | Type   | Description                                    |
| ------------------ | ------ | ---------------------------------------------- |
| `id`               | `text` | Prefixed ID (`org_...`)                        |
| `name`             | `text` | Display name                                   |
| `slug`             | `text` | URL-safe unique identifier                     |
| `logo`             | `text` | Logo URL (optional)                            |
| `metadata`         | `text` | JSON string for custom data                    |
| `stripeCustomerId` | `text` | Stripe customer, created at the first checkout |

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
| `acceptedAt` | `timestamp` | Optional; the plugin does not populate it, so set it in an organization hook if you need it |
| `rejectedAt` | `timestamp` | Optional, like `acceptedAt` |

A partial unique index allows one `pending` row per `(organizationId, email)`, so concurrent invites cannot both land. Other rows are history: Better Auth creates a new row for each new invitation.

## Roles

Three built-in roles with hierarchical permissions:

| Role       | Can manage members | Can manage settings | Can delete org |
| ---------- | ------------------ | ------------------- | -------------- |
| **owner**  | Yes                | Yes                 | Yes            |
| **admin**  | Yes                | Yes                 | No             |
| **member** | No                 | No                  | No             |

### Role Checks in API Procedures

Use `organizationProcedure`. It takes the organization ID as input, checks the caller's role in that organization on every request, and rejects non-members. The session's `activeOrganizationId` would not do: another tab can switch it before the request arrives. Inside the procedure, `ctx.memberRole` holds the role.

## Active Organization

The session tracks which organization is currently active via `activeOrganizationId`:

```ts
export type AuthSession = SessionResponse["session"] & {
  activeOrganizationId?: string | null;
};
```

This field is stored in the `session` table and persists across requests. When the user switches organizations, Better Auth updates this field. It is null for a user without an organization, after the user deletes the active one, and after Better Auth finds that they are no longer a member of it.

Better Auth also leaves it null on every newly created session, so a `databaseHooks.session.create.before` hook in `apps/api/lib/auth.ts` seeds it through `findInitialOrganization()`. The oldest membership wins, with `id` breaking `createdAt` ties so the choice cannot flip between sign-ins. Change the ordering if you want a different default – "last used", for example, means storing that choice yourself.

## Onboarding

The pages in `(app)` require that the session's active organization is one the user belongs to. The session alone does not prove it, because it can outlive the membership. `hasActiveOrganization()` in `apps/app/lib/queries/organization.ts` is that rule; there is no "onboarding completed" flag. The [route guard](./sessions.md#protected-route-guard) sends a user who does not meet it to `/onboarding`, which applies the same rule to let them back. The page offers, in this order:

1. The organizations the user is a member of
2. The [invitations](#invitations) they can accept, from `invitation.listReceived`, which returns none for an unverified address
3. A form for their name and a new organization's name

A guest session is asked to sign in instead.

## Organization Switcher

The menu at the top of the sidebar, or above the organization's sections in Settings, lists the user's organizations sorted by name, with **Members** and **Create organization** below. It lives in `apps/app/components/organization/`, on top of the queries and mutations in `apps/app/lib/queries/organization.ts`.

### Switching

Switching keeps the user on the same page. `revalidateSession()` empties the session cache and reruns the route guards. Meanwhile the page shows its loading state, and the switcher keeps the previous name with a spinner.

A failed switch can still have changed the session: Better Auth clears the active organization before it refuses a former member, and the response to a successful switch can get lost. After a failure `useSwitchOrganization()` therefore refetches the session and the list. If the session could be read, still belongs to the same user and shows the picked organization, the switch counts as successful.

Otherwise a notice above the page names the organization the user could not switch to and, if known, the one they are in now. It offers **Try again** unless the user is no longer a member. It goes away when the user opens another page, or when another tab makes the same switch.

When a hidden browser tab becomes visible again, the session, the list, and any members and billing on the page are refetched, because another tab can switch and an owner can remove the user. Moving the focus between two visible windows refetches nothing. Members and billing are also refetched whenever a page shows them.

### Naming

Names are not unique. `apps/app/lib/organization-names.ts` adds the last 6 characters of the ID to equal names, as in "Acme Inc (tz7a1c)". Use `getOrganizationLabel()`, or `useActiveOrganizationLabel()` for the active one, wherever you name an organization.

### Creating

**Create organization** opens a dialog mounted in the layout. Better Auth makes a new organization active, so creating one also switches to it. The server enforces `organizationLimit`; at the limit the dialog says so and can only be closed.

A creation that reports a failure can have worked, because Better Auth activates the organization in a separate write and a response can get lost. `useCreateOrganization()` then looks for the slug in a fresh list and activates the organization if it is there. While the dialog stays open, retrying the same name reuses the slug, so it cannot create a duplicate. The [onboarding](#onboarding) form keeps one slug for all its attempts. Both generate a new one only after a lookup shows that the slug belongs to an organization the user is not in.

### Page Actions

`useOrganizationSwitcher().isSwitching` is true while an activation runs: switching, creating, leaving or deleting an organization, accepting an invitation, or saving onboarding. Disable every action that belongs to the organization on the page while it is, as the billing buttons do.

## General Page

`apps/app/routes/(app)/settings/general.tsx` shows the active organization's name. Owners and admins can change it, and owners can delete the organization. The viewer's role comes from `useOwnRoleQuery()`, not from the roster, which stops at 100 members.

### Renaming

A name has 1 to 100 characters and no spaces around it. The forms trim it, and `apps/api/lib/organization-hooks.ts` refuses any other, on creation too. `useRenameOrganization()` writes the new name into the cached list, from which every label is derived. The Stripe plugin copies it to the Stripe customer, and only logs a failure.

### Deleting

The owner types the organization's name to confirm. `useDeleteOrganization()` then activates the first remaining organization by name and opens its dashboard, or [onboarding](#onboarding) if none is left. It keeps an organization that another tab has switched to, and does not move a user who has gone to another page. After a reported failure it checks whether the user is still a member. If not, the deletion counts as successful. Other members with a page open are sent to onboarding by the guard.

A [live subscription](../billing/checkout.md#deleting-an-organization) blocks the deletion until it ends. While billing is on, the page shows a notice about it, but the API decides.

Tables of your own need a foreign key to `organization.id` with `onDelete: "cascade"`. Without the key their rows stay behind, and without the cascade they stop the deletion after the members are gone. Clean up files and data in other services in `afterDeleteOrganization`.

## Members Page

`apps/app/routes/(app)/settings/members.tsx` is the worked example. It takes the user and the organization from `useTenantScope()` and lists members through `useMembersQuery()` in `apps/app/lib/queries/organization.ts`. Owners and admins also get [invitations](#invitations) there.

Owners and admins change roles and remove members, and anyone except the sole owner can leave. `apps/app/components/organization/member-list.tsx` hides what `update-member-role`, `remove-member` and `leave` would refuse, and asks for confirmation before removing a member, leaving, changing your own role, or making someone an owner. Leaving sends the user to onboarding, which offers the organizations they still belong to.

## Billing Integration

Subscriptions belong to organizations. Who may use them is enforced in two places.

**Stripe mutations** – checkout, portal, plan changes – go through the Better Auth plugin, whose `authorizeReference` hook in `apps/api/lib/stripe.ts` allows only an `owner` or `admin`.

**Application reads** are not covered by that hook. `billing.subscription` in `apps/api/routers/billing.ts` takes the organization ID as input, so it verifies the membership before reading anything, and returns the caller's `canManage` from the same lookup so the UI does not offer actions the plugin will reject. See [Query Patterns > Multi-tenant Queries](../database/queries.md#multi-tenant-queries).

## Invitations

Better Auth's organization plugin provides the endpoints. `apps/api/lib/invitations.ts` adds the rules it does not enforce – see [ADR-0012](../adr/0012-organization-invitations.md).

### Inviting

Owners and admins invite from the Members page. The API requires a sender who is not anonymous and has a verified email address, and accepts only the `member` role.

In staging and production, invites and resends are limited to 5 per hour per recipient address and 20 per hour per sender, separately from the [limit on auth emails](./index.md#rate-limiting). A request can count even if it is then refused, for example because the person is already a member. The plugin also refuses new invitations once an organization has 100 `pending` invitations that have not expired (`invitationLimit`). It reads only the first 100 `pending` rows, expired ones included, so many expired invitations can hide live ones and let the count exceed the limit.

A successful invite means that the invitation exists, not that the email arrived: the plugin only logs a failed delivery. Resending is the way to recover, unless the recipient has [turned these emails off](#turning-off-invitation-emails).

The pending list comes from the `invitation.listPending` tRPC query, because the plugin's `listInvitations` mixes in past invitations and is capped. Owners and admins can resend or cancel each one, within the [member limit](#member-limit).

### Resending

`inviteMember` with `resend: true` resets the expiry of a pending invitation to 7 days from now and emails the same link. The invitation keeps its original inviter, whom the email names too. In its last minute it is replaced instead, like an expired one.

An invitation that has expired, whose inviter has left the organization or rejoined since, or that grants another role can no longer be accepted. The next invite or resend to that address cancels it and creates a new one, with a new link. Expiry alone leaves the status `pending`.

Once an invitation is canceled, declined or accepted, the API refuses to resend it. Invite the address again instead.

### The Invitation Link

The email links to `/invite/<id>`, where `<id>` is the invitation ID without its `inv_` prefix. The route adds the prefix back. The page is in the `(setup)` group, which needs a session but no organization: a signed-out recipient logs in or signs up first, and `returnTo` leads back. Both forms then ask for the address that received the invitation. The page offers **Accept invitation** and **Decline**.

| Problem | The page offers |
| --- | --- |
| Signed in with another address | **Use another account** – signs out and returns after the next login |
| Address not verified | **Log in again** with an emailed code, which verifies it |
| Invitation expired, canceled, used, or its inviter has left | **Continue** – opens the app, or [onboarding](#onboarding) for a user without an organization |

### Turning Off Invitation Emails

Every invitation email also links to `/unsubscribe?token=…`, in its text and in the `List-Unsubscribe` header. The page needs no session. It asks before it stops invitation emails to that address, from every organization, and offers to undo it. The same link turns them back on later. Existing and new invitations stay valid, and the inviter sees no difference. Emailed codes, such as for sign-in, are never affected.

The choice is a row in `email_suppression` with the category `invitation`, read and written through `emailSuppression.get` and `emailSuppression.set`. The encrypted token in the link names the address and the category, so do not add a way to pass either directly. See [ADR-0024](../adr/0024-email-suppression.md).

If someone has lost the link, check that they control the address, then delete its row in `email_suppression`: `email` is the lowercased address, and `category` is `invitation`.

### Accepting

Accepting creates the `member` row and makes the organization active. The app refetches the organization list and the session, then replaces the invitation page with its own `returnTo`, or `/settings/members`. If the request reports a failure but the user is a member, `useAcceptInvitation()` activates the organization and counts it as success. The queries and mutations are in `apps/app/lib/queries/invitation.ts`.

### Member Limit

With billing configured, the plan limits inviting, resending and accepting. [Plans & Pricing](../billing/plans.md#member-limit) explains what counts for each. Someone who accepts when the organization is full is told so, and can try again until the invitation expires.

## Client API

The `organizationClient()` plugin adds organization methods to the auth client. Name the user on the page in each call, so that the API can [refuse it if someone else has signed in](./sessions.md#several-accounts-in-one-browser):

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

// Set active organization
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

In the app, change the active organization through `useSwitchOrganization()`, which also updates the cached session and list.

See the [Better Auth organization plugin docs](https://www.better-auth.com/docs/plugins/organization) for the complete client API.
