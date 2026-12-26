# ADR-0015 Browser tests read sign-in codes and invitation links from the development log

## Context

The browser tests sign up with the email code and accept invitations through their link. In development the API prints both and sends no mail when `RESEND_API_KEY` is unset. The tests need those values without reading Better Auth's storage and without a sign-in bypass.

## Decision

Playwright's `webServer` starts the API and app from `bun dev`, without the marketing site, and writes their output to `.cache/e2e/dev.log`. The tests read the code or invitation path that the API printed for their own address. See `apps/app/e2e/dev-log.ts`.

Playwright never reuses a running server, because it cannot know that the server writes to this log. See `apps/app/playwright.config.ts`.

The config reads `.env` and `.env.local` through `bun --print`, the files the API's `dev` script loads, and refuses to run unless `RESEND_API_KEY` is unset, `DATABASE_URL` is local and both origins are loopback. Vite proxies `/api` to `API_ORIGIN`, and the main checkout skips `bun dev`'s database check, so the config must enforce both itself.

## Alternatives

- **Read codes from the database** – couples the tests to Better Auth's verification records, which would break if codes were stored hashed.
- **A test-only sign-in route or fixed code** – a bypass that could reach production.
- **A test mail transport in the API** – needs a hook that exists only for tests.
- **Reuse a developer's running server** – its output is not the log the tests read.

## Consequences

- The run needs a migrated local database and free app and API ports. A developer stops their own `bun dev` first. The tests leave their users in the database, and a failed run also its organizations.
- A worktree has one log, so two runs in one worktree can truncate each other's. Use separate worktrees for concurrent runs.
- The log format is a contract. The reader and the config share one pattern, `codeLinePattern`; the CI job and `AGENTS.md` repeat it, because they cannot import it. Change them together: a changed prefix makes the reader time out, and it can also let codes past the filters.
- Codes can appear outside the log: screenshots, page snapshots and Playwright error messages can show a typed value, and the log filters do not cover them. CI uploads the screenshots and snapshots of a failed run, never the log. Anyone who can read the repository can download them, including on a public repository. They hold only generated `@example.com` accounts in CI's own database.
- The guards catch configuration mistakes. They assume no other source of mail credentials, and no local connection that forwards to a remote database.

Moving credential retrieval to the database, a test endpoint, a mail transport or a separately managed server changes this decision. Changing the log file name or the polling timeout does not.
