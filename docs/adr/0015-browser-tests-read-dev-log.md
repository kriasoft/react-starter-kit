# ADR-0015 Browser tests read sign-in codes and invitation links from the development log

## Context

The browser tests sign in through the email code and accept invitations through the link the API sends. In development the API prints both, and sends no mail when `RESEND_API_KEY` is unset. A test can reach the code only through that output, and the API's own storage is not a contract a test should depend on.

## Decision

`apps/app/e2e/` runs against the API and app that `bun dev` starts, without the marketing site. Playwright's `webServer` starts them with their output in `.cache/e2e/dev.log`, and the tests read `OTP code for <email>: <code>` and `Invitation link for <email>: <path>` from that file, matching the whole address. The last value counts only once its line ends. The config reads the environment through `bun --print`, from the files the API loads, so it sees the values the API will use. It refuses to run while `RESEND_API_KEY` is set, so the test addresses never get real mail, it refuses a database that is not local, and it refuses an app or API origin that is not loopback, because the app proxies `/api` to `API_ORIGIN`. The main checkout skips `bun dev`'s own database check, so this guard is the only one there. `reuseExistingServer` is off, so a server already on the origin fails the run instead of being read from a log that is not its own. See `apps/app/playwright.config.ts` and `apps/app/e2e/dev-log.ts`.

## Alternatives

- **Read codes from the database** – ties the tests to how Better Auth stores and hashes them.
- **A test-only sign-in route or fixed code** – a bypass that could reach production.
- **Capture mail through a test transport in the API** – needs a hook in the API that exists only for tests.
- **Read the log of a `bun dev` the developer already runs** – the log is not known, so it could be another server's.

## Consequences

The run needs a local database and a free origin, and a developer must stop their own `bun dev` first. Two runs in one worktree at once can truncate each other's log, so run one at a time. The codes stay in `.cache/e2e/dev.log` until the next run overwrites it, so the file must not be shared or uploaded. When `bun dev` exits unexpectedly, it prints the log to the terminal or CI output without the code lines. CI uploads only `.cache/e2e/results`, never the log. A screenshot or page snapshot of a failing step can show a code typed there. Anyone who can read the repository can download the artifact, including on a public repository, and it expires after seven days. The exposure is limited to throwaway `@example.com` accounts in CI's own database. Playwright's own error messages can echo a typed value, which the server-log filter does not cover. If the API stops printing these lines, the tests fail with the missing text named.
