## Auth

- Server config in `lib/auth.ts`.
- Auth hint cookie: set, renewed and cleared with the session cookie, in Better Auth's `after` hook, and cleared when `/get-session` finds no session. NOT a security boundary – false positives cause one redirect. See `docs/adr/0001-auth-hint-cookie.md`.
- Only the browser's request to `/get-session` refreshes the session: `hooks.before` turns it off for the other endpoints and for `auth.api` calls. A refresh whose response loses the cookie extends the session in the database but not in the browser, and the next one is a day away.
- The app never sets `session.activeOrganizationId`, so an endpoint of the organization or Stripe plugin must get an organization ID. See `docs/adr/0020-organization-urls.md`.
- `organizationHooks` are spread from two objects, `invitationHooks()` and `organizationHooks()`. A hook defined in both would silently win over the other.
- Stripe config, the paid plans and the checkout rules live in `lib/stripe.ts`; limits in `packages/shared/plans.ts`, entitlement in `lib/plans.ts`.
- Only organizations are billed: `requireOrganizationCustomer()` refuses `/subscription/*` requests of any other customer type, for which the Stripe plugin can skip `authorizeReference` (`docs/adr/0013-every-user-has-an-organization.md`).
- Session types: `AuthUser` and `AuthSession` from `Auth["$Infer"]["Session"]`.
- `hooks.before` limits the anonymous endpoints in `CLIENT_LIMITED_PATHS` per client (`lib/rate-limit.ts`, `docs/adr/0029-client-rate-limits.md`). Add the endpoints of a new sign-in method there: Better Auth's own limiter is off.
- `hooks.before` also caps auth email requests per email address and, on invites, per recipient and sender (`docs/adr/0010-auth-email-limit.md`). A Better Auth option that adds an email sender (listed at `AUTH_EMAIL_PATHS`) must gate the address it mails before issuance, or it escapes the cap.
- Invitation rules the organization plugin does not enforce live in `lib/invitations.ts`: a check in `hooks.before` and the plugin's `organizationHooks` (`docs/adr/0012-organization-invitations.md`), including the plan's member limit, which applies only with billing on (`docs/adr/0019-member-limits.md`). The pending list is `invitation.listPending`, not the plugin's `listInvitations`.
- People delete their account through `/delete-user`, whose rules and transaction are in `lib/account-deletion.ts`. `keepLastOwner()` (`lib/last-owner.ts`) wraps the adapter, so that no write through Better Auth leaves an organization without an owner. Before changing `member` rows in any other way, take `lockOrganizations()` and check the same (`docs/adr/0025-account-deletion.md`).
- Deleting an organization expires its open checkouts before the Stripe plugin's check for a live subscription, refuses while a subscription's first payment is pending, and removes its `subscription` rows afterwards, in `lib/organization-hooks.ts` (`docs/adr/0018-organization-deletion.md`).
- `enforceSingleSubscription()` (`lib/stripe.ts`) decides after the plugin has created a checkout, and before its URL goes out, whether it may be paid. It recognizes the checkout by the plugin's response, so no earlier hook may change that response. Never return the URL of a subscription checkout any other way (`docs/adr/0033-check-checkouts-after-creation.md`).
- `billing.end` ends a paid subscription early, in `lib/end-subscription.ts`. It moves no money and refuses whatever is not settled in Stripe. See `docs/adr/0027-end-subscription-early.md`.
- `syncSubscription()` (`lib/subscription-sync.ts`) writes the `subscription` table from Stripe's current state, never from what an event says. A failed webhook must throw, or Stripe does not send it again. The plugin's own webhook handlers and callbacks are off, and `protectBillingWrites()` wraps the adapter, so that a checkout, or the return from one, cannot overwrite the plan and status of a synced row, or replace the organization's Stripe customer (`docs/adr/0028-subscription-sync.md`).

## MCP

- `/mcp` (`mcp/`) is off unless `MCP_ENABLED` is `"true"`. To add a tool, follow `docs/recipes/mcp-server.md`. For the design, see `docs/adr/0031-mcp-server.md`.
- A tool takes the organization and role only from its `McpGrant`, read from the database on each request, never from its input or a session. Wrap it in `hideErrors()`: the SDK sends the message of a thrown error, SQL included, to the model.
- Keep `OAUTH_PATHS` minimal: some of the provider's other endpoints let any signed-in user manage clients.
- Never fetch a client's metadata document or keys in the server: the client chooses the address. `bun mcp:client --metadata-url` reads the document on the operator's computer. `mcp/gemini.ts` recognizes Gemini's IDs, one for each Google account, by their format. Save one only when a user approves it, because anonymous requests reach the discovery.
- Consents and refresh tokens reference the `member` row with a cascade, so that access ends with the membership. Do not point them at the organization.

## Database

- `db` is the only client, and Hyperdrive's query cache is off. Do not add a cached client: the cache is not invalidated on write, so an auth, permission or billing check could read a stale row.
- The driver is node-postgres (`pg`). Do not switch to postgres.js: Cloudflare does not support it with Drizzle over Hyperdrive.
- `max: 1` connection per client by default, so a request's queries run one at a time, even under `Promise.all`. `server.ts` shares one pool of `DATABASE_POOL_MAX` across requests.
- Locally, `dev.ts` points the Hyperdrive binding at `DATABASE_URL` and shares one client between all requests.
- Inside a `db.transaction()` callback, query only through `tx`. With one connection, awaiting `db` there fails after `connectionTimeoutMillis`; with a spare connection, it silently runs outside the transaction.
- `TRPCContext["db"]` is `Database` from `@repo/db` – bound to the schema, not to a driver. Tests pass a PGlite client from `@repo/db/testing` into the same field with no cast.

