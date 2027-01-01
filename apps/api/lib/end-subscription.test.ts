/**
 * @file `billing.end` cancels only the paid, non-renewing subscription the user
 * saw, and moves no money. See ADR-0027.
 */

import {
  member,
  organization,
  subscription,
  user,
  type NewSubscription,
} from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { billingRouter } from "../routers/billing";
import type { AuthEnv } from "./auth";
import type { TRPCContext } from "./context";
import { createCallerFactory } from "./trpc";

const { db, reset, close } = await createTestDatabase();

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>());
vi.stubGlobal("fetch", fetchMock);

// Vitest loads Stripe's build for Node, which would bypass the stubbed `fetch`
vi.mock(import("stripe"), async (importOriginal) => {
  const original = await importOriginal();
  class FetchStripe extends original.default {
    constructor(key: string, config?: Stripe.StripeConfig) {
      super(key, {
        ...config,
        httpClient: original.default.createFetchHttpClient(fetchMock),
      });
    }
  }
  return { ...original, default: FetchStripe as typeof original.default };
});

const env: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  EMAIL_FROM: "noreply@example.com",
  STRIPE_SECRET_KEY: "sk_test",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_STARTER_PRICE_ID: "price_starter",
  STRIPE_PRO_MONTHLY_PRICE_ID: "price_pro",
};

const createCaller = createCallerFactory(billingRouter);

const now = () => Math.floor(Date.now() / 1000);
const DAY = 24 * 60 * 60;
const PERIOD_END = now() + 10 * DAY;
const toIso = (seconds: number) => new Date(seconds * 1000).toISOString();

const item = () => ({
  id: "si_1",
  quantity: 1,
  current_period_start: PERIOD_END - 30 * DAY,
  current_period_end: PERIOD_END,
  price: {
    id: "price_pro",
    recurring: { interval: "month", usage_type: "licensed" },
  },
});

/** A paid subscription that ends with its period. */
const fakeSubscription = (id: string, customer = "cus_1") => ({
  id,
  object: "subscription",
  customer,
  created: PERIOD_END - 30 * DAY,
  status: "active",
  cancel_at_period_end: true,
  cancel_at: null as number | null,
  canceled_at: now() - DAY,
  ended_at: null as number | null,
  trial_start: null,
  trial_end: null,
  metadata: {},
  schedule: null as string | null,
  pending_update: null as object | null,
  latest_invoice: "in_1",
  items: { object: "list", data: [item()], has_more: false },
});

type FakeSubscription = ReturnType<typeof fakeSubscription>;

interface StripeRequest {
  method: string;
  path: string;
  /** From the query and the body: the SDK decides where DELETE puts them. */
  params: Record<string, string>;
}

const stripeError = (status: number, code?: string) =>
  Response.json(
    { error: { type: "invalid_request_error", code, message: "Refused" } },
    { status, headers: { "stripe-should-retry": "false" } },
  );

/** The part of Stripe's API that ending a subscription uses. */
function createFakeStripe() {
  const subscriptions = new Map<string, FakeSubscription>();
  const latestInvoice = { id: "in_1", status: "paid" };
  const invoiceItems: { id: string; customer: string }[] = [];
  const openInvoices: { id: string; subscription: string }[] = [];
  const requests: StripeRequest[] = [];

  function cancel(sub: FakeSubscription) {
    sub.status = "canceled";
    sub.canceled_at = sub.ended_at = now();
  }

  const handle = async (...[input, init]: Parameters<typeof fetch>) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    const path = url.pathname.replace("/v1", "");
    const params = Object.fromEntries([
      ...url.searchParams,
      ...new URLSearchParams(String(init?.body ?? "")),
    ]);
    requests.push({ method, path, params });

    const id = /^\/subscriptions\/(\w+)$/.exec(path)?.[1];
    if (id) {
      const sub = subscriptions.get(id);
      if (!sub) return stripeError(404, "resource_missing");
      if (method === "DELETE") {
        if (sub.status === "canceled") {
          return stripeError(404, "resource_missing");
        }
        cancel(sub);
        return Response.json(sub);
      }
      if (method === "GET") {
        const expanded = Object.values(params).includes("latest_invoice");
        return Response.json({
          ...sub,
          latest_invoice: expanded ? latestInvoice : sub.latest_invoice,
        });
      }
    }
    if (method === "GET" && path === "/invoiceitems") {
      return Response.json({
        object: "list",
        data: invoiceItems.filter(
          (entry) => entry.customer === params.customer,
        ),
        has_more: false,
      });
    }
    if (method === "GET" && path === "/invoices" && params.status === "open") {
      return Response.json({
        object: "list",
        data: openInvoices.filter(
          (invoice) => invoice.subscription === params.subscription,
        ),
        has_more: false,
      });
    }
    throw new Error(`Unexpected request to Stripe: ${method} ${path}`);
  };

  return {
    subscriptions,
    latestInvoice,
    invoiceItems,
    openInvoices,
    requests,
    handle,
    cancel,
    add(id: string, customer?: string) {
      const sub = fakeSubscription(id, customer);
      subscriptions.set(id, sub);
      return sub;
    },
    /** Every request that could change something. */
    writes: () => requests.filter(({ method }) => method !== "GET"),
  };
}

