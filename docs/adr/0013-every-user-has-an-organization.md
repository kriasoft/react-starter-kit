# ADR-0013 Every user has an organization

## Context

Better Auth allows a session without an active organization, and its Stripe plugin bills users as well as organizations. Data and billing could then belong to either, and every feature would need a second case for no organization, in the key, the query, the table and the page. Forgetting it is an easy way to leak or lose data.

## Decision

Tenant data and subscriptions belong to an organization, always. `organizationId` is required in tables, procedures and `TenantScope`.

- **One rule decides who may enter the app and who may leave `/onboarding`**: the user belongs to an organization (`canEnterApp()`). Only freshly fetched data can deny entry, and a failed request shows a retry. As both sides use the same rule, they cannot redirect to each other forever.
- **Membership is the state.** There is no "onboarding completed" flag, which could disagree with it.
- **Onboarding offers invitations first, then the form.** Pages that must work without an organization, `/onboarding` and `/invite/<id>`, are in the `(setup)` route group. A page in `(app)` is guarded by default.
- **The user names the organization.** It is not created silently at sign-up, or invited users would get one they never use, which counts toward `organizationLimit`.
- **The API refuses to bill users.** Without `customerType: "organization"`, the Stripe plugin bills a user, and does not ask `authorizeReference` if the reference is missing or the caller's own ID. `requireOrganizationCustomer()` in `apps/api/lib/stripe.ts` refuses such requests on every `/subscription/*` endpoint except `/subscription/success`. Stripe returns there after checkout, with a URL that has no customer type. It starts no subscription, but can update the stored one from Stripe.
- **Guests cannot create organizations.** Signing in for real deletes the guest, and would leave the organization without an owner.

## Alternatives

- **A personal account next to organizations** – suits products without teams, but costs every feature the second case.
- **Creating an organization silently at sign-up** – nothing to fill in, but it needs a hook that must never leave a user without one, and gives invited users a second organization. A product without teams can do this and hide the switcher.

## Consequences

`user.stripeCustomerId` stays in the schema, because the plugin declares it, but nothing fills it. An organization gets its Stripe customer at its first checkout.

Invited users skip onboarding, so those who sign up with an email code have no name. The UI shows their email address instead.

Better Auth creates an organization and adds its owner in separate writes. If the second one fails, `keepLastOwner()` removes the organization ([ADR-0025](./0025-account-deletion.md)). Only if the API or the database stops right between them does the row stay, without members and with its slug taken.

Better Auth's list of a user's organizations stops at 100, in no particular order. `organizationLimit` counts every membership but only stops the user from creating another, not from accepting invitations, so someone can be in more than 100. Those missing from the list cannot be opened: their pages say "Page not found". Raise `advanced.database.defaultFindManyLimit` if that can happen in your project.
