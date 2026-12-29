# Organizations & Membership

✓ Included · ◐ Partial, or API only (works, but has no screen) · ○ Missing or disabled

## Organizations

- ✓ Belong to several organizations and switch between them without leaving the section
- ✓ Every page of an organization has its own URL, such as `/acme/settings/members`, to share, bookmark or open next to another organization
- ✓ Signing in opens the page asked for, or else the organization used last in this browser
- ✓ Onboarding, for users without an organization: open an invitation, create an organization or delete your account
- ✓ Create an organization with a URL of your choice, and become its owner — not for guests, or once you belong to five
- ✓ Owners and admins change the name and URL in **Settings → General** (`/<slug>/settings/general`) — the old URL stops working
- ✓ Owners delete an organization in **Settings → General**, after typing its name — not while it has a [live subscription](../billing/checkout.md#deleting-an-organization)
- ○ Teams — available as a [recipe](../recipes/teams.md)

## Members

**Settings → Members** (`/<slug>/settings/members`) shows the organization's members and, to owners and admins, its pending invitations.

- ✓ Owners change roles and remove other members, including other owners
- ✓ Admins do the same for non-owners, but cannot make anyone an owner
- ✓ Anyone can leave, except the sole owner, who also cannot step down
- ✓ See how many members there are and, with billing on, how many the plan includes
- ◐ Up to 100 members without billing — the list loads them all at once
- ○ Custom roles, or several roles per member

## Invitations

- ✓ Owners and admins invite by email, and resend or cancel pending invitations — sending needs a verified email address, and [the plan's member limit](#billing) applies
- ✓ Recipients accept or decline, signed in with the invited address, which must be verified
- ✓ An invitation stops working seven days after it was last sent, or when the person who created it leaves
- ✓ Accepting is not subject to the limit of five organizations
- ✓ Recipients turn invitation emails from all organizations off or back on, through a link in each — no account needed, and the inviter is not told
- ✓ Received invitations are listed on the dashboard, in the organization switcher, with their number on its button, and in onboarding — also when the email was lost or turned off
- ◐ Invitations grant only the member role — promote after joining

## Billing

**Settings → Billing** (`/<slug>/settings/billing`) is per organization, and needs [Stripe](../billing/index.md).

- ✓ Every member sees the plan, the status of the subscription, and when it renews or ends
- ✓ Owners and admins upgrade from Free to Starter or Pro in Stripe Checkout — with a free trial of Pro, once per organization
- ✓ Owners and admins pay invoices, change the payment method and cancel in Stripe's customer portal
- ✓ Owners and admins [end a canceled subscription early](../billing/checkout.md#ending-a-subscription-early) — with no automatic refund or credit
- ✓ Owners and admins switch between Starter and Pro, and confirm the price on Stripe's page — once you [allow it in Stripe](../billing/checkout.md#switching-plans), and not while a cancellation or another change is scheduled
- ✓ Monthly or annual billing for Pro — with an [annual price](../billing/index.md#environment-variables)
- ✓ One subscription per organization — [a second one is refused](../billing/checkout.md#one-subscription-per-organization)
- ✓ The plan stays while a payment is past due — [Free limits apply](../billing/plans.md#which-plan-applies) once the subscription is unpaid or paused, or has ended
- ✓ Each [plan](../billing/index.md#plans) includes a number of members, and pending invitations take up places too — on Free, there is room for two people
- ✓ At the limit, **Settings → Members** says why and links to Billing instead of showing the invite form
- ✓ After a downgrade everyone stays, but nobody can join until there is room

[Organizations guide](../auth/organizations.md) · [ADR-0012](../adr/0012-organization-invitations.md) · [ADR-0018](../adr/0018-organization-deletion.md) · [ADR-0019](../adr/0019-member-limits.md) · [ADR-0020](../adr/0020-organization-urls.md) · [ADR-0024](../adr/0024-email-suppression.md) · [ADR-0026](../adr/0026-portal-confirms-plan-switches.md) · [ADR-0027](../adr/0027-end-subscription-early.md)
