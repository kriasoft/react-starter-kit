# Security Checklist

Use this checklist when changing authentication, authorization, data access, or deployment configuration. It records the safeguards this repository actually has and the gaps an application owner must close before production.

## Existing Safeguards

- The browser uses one public origin. The site worker forwards API requests over a service binding, so the default deployment needs no CORS policy.
- Better Auth validates its own requests against `APP_ORIGIN`; sessions use HTTP-only cookies.
- `protectedProcedure` rejects requests without both a session and user.
- Hyperdrive's query cache is [turned off](../database/index.md#connection-architecture), so session, membership, and billing checks read current rows.
- API responses pass through Hono's `secureHeaders()` middleware. Static web assets have a CSP and other headers in `apps/site/public/_headers`.
- Wrangler requires `BETTER_AUTH_SECRET` and `RESEND_API_KEY` before a deployed API version is accepted. Optional integrations validate complete credential sets at their feature boundary.
- CI runs formatting, linting, type checking, tests, builds, and validation of the optional OpenTofu. Application deployment remains disabled in the starter kit until credentials are configured.

The auth-hint cookie is routing metadata, not authentication. A protected route must always trust the Better Auth session from the API, never the hint.

## Code Review

### Inputs and outputs

- [ ] Give every tRPC procedure that accepts data a bounded Zod input schema.
- [ ] Validate upload type, size, ownership, and object key on the server. The client-provided MIME type and filename are not authoritative.
- [ ] Do not render untrusted HTML. If a feature genuinely needs HTML, select a maintained sanitizer and test the allowed markup explicitly.
- [ ] Return public response shapes rather than database rows containing fields the caller does not need.

### Authentication and authorization

- [ ] Use `protectedProcedure` for signed-in operations and `organizationProcedure` for organization data.
- [ ] Check ownership, organization membership, and role for the specific resource inside every protected read and mutation. Authentication alone is not authorization.
- [ ] Treat Google and Stripe as complete sets: both Google credentials, or all four required Stripe values. Do not reintroduce silent partial setup.
- [ ] In an [MCP tool](../recipes/mcp-server.md#add-a-tool), take the organization and role from the grant, never from the input.
- [ ] Do not log OTPs, session cookies, authorization headers, API keys, full database URLs, or unnecessary personal data in production.

### Browser and API boundaries

- [ ] Keep redirect destinations relative and pass them through `getSafeRedirectUrl()`.
- [ ] Keep the API same-origin unless the move includes an explicit CORS and CSRF design. Better Auth's origin checks do not protect arbitrary tRPC mutations.
- [ ] Revisit both static header files when adding third-party scripts, fonts, images, frames, or network origins.
- [ ] Avoid storing session material or other secrets in `localStorage`.

## Before Deployment

### Configuration

- [ ] Replace placeholder Worker names, domains, Hyperdrive IDs, database URLs, and application names.
- [ ] Generate a unique `BETTER_AUTH_SECRET` for each environment and store it with Wrangler, never in a committed env file.
- [ ] Set `RESEND_EMAIL_FROM` to a sender on a verified domain. The default `onboarding@resend.dev` cannot deliver OTPs to normal users.
- [ ] Set Google credentials together, Stripe's four required values together, and leave unused optional integrations unset.
- [ ] Confirm `APP_ORIGIN`, Google callback URLs, Stripe webhook URLs, and service-binding targets all use the intended environment.
- [ ] Apply reviewed migrations with `db:migrate:staging` or `db:migrate:production`. `db:push` already refuses a non-local database, so treat reaching for `ALLOW_REMOTE_DB_PUSH=1` as the exception it is.
- [ ] Give Hyperdrive a [least-privilege database role](../database/index.md#database-roles) rather than the owner credential, so a query-level bug cannot change the schema. `packages/db/scripts/create-app-role.sql` creates it and revokes `CONNECT` from `PUBLIC`.
- [ ] Publish the legal pages your product needs. The starter has none, so nothing links to one – add the links once the documents are real. See [Privacy policy](#privacy-policy).

### Privacy policy

A policy states what your company does with personal data, so the starter cannot ship one. It has to answer:

- Who runs the service, and how can people reach you about their data?
- What do you collect, why, and on what legal basis?
- Which providers receive it, and in which countries?
- How long do you keep it?
- How can people see, correct, export or delete their data, including those who were only invited?
- Which cookies and browser storage do you use?

[Personal Data](./personal-data.md) lists what the code itself does. Start from a generator or an open policy such as [Basecamp's](https://github.com/basecamp/policies), which asks for credit and describes Basecamp's practices, not yours. Have the result reviewed.

Publish it as `apps/site/pages/privacy.astro`, and link it from the footer in `apps/site/layouts/BaseLayout.astro` and from the sign-in page. Google [requires a policy](https://developers.google.com/identity/protocols/oauth2/policies) for a production app with Google sign-in.

### Edge controls

- [ ] Add and test a CSP for `apps/app`. It is intentionally deferred because the current inline theme script and Google Fonts need explicit handling.
- [ ] Configure Cloudflare rate limiting for authentication and other abuse-prone endpoints, including `/mcp` if it is on. Better Auth's [built-in limiter](../auth/index.md#rate-limiting) counts per Worker isolate, which only slows an attacker. A WAF rule counts per Cloudflare location; for a strict global limit, use Better Auth's [database storage](https://www.better-auth.com/docs/concepts/rate-limit#storage). Requests for auth emails are already capped per lowercased address in the database.
- [ ] Verify headers on deployed site, app, and API responses rather than only in local builds.
- [ ] Keep preview URLs disabled unless their authentication, service bindings, and data isolation have been reviewed.

### Repository and operations

- [ ] Enable branch protection, dependency alerts, and secret scanning on the hosting repository.
- [ ] Give the deploy token only the scopes documented in [CI/CD](../deployment/ci-cd.md#environments), and OpenTofu's, if you use it, those in its [setup](https://github.com/kriasoft/react-starter-kit/blob/main/infra/README.md#setup).
- [ ] Configure log retention and alerts without recording secrets or sensitive request bodies.
- [ ] Test database restoration and Worker rollback. A Worker rollback does not reverse a database migration.
- [ ] Assign an incident contact and rehearse the [incident playbook](./incident-playbook.md) with application-specific details.

## Verification

Run the repository checks before deployment:

```bash
bun run format:check
bun lint
bun typecheck
bun run test -- --run
bun docs:check
bun infra:check # only if you use OpenTofu
```

Then test the deployed environment:

- [ ] Email OTP delivery, expiry, and failed-attempt handling
- [ ] Sign-out and protected-route rejection
- [ ] Each enabled OAuth callback
- [ ] Organization role boundaries
- [ ] Stripe webhook signature rejection and a test-mode checkout, when enabled
- [ ] Rate-limit behavior and recovery
- [ ] Security headers and CSP in a browser

See [Authentication](../auth/index.md), [Cloudflare deployment](../deployment/cloudflare.md), [Production database](../deployment/production-database.md), and the [incident playbook](./incident-playbook.md) for the corresponding procedures.
