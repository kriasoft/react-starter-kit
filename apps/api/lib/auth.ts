import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { passkey } from "@better-auth/passkey";
import {
  schema as Db,
  newAuthId,
  type AuthModel,
  type Database,
} from "@repo/db";
import {
  EMAIL_OTP_ALLOWED_ATTEMPTS,
  EMAIL_OTP_EXPIRES_IN_SECONDS,
} from "@repo/shared";
import {
  BASE_ERROR_CODES,
  betterAuth,
  type BetterAuthOptions,
  type GenericEndpointContext,
} from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getIP,
  setShouldSkipSessionRefresh,
} from "better-auth/api";
import { parseSetCookieHeader } from "better-auth/cookies";
import { organization } from "better-auth/plugins";
import { emailOTP } from "better-auth/plugins/email-otp";
import { z } from "zod";

import { mcpPlugins, refuseUnusedOAuthEndpoint } from "../mcp/oauth";
import { deleteAccount } from "./account-deletion";
import { sendInvitationEmail, sendOTPEmail } from "./email";
import { createUnsubscribeToken, isEmailSuppressed } from "./email-suppression";
import type { Env } from "./env";
import type { ApiErrorCode } from "./error-codes";
import { formatError, redactSqlParams } from "./format-error";
import {
  authorizeInvite,
  cancelInvitationsBeforeLeave,
  expireUnusableInvitations,
  INVITATION_EXPIRES_IN_DAYS,
  invitationHooks,
  INVITE_MEMBER_PATH,
  LEAVE_ORGANIZATION_PATH,
  requirePlaceForInvite,
} from "./invitations";
import { keepLastOwner } from "./last-owner";
import { organizationHooks } from "./organization-hooks";
import { MAX_MEMBERS } from "./plans";
import {
  type Admission,
  admitClient,
  admitEmail,
  AUTH_EMAIL_PATHS,
  CLIENT_LIMITED_PATHS,
  type EmailLimitKind,
  pruneRateLimits,
} from "./rate-limit";
import {
  createStripeSettings,
  refuseScheduledSwitch,
  replaceStripeError,
  requireOrganizationCustomer,
  type StripeEnv,
  stripePlugin,
} from "./stripe";
import { protectBillingWrites } from "./subscription-sync";
import { userNameHooks } from "./user-name";

// Auth hint cookie for edge routing (see docs/adr/0001-auth-hint-cookie.md)
// NOT a security boundary - false positives are acceptable (causes one redirect)
// __Host- prefix requires Secure; use plain name in HTTP dev
const AUTH_HINT_VALUE = "1";

/** `BETTER_AUTH_SECRET` in the committed `.env`. Anyone can sign sessions with it. */
const PUBLIC_SECRET = "local-development-only-not-a-secret";

export type AuthEnv = Pick<
  Env,
  | "ENVIRONMENT"
  | "APP_NAME"
  | "APP_ORIGIN"
  | "MCP_ENABLED"
  | "BETTER_AUTH_SECRET"
  | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET"
  | "RESEND_API_KEY"
  | "EMAIL_FROM"
> &
  StripeEnv;

/**
 * Google OAuth – enabled only when both credentials are present. Sign-in works
 * without it via email OTP and passkeys.
 *
 * Setting only one credential signals a broken deployment, so fail instead of
 * silently hiding the Google button.
 */
function googleProvider(env: AuthEnv) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } =
    env;

  if (!clientId && !clientSecret) return {};

  if (!clientId || !clientSecret) {
    throw new Error(
      `Google OAuth needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (missing ${
        clientId ? "GOOGLE_CLIENT_SECRET" : "GOOGLE_CLIENT_ID"
      }). Set both to enable it, or neither to disable it.`,
    );
  }

  return { google: { clientId, clientSecret } };
}

/**
 * Social provider names this deployment can actually complete a sign-in with.
 *
 * Read by the SPA so it renders only buttons that work. Derived from the same
 * call that configures Better Auth, so the button and the provider cannot
 * disagree – a separate flag would eventually drift from the credentials.
 */
export function configuredSocialProviders(env: AuthEnv): string[] {
  return Object.keys(googleProvider(env));
}

/**
 * The address an endpoint will mail, or undefined for input it will reject.
 * Lowercased like Better Auth's lookups, so case cannot multiply a limit.
 */
function getRecipient(ctx: GenericEndpointContext): string | undefined {
  const rawEmail: unknown = ctx.body?.email;
  if (typeof rawEmail !== "string") return undefined;
  const email = rawEmail.toLowerCase();
  if (!z.email().safeParse(email).success) return undefined;
  // Neither Zod nor Better Auth bounds the length. Refuse oversized addresses
  // before storing them or issuing a code, rather than skip the cap.
  if (email.length > 254) {
    throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_EMAIL);
  }
  return email;
}

