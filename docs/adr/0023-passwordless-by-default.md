# ADR-0023 Keep passwords off by default

## Context

People sign in with an emailed code, a passkey or Google. Passwords are one Better Auth option away, and a password API without a screen looks harmless. But it is a public way in that nobody looks after: passwords can be guessed without the per-address limit that bounds codes ([ADR-0010](./0010-auth-email-limit.md)), sign-up leaves the address unverified, and reset links are live credentials in the database.

Turning the option off is not enough: several endpoints that save or check a password ignore it, in Better Auth itself and in its email code plugin.

## Decision

The API accepts and saves no password. `emailAndPassword` is not set, and `disabledPaths` in `apps/api/lib/auth.ts` blocks the endpoints that work without it. There are no verification links either, because signing in with a code verifies the address.

A product that needs passwords follows the [recipe](../recipes/password-sign-in.md). It keeps sign-up by code and sets passwords with a code, which avoids unverified accounts and reset links.

## Alternatives

- **On, without a screen** – saves the recipe's one line, but every product exposes endpoints it doesn't use.
- **An environment variable** – the screens would have to follow it, so every product would carry and test both variants.

## Consequences

- Access to the mailbox is access to the account, also with a passkey or Google. That was true with password reset by email too.
- If emails are not delivered, only people with a passkey or Google can log in.
- The `account.password` column stays, because Better Auth's schema has it.
- A Better Auth update can add another such endpoint. The test in `apps/api/lib/auth.test.ts` reads the endpoints from Better Auth and fails until the new one is blocked, if its path or a body field has "password" in the name.