type FakeStripe = ReturnType<typeof createFakeStripe>;

let stripe: FakeStripe;
/** `sub_1` in the fake, the one to end. */
let sub: FakeSubscription;
let userId: string;
let organizationId: string;

async function insertOrganization(slug: string, stripeCustomerId: string) {
  const [row] = await db
    .insert(organization)
    .values({ name: slug, slug, stripeCustomerId })
    .returning();
  return row.id;
}

async function insertSubscription(values: Partial<NewSubscription> = {}) {
  await db.insert(subscription).values({
    referenceId: organizationId,
    plan: "pro",
    status: "active",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    cancelAtPeriodEnd: true,
    periodEnd: new Date(PERIOD_END * 1000),
    ...values,
  });
}

async function findRow(stripeSubscriptionId = "sub_1") {
  const [row] = await db
    .select()
    .from(subscription)
    .where(eq(subscription.stripeSubscriptionId, stripeSubscriptionId));
  return row;
}

afterAll(close);
beforeEach(async () => {
  await reset();
  stripe = createFakeStripe();
  sub = stripe.add("sub_1");
  fetchMock.mockReset().mockImplementation(stripe.handle);
  [{ id: userId }] = await db
    .insert(user)
    .values({ name: "Alex", email: "alex@example.com", emailVerified: true })
    .returning();
  organizationId = await insertOrganization("acme", "cus_1");
  await db.insert(member).values({ userId, organizationId, role: "owner" });
  await insertSubscription();
});

// Only what the router reads
function caller(contextEnv: object = env) {
  return createCaller({
    session: { userId },
    user: { id: userId },
    req: new Request("http://localhost"),
    db,
    env: contextEnv,
  } as unknown as TRPCContext);
}

const NOT_SETTLED = {
  code: "PRECONDITION_FAILED",
  reason: "SUBSCRIPTION_NOT_SETTLED",
};

const end = ({
  stripeSubscriptionId = "sub_1",
  expectedCancelAt = PERIOD_END,
  contextEnv = env as object,
} = {}) =>
  caller(contextEnv).end({
    organizationId,
    stripeSubscriptionId,
    expectedCancelAt: toIso(expectedCancelAt),
  });

/** Refused, and nothing changed in Stripe or in the database. */
async function expectRefusal(
  promise: Promise<unknown>,
  refusal: { code: string; reason: string },
) {
  const before = await db.select().from(subscription);
  await expect(promise).rejects.toMatchObject(refusal);
  expect(stripe.writes()).toEqual([]);
  expect(await db.select().from(subscription)).toEqual(before);
}