/** Refuses the request if a limit (`./rate-limit`) did not admit it. */
async function requireAdmission(
  db: Database,
  ctx: GenericEndpointContext,
  admission: Admission,
) {
  if (!admission.admitted) {
    // Does not say whether the address is registered or whose limit it is
    const { retryAfterSeconds } = admission;
    const minutes = Math.ceil(retryAfterSeconds / 60);
    throw new APIError(
      "TOO_MANY_REQUESTS",
      {
        code: "TOO_MANY_REQUESTS" satisfies ApiErrorCode,
        retryAfterSeconds, // The auth client's errors have no headers
        message: `Too many requests. Try again in ${minutes} ${
          minutes === 1 ? "minute" : "minutes"
        }.`,
      },
      { "Retry-After": String(retryAfterSeconds) },
    );
  }

  // Best effort: a failed cleanup must not fail an admitted request. The batch
  // bounds rows, not latency: this is awaited and can wait on locks, unless
  // `advanced.backgroundTasks.handler` is set.
  if (admission.windowOpened) {
    await ctx.context.runInBackgroundOrAwait(
      pruneRateLimits(db).catch((error: unknown) => {
        ctx.context.logger.error("Failed to prune rate_limit", error);
      }),
    );
  }
}

/** Counts one email request against a limit, or refuses it. */
const enforceEmailLimit = async (
  db: Database,
  ctx: GenericEndpointContext,
  kind: EmailLimitKind,
  subject: string,
) => requireAdmission(db, ctx, await admitEmail(db, kind, subject));

/** Limits what one client can do without an account, see ADR-0029. */
async function enforceClientLimit(db: Database, ctx: GenericEndpointContext) {
  // Without a request, our own code is calling
  if (!CLIENT_LIMITED_PATHS.has(ctx.path) || !ctx.request) return;
  // IPv6 as its /64 network, which one client usually controls
  const client = getIP(ctx.request, ctx.context.options);
  const admission = await admitClient(db, client ?? "unknown", ctx.path);
  if (!client && admission.admitted && admission.windowOpened) {
    ctx.context.logger.warn(
      "No client address, so all clients share one limit per endpoint. See docs/deployment/container.md#client-ip",
    );
  }
  await requireAdmission(db, ctx, admission);
}

/**
 * Better Auth for multi-tenant SaaS – the plugin list below is the feature set.
 * `db` must carry the project's auth schema: a missing table surfaces as a
 * runtime error on the first auth request, not here.
 */
