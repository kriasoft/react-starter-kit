# ADR-0024 Let people turn off optional emails, one category at a time

## Context

An organization invitation is the only email that carries no code. A member sends it, possibly to a person who has no account and wants none. The [limits](./0012-organization-invitations.md) slow these emails down but never stop them. Anyone can request a code for any address too, but suppressing codes could lock the recipient out.

Products built on the kit will add optional emails, such as digests and newsletters. A recipient may want to stop one and keep the others, also without an account.

## Decision

`email_suppression` holds one row per address and category that is turned off. The kit has one category, `invitation`. Every invitation email links to `/unsubscribe`, where the recipient can stop these emails from all organizations. See `apps/api/lib/email-suppression.ts`.

- **The category is in the primary key**, although there is only one. Adding it later would take a new primary key and a backfill in every project that has the table.
- **The category is `text`, checked by TypeScript**, not a Postgres enum, so a new one needs no migration.
- **Whoever sends an optional email checks `isEmailSuppressed()` first.** `sendEmail()` does not know the table, because a check there could stop sign-in codes. For invitations, the check is in `sendInvitationEmail` in `apps/api/lib/auth.ts`.
- **A missing row is not consent.** A product that needs consent for marketing has to record it separately.
- **The token in the link is the permission.** It holds the category and the address, encrypted with `BETTER_AUTH_SECRET`. The API takes neither as input, so a link works for one category and one address only. The page needs no account. The invitation ID would not do, because the inviter can see it. Encryption keeps the address from showing in URLs and in the logs that record them.
- **Opening the link changes nothing.** The visitor has to submit the form, because mail scanners open links.
- **The same link undoes it.** The token does not expire, so any invitation email works, including an old one.
- **The inviter is not told.** The invite succeeds as usual, which already means only that the invitation exists ([ADR-0012](./0012-organization-invitations.md)). It stays valid, counts toward the email limits, and holds its place in the plan ([ADR-0019](./0019-member-limits.md)), or the inviter could tell from the count.
- **The row holds the lowercased address, the category and timestamps**, also for people without an account, so it does not reference `user`. Undoing the choice deletes it. Nothing else does, because the choice would then expire.
- **The app owns the page**, not the marketing site. Emails link to `APP_ORIGIN`, which in development is only the app.
- **The email has a `List-Unsubscribe` header with the same link**, so that a mail app can offer it next to "Report spam". There is no `List-Unsubscribe-Post`.

There is no list of categories, settings page or record of consent: with one category, they would be guesses about products that do not exist yet.

## Alternatives

- **A table for invitations only** – enough for the kit, but each project would need another table, or a new key, for its second category.
- **One switch for all optional emails** – stopping a newsletter would also stop invitations.
- **A form that takes any address** – anyone could turn off emails to someone else, unless it first emails a confirmation. That would be another email that strangers can trigger.
- **One-click unsubscribe (RFC 8058)** – needs a second, public endpoint, and shows neither what stops nor how to undo it. [Google asks for it](https://support.google.com/a/answer/81126) on marketing and subscribed messages from bulk senders. Add it with the first such email.
- **A hash of the address** – would keep addresses out of the table, but an operator could not find or remove one by reading it, and `invitation` and `email_limit` store them already.
- **Telling the inviter** – they could then share the link another way, but anyone who can invite could look up a stranger's choice.

## Consequences

A new category takes no migration, but it does take a check where the email is sent and its own text on the page. See [Optional Emails](../email.md#optional-emails).

Whoever has the link, such as from a forwarded email or a request log, can see the address on the page and make the choice for it, at any time. It affects only that category and can be undone.

Changing `BETTER_AUTH_SECRET` breaks the links in emails already sent, but not the choices already made. Someone who has turned invitation emails off gets no newer link, so if theirs is broken or lost, an operator has to delete the row.

Someone who has turned these emails off and already belongs to an organization does not learn of new invitations, because only onboarding lists them. The page says so.

The answer to an invite waits for the email to be sent, so it comes sooner when there is none. An inviter who compares the times can tell. This is accepted: hiding it would take sending emails in the background.