## tRPC

- `publicProcedure`, `protectedProcedure` and `organizationProcedure` defined in `lib/trpc.ts`.
- `protectedProcedure` throws `UNAUTHORIZED` if `ctx.session` or `ctx.user` is null, then narrows both to non-null in downstream context. It throws `CONFLICT` if the client made the request for another user (`X-User-Id`), as `refuseAnotherUser` does for `/api/auth/*`: another tab can sign in as someone else, and only the server can tell. It is not authorization, because the header is optional.
- Authenticated is not authorized. `ctx.session.activeOrganizationId` is not the organization on the page, and does not prove membership, because a session outlives a membership removal. Neither does an `organizationId` input.
- For organization data, use `organizationProcedure` (`lib/trpc.ts`), the default. It takes `organizationId` as input, checks membership with `findMemberRole()` before the handler runs (billing on or off), and passes `ctx.organizationId` and `ctx.memberRole` on. Scope every read and write by `ctx.organizationId`, never the input: a later `.input()` can overwrite a field with the same name. Call `findMemberRole()` directly only where the organization comes from something other than the input, such as an upload key. The Stripe plugin's `authorizeReference` covers only its own endpoints, never ours.
- The formatter in `lib/trpc.ts` hides the message of every `INTERNAL_SERVER_ERROR`, even one you throw, so keep that code for unexpected failures. For expected ones, throw the code that describes the failure and always set `message`: with only a `cause`, tRPC sends the cause's message to the client. It also sends the message of an exception thrown inside an input schema, so query the database and call APIs in the procedure body.
- The app words errors by their code, in the user's language (`docs/frontend/i18n.md`). For an error that people can meet, add a code to `ApiErrorCode` (`lib/error-codes.ts`), throw it as the `reason` of a `RefusalError`, or in a Better Auth hook as the `code` of an `APIError`, which can also carry values, such as a limit, in fields of their own. Without one, they read a generic text, never your `message`. One code has one meaning: do not reuse one of Better Auth for something else.
- To find the reason for a 500, search the API log for the response's `X-Request-Id`. `[Better Auth]` entries have no request ID; match them by time. Log request errors with `logError()`, not `console.error(error)`, which can expose SQL parameters and, on Workers, loses causes.
- Router in `lib/app.ts` combines routers from `routers/`. Input validation with Zod.
- In `db.query`, `where` is an object, such as `{ organizationId }`. Never silence a type error there: at run time Drizzle ignores a function and returns every tenant's rows.
- Test procedures whose behavior depends on query scoping with `createCallerFactory` and `@repo/db/testing`; a mocked `db.query.*` lookup cannot catch a wrong `where`. See `routers/billing.test.ts`.

## Email

- `sendEmail()` is the only function that touches the provider SDK. It builds a fresh `Resend` per invocation – a module-level client would outlive the env it was built from. `sendOTPEmail()` and `sendInvitationEmail()` also check `RESEND_API_KEY`: in development they print the code or link, so they can skip the email. `RESEND_API_KEY` is part of the env contract (`lib/env.ts`, `AuthEnv`, `wrangler.jsonc`), so swapping providers is not confined to this file.
- `EmailOptions.text` is required, `html` optional – the type, not a runtime check, is what prevents an HTML-only send. Render both with `renderEmail()` from `@repo/email`.
- Validates recipients with Zod before sending.
- A recipient can turn off optional emails by category. Whoever sends one checks `isEmailSuppressed()` (`lib/email-suppression.ts`) first. Never check it in `sendEmail()`, which also sends sign-in codes. A missing row is not consent to marketing. See `docs/adr/0024-email-suppression.md`.

## Environment

- `lib/env.ts` exports the environment contract and inferred `Env` type. Only `server.ts` parses it, as `serverEnvSchema`, once at startup. `worker.ts` receives unparsed Cloudflare bindings through `c.env`, while `dev.ts` combines the Wrangler proxy with `process.env`.
- `dev.ts` derives its generic local-env overlay from `envSchema`, excluding fields with special precedence. New schema fields therefore join the local merge automatically.
- Do not add generated Wrangler types. They create a competing global `Env`, omit secrets not visible in `wrangler.jsonc`, and narrow placeholder vars to literals such as `APP_NAME: "Example"`. The local `CloudflareEnv` types combine the schema-derived `Env` with the Hyperdrive binding.
- Keep the `nodejs_compat` flag: Node.js compatibility is on by default only from compatibility date 2026-08-04, and a project can have an older one.

## Entry Points

- `worker.ts` (Cloudflare Workers), `server.ts` (Bun, bundled into the image by `Dockerfile`) and `dev.ts` (local) each pass `createApp()` (`lib/app.ts`) an `init` callback that returns `db` and `auth`, so neither can be missing. Stack: error and 404 handlers, `secureHeaders` → `requestId` (a valid incoming `X-Request-Id`, else CF-Ray, else UUID) → `accessLog` (route patterns, or encoded tRPC paths; never query strings) → `timing` (`Server-Timing`, tRPC only) → `init` → the routes.
- `index.ts` exports only types; `apps/app` infers its tRPC client from them.
