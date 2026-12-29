# Organizations & Roles

Organizations provide multi-tenant isolation. Each organization is a separate tenant with its own members, roles, and billing. Users can belong to multiple organizations, each with its own URLs: `/acme`, `/acme/settings/members`. The app requires at least one, because billing and application data belong to organizations, not to users ([ADR-0013](../adr/0013-every-user-has-an-organization.md)).

Users read **workspace** for an organization, and the components and hooks that present it are named for it too. The two are the same thing, see [ADR-0032](../adr/0032-workspace-in-the-ui.md).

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
| `organizationHooks` | `invitationHooks(…)`, `organizationHooks(…)` | Rules for [invitations](#invitations), the plan's member limit and one role per member, and for [names](#renaming), [slugs](#slugs) and [deletion](#deleting) |
| `sendInvitationEmail` | callback | Emails the [invitation link](../email.md) |

## Database Tables

### `organization`

Defined in `packages/db/schema/organization.ts`:

| Column             | Type   | Description                                    |
| ------------------ | ------ | ---------------------------------------------- |
| `id`               | `text` | Prefixed ID (`org_...`)                        |
| `name`             | `text` | Display name                                   |
| `slug`             | `text` | Unique, the first segment of its URLs          |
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

Use `organizationProcedure`. It takes the organization ID as input, checks the caller's role in that organization on every request, and rejects non-members. The session's `activeOrganizationId` would not do, because it need not be the organization on the page. Inside the procedure, `ctx.memberRole` holds the role.

## URLs

The first segment of a URL names the organization: `/<slug>` is its dashboard, `/<slug>/settings/…` its settings. Personal pages, such as `/settings/account`, name none. The URL alone decides whose data a page shows and changes, so links can be shared and two tabs can work in two organizations. [ADR-0020](../adr/0020-organization-urls.md) has the reasons and the costs.

`OrganizationGate` looks the slug up in the user's own organizations and provides `{ userId, organizationId }` to the pages through `useTenantScope()`. If it is not there, the page says "Page not found", whether or not such an organization exists. Requests identify it [by the ID](../adr/0020-organization-urls.md#decision).

`/` opens the organization the user opened last. The browser remembers it in `apps/app/lib/last-organization.ts`, first per tab, then for tabs that have opened none. In a new browser it is the first one by name.

The app does not use the session's `activeOrganizationId`. Better Auth still sets it on accepting an invitation, and falls back to it when a request names no organization, so always pass `organizationId`.

### Slugs

A slug has 3 to 50 lowercase letters, digits and hyphens, with no hyphen at either end, and is no reserved word. `getOrganizationSlugError()` in `packages/core/organization-slug.ts` is the rule. `apps/api/lib/organization-hooks.ts` enforces it, and the site worker uses it to [route URLs](../architecture/edge.md#site-worker).

Reserved are the top-level routes of the app, the marketing pages, and names either is likely to get. `apps/app/lib/edge-routing.test.ts` fails when a new page is missing. Before you reserve another word, look for an organization that has it, because the page takes over its URL:

```sql
SELECT id, name FROM organization WHERE slug = 'reports';
```

## Onboarding

The pages in `(app)` require that the user belongs to an organization. `canEnterApp()` in `apps/app/lib/guards.ts` is that rule; there is no "onboarding completed" flag. The [route guard](./sessions.md#protected-route-guard) sends a user without one to `/onboarding`, which applies the same rule to let them back. The page offers, in this order:

1. The [invitations](#invitations) they can accept, from `invitation.listReceived`, which returns none for an unverified address
2. How to join an existing workspace: ask to be invited, at the address they are signed in with. Someone who belongs to no workspace and follows a colleague's link, or signs in with the wrong account, ends up here
3. A form for their name and a new workspace's name and URL

It also offers to [delete the account](./index.md#deleting-an-account), because the settings need an organization. A guest session is asked to sign in instead.

## Workspace Switcher

The menu at the top of the sidebar, or above the workspace's sections in Settings, lists the user's workspaces sorted by name, with [received invitations](#received-invitations), **Members** and **Create workspace** below. It lives in `apps/app/components/workspace/`, on top of the queries and mutations in `apps/app/lib/queries/organization.ts`.

### Switching

Each workspace in the menu is a link to the same section of that workspace, so Back returns to the previous one, and it can be opened in a new tab. Search params are dropped, and so are pages with further parameters, such as `/acme/projects/$id`: both can refer to the previous workspace's data. From a personal page the link leads to the workspace's settings.

When a hidden browser tab becomes visible again, the session, the list, the received invitations, and any members and billing on the page are refetched, because another tab can join or leave an organization and an owner can remove the user. Moving the focus between two visible windows refetches nothing. Members and billing are also refetched whenever a page shows them.

### Received Invitations

The menu lists the invitations the user can accept, from `invitation.listReceived`, and each opens [its page](#the-invitation-link). The dashboard lists them too, because whoever has one workspace rarely opens the menu. The switcher shows how many there are, and a dot marks the button that opens a closed sidebar. Loading and failures do not show, so that they never get in the way of switching. Nothing polls for new ones, but opening the menu refetches the list.

### Naming

Names are not unique. `apps/app/lib/organization-names.ts` adds the slug to equal names, as in "Acme Inc (acme-2)". Use `getOrganizationLabel()`, or `useOrganizationLabel(scope)` for the one on the page, wherever you name an organization.

### Creating

**Create workspace** opens a dialog mounted in the layout, and then the new workspace. The URL is suggested from the name until the user edits it or submits the form. The server enforces `organizationLimit`; at the limit the dialog says so and can only be closed.

A creation that reports a failure can have worked, because a response can get lost. `useCreateOrganization()` then looks for the slug in a fresh list, and [recognizes the new organization](../adr/0020-organization-urls.md#decision) by it. A slug that was sent therefore no longer follows the name, so that a retry with a corrected name still finds what the first attempt created. The [onboarding](#onboarding) form works the same way.

## General Page

`apps/app/routes/(app)/$organizationSlug/settings/general.tsx` shows the workspace's name and URL. Owners and admins can change them, and owners can delete the workspace. The viewer's role comes from `useOwnRoleQuery()`, not from the roster, which stops at 100 members.

### Renaming

A name has 1 to 100 characters and no spaces around it. The forms trim it, and `apps/api/lib/organization-hooks.ts` refuses any other, on creation too. `useUpdateOrganization()` writes the new name into the cached list, from which every label is derived. The Stripe plugin copies it to the Stripe customer, and only logs a failure.

### Changing the URL

A new slug takes effect at once, and the old one is free for others. Links and bookmarks with it stop working, which the form says. Open pages of the workspace move to the new URL when they next refetch the list, unless another of the user's workspaces has the old slug by then: the URL wins, and the page shows that one.

A stored slug can break the rule, for example when its word was reserved later. `/` and the switcher then open this page instead of the dashboard, and it asks for another URL.

### Deleting

The owner types the workspace's name to confirm. `useDeleteOrganization()` then opens `/`, which leads to another workspace, or to [onboarding](#onboarding) if none is left. It does not move a user who has gone to a page outside the workspace, such as Account. After a reported failure it checks whether the user is still a member. If not, the deletion counts as successful. Other members with a page open see "Page not found" after the next refetch, or onboarding if they have no workspace left.

A [live subscription](../billing/checkout.md#deleting-an-organization) blocks the deletion until it ends. While billing is on, the page shows a notice about it, but the API decides. A pending first payment blocks it too, without a notice.

Tables of your own need a foreign key to `organization.id` with `onDelete: "cascade"`. Without the key their rows stay behind, and without the cascade they stop the deletion after the members are gone. Clean up files and data in other services in `afterDeleteOrganization`, which also runs for organizations that go with a [deleted account](./index.md#deleting-an-account).

## Members Page

`apps/app/routes/(app)/$organizationSlug/settings/members.tsx` is the worked example. It takes the user and the organization from `useTenantScope()` and lists members through `useMembersQuery()` in `apps/app/lib/queries/organization.ts`. When the API says that the user is not a member, the query answers `null`, which replaces the cached roster. An error would leave the roster in the cache, and the next failed refresh could show it again. Owners and admins also get [invitations](#invitations) there.

Owners and admins change roles and remove members, and anyone except the sole owner can leave. `keepLastOwner()` in `apps/api/lib/last-owner.ts` makes sure that an owner stays, even if two leave or step down at the same moment. `apps/app/components/workspace/member-list.tsx` hides what `update-member-role`, `remove-member` and `leave` would refuse, and asks for confirmation before removing a member, leaving, changing your own role, or making someone an owner. Leaving opens another workspace, or [onboarding](#onboarding) if there is none.

## Billing Integration

Subscriptions belong to organizations. Who may use them is enforced in two places.

**Stripe mutations** – checkout, portal, plan changes – go through the Better Auth plugin, whose `authorizeReference` hook in `apps/api/lib/stripe.ts` allows only an `owner` or `admin`.

**The app's own procedures** are not covered by that hook. `billing.subscription` in `apps/api/routers/billing.ts` takes the organization ID as input, so it verifies the membership before reading anything, and returns the caller's `canManage` from the same lookup so the UI does not offer actions the API will reject. `billing.end`, which [ends a subscription early](../billing/checkout.md#ending-a-subscription-early), also requires an owner or admin. See [Query Patterns > Multi-tenant Queries](../database/queries.md#multi-tenant-queries).

## Invitations

Better Auth's organization plugin provides the endpoints. `apps/api/lib/invitations.ts` adds the rules it does not enforce – see [ADR-0012](../adr/0012-organization-invitations.md).

### Inviting

Owners and admins invite from the Members page. The API requires a sender who is not anonymous and has a verified email address, and accepts only the `member` role.

In staging and production, invites and resends are limited to 5 per hour per recipient address and 20 per hour per sender, separately from the [limit on auth emails](./index.md#rate-limiting). A request can count even if it is then refused, for example because the person is already a member. The plugin also refuses new invitations once an organization has 100 `pending` invitations that have not expired (`invitationLimit`). It reads only the first 100 `pending` rows, expired ones included, so many expired invitations can hide live ones and let the count exceed the limit.

A successful invite means that the invitation exists, not that the email arrived: the plugin only logs a failed delivery. Resending is the way to recover, unless the recipient has [turned these emails off](#turning-off-invitation-emails). Without the email, they still find the invitation [in the app](#received-invitations), signed in with that address, which must be verified.

The pending list comes from the `invitation.listPending` tRPC query, because the plugin's `listInvitations` mixes in past invitations and is capped. Owners and admins can resend or cancel each one, within the [member limit](#member-limit).

### Resending

`inviteMember` with `resend: true` resets the expiry of a pending invitation to 7 days from now and emails the same link. The invitation keeps its original inviter, whom the email names too. In its last minute it is replaced instead, like an expired one.

An invitation that has expired, whose inviter has left the organization or rejoined since, or that grants another role can no longer be accepted. The next invite or resend to that address cancels it and creates a new one, with a new link. Expiry alone leaves the status `pending`.

Once an invitation is canceled, declined or accepted, the API refuses to resend it. Invite the address again instead.

### The Invitation Link

The email links to `/invite/<id>`, where `<id>` is the invitation ID without its `inv_` prefix. The route adds the prefix back. The page is in the `(setup)` group, which needs a session but no organization: a signed-out recipient logs in or signs up first, and `returnTo` leads back. Both forms then ask for the address that received the invitation. The page offers **Accept invitation**, **Decline** and **Not now**, which keeps the invitation.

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

Accepting creates the `member` row. The app refetches the organization list, then replaces the invitation page with the organization's Members page. If the request reports a failure but the user is a member, `useAcceptInvitation()` counts it as success. The queries and mutations are in `apps/app/lib/queries/invitation.ts`.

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
  keepCurrentActiveOrganization: true, // The app does not use the session's
  fetchOptions,
});

// List user's organizations
const { data } = await auth.organization.list({ fetchOptions });

// Invite a member. `member` is the only role accepted.
// Add `resend: true` to renew a pending invitation.
await auth.organization.inviteMember({
  email: "jane@example.com",
  role: "member",
  organizationId: "org_...",
  fetchOptions,
});
```

See the [Better Auth organization plugin docs](https://www.better-auth.com/docs/plugins/organization) for the complete client API.
