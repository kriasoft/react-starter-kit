import { passkey } from "@better-auth/passkey";
import { stripe } from "@better-auth/stripe";
import {
  schema as Db,
  newAuthId,
  type AuthModel,
  type Database,
} from "@repo/db";
import {
  BASE_ERROR_CODES,
  betterAuth,
  type BetterAuthOptions,
  type GenericEndpointContext,
} from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { anonymous, organization } from "better-auth/plugins";
import { emailOTP } from "better-auth/plugins/email-otp";
import Stripe from "stripe";
import { z } from "zod";

import {
  sendInvitationEmail,
  sendOTPEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "./email";
import {
  admitEmail,
  AUTH_EMAIL_PATHS,
  type EmailLimitKind,
  pruneEmailLimits,
} from "./email-limit";
import type { Env } from "./env";
import { formatError, redactSqlParams } from "./format-error";
import {
  authorizeInvite,
  cancelInvitationsBeforeLeave,
  expireUnusableInvitations,
  INVITATION_EXPIRES_IN_DAYS,
  invitationHooks,
  INVITE_MEMBER_PATH,
  LEAVE_ORGANIZATION_PATH,
} from "./invitations";
import { canManageOrgBilling, findMemberRole } from "./membership";
import { planLimits, PRO_TRIAL_DAYS } from "./plans";

// Auth hint cookie for edge routing (see docs/adr/0001-auth-hint-cookie.md)
// NOT a security boundary - false positives are acceptable (causes one redirect)
// __Host- prefix requires Secure; use plain name in HTTP dev
const AUTH_HINT_VALUE = "1";

export type AuthEnv = Pick<
  Env,
  | "ENVIRONMENT"
  | "APP_NAME"
  | "APP_ORIGIN"
  | "BETTER_AUTH_SECRET"
  | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET"
  | "RESEND_API_KEY"
  | "RESEND_EMAIL_FROM"
  | "STRIPE_SECRET_KEY"
  | "STRIPE_WEBHOOK_SECRET"
  | "STRIPE_STARTER_PRICE_ID"
  | "STRIPE_PRO_PRICE_ID"
  | "STRIPE_PRO_ANNUAL_PRICE_ID"
>;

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
 * Stripe billing plugin. Set all four required values to turn billing on, or
 * none to leave it off.
 *
 * Partial configuration fails loudly; otherwise missing subscription routes
 * would look like an application bug rather than a missing Stripe value.
 */
function stripePlugin(db: Database, env: AuthEnv) {
  const {
    STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_STARTER_PRICE_ID: starterPriceId,
    STRIPE_PRO_PRICE_ID: proPriceId,
    STRIPE_SECRET_KEY: secretKey,
  } = env;

  if (!secretKey && !webhookSecret && !starterPriceId && !proPriceId) return [];

  if (!secretKey || !webhookSecret || !starterPriceId || !proPriceId) {
    const missing = (
      [
        ["STRIPE_SECRET_KEY", secretKey],
        ["STRIPE_WEBHOOK_SECRET", webhookSecret],
        ["STRIPE_STARTER_PRICE_ID", starterPriceId],
        ["STRIPE_PRO_PRICE_ID", proPriceId],
      ] as const
    )
      .filter(([, value]) => !value)
      .map(([name]) => name)
      .join(", ");

    throw new Error(
      `Stripe billing needs all four of STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, ` +
        `STRIPE_STARTER_PRICE_ID and STRIPE_PRO_PRICE_ID (missing ${missing}). ` +
        `Set all four to enable billing, or none to disable it. ` +
        `STRIPE_PRO_ANNUAL_PRICE_ID stays optional either way.`,
    );
  }

  const stripeClient = new Stripe(secretKey, {
    appInfo: { name: "React Starter Kit" },
  });

  return [
    stripe({
      stripeClient,
      stripeWebhookSecret: webhookSecret,
      subscription: {
        enabled: true,
        plans: [
          {
            name: "starter",
            priceId: starterPriceId,
            limits: planLimits.starter,
          },
          {
            name: "pro",
            priceId: proPriceId,
            annualDiscountPriceId: env.STRIPE_PRO_ANNUAL_PRICE_ID,
            limits: planLimits.pro,
            freeTrial: { days: PRO_TRIAL_DAYS },
          },
        ],
        // Called only for organizations, see `requireOrganizationCustomer()`.
        authorizeReference: async ({ user, referenceId }) =>
          canManageOrgBilling(await findMemberRole(db, referenceId, user.id)),
        // Runs after authorization, and only when the plugin is about to open a
        // new checkout: changing the plan of a subscription returns earlier.
        getCheckoutSessionParams: async ({ subscription }, _, ctx) => {
          // One that is not active, or the plugin would change its plan. It can
          // name another customer than the one checked below.
          if (ctx.body.subscriptionId) {
            throw new APIError("BAD_REQUEST", {
              code: "SUBSCRIPTION_NOT_ACTIVE",
              message: "Only an active subscription can change its plan",
            });
          }
          await refuseSecondSubscription(
            db,
            stripeClient,
            subscription.referenceId,
          );
          return {};
        },
      },
      organization: { enabled: true },
    }),
  ];
}

/**
 * Keeps an organization from paying twice. The plugin overlooks a subscription
 * that is neither active nor trialing, such as one whose payment failed, and one
 * that the database does not know yet, and would open a checkout for a second.
 *
 * Asks Stripe, because rows can lag behind or miss a webhook. A failed request
 * also refuses.
 *
 * Two requests at the same moment can still open one checkout each. Stripe can
 * close most of that gap, see "One subscription per organization" in
 * docs/billing/checkout.md.
 */
async function refuseSecondSubscription(
  db: Database,
  stripeClient: Stripe,
  organizationId: string,
) {
  // The customer the checkout is for. The one on the subscription row can be
  // older, as the plugin reuses the row of an abandoned checkout.
  const organization = await db.query.organization.findFirst({
    columns: { stripeCustomerId: true },
    where: (o, { eq }) => eq(o.id, organizationId),
  });
  const customer = organization?.stripeCustomerId;
  if (!customer) throw new Error("Checkout without a Stripe customer");

  // An open checkout can be paid for a day, also after a later one. Before the
  // list, so that one paid just now is on it.
  for await (const { id, mode } of stripeClient.checkout.sessions.list({
    customer,
    status: "open",
    limit: 100,
  })) {
    if (mode === "subscription") {
      await stripeClient.checkout.sessions.expire(id);
    }
  }

  for await (const { status } of stripeClient.subscriptions.list({
    customer,
    status: "all",
    limit: 100,
  })) {
    // `incomplete` counts: its first payment can still succeed
    if (status !== "canceled" && status !== "incomplete_expired") {
      throw new APIError("CONFLICT", {
        code: "SUBSCRIPTION_EXISTS",
        message:
          "This organization already has a subscription or a pending payment. Check the billing portal, or reload the page in a few minutes.",
      });
    }
  }
}

/**
 * Refuses to bill a user. Without `customerType: "organization"`, the Stripe
 * plugin bills a user, and does not ask `authorizeReference` if the reference is
 * missing or the caller's own ID. See ADR-0013.
 *
 * Covers every subscription endpoint, also ones a later version adds. The
 * exception is where Stripe returns to after checkout: it starts no
 * subscription, and its URL has no customer type.
 */
function requireOrganizationCustomer(ctx: GenericEndpointContext) {
  if (
    !ctx.path.startsWith("/subscription/") ||
    ctx.path === "/subscription/success"
  ) {
    return;
  }
  // The same precedence as the plugin's, or a request could name one type here
  // and another there.
  const customerType: unknown =
    ctx.body?.customerType || ctx.query?.customerType;
  if (customerType !== "organization") {
    throw new APIError("BAD_REQUEST", {
      code: "ORGANIZATION_CUSTOMER_REQUIRED",
      message: "Only organizations can have a subscription",
    });
  }
}

/**
 * Organization to make active on a newly created session, or null for a user
 * who belongs to none. Oldest membership wins; `id` breaks `createdAt` ties so
 * the choice cannot flip between sign-ins.
 *
 * Takes the Drizzle client rather than Better Auth's `DB`, which is typed
 * `{ [key: string]: any }` and would leave this query unchecked.
 */
export async function findInitialOrganization(
  db: Database,
  userId: string,
): Promise<string | null> {
  const membership = await db.query.member.findFirst({
    columns: { organizationId: true },
    where: (m, { eq }) => eq(m.userId, userId),
    orderBy: (m, { asc }) => [asc(m.createdAt), asc(m.id)],
  });

  return membership?.organizationId ?? null;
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

/** Counts one email request against a limit (`./email-limit`), or refuses it. */
async function enforceEmailLimit(
  db: Database,
  ctx: GenericEndpointContext,
  kind: EmailLimitKind,
  subject: string,
) {
  const admission = await admitEmail(db, kind, subject);
  if (!admission.admitted) {
    // Does not say whether the address is registered or whose limit it is. Forms
    // show the message as is, so it carries the wait.
    const minutes = Math.ceil(admission.retryAfterSeconds / 60);
    throw new APIError(
      "TOO_MANY_REQUESTS",
      {
        message: `Too many email requests. Try again in ${minutes} ${
          minutes === 1 ? "minute" : "minutes"
        }.`,
      },
      { "Retry-After": String(admission.retryAfterSeconds) },
    );
  }

  // Best effort: a failed cleanup must not cost an admitted request its
  // email. The batch bounds rows, not latency: this is awaited and can wait
  // on locks, unless `advanced.backgroundTasks.handler` is set.
  if (admission.windowOpened) {
    await ctx.context.runInBackgroundOrAwait(
      pruneEmailLimits(db).catch((error: unknown) => {
        ctx.context.logger.error("Failed to prune email_limit", error);
      }),
    );
  }
}

/**
 * Better Auth for multi-tenant SaaS – the plugin list below is the feature set.
 * `db` must carry the project's auth schema: a missing table surfaces as a
 * runtime error on the first auth request, not here.
 */
export function createAuth(db: Database, env: AuthEnv): Auth {
  const { hostname: rpID, port } = new URL(env.APP_ORIGIN);
  // Off in development, where one developer signs in with one address all day.
  const enforceLimits = env.ENVIRONMENT !== "development";

  // Widen options to prevent declaration emit from inferring `Auth<O>` through
  // non-portable Stripe internals (TS2742). Plugin factories remain typechecked;
  // AuthSession below restores the organization field omitted by widening.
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
    // Deletes the row of a subscription that Stripe reports as neither active nor
    // trialing. An unpaid one would then read as the free plan, and a canceled
    // one would no longer count as a used trial. The portal cancels instead.
    disabledPaths: ["/subscription/cancel"],
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: "pg",

      schema: {
        account: Db.account,
        invitation: Db.invitation,
        member: Db.member,
        organization: Db.organization,
        passkey: Db.passkey,
        session: Db.session,
        subscription: Db.subscription,
        user: Db.user,
        verification: Db.verification,
      },
    }),

    // Email and password authentication
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async ({ user, url }) => {
        await sendPasswordResetEmail(env, { user, url });
      },
    },

    // Email verification
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        await sendVerificationEmail(env, { user, url });
      },
    },

    // OAuth providers
    socialProviders: googleProvider(env),

    plugins: [
      anonymous(),
      organization({
        // Signing in for real deletes the guest, which would leave the
        // organization without an owner.
        allowUserToCreateOrganization: (user) => !user.isAnonymous,
        organizationLimit: 5,
        creatorRole: "owner",
        // Explicit because the default depends on the ID generator. Email and
        // password sign-up leaves emails unverified, so accepting an
        // invitation must prove the invited address.
        requireEmailVerificationOnInvitation: true,
        invitationExpiresIn: INVITATION_EXPIRES_IN_DAYS * 24 * 60 * 60,
        organizationHooks: invitationHooks(db),
        // Better Auth logs a failure and still reports success.
        sendInvitationEmail: async ({
          id,
          email,
          organization,
          inviter,
          invitation,
        }) => {
          // On a resend, `inviter` is whoever resent it. The invitation page
          // names the original inviter, so the email has to as well.
          const original =
            invitation.inviterId === inviter.user.id
              ? inviter.user
              : await db.query.user.findFirst({
                  columns: { email: true },
                  where: (u, { eq }) => eq(u.id, invitation.inviterId),
                });
          // Deleted just now, and the invitation with them
          if (!original) return;
          await sendInvitationEmail(env, {
            email,
            inviterEmail: original.email,
            organizationName: organization.name,
            invitationId: id,
            expiresInDays: INVITATION_EXPIRES_IN_DAYS,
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
        expiresIn: 300, // 5 minutes
        allowedAttempts: 3,
      }),
      ...stripePlugin(db, env),
    ],

    // Explicit because the default depends on NODE_ENV, which Workers don't set.
    // Counters are per isolate, so this slows an attacker but is no substitute
    // for a Cloudflare rule.
    rateLimit: { enabled: enforceLimits },

    advanced: {
      // Not the default X-Forwarded-For, which Workers don't receive. Cloudflare
      // overwrites this header; elsewhere only a proxy that does the same may
      // reach the API. Without an address, clients share one limit per path.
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

    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const organizationId = await findInitialOrganization(
              db,
              session.userId,
            );
            if (!organizationId) return;

            return {
              data: { ...session, activeOrganizationId: organizationId },
            };
          },
        },
      },
    },

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        requireOrganizationCustomer(ctx);

        if (ctx.path === INVITE_MEMBER_PATH) {
          const invite = await authorizeInvite(db, ctx);
          const email = getRecipient(ctx);
          if (!invite || !email) return;
          if (enforceLimits) {
            // The sender first: once over their limit, they must not use up the
            // recipient's, which would block invitations from others.
            await enforceEmailLimit(db, ctx, "invite-from", invite.senderId);
            await enforceEmailLimit(db, ctx, "invite-to", email);
          }
          await expireUnusableInvitations(db, invite.organizationId, email);
        } else if (ctx.path === LEAVE_ORGANIZATION_PATH) {
          await cancelInvitationsBeforeLeave(db, ctx);
        } else if (enforceLimits && AUTH_EMAIL_PATHS.has(ctx.path)) {
          // Must run before the endpoint: issuing an OTP rotates the code and
          // resets its attempt counter even if the email is never sent.
          //
          // Every listed endpoint requires `body.email` and mails only that
          // address (`/send-verification-email` rejects one that differs from
          // the session's).
          const email = getRecipient(ctx);
          if (email) await enforceEmailLimit(db, ctx, "auth", email);
        }
      }),

      // Set/clear auth hint cookie for edge routing
      after: createAuthMiddleware(async (ctx) => {
        const isSecure = new URL(env.APP_ORIGIN).protocol === "https:";
        // __Host- prefix requires Secure; browsers reject it over HTTP
        const cookieName = isSecure ? "__Host-auth" : "auth";
        const cookieOpts = {
          path: "/",
          secure: isSecure,
          httpOnly: true,
          sameSite: "lax" as const,
        };

        // Set hint cookie on session creation (sign-in, sign-up, OAuth callback)
        if (ctx.context.newSession) {
          ctx.setCookie(cookieName, AUTH_HINT_VALUE, cookieOpts);
          return;
        }

        // Clear hint cookie on sign-out
        // ctx.path is normalized (base path stripped) by better-call router
        if (ctx.path.startsWith("/sign-out")) {
          ctx.setCookie(cookieName, "", { ...cookieOpts, maxAge: 0 });
          return;
        }

        // Clear stale hint cookie on session check when session is invalid
        // Only run on /get-session where ctx.context.session is reliably populated
        // This handles: expired sessions, revoked sessions, deleted users
        if (ctx.path === "/get-session" && !ctx.context.session) {
          const cookies = ctx.request?.headers.get("cookie") ?? "";
          const hasHintCookie = cookies
            .split(";")
            .some((c) => c.trim().startsWith(`${cookieName}=`));
          if (hasHintCookie) {
            ctx.setCookie(cookieName, "", { ...cookieOpts, maxAge: 0 });
          }
        }
      }),
    },
  };

  return betterAuth(options);
}

export type Auth = ReturnType<typeof betterAuth>;

// Base session types from Better Auth - plugin-specific fields added at runtime
type SessionResponse = Auth["$Infer"]["Session"];
export type AuthUser = SessionResponse["user"];
// The organization plugin declares this field optional and the column is
// nullable, so both absent and null are normal: a user belonging to no
// organization has no active one. Matches what the plugin would infer if
// widening `BetterAuthOptions` above had not dropped it.
export type AuthSession = SessionResponse["session"] & {
  activeOrganizationId?: string | null;
};
