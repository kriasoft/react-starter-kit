# ADR-0025 Deleting an account also deletes the organizations nobody else is in

## Context

Better Auth deletes a user in several writes without a transaction, and none of its plugins take part. The membership goes by cascade, so an organization can end up with members but no owner, or with nobody in it and a subscription that Stripe goes on charging.

Its organization plugin keeps the last owner from leaving, being removed or stepping down, but it counts the owners first and writes later. Two owners who leave at the same moment both pass, and so does one who leaves while the other deletes their account.

Every user has an organization ([ADR-0013](./0013-every-user-has-an-organization.md)), so most people who delete their account own one.

## Decision

People delete their account through Better Auth's `/delete-user`. Its `beforeDelete` calls `deleteAccount()` in `apps/api/lib/account-deletion.ts`, which has the rules:

- **An organization that others belong to blocks the deletion** if the user is its only owner. The refusal names it, and the page links to where they can make someone else an owner or delete it.
- **An organization that nobody else belongs to is deleted with the account.** Nobody could open it afterwards. Asking the user to delete it first would send them to onboarding, away from the settings.
- **The rules for [deleting an organization](./0018-organization-deletion.md) apply to each of those**, because the same plugin hooks run: open checkouts expire, and a live subscription, or one whose first payment is pending, blocks. They run only once no organization blocks.
- **The deletion is one transaction.** It locks the user, so that they cannot join another organization, then their organizations, and checks again. It refuses if one would go that the hooks have not cleared, or that has got a Stripe customer since. Better Auth then finds nothing left to delete, and clears the cookies.
- **Every write that ends an ownership takes the same lock.** `keepLastOwner()` in `apps/api/lib/last-owner.ts` wraps the database adapter: it writes, looks for an owner, and rolls back if none is left. This covers every endpoint that removes or demotes a member, but not deleting an organization, which can stop halfway ([ADR-0018](./0018-organization-deletion.md)).
- **A new organization whose owner cannot be added is removed**, by the same wrapper. The plugin writes the organization first and its owner second, and the account can be deleted in between.
- **The sign-in must be less than a day old**, Better Auth's own rule. There is no password to ask for.
- **The person confirms on the page by typing their email address**, a guard against accidents. The API requires the `X-Confirmed-Organizations` header with the organizations that the page named, and never deletes another one. Without that, an organization whose other members leave while the page is open would go unannounced.
- **Onboarding offers the deletion too.** Someone who had to delete their last organization first cannot open the settings any more.
- **It is final.** What stays, such as the choice to get no more invitation emails, is in [Personal Data](../security/personal-data.md).

## Alternatives

- **Refuse until the user belongs to no organization** – one rule less, but several steps for almost everyone.
- **Promote another member** – hands over data and billing without asking.
- **Cancel the subscription** – rejected for the reasons in ADR-0018.
- **The plugin's hooks** – leaving an organization calls none, and the others run before or after the write, not under a lock with it.
- **A database trigger for the last owner** – also covers writes outside Better Auth. But the schema in TypeScript cannot express it, so `db:push`, a regenerated migration, or a project that merges the kit would lose it without a sign.
- **Confirm by an emailed link** – one more step, and proves little that a recent sign-in does not.

## Consequences

An owner whose subscription runs until the end of its period has to wait until then, [end it early](./0027-end-subscription-early.md) in Billing, or give the organization to someone else. The rare late charges listed in ADR-0018 can happen here as well.

`databaseHooks` for deleting a user, session or account do not run. Clean up in `afterDelete`, and for an organization in `afterDeleteOrganization`. By the time the latter runs, the account is gone, so a failure is only logged, and an operator has to finish the cleanup.

A foreign key to `user.id` must have an `onDelete`, or it stops the deletion. With `cascade`, the user's rows go in every organization, also in those that stay.

`keepLastOwner()` covers only what Better Auth writes, not other SQL on `member`. Its adapter's `transaction` option must stay off: in a transaction, Better Auth uses an adapter that is not wrapped.
