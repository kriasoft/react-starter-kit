/**
 * @file Billing through Better Auth's Stripe plugin: what is for sale, and the
 * rules the plugin does not enforce. See docs/billing/.
 */

import { stripe, type StripePlan } from "@better-auth/stripe";
import { type PlanName, PRO_TRIAL_DAYS } from "@repo/core";
import type { Database } from "@repo/db";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, isAPIError } from "better-auth/api";
import Stripe from "stripe";

import type { Env } from "./env";
import { formatError } from "./format-error";
import { canManageOrgBilling, findMemberRole } from "./membership";
import { syncSubscriptionFromEvent } from "./subscription-sync";

export type StripeEnv = Pick<
  Env,
  | "STRIPE_SECRET_KEY"
  | "STRIPE_WEBHOOK_SECRET"
  | "STRIPE_STARTER_PRICE_ID"
  | "STRIPE_PRO_PRICE_ID"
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
    STRIPE_PRO_PRICE_ID: proPriceId,
    STRIPE_SECRET_KEY: secretKey,
  } = env;

  if (!secretKey && !webhookSecret && !starterPriceId && !proPriceId) {
    return undefined;
  }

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

  const plans: PaidPlan[] = [
    {
      name: "starter",
      priceId: starterPriceId,
    },
    {
      name: "pro",
      priceId: proPriceId,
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

/**
 * The config with a Stripe client, or undefined while billing is off. Shared by the
 * plugin, `organizationHooks()` and `billing.end`.
 */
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
  // and answer 200 if that fails. This one only checks the signature. Callbacks such
  // as `onSubscriptionUpdate` therefore never run. See ADR-0028.
  const { stripeWebhook } = stripe({
    ...credentials,
    onEvent: async (event) => {
      try {
        await syncSubscriptionFromEvent(db, settings, event);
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
      // Runs after authorization, and only when the plugin is about to open a
      // new checkout: changing the plan of a subscription returns earlier.
      getCheckoutSessionParams: async ({ subscription }, _, ctx) => {
        // The plugin changes the plan of an active or trialing subscription
        // before this point. Any other named one can belong to an earlier
        // Stripe customer, which the check below would miss.
        if (ctx.body.subscriptionId) {
          throw new APIError("BAD_REQUEST", {
            code: "SUBSCRIPTION_NOT_ACTIVE",
            message: "Only an active subscription can change its plan",
          });
        }
        await refuseSecondSubscription(
          db,
          settings.client,
          subscription.referenceId,
        );
        return {};
      },
    },
    organization: { enabled: true },
  });
  return [{ ...plugin, endpoints: { ...plugin.endpoints, stripeWebhook } }];
}

/**
 * Keeps an organization from paying twice. The plugin opens a second checkout if
 * the existing subscription is neither active nor trialing, or if its webhook has
 * not arrived. This function therefore asks Stripe, and a failed request aborts
 * the checkout.
 *
 * Two requests at the same moment can still open one checkout each, see
 * docs/billing/checkout.md.
 */
async function refuseSecondSubscription(
  db: Database,
  stripeClient: Stripe,
  organizationId: string,
) {
  // The checkout is for the organization's customer. The subscription row can
  // name an older one, because the plugin reuses the row of an abandoned checkout.
  const organization = await db.query.organization.findFirst({
    columns: { stripeCustomerId: true },
    where: { id: organizationId },
  });
  const customer = organization?.stripeCustomerId;
  if (!customer) throw new Error("Checkout without a Stripe customer");

  // Before the list, or a checkout paid in between would be missed
  await expireSubscriptionCheckouts(stripeClient, customer);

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
 * Expires the subscription checkouts a customer could still pay: each stays open
 * for a day, even after a newer one. Call it before looking for subscriptions, or
 * one paid in between is missed. Throws if one is paid before it can be expired.
 */
export async function expireSubscriptionCheckouts(
  stripeClient: Stripe,
  customer: string,
) {
  for await (const { id, mode } of stripeClient.checkout.sessions.list({
    customer,
    status: "open",
    limit: 100,
  })) {
    if (mode === "subscription") {
      await stripeClient.checkout.sessions.expire(id);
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
    code: "STRIPE_UPGRADE_FAILED",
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
      message: "Only organizations can have a subscription",
    });
  }
}
