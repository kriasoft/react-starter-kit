# ADR-0030 No guest sessions by default

## Context

Better Auth's `anonymous()` plugin is one line in `apps/api/lib/auth.ts`, and looks harmless without a screen. But it is a public endpoint that lets anyone create users, and their sessions pass `protectedProcedure`. Whoever writes a procedure for signed-in users would have to know that this includes anyone.

## Decision

Every session belongs to someone who proved an email address or used Google or a passkey. The plugin is off, `user` has no `is_anonymous` column, and `protectedProcedure` needs no check for guests.

A product that needs guests follows the [recipe](../recipes/guests.md). It keeps them out of `protectedProcedure` and the app's pages, and opens single procedures to them.

## Alternatives

- **On, without a screen** – saves the recipe's first step, but every product exposes an endpoint it doesn't use, and every feature has to consider guests.
- **Off, but with the column** – saves a migration for those who add guests. Everyone else keeps a column that nothing reads, and that suggests guests exist.

## Consequences

- Adding guests takes a migration.
- A project that had the column decides about its existing guests before dropping it: see [the pull request](https://github.com/kriasoft/react-starter-kit/pull/2294).
- A test in `apps/api/lib/auth.test.ts` fails when the plugin is turned on, and one in `client-limit.test.ts` when its endpoint has no limit.