export function createAuth(db: Database, env: AuthEnv): Auth {
  // Not in `serverEnvSchema`: Workers bindings are not parsed.
  if (
    env.ENVIRONMENT !== "development" &&
    env.BETTER_AUTH_SECRET === PUBLIC_SECRET
  ) {
    throw new Error(
      "BETTER_AUTH_SECRET is the public placeholder from .env. Generate your own with `bun -e \"console.log(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'))\"`, and set it for this environment.",
    );
  }

  const { hostname: rpID, port } = new URL(env.APP_ORIGIN);
  // Off in development, where one developer signs in with one address all day.
  const enforceRateLimits = env.ENVIRONMENT !== "development";
  const stripeSettings = createStripeSettings(env);
  // Without billing, nobody could leave the free plan.
  const enforcePlanLimits = stripeSettings !== undefined;

  // Widen options to prevent declaration emit from inferring `Auth<O>` through
  // non-portable Stripe internals (TS2742). Plugin factories remain typechecked.
  const options: BetterAuthOptions = {
    // Better Auth would print an unexpected error with its SQL parameters.
    // Throwing hands it to the app's error handler; expected ones still become
    // responses.
    onAPIError: { throw: true },
    logger: {
      // Some callers pass an error as the message, others its text.
      log(level, ...args: unknown[]) {
        console[level](
          "[Better Auth]",
          ...args.map((arg) => {
            if (arg instanceof Error) return formatError(arg);
            return typeof arg === "string" ? redactSqlParams(arg) : arg;
          }),
        );
      },
    },
    baseURL: `${env.APP_ORIGIN}/api/auth`,
    trustedOrigins: [env.APP_ORIGIN],
    disabledPaths: [
      // The plugin's cancel endpoint deletes the row of a subscription that is
      // neither active nor trialing, which hides one that still exists or forgets
      // a used trial. The portal cancels instead.
      "/subscription/cancel",
      // Sign-in is passwordless (ADR-0023), but these work without
      // `emailAndPassword`. To add passwords, see docs/recipes/password-sign-in.md.
      "/change-password",
      "/reset-password",
      "/verify-password",
      "/email-otp/request-password-reset",
      "/email-otp/reset-password",
      "/forget-password/email-otp",
      // Of the `jwt` plugin, which MCP needs: it would turn a session into a JWT
      // that outlives it
      "/token",
    ],
    secret: env.BETTER_AUTH_SECRET,
    database: keepLastOwner(db, (connection) =>
      protectBillingWrites(
        drizzleAdapter(connection, {
          provider: "pg",

          schema: {
            account: Db.account,
            invitation: Db.invitation,
            jwks: Db.jwks,
            member: Db.member,
            oauthAccessToken: Db.oauthAccessToken,
            oauthClient: Db.oauthClient,
            oauthClientAssertion: Db.oauthClientAssertion,
            oauthClientResource: Db.oauthClientResource,
            oauthConsent: Db.oauthConsent,
            oauthRefreshToken: Db.oauthRefreshToken,
            oauthResource: Db.oauthResource,
            organization: Db.organization,
            passkey: Db.passkey,
            session: Db.session,
            subscription: Db.subscription,
            user: Db.user,
            verification: Db.verification,
          },
        }),
      ),
    ),

    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: (user, request) => deleteAccount(db, user, request),
      },
    },

    databaseHooks: { user: userNameHooks },

    // OAuth providers
    socialProviders: googleProvider(env),

    plugins: [
      // Not `anonymous()`: a session has to prove who someone is (ADR-0030). To add
      // guests, see docs/recipes/guests.md.
      organization({
        organizationLimit: 5,
        creatorRole: "owner",
        // Explicit because the default depends on the ID generator. Accepting an
        // invitation must prove the invited address.
        requireEmailVerificationOnInvitation: true,
        invitationExpiresIn: INVITATION_EXPIRES_IN_DAYS * 24 * 60 * 60,
        // For any plan, and without billing. The plan's own limit is in the hooks.
        membershipLimit: MAX_MEMBERS,
        // If both define the same hook, only the last one runs
        organizationHooks: {
          ...invitationHooks(db, { enforcePlanLimits }),
          ...organizationHooks(db, stripeSettings?.client),
        },
        // Better Auth logs a failure and still reports success.
        sendInvitationEmail: async ({
          id,
          email,
          organization,
          inviter,
          invitation,
        }) => {
          // Silently: the inviter must not learn it from the answer. Only this
          // email checks for it, never one that a sign-in depends on.
          const suppressionKey = { email, category: "invitation" } as const;
          if (await isEmailSuppressed(db, suppressionKey)) {
            if (env.ENVIRONMENT === "development") {
              console.log(
                `Invitation email skipped: ${email} has turned these off`,
              );
            }
            return;
          }
          // On a resend, `inviter` is whoever resent it. The invitation page
          // names the original inviter, so the email has to as well.
          const original =
            invitation.inviterId === inviter.user.id
              ? inviter.user
              : await db.query.user.findFirst({
                  columns: { email: true },
                  where: { id: invitation.inviterId },
                });
          // Deleted just now, and the invitation with them
          if (!original) return;
          await sendInvitationEmail(env, {
            email,
            inviterEmail: original.email,
            organizationName: organization.name,
            invitationId: id,
            expiresInDays: INVITATION_EXPIRES_IN_DAYS,
            unsubscribeToken: await createUnsubscribeToken(
              env.BETTER_AUTH_SECRET,
              suppressionKey,
            ),
          });
        },
      }),
      passkey({
        // rpID: Relying Party ID - domain name in production, 'localhost' for dev
        rpID,
        // rpName: Human-readable name for your app
        rpName: env.APP_NAME,
        // origin: URL where auth occurs (no trailing slash)
        origin: env.APP_ORIGIN,
        // Login has no email to find a credential by, so it needs one that the
        // authenticator stores. Other credentials could register but never sign in.
        authenticatorSelection: { residentKey: "required" },
        registration: {
          // The label from Settings. As the client's `name` it would also become the
          // account name that the browser shows at login.
          afterVerification: ({ context }) =>
            context ? { name: context } : undefined,
        },
      }),
      emailOTP({
        async sendVerificationOTP({ email, otp, type }) {
          await sendOTPEmail(env, { email, otp, type });
        },
        otpLength: 6,
        expiresIn: EMAIL_OTP_EXPIRES_IN_SECONDS,
        allowedAttempts: EMAIL_OTP_ALLOWED_ATTEMPTS,
        // A resend must not cancel the code already on its way. It renews the
        // same code and keeps its count of wrong guesses.
        resendStrategy: "reuse",
        // So that reading the database is not enough to sign in with a code. Not
        // "hashed": reuse has to read the code back, or every send is a new one.
        storeOTP: "encrypted",
      }),
      ...stripePlugin(db, stripeSettings),
      ...mcpPlugins(db, env),
    ],

    // `enforceClientLimit` instead: isolates don't share this one's memory, and its
    // database storage refuses steady traffic within the limit (ADR-0029).
    rateLimit: { enabled: false },

    advanced: {
      // Not the default X-Forwarded-For, which Workers don't receive. Cloudflare
      // overwrites this header; elsewhere only a proxy that does the same may
      // reach the API. Without an address, clients share their limits.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      // Browsers share cookies across ports, so under the default name two local
      // checkouts would sign each other out. Deployed origins have no port.
      cookiePrefix: port ? `better-auth-${port}` : undefined,
      database: {
        generateId: ({ model }) => newAuthId(model as AuthModel),
        // Loads related rows in one query, such as a session with its user.
        // A missing or misnamed Drizzle relation fails the request, see
        // docs/auth/index.md.
        joins: true,
      },
    },

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Only the browser's session check, which the app makes often, refreshes the
        // session. Elsewhere the renewed cookie can get lost: an error can drop it, and
        // our direct `auth.api` calls, which have no `request`, read only the data. The
        // next refresh is a day away.
        if (ctx.path !== "/get-session" || !ctx.request) {
          await setShouldSkipSessionRefresh(true);
        }

        refuseUnusedOAuthEndpoint(ctx);
        requireOrganizationCustomer(ctx);
        refuseScheduledSwitch(ctx);
        // Before the limit per email address, which a refused client must not use up
        if (enforceRateLimits) await enforceClientLimit(db, ctx);

        if (ctx.path === INVITE_MEMBER_PATH) {
          const invite = await authorizeInvite(db, ctx);
          const email = getRecipient(ctx);
          if (!invite || !email) return;
          // Before the email limits, which a refused invite must not use up
          if (enforcePlanLimits) {
            await requirePlaceForInvite(db, invite.organizationId, email);
          }
          if (enforceRateLimits) {
            // The sender first: once over their limit, they must not use up the
            // recipient's, which would block invitations from others.
            await enforceEmailLimit(db, ctx, "invite-from", invite.senderId);
            await enforceEmailLimit(db, ctx, "invite-to", email);
          }
          await expireUnusableInvitations(db, invite.organizationId, email);
        } else if (ctx.path === LEAVE_ORGANIZATION_PATH) {
          await cancelInvitationsBeforeLeave(db, ctx);
        } else if (enforceRateLimits && AUTH_EMAIL_PATHS.has(ctx.path)) {
          // Must run before the endpoint: it renews the code, or issues one
          // with fresh guesses, even if the email is never sent.
          //
          // Every listed endpoint requires `body.email` and mails only that
          // address (`/send-verification-email` rejects one that differs from
          // the session's).
          const email = getRecipient(ctx);
          if (email) await enforceEmailLimit(db, ctx, "auth", email);
        }
      }),

      after: createAuthMiddleware(async (ctx) => {
        replaceStripeError(ctx, ctx.context.returned);

        // The auth hint copies what the response does to the session cookie, so that
        // no way to start, renew or end a session has to be listed here
        const { authCookies, responseHeaders, returned } = ctx.context;
        const sessionCookie = parseSetCookieHeader(
          responseHeaders?.get("set-cookie") ?? "",
        ).get(authCookies.sessionToken.name);

        const isSecure = new URL(env.APP_ORIGIN).protocol === "https:";
        // __Host- prefix requires Secure; browsers reject it over HTTP
        const hintName = isSecure ? "__Host-auth" : "auth";
        // Without a `maxAge` it ends with the browser, as the session cookie then does
        const setHint = (maxAge: number | undefined) =>
          ctx.setCookie(hintName, AUTH_HINT_VALUE, {
            path: "/",
            secure: isSecure,
            httpOnly: true,
            sameSite: "lax",
            maxAge,
          });

        if (sessionCookie) {
          setHint(sessionCookie["max-age"]);
        } else if (ctx.path === "/get-session" && returned === null) {
          // Better Auth leaves a missing or wrongly signed session cookie alone.
          // `returned` is an error, not null, if the session could not be read.
          setHint(0);
        }
      }),
    },
  };

  return betterAuth(options);
}

export type Auth = ReturnType<typeof betterAuth>;

// Without the fields that plugins add. Among them is the session's active
// organization, which need not be the one on the page (ADR-0020).
type SessionResponse = Auth["$Infer"]["Session"];
export type AuthUser = SessionResponse["user"];
export type AuthSession = SessionResponse["session"];
