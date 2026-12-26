# Organizations & Membership

✓ Included · ◐ Partial, or API only (works, but has no screen) · ○ Missing or disabled

## Organizations

- ✓ Belong to several organizations and switch between them without leaving the page
- ✓ Signing in opens the organization you joined first
- ✓ Onboarding, when none is active: pick an organization, open an invitation or create one
- ✓ Create an organization and become its owner — not for guests, or once you belong to five
- ✓ Owners and admins rename an organization in **Settings → General** (`/settings/general`)
- ✓ Owners delete an organization in **Settings → General**, after typing its name — not while it has a [live subscription](../billing/checkout.md#deleting-an-organization)
- ○ Teams — available as a [recipe](../recipes/teams.md)

## Members

**Settings → Members** (`/settings/members`) shows the active organization's members and, to owners and admins, its pending invitations.

- ✓ Owners change roles and remove other members, including other owners
- ✓ Admins do the same for non-owners, but cannot make anyone an owner
- ✓ Anyone can leave, except the sole owner, who also cannot step down
- ✓ See how many members there are and how many the plan includes — with billing on
- ◐ Up to 100 members, whatever the plan — the roster loads them all at once
- ○ Custom roles, or several roles per member

## Invitations

- ✓ Owners and admins invite by email, and resend or cancel pending invitations — sending needs a verified email address
- ✓ Recipients accept or decline, signed in with the invited address, which must be verified
- ✓ An invitation stops working seven days after it was last sent, or when its sender leaves
- ✓ Accepting is not subject to the limit of five organizations
- ◐ Invitations grant only the member role — promote after joining
- ◐ Received invitations are listed only in onboarding — otherwise, use the link in the email

## Billing

**Settings → Billing** (`/settings/billing`) is about the active organization, and needs [Stripe](../billing/index.md).

- ✓ Every member sees the plan, the status of the subscription, and when it renews or ends
- ✓ Owners and admins upgrade from Free to Starter or Pro in Stripe Checkout — with a free trial of Pro, once per organization
- ✓ Owners and admins pay invoices, change the payment method and cancel in Stripe's customer portal
- ✓ One subscription per organization — [a second one is refused](../billing/checkout.md#one-subscription-per-organization)
- ✓ The plan stays while a payment is past due — [Free limits apply](../billing/plans.md#how-limits-are-exposed) once the subscription is unpaid, paused or canceled
- ✓ Member limits per plan — pending invitations count, and at the limit the invite form gives way to the reason and a link to Billing
- ✓ After a downgrade everyone stays, but nobody can join until there is room
- ◐ Annual price for Pro — [API only](../billing/checkout.md)
- ○ Switch between Starter and Pro — works in the portal once you [turn it on in Stripe](../billing/checkout.md#customer-portal)

[Organizations guide](../auth/organizations.md) · [ADR-0012](../adr/0012-organization-invitations.md) · [ADR-0018](../adr/0018-organization-deletion.md) · [ADR-0019](../adr/0019-member-limits.md)
