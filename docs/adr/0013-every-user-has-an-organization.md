# ADR-0013 Every user has an organization

## Context

Better Auth allows a session without an active organization, and its Stripe plugin bills users as well as organizations. Data and billing could then belong to either, and every feature would need a second case for no organization, in the key, the query, the table and the page. Forgetting it is an easy way to leak or lose data.

A session's active organization alone proves little. It outlives a removed membership, and Better Auth clears it when it refuses a switch, so no active organization does not mean no memberships.

## Decision

Tenant data and subscriptions belong to an organization, always. `organizationId` is required in tables, procedures and `TenantScope`.

- **One rule decides who may enter the app and who may leave `/onboarding`**: the active organization is in the user's membership list (`hasActiveOrganization()`). Only freshly fetched data can deny entry, and a failed request shows a retry. As both sides use the same rule, they cannot redirect to each other forever.
- **Membership is the state.** There is no "onboarding completed" flag, which could disagree with it.
- **Onboarding offers memberships first, then invitations, then the form.** Pages that must work without an organization, `/onboarding` and `/invite/<id>`, are in the `(setup)` route group. A page in `(app)` is guarded by default.
- **The user names the organization.** It is not created silently at sign-up, or invited users would get one they never use, which counts toward `organizationLimit`.
- **One slug identifies all attempts of one onboarding form**, also after the name was edited. A retry then finds the organization that a failed attempt created, instead of adding another. The form changes the slug only after a successful lookup shows that the user is not in the organization that has it.
- **The API refuses to bill users.** Without `customerType: "organization"`, the Stripe plugin bills a user, and does not ask `authorizeReference` if the reference is missing or the caller's own ID. `requireOrganizationCustomer()` in `apps/api/lib/stripe.ts` refuses such requests on every `/subscription/*` endpoint except `/subscription/success`. Stripe returns there after checkout, with a URL that has no customer type. It starts no subscription, but can update the stored one from Stripe.
- **Guests cannot create organizations.** Signing in for real deletes the guest, and would leave the organization without an owner.

## Alternatives

- **A personal account next to organizations** – suits products without teams, but costs every feature the second case.
- **Creating an organization silently at sign-up** – nothing to fill in, but it needs a hook that must never leave a user without one, and gives invited users a second organization. A product without teams can do this and hide the switcher.

## Consequences

`user.stripeCustomerId` stays in the schema, because the plugin declares it, but nothing fills it. An organization gets its Stripe customer at its first checkout.

Invited users skip onboarding, so those who sign up with an email code have no name. The UI shows their email address instead.

If Better Auth creates an organization but fails to add its owner, the row stays without members. The form continues with a new slug.

Better Auth's list of a user's organizations stops at 100, in no particular order. `organizationLimit` counts every membership but only stops the user from creating another, not from accepting invitations, so someone can be in more than 100. If the active one is then missing from the list, both guards treat it as invalid, and the user has to pick one that is listed. Raise `advanced.database.defaultFindManyLimit` if that can happen in your project.
