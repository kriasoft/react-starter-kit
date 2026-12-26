# ADR-0024 Let people turn off optional emails by category

## Context

A member can send an organization invitation to someone who has no account and wants none. The [limits](./0012-organization-invitations.md) slow these emails down but never stop them. Anyone can request a sign-in code for any address too, but turning codes off could lock the recipient out.

Products built on the kit will add other optional emails, such as digests. A recipient may want to stop one and keep the others.

## Decision

`email_suppression` holds one row per address and category that is turned off. The kit has one category, `invitation`. Every invitation email links to `/unsubscribe`, which stops them from all organizations. See `apps/api/lib/email-suppression.ts`.

- **The category is in the primary key**, although there is only one. Adding it later would take a new key and a backfill in every project. It is `text`, checked by TypeScript, so a new category needs no migration.
- **Whoever sends an optional email checks `isEmailSuppressed()` first.** A check in `sendEmail()` could stop sign-in codes.
- **A missing row is not consent.** A product that needs consent for marketing has to record it separately.
- **The token in the link is the permission.** It holds the address and the category, encrypted with `BETTER_AUTH_SECRET`, so that URLs and request logs do not show the address. The API takes neither as input. The invitation ID would not do, because the inviter can see it.
- **Opening the link changes nothing**, because mail scanners open links. The visitor has to press the button.
- **The same link undoes the choice.** It does not expire, so an old email works too.
- **The inviter is not told**, or anyone who can invite could look up a stranger's choice. The invitation stays valid, and counts toward the email limits and the [plan](./0019-member-limits.md) as usual.
- **The row does not reference `user`**, because the recipient may have no account. It does not expire, or the emails would start again.
- **The app owns the page**, not the marketing site: emails link to `APP_ORIGIN`, which in development is only the app.

## Alternatives

- **One switch for all optional emails** – stopping a newsletter would also stop invitations.
- **A form that takes any address** – anyone could turn off emails to someone else. Confirming by email would add another email that strangers can trigger.
- **One-click unsubscribe (RFC 8058)** – needs another public endpoint, and shows neither what stops nor how to undo it. [Google asks bulk senders for it](https://support.google.com/a/answer/81126) on marketing and subscribed messages: add it with the first such email. Until then, `List-Unsubscribe` holds the link to the page.
- **A hash of the address** – other tables, such as `invitation`, hold the address anyway.
- **A page with all categories** – with one category, it would be a guess about products that do not exist yet.

## Consequences

Each new category needs its own check and its own text on the page. See [Optional Emails](../email.md#optional-emails).

Whoever has the link, such as from a forwarded email, can see the address and change the choice.

Someone who has turned invitation emails off gets no newer link. If theirs is lost, or `BETTER_AUTH_SECRET` has changed, an operator has to delete the row.

If they already belong to an organization, they do not learn of new invitations, because only onboarding lists them. The page says so.

An inviter can tell from the response time that no email was sent, because the response waits for it. This is accepted: hiding it would take sending emails in the background.
