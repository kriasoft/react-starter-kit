# ADR-0015 Browser tests read sign-in codes and invitation links from the development log

## Context

The browser tests sign up through the email verification code and accept an organization invitation through its link. In development, the API prints both values and skips sending the email when `RESEND_API_KEY` is unset. The tests need those values without depending on Better Auth's verification storage and without a sign-in bypass.

## Decision

The browser tests get codes and invitation paths from the ordinary development output of the API that Playwright starts for the run. This exercises the real verification and invitation flows, without reading authentication storage, delivering mail or adding a test-only API path.

Playwright's `webServer` runs the API and app development scripts, without the marketing site, which these tests never visit. Their output goes to `.cache/e2e/dev.log`. The tests read the latest `OTP code for <email>: <code>` or `Invitation link for <email>: <path>` line for their own address, and use its value only once the line ends. See `apps/app/e2e/dev-log.ts`.

Playwright refuses to reuse an existing server, because it cannot establish that the server handling its requests writes to the log it reads. It checks `/api/health` through the app proxy, so both servers must answer. See `apps/app/playwright.config.ts`.

Before starting, the config reads the root `.env` and `.env.local` through `bun --print`, naming both files as the API's `dev` script does. It refuses to run when `RESEND_API_KEY` is set, when `DATABASE_URL` is not local, or when `APP_ORIGIN` or `API_ORIGIN` is not `localhost` or `127.0.0.1`. The origin check matters because Vite proxies `/api` to `API_ORIGIN`. The main checkout skips `bun dev`'s worktree check, so the config must enforce database locality itself.

## Alternatives

- **Read codes from the database** – couples the tests to Better Auth's verification records, and would break if codes were stored hashed.
- **A test-only sign-in route or fixed code** – a bypass that could reach production.
- **A test mail transport in the API** – needs a hook that exists only for tests.
- **Reuse a developer's running server** – Playwright cannot establish that it writes to the log the tests read.

## Consequences

- The run needs a migrated local database and free app and API ports. A developer stops their own `bun dev` first.
- The tests leave users, organizations and invitations in the database. Each run uses fresh names and addresses.
- A worktree has one server log, so two runs in the same worktree can truncate each other's log. Use separate worktrees for concurrent runs.
- Codes stay in `.cache/e2e/dev.log` until the next run overwrites it, so the file must not be shared.
- The development log format is a contract between the API, the reader and the diagnostic filters. The filters in the Playwright config, the CI job and the manual instructions in `AGENTS.md` repeat the prefixes. A missing or changed prefix makes the reader time out and name the expected prefix. A changed prefix can also let codes past the filters, so change them together.
- On failure, CI prints the server log with code lines removed, and uploads `.cache/e2e/results`. The raw log is never uploaded. Screenshots, page snapshots and Playwright error messages can still show a typed code, because the log filters do not cover them.
- Anyone who can read the repository can download the artifact, including on a public repository. The exposure is limited to generated `@example.com` accounts in a database local to the CI job, and artifacts expire after seven days.
- These checks catch configuration mistakes. They assume the API has no other source of mail credentials, and that a local connection does not forward to a remote database.

Moving credential retrieval to the database, a test endpoint, a mail transport or a separately managed server changes this decision. Changing the log file name or the polling timeout does not.
