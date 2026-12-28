# Stripe Billing Integration

## Overview

Stripe billing via `@better-auth/stripe` plugin. Billing is tightly coupled with auth – customer lifecycle, subscription state, and webhook handling are managed by the same system that manages sessions and organizations.

**Non-goals:** Usage-based billing, metered pricing, one-time payments, invoicing, Stripe Elements/embedded checkout, tax calculation, multi-currency. These can be added incrementally.

## Decision Rationale

**Better Auth plugin over raw Stripe SDK:** RSK already uses Better Auth for auth, organizations, and sessions. The plugin handles customer sync, subscription lifecycle, webhook verification, and org-level billing – eliminating significant glue code.

**Our own subscription sync:** the plugin's webhook handlers hide failures from Stripe and write what an event says, even if it is old. See [ADR-0028](../adr/0028-subscription-sync.md).

**Hosted Checkout over embedded Elements:** Stripe Checkout is PCI-compliant out of the box, requires no `@stripe/stripe-js` client dependency, and handles payment method selection, 3D Secure, and receipts. The upgrade path to embedded Elements exists but isn't needed initially.

**A grace period for failed payments:** `past_due` keeps the plan, because Stripe is still retrying and an expired card should not cost a team its access at once. It ends with `unpaid` or `canceled`.

**No prices on the billing and pricing pages:** a copy could differ from Stripe's, and fetching them adds latency and a failure mode. The site cannot read them at build time either, because one build serves every environment. Checkout and the portal show them.

**Organizations only:** users are never billed, so `createCustomerOnSignUp` is off and an organization gets its Stripe customer at its first checkout. See [ADR-0013](../adr/0013-every-user-has-an-organization.md).

**tRPC for reads, Better Auth client for checkout and the portal:** Subscription queries benefit from TanStack Query caching, batching, and stale-while-revalidate. Upgrade and portal go through the auth client because the plugin handles Stripe API calls, session validation, and org authorization internally. Cancellation happens inside the hosted portal. The plugin's `/subscription/cancel` is turned off, because it can delete the row of a subscription that still exists, or of a used trial.

**Ending early through the API:** the plugin cannot do it, so it has its own tRPC mutation, `billing.end`. See [ADR-0027](../adr/0027-end-subscription-early.md).

**Asking Stripe before each checkout:** the plugin overlooks subscriptions that are neither active nor trialing, and the database can lag behind Stripe. See [One Subscription per Organization](../billing/checkout.md#one-subscription-per-organization).

## Architecture

[Billing](../billing/index.md#architecture) shows the request flow, [how requests name the organization and who is authorized](../billing/index.md#billing-reference), the [environment variables](../billing/index.md#environment-variables) and the [files](../billing/index.md#file-map). [Webhooks](../billing/webhooks.md) covers the events and their setup.

## Database Schema

The plugin uses `stripeCustomerId` on the `organization` table and a `subscription` table. It also declares the column on `user`, which stays empty. The plugin adds a row when a checkout starts, and activates it when the user returns from Stripe. From then on, `syncSubscription()` keeps the row as the subscription is in Stripe. See [ADR-0028](../adr/0028-subscription-sync.md).

Schema must match plugin expectations. After auth config changes, update the schema in `packages/db/schema/` and run `bun db:generate` to create migrations.

## Plan Configuration

`planLimits` in `packages/core/plans.ts` says what each plan includes. `getStripeConfig()` in `apps/api/lib/stripe.ts` lists the paid plans once, for both the plugin and the offers on the billing page. Price IDs come from environment variables (`STRIPE_*_PRICE_ID`).

Config-as-code is the simplest correct approach – plans rarely change and this makes them testable and version-controlled.

**Escape hatch:** The plugin accepts `plans: () => StripePlan[]` for dynamic plans. Switch to this only when a real use case requires runtime plan management (e.g., admin dashboard for plan CRUD).

**Limits enforcement:** Use `findOrganizationPlan()` on the server, see [Plans & Pricing](../billing/plans.md#which-plan-applies). The member limit does so on invite and accept, see [ADR-0019](../adr/0019-member-limits.md). The `limits` in the `billing.subscription` response are for display.

## Testing

The plugin tests its own internals (checkout, portal, authorization). App tests cover the seams we own:

- **Router** (`apps/api/routers/billing.test.ts`) – membership and `canManage` per role, the response with billing off, without a subscription and with one, which switches it offers, and when it offers to end it early
- **Ending early** (`apps/api/lib/end-subscription.test.ts`) – who can end a subscription, what is refused, and that repeating is safe
- **Webhooks** (`apps/api/lib/subscription-sync.test.ts`) – that a failure is retried, that late, reordered and simultaneous events leave the current state, which row is written, and what is accepted and ignored
- **Entitlement** (`apps/api/lib/plans.test.ts`) – the plan in each status, which subscription wins, and what counts as a used trial
- **Stripe endpoints** (`apps/api/lib/organization-billing.test.ts`) – who and what can be billed, when a checkout is refused, and that the portal confirms a switch
- **Deletion** (`apps/api/lib/organization-hooks.test.ts`) – what blocks deleting an organization, and what is cleaned up around it
- **Member limit** (`apps/api/lib/invitations.test.ts`, `apps/app/components/organization/invitations.test.tsx`) – which invites and acceptances are refused, and what the Members page shows instead of the form
- **Query** (`apps/app/lib/queries/billing.test.ts`) – separate cache entries per user and organization, lost access, bulk invalidation
- **Page** (`apps/app/components/billing.test.tsx`) – what it says and offers in each status, to managers and members, after a refused checkout, and when ending a subscription early
- **Scope** (`apps/app/components/organization/organization-scope.test.tsx`) – the billing card when the user, the organization or access to it changes

Checkout and webhook tests call the real endpoints with a stubbed Stripe client.
