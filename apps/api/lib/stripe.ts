/**
 * @file Billing through Better Auth's Stripe plugin: what is for sale, and the
 * rules the plugin does not enforce. See docs/billing/.
 */

import { stripe, type StripePlan } from "@better-auth/stripe";
import type { Database } from "@repo/db";
import { type PlanName, PRO_TRIAL_DAYS } from "@repo/shared";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import Stripe from "stripe";

import type { Env } from "./env";
import type { ApiErrorCode } from "./error-codes.js";
import { formatError } from "./format-error";
import { canManageOrgBilling, findMemberRole } from "./membership";
import { handleSubscriptionEvent } from "./subscription-sync";

export type StripeEnv = Pick<
  Env,
  | "STRIPE_SECRET_KEY"
  | "STRIPE_WEBHOOK_SECRET"
  | "STRIPE_STARTER_PRICE_ID"
  | "STRIPE_PRO_MONTHLY_PRICE_ID"
  | "STRIPE_PRO_ANNUAL_PRICE_ID"
>;

interface PaidPlan extends StripePlan {
  name: Exclude<PlanName, "free">;
  // Not optional, so that a price missing from the check below fails to compile
  priceId: string;
}

/**
 * The Stripe credentials and the paid plans, or undefined while billing is off.
 * Checkout uses these plans, and the billing page offers them in this order.
 *
 * Set all four required values to turn billing on, or none to leave it off.
 * Partial configuration fails loudly; otherwise missing subscription routes
 * would look like an application bug rather than a missing Stripe value.
 */
export function getStripeConfig(env: StripeEnv) {
  const {
    STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_STARTER_PRICE_ID: starterPriceId,
    STRIPE_PRO_MONTHLY_PRICE_ID: proMonthlyPriceId,
    STRIPE_SECRET_KEY: secretKey,
  } = env;

  if (!secretKey && !webhookSecret && !starterPriceId && !proMonthlyPriceId) {
    return undefined;
  }

  if (!secretKey || !webhookSecret || !starterPriceId || !proMonthlyPriceId) {
    const missing = (
      [
        ["STRIPE_SECRET_KEY", secretKey],
        ["STRIPE_WEBHOOK_SECRET", webhookSecret],
        ["STRIPE_STARTER_PRICE_ID", starterPriceId],
        ["STRIPE_PRO_MONTHLY_PRICE_ID", proMonthlyPriceId],
      ] as const
    )
      .filter(([, value]) => !value)
      .map(([name]) => name)
      .join(", ");

    throw new Error(
      `Stripe billing needs all four of STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, ` +
        `STRIPE_STARTER_PRICE_ID and STRIPE_PRO_MONTHLY_PRICE_ID (missing ${missing}). ` +
        `Set all four to enable billing, or none to disable it. ` +
        `STRIPE_PRO_ANNUAL_PRICE_ID stays optional either way.`,
    );
  }

  const plans: PaidPlan[] = [
    {
      name: "starter",
      priceId: starterPriceId,
    },
    {
      name: "pro",
      priceId: proMonthlyPriceId,
      annualDiscountPriceId: env.STRIPE_PRO_ANNUAL_PRICE_ID,
      freeTrial: { days: PRO_TRIAL_DAYS }, // Once per organization
    },
  ];

  // The plugin takes the first plan with the price that was paid, so a copied ID
  // could sell one plan and grant another
  const priceIds = plans
    .flatMap((plan) => [plan.priceId, plan.annualDiscountPriceId])
    .filter(Boolean);
  if (new Set(priceIds).size < priceIds.length) {
    throw new Error(
      "Two STRIPE_*_PRICE_ID variables have the same value. Each plan and billing interval needs a price of its own.",
    );
  }

  return { secretKey, webhookSecret, plans };
}

export type StripeSettings = NonNullable<
  ReturnType<typeof createStripeSettings>
>;

/** The config with a Stripe client, or undefined while billing is off. */
export function createStripeSettings(env: StripeEnv) {
  const config = getStripeConfig(env);
  return (
    config && {
      ...config,
      client: new Stripe(config.secretKey, {
        appInfo: { name: "React Starter Kit" },
      }),
    }
  );
}

/** The plugin, or nothing while billing is off. */
export function stripePlugin(
  db: Database,
  settings: StripeSettings | undefined,
): BetterAuthPlugin[] {
  if (!settings) return [];

  const credentials = {
    stripeClient: settings.client,
    stripeWebhookSecret: settings.webhookSecret,
  };
  // With `subscription`, the plugin's endpoint would also write what the event says,
  // and answer 200 if that fails. This one checks the signature, and answers 400 if
  // `onEvent` throws. Callbacks such as `onSubscriptionUpdate` never run. See ADR-0028.
  const { stripeWebhook } = stripe({
    ...credentials,
    onEvent: async (event) => {
      try {
        await handleSubscriptionEvent(db, settings, event);
      } catch (error) {
        // The plugin logs only the message, which does not say why a query failed
        const reason = error instanceof Error ? formatError(error) : error;
        throw new Error(`${event.id}: ${reason}`, { cause: error });
      }
    },
  }).endpoints;
  const plugin = stripe({
    ...credentials,
    subscription: {
      enabled: true,
      plans: settings.plans,
      // Called only for organizations, see `requireOrganizationCustomer()`.
      authorizeReference: async ({ user, referenceId }) =>
        canManageOrgBilling(await findMemberRole(db, referenceId, user.id)),
      // Runs only when the plugin is about to open a new checkout, so not for a change
      // to an active or trialing subscription. Any other named one can belong to an
      // earlier Stripe customer, which `enforceSingleSubscription()` would miss.
      getCheckoutSessionParams: async (_data, _request, ctx) => {
        if (ctx.body.subscriptionId) {
          throw new APIError("BAD_REQUEST", {
            code: "SUBSCRIPTION_NOT_ACTIVE",
            message: "Only an active subscription can change its plan",
          });
        }
        return {};
      },
    },
    organization: { enabled: true },
  });
  return [
    {
      ...plugin,
      endpoints: { ...plugin.endpoints, stripeWebhook },
      hooks: {
        after: [
          {
            matcher: ({ path }) => path === "/subscription/upgrade",
            handler: createAuthMiddleware(async (ctx) => {
              const { returned } = ctx.context;
              // Otherwise an error, or a page of the portal
              if (isCheckoutSession(returned)) {
                await enforceSingleSubscription(db, settings.client, returned);
              }
            }),
          },
        ],
      },
    },
  ];
}