describe("billing.end", () => {
  it("cancels without money moving, and frees the plan at once", async () => {
    // No reason to refuse: left from an earlier subscription
    stripe.openInvoices.push({ id: "in_0", subscription: "sub_0" });
    await end();

    expect(stripe.writes()).toEqual([
      {
        method: "DELETE",
        path: "/subscriptions/sub_1",
        params: { invoice_now: "false", prorate: "false" },
      },
    ]);
    expect(await findRow()).toMatchObject({
      status: "canceled",
      endedAt: new Date(sub.ended_at! * 1000),
    });
    await expect(
      caller().subscription({ organizationId }),
    ).resolves.toMatchObject({ plan: "free", subscription: null });
  });

  it("works with `cancel_at` instead of `cancel_at_period_end`", async () => {
    sub.cancel_at_period_end = false;
    sub.cancel_at = PERIOD_END;

    await end();

    expect(stripe.writes()).toHaveLength(1);
    expect(await findRow()).toMatchObject({ status: "canceled" });
  });

  it.each([
    ["member", "BILLING_ROLE_REQUIRED"],
    ["outsider", "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION"],
  ])("is refused to a %s", async (role, reason) => {
    if (role === "member") await db.update(member).set({ role });
    else await db.delete(member);

    await expectRefusal(end(), { code: "FORBIDDEN", reason });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is refused for another organization's subscription", async () => {
    const other = await insertOrganization("globex", "cus_2");
    stripe.add("sub_2", "cus_2");
    await insertSubscription({
      referenceId: other,
      stripeCustomerId: "cus_2",
      stripeSubscriptionId: "sub_2",
    });

    await expectRefusal(end({ stripeSubscriptionId: "sub_2" }), NOT_SETTLED);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each<[string, () => void, number?]>([
    [
      "renewal is back on",
      () => {
        sub.cancel_at_period_end = false;
      },
    ],
    [
      "it renews before it ends",
      () => {
        sub.cancel_at_period_end = false;
        sub.cancel_at = PERIOD_END + DAY;
      },
      PERIOD_END + DAY,
    ],
    ["the user saw another end", () => {}, PERIOD_END - DAY],
  ])("is refused when %s", async (_, change, expectedCancelAt) => {
    change();
    await expectRefusal(end({ expectedCancelAt }), NOT_SETTLED);
  });

  it.each<[string, () => void]>([
    ...["trialing", "past_due", "unpaid", "paused"].map(
      (status): [string, () => void] => [
        `it is ${status}`,
        () => {
          sub.status = status;
        },
      ],
    ),
    [
      "the latest invoice is not paid",
      () => {
        stripe.latestInvoice.status = "open";
      },
    ],
    [
      "an older invoice is open",
      () => {
        stripe.openInvoices.push({ id: "in_0", subscription: "sub_1" });
      },
    ],
    [
      "an item awaits its invoice",
      () => {
        stripe.invoiceItems.push({ id: "ii_1", customer: "cus_1" });
      },
    ],
    [
      "it bills usage",
      () => {
        sub.items.data[0]!.price.recurring.usage_type = "metered";
      },
    ],
    [
      "it has a schedule",
      () => {
        sub.schedule = "sub_sched_1";
      },
    ],
    [
      "a change awaits payment",
      () => {
        sub.pending_update = { expires_at: PERIOD_END };
      },
    ],
  ])("is refused while %s", async (_, change) => {
    change();
    await expectRefusal(end(), NOT_SETTLED);
  });

  it("reconciles one that ended already, and leaves its replacement", async () => {
    stripe.cancel(sub);
    stripe.add("sub_2").cancel_at_period_end = false;
    await insertSubscription({
      stripeSubscriptionId: "sub_2",
      cancelAtPeriodEnd: false,
    });
    const replacement = await findRow("sub_2");

    await end();

    expect(stripe.writes()).toEqual([]);
    expect(await findRow()).toMatchObject({
      status: "canceled",
      endedAt: new Date(sub.ended_at! * 1000),
    });
    expect(await findRow("sub_2")).toEqual(replacement);
  });

  it.each([
    ["before", "active"],
    ["after", "canceled"],
  ])("can be retried if Stripe fails %s canceling", async (_, status) => {
    let attempts = 0;
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method !== "DELETE") return stripe.handle(input, init);
      attempts++;
      if (attempts > 1) return stripe.handle(input, init);
      if (status === "canceled") stripe.cancel(sub);
      throw new TypeError("fetch failed");
    });

    await expect(end()).rejects.toThrow();
    expect(attempts).toBe(1); // The SDK does not repeat it after the checks
    expect(sub.status).toBe(status);
    expect(await findRow()).toMatchObject({ status: "active", endedAt: null });

    await end();
    expect(await findRow()).toMatchObject({ status: "canceled" });
  });

  it("is refused while billing is off", async () => {
    await expectRefusal(end({ contextEnv: {} }), {
      code: "PRECONDITION_FAILED",
      reason: "BILLING_DISABLED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
