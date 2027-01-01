# Authentication Overview

Authentication is handled by [Better Auth](https://www.better-auth.com/) – a TypeScript-native auth framework that runs entirely in the API, whether a Worker or the [container image](../deployment/container.md). The project ships with multiple sign-in methods, organization-based multi-tenancy, and Stripe billing integration out of the box.

## What's Included

| Method | Description |
| --- | --- |
| [Email & OTP](./email-otp.md) | Passwordless 6-digit code via email |
| [Google OAuth](./social-providers.md) | Social login with redirect flow (optional) |
| [Passkeys](./passkeys.md) | WebAuthn biometric / security key |

All methods produce the same session format, and one user can have several. Passwords are off ([ADR-0023](../adr/0023-passwordless-by-default.md)); [a recipe](../recipes/password-sign-in.md) adds them. So are guest sessions ([ADR-0030](../adr/0030-no-guests-by-default.md)), with [their own recipe](../recipes/guests.md).

## Plugins

Better Auth's functionality is extended through plugins. The server and client must enable matching plugins:

| Plugin | Server | Client | Purpose |
| --- | --- | --- | --- |
| `emailOTP` | `emailOTP()` | `emailOTPClient()` | Passwordless OTP sign-in |
| `organization` | `organization()` | `organizationClient()` | Multi-tenant orgs and roles |
| `passkey` | `passkey()` | `passkeyClient()` | WebAuthn authentication |
| `stripe` | `stripe()` | `stripeClient()` | Subscription billing |

The Stripe plugin is conditionally loaded – it activates only when all four required `STRIPE_*` variables are set. With none of them the app works normally, the protected `billing.subscription` query reports the integration disabled, and the Stripe plugin's endpoints return 404. With some of them `createAuth` throws, so a half-configured deployment fails loudly instead of looking like a missing feature.

## Server Configuration

The auth instance is created by `createAuth()` in `apps/api/lib/auth.ts`: per request on Workers and in development, once per process in the [container image](../deployment/container.md).

```ts
// apps/api/lib/auth.ts
export function createAuth(db: Database, env: AuthEnv): Auth {
  const stripeSettings = createStripeSettings(env);

  return betterAuth({
    baseURL: `${env.APP_ORIGIN}/api/auth`,
    trustedOrigins: [env.APP_ORIGIN],
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema: { ... } }),

    // Empty when neither credential is set, so Google stays off. Setting only
    // one throws – see googleProvider() in apps/api/lib/auth.ts.
    socialProviders: googleProvider(env),

    plugins: [
      organization({
        organizationLimit: 5,
        creatorRole: "owner",
        // Invitation options and hooks: see Organizations & Roles
      }),
      passkey({
        rpID,
        rpName: env.APP_NAME,
        origin: env.APP_ORIGIN,
        authenticatorSelection: { residentKey: "required" },
      }),
      emailOTP({ otpLength: 6, resendStrategy: "reuse" /* ... */ }),
      ...stripePlugin(db, stripeSettings),
    ],
  });
}
```

`Database` comes from `@repo/db` and names the schema rather than the driver. Better Auth's own `DB` type is `{ [key: string]: any }`, which would leave every query in this file unchecked, so the typed Drizzle client is passed instead.

When `APP_ORIGIN` has a port, as in local development, Better Auth's cookie names start with `better-auth-<port>` instead of `better-auth`. Browsers share cookies across ports, so two local projects would otherwise sign each other out.

### ID Generation

All auth tables use prefixed IDs generated at the application level:

```ts
advanced: {
  database: {
    generateId: ({ model }) => newAuthId(model as AuthModel),
  },
},
```

This produces IDs like `usr_...`, `ses_...` and `org_...`, making it easy to identify what kind of record an ID refers to.

### Database Joins

`advanced.database.joins` is on, so Better Auth loads related rows in one query, such as a session with its user. It finds them through the [Drizzle relations](https://www.better-auth.com/docs/adapters/drizzle#joins) in `packages/db/relations.ts`. When you add a plugin with its own tables, define relations on both sides: name a `one` relation after its model, such as `team`, and a `many` relation after its model plus `s`, such as `teamMembers`. A missing or misnamed relation fails the request.

### Rate Limiting

In staging and production, the API limits requests in two ways. Both count in the `rate_limit` table, so the limits hold across Worker isolates and container replicas. A window starts with the first counted request and has a fixed length. Past a limit, the API answers 429 with `Retry-After` and a message saying how many minutes to wait. If the count cannot be written, the request fails.

**Per client**, on what anyone can do without an account: each endpoint in `CLIENT_LIMITED_PATHS` (`apps/api/lib/rate-limit.ts`) has its own counter and admits 60 requests per 10 minutes, enough for 30 people behind one address to sign in at once, with two tries each. Raise `CLIENT_LIMIT` if more of your users share one. Better Auth's own limiter is off, so its rules have no effect and nothing else is limited per client: add the endpoints that a new sign-in method brings. See [ADR-0029](../adr/0029-client-rate-limits.md).

The client address comes from the `cf-connecting-ip` header that Cloudflare sets. IPv6 clients count per /64 network, because one client usually controls the whole range. The [container image](../deployment/container.md#client-ip) trusts the same header, so its proxy must overwrite it.

**Per email address**, against an attacker who spreads requests across many IPs: 5 requests for emailed codes per hour and lowercased address, across all routes. A request counts even when no email is sent, such as a verification code for an unknown address, and the answer is the same whether or not the address has an account. The cap is per address, not per mailbox: aliases and forwarding can lead several addresses to one inbox. [Invitations](./organizations.md#invitations) have their own limits. See [ADR-0010](../adr/0010-auth-email-limit.md).

### Deleting an Account

People delete their account in **Settings → Account**, or in onboarding while they belong to no organization. Organizations that nobody else belongs to are deleted with it. The page asks `account.deletionPreview` for them, and for those that block the deletion.

`useDeleteAccount()` then calls Better Auth's `/delete-user`, which runs `deleteAccount()` in `apps/api/lib/account-deletion.ts` once the sign-in has proved recent. The endpoint refuses with:

| Code | Reason |
| --- | --- |
| `SESSION_EXPIRED` | The sign-in is older than `session.freshAge`, a day by default |
| `CONFIRMATION_REQUIRED` | The `X-Confirmed-Organizations` header is missing. It lists the IDs of the organizations that the page named, separated by commas, and can be empty |
| `SOLE_OWNER` | The user is the only owner of an organization that others belong to |
| `ORGANIZATIONS_CHANGED` | An organization would be deleted that the header does not list, or that changed while the request ran |
| `ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION`, `SUBSCRIPTION_PAYMENT_PENDING`, `BILLING_UNAVAILABLE` | As when [deleting an organization](../billing/checkout.md#deleting-an-organization) |

To clean up data in other services, use Better Auth's [`afterDelete`](https://www.better-auth.com/docs/concepts/users-accounts#delete-user), and `afterDeleteOrganization` for organizations. `databaseHooks` for deleting a user, session or linked account do not run. [ADR-0025](../adr/0025-account-deletion.md) has the reasons, and [Personal Data](../security/personal-data.md#when-someone-deletes-their-account) what stays.

## Client Configuration

The auth client lives in `apps/app/lib/auth.ts`:

```ts
// apps/app/lib/auth.ts
import { createAuthClient } from "better-auth/react";

export const auth = createAuthClient({
  baseURL: baseURL + "/api/auth",
  fetchOptions: { jsonParser }, // See below
  plugins: [
    emailOTPClient(),
    organizationClient(),
    passkeyClient(),
    stripeClient({ subscription: true }),
  ],
});
```

By default, the client turns any ISO timestamp into a `Date`, even a user's name. This `jsonParser` does so only in fields whose names end in `At`, `Start` or `End`. If you use a date field with another name, such as `banExpires` from the admin plugin, add the name to the parser. Otherwise the field arrives as a string, although its type says `Date`.

> [!WARNING]
> Do not use `auth.useSession()` directly. Session state is managed exclusively through TanStack Query – see [Sessions & Protected Routes](./sessions.md).

## Auth Routes

Better Auth exposes HTTP endpoints at `/api/auth/*`. These are mounted in the Hono app alongside tRPC:

```
/api/auth/sign-in/*        Sign-in endpoints (code, social)
/api/auth/sign-out         Session termination
/api/auth/delete-user      Account deletion
/api/auth/get-session      Current session data
/api/auth/callback/*       OAuth callbacks
/api/auth/email-otp/*      OTP send and verify
/api/auth/passkey/*        Passkey login and management
/api/auth/organization/*   Organization CRUD and membership
```

See the [Better Auth API reference](https://www.better-auth.com/docs/api-reference) for the full endpoint list.

## Database Tables

Authentication uses these tables, defined in `packages/db/schema/`:

| Table | File | Description |
| --- | --- | --- |
| `user` | `user.ts` | Users with profile info |
| `session` | `user.ts` | Active sessions |
| `account` | `user.ts` | Linked OAuth provider accounts |
| `verification` | `user.ts` | Emailed codes and OAuth state |
| `organization` | `organization.ts` | Tenant organizations |
| `member` | `organization.ts` | Organization memberships with roles |
| `invitation` | `invitation.ts` | Organization invitations, past ones included |
| `passkey` | `passkey.ts` | WebAuthn credential store |
| `subscription` | `subscription.ts` | Stripe subscription state |
| `oauth_*`, `jwks` | `oauth.ts` | Applications connected through [MCP](../recipes/mcp-server.md), their tokens, and the signing keys |
| `rate_limit` | `rate-limit.ts` | Request counters per email address, inviter and client ([Rate Limiting](#rate-limiting)) |
| `email_suppression` | `email-suppression.ts` | Optional emails an address has turned off, such as [invitations](./organizations.md#turning-off-invitation-emails) |

## Auth Hint Cookie

The API sets, renews and clears a lightweight cookie (`__Host-auth` over HTTPS, `auth` over HTTP) together with the session cookie. The site worker reads this cookie to route `/` – the app when its value is `1`, the marketing page otherwise. This cookie is a routing hint only, not a security boundary. See [ADR-0001](../adr/0001-auth-hint-cookie.md) for the full rationale.

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | Yes | Secret for signing sessions and tokens |
| `GOOGLE_CLIENT_ID` | No | Google OAuth client ID – set with the secret, or not at all |
| `GOOGLE_CLIENT_SECRET` | No | Google OAuth client secret |
| `RESEND_API_KEY` | Staging and production | API key for sending auth emails |
| `EMAIL_FROM` | Yes | Sender of auth emails: `hello@acme.dev` or `Acme <hello@acme.dev>` |
| `APP_NAME` | Yes | Display name (used in emails and passkey prompts) |
| `APP_ORIGIN` | Yes | Full origin URL (e.g., `https://example.com`) |