function isCheckoutSession(value: unknown): value is Stripe.Checkout.Session {
  return (
    value instanceof Object &&
    "object" in value &&
    value.object === "checkout.session"
  );
}

/**
 * Keeps an organization from paying twice. Of its checkouts, only the newest can be
 * paid, and only if all earlier subscriptions have ended in Stripe. The plugin itself
 * looks only for active and trialing ones, and in the database, which can lag behind.
 *
 * Runs after the plugin has created the checkout, and before anyone gets its URL. A
 * check before that would let two requests at the same moment both pass. See ADR-0033.
 */
async function enforceSingleSubscription(
  db: Database,
  stripeClient: Stripe,
  { id, customer, client_reference_id }: Stripe.Checkout.Session,
) {
  if (typeof customer !== "string" || !client_reference_id) {
    throw new Error(`Checkout ${id} without a customer or an organization`);
  }
  // Two first upgrades can create a customer each, of which the organization keeps
  // one, see `protectBillingWrites()`
  const organization = await db.query.organization.findFirst({
    columns: { id: true },
    where: { id: client_reference_id, stripeCustomerId: customer },
  });
  const open = await listOpenSubscriptionCheckouts(stripeClient, customer);
  // Not Stripe's order, which is undocumented for checkouts of the same second: all
  // requests have to agree on the newest
  const newest = open.toSorted(
    (a, b) => b.created - a.created || (a.id < b.id ? 1 : -1),
  )[0];
  if (!organization || newest?.id !== id) {
    throw new APIError("CONFLICT", {
      code: "CHECKOUT_CONFLICT" satisfies ApiErrorCode,
      message:
        "Another checkout was just started for this workspace. If you have it open, continue there. Otherwise, try again to replace it.",
    });
  }

  // Before the list, or a checkout paid in between would be missed
  await expireCheckouts(
    stripeClient,
    open.filter((session) => session.id !== id),
  );
  for await (const { status } of stripeClient.subscriptions.list({
    customer,
    status: "all",
    limit: 100,
  })) {
    // `incomplete` counts: its first payment can still succeed
    if (status !== "canceled" && status !== "incomplete_expired") {
      throw new APIError("CONFLICT", {
        code: "SUBSCRIPTION_EXISTS" satisfies ApiErrorCode,
        message:
          "This workspace already has a subscription or a pending payment. Check the billing portal, or reload the page in a few minutes.",
      });
    }
  }
}

/** The customer's open subscription checkouts. Each stays open for up to a day. */
export async function listOpenSubscriptionCheckouts(
  stripeClient: Stripe,
  customer: string,
) {
  const sessions = await Array.fromAsync(
    stripeClient.checkout.sessions.list({
      customer,
      status: "open",
      limit: 100,
    }),
  );
  return sessions.filter(({ mode }) => mode === "subscription");
}

/**
 * Makes sure that nobody can pay these checkouts any more. One can have been paid by
 * now, so look for subscriptions afterwards.
 */
export async function expireCheckouts(
  stripeClient: Stripe,
  sessions: Stripe.Checkout.Session[],
) {
  for (const { id } of sessions) {
    try {
      await stripeClient.checkout.sessions.expire(id);
    } catch (error) {
      // Stripe refuses if it was paid, or expired by another request
      const { status } = await stripeClient.checkout.sessions.retrieve(id);
      if (status !== "complete" && status !== "expired") throw error;
    }
  }
}

/**
 * Refuses the plugin's option to schedule a switch for the end of the period, which
 * takes effect without Stripe's page that shows the price. See ADR-0026.
 */
export function refuseScheduledSwitch(ctx: GenericEndpointContext) {
  if (ctx.path === "/subscription/upgrade" && ctx.body?.scheduleAtPeriodEnd) {
    throw new APIError("BAD_REQUEST", {
      code: "SCHEDULED_SWITCH_NOT_ALLOWED",
      message: "A plan switch needs confirmation on Stripe's page",
    });
  }
}

/**
 * Replaces an error of Stripe that the plugin passes on from an upgrade or switch,
 * such as a price that the customer portal does not offer. Its text is for the
 * operator, so it goes to the log.
 *
 * Codes of the plugin and of this app are in upper case. Stripe's are in lower
 * case, or missing.
 */
export function replaceStripeError(
  ctx: GenericEndpointContext,
  returned: unknown,
) {
  if (ctx.path !== "/subscription/upgrade" || !isAPIError(returned)) return;
  if (/^[A-Z]/.test(returned.body?.code ?? "")) return;

  ctx.context.logger.error(`Stripe upgrade failed: ${returned.message}`);
  throw new APIError("BAD_REQUEST", {
    code: "STRIPE_UPGRADE_FAILED" satisfies ApiErrorCode,
    message:
      "Stripe could not open this plan. Your plan has not changed. Try again later, or contact support.",
  });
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
export function requireOrganizationCustomer(ctx: GenericEndpointContext) {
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
      message: "Only workspaces can have a subscription",
    });
  }
}
