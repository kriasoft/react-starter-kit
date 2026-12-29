# Authentication Overview

Authentication is handled by [Better Auth](https://www.better-auth.com/) – a TypeScript-native auth framework that runs entirely in the API, whether a Worker or the [container image](../deployment/container.md). The project ships with multiple sign-in methods, organization-based multi-tenancy, and Stripe billing integration out of the box.

## What's Included

| Method | Description |
| --- | --- |
| [Email & OTP](./email-otp.md) | Passwordless 6-digit code via email |
| [Google OAuth](./social-providers.md) | Social login with redirect flow (optional) |
| [Passkeys](./passkeys.md) | WebAuthn biometric / security key |
| Anonymous | Server/client capability for guest sessions; no guest-session control ships in the starter UI |

All methods produce the same session format, and one user can have several. Passwords are off ([ADR-0023](../adr/0023-passwordless-by-default.md)); [a recipe](../recipes/password-sign-in.md) adds them.

## Plugins

Better Auth's functionality is extended through plugins. The server and client must enable matching plugins:

| Plugin | Server | Client | Purpose |
| --- | --- | --- | --- |
| `emailOTP` | `emailOTP()` | `emailOTPClient()` | Passwordless OTP sign-in |
| `organization` | `organization()` | `organizationClient()` | Multi-tenant orgs and roles |
| `passkey` | `passkey()` | `passkeyClient()` | WebAuthn authentication |
| `anonymous` | `anonymous()` | `anonymousClient()` | Guest sessions |
| `stripe` | `stripe()` | `stripeClient()` | Subscription billing |

The Stripe plugin is conditionally loaded – it activates only when all four required `STRIPE_*` variables are set. With none of them the app works normally, the protected `billing.subscription` query reports the integration disabled, and Stripe mutation endpoints return 404. With some of them `createAuth` throws, so a half-configured deployment fails loudly instead of looking like a missing feature.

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
      anonymous(),
      organization({
        allowUserToCreateOrganization: (user) => !user.isAnonymous,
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

Better Auth's [built-in limiter](https://www.better-auth.com/docs/concepts/rate-limit) is on in staging and production, with its default limits. They are tightest on `/sign-in/*` and the email OTP endpoints, which respond with 429 after a few attempts. The limiter counts per path and client address, taken from the `cf-connecting-ip` header that Cloudflare sets. IPv6 clients count per /64 network, because one client usually controls the whole range.

Counters live in the memory of each Worker isolate, so this slows an attacker but is not a global limit. The [container image](../deployment/container.md#client-ip) trusts the same header, so its proxy must overwrite it. Add a Cloudflare rule before launch – see the [security checklist](../security/checklist.md#edge-controls).

An attacker spreading requests across many IPs gets around that limiter, so in staging and production the API also caps requests for emailed codes per lowercased email address: 5 per hour across all routes, in a fixed window starting with the first counted request. A request counts even when no email is sent, such as a verification code for an unknown address. Counts live in the `email_limit` table, keyed by kind and subject, such as `auth:jane@example.com`; if the count cannot be written, the request fails. [Invitations](./organizations.md#invitations) are counted there too, against their own limits. Past the cap, the API answers 429 with `Retry-After` and a message saying how many minutes to wait, the same whether or not the address has an account. The cap is per address, not per mailbox: aliases and forwarding can lead several addresses to one inbox. See [ADR-0010](../adr/0010-auth-email-limit.md).

### Deleting an Account

People delete their account in **Settings → Account**, or in onboarding while they belong to no organization. Organizations that nobody else belongs to are deleted with it. The page asks `account.deletionPreview` for them, and for those that block the deletion.

`useDeleteAccount()` then calls Better Auth's `/delete-user`, which runs `deleteAccount()` in `apps/api/lib/account-deletion.ts` once the sign-in has proved recent. The endpoint refuses with:

| Code | Reason |
| --- | --- |
| `SESSION_EXPIRED` | The sign-in is older than `session.freshAge`, a day by default |
| `CONFIRMATION_REQUIRED` | The `X-Confirmed-Organizations` header is missing. It lists the IDs of the organizations that the page named, separated by commas, and can be empty |
| `SOLE_OWNER` | The user is the only owner of an organization that others belong to |
| `ORGANIZATIONS_CHANGED` | An organization would be deleted that the header does not list, or that changed while the request ran |
| `ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION`, `BILLING_UNAVAILABLE` | As when [deleting an organization](../billing/checkout.md#deleting-an-organization) |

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
    anonymousClient(),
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
/api/auth/sign-in/*        Sign-in endpoints (code, social, guest)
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
| `email_limit` | `email-limit.ts` | Email request counters by kind and subject ([Rate Limiting](#rate-limiting)) |
| `email_suppression` | `email-suppression.ts` | Optional emails an address has turned off, such as [invitations](./organizations.md#turning-off-invitation-emails) |

## Auth Hint Cookie

The API sets a lightweight cookie (`__Host-auth` over HTTPS, `auth` over HTTP) on sign-in and clears it on sign-out. The site worker reads this cookie to route `/` – the app when its value is `1`, the marketing page otherwise. This cookie is a routing hint only, not a security boundary. See [ADR-0001](../adr/0001-auth-hint-cookie.md) for the full rationale.

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | Yes | Secret for signing sessions and tokens |
| `GOOGLE_CLIENT_ID` | No | Google OAuth client ID – set with the secret, or not at all |
| `GOOGLE_CLIENT_SECRET` | No | Google OAuth client secret |
| `RESEND_API_KEY` | Staging and production | API key for sending auth emails |
| `RESEND_EMAIL_FROM` | Yes | Sender address for auth emails |
| `APP_NAME` | Yes | Display name (used in emails and passkey prompts) |
| `APP_ORIGIN` | Yes | Full origin URL (e.g., `https://example.com`) |
