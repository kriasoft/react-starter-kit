/**
 * @file `billing.end` cancels only the paid, non-renewing subscription the user
 * saw, moves no money, and no later webhook brings it back. See ADR-0027.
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
import Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { billingRouter } from "../routers/billing";
import { createApp } from "./app";
import { createAuth, type AuthEnv } from "./auth";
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
  RESEND_EMAIL_FROM: "noreply@example.com",
  STRIPE_SECRET_KEY: "sk_test",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_STARTER_PRICE_ID: "price_starter",
  STRIPE_PRO_PRICE_ID: "price_pro",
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

/** Refused with `code`, and nothing changed in Stripe or in the database. */
async function expectRefusal(promise: Promise<unknown>, code: string) {
  const before = await db.select().from(subscription);
  await expect(promise).rejects.toMatchObject({ code });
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

  it.each(["member", "outsider"])("is refused to a %s", async (role) => {
    if (role === "member") await db.update(member).set({ role });
    else await db.delete(member);

    await expectRefusal(end(), "FORBIDDEN");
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

    await expectRefusal(
      end({ stripeSubscriptionId: "sub_2" }),
      "PRECONDITION_FAILED",
    );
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
    await expectRefusal(end({ expectedCancelAt }), "PRECONDITION_FAILED");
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
    await expectRefusal(end(), "PRECONDITION_FAILED");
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
    await expectRefusal(end({ contextEnv: {} }), "PRECONDITION_FAILED");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a late customer.subscription.updated", () => {
  const auth = createAuth(db, env);
  const app = createApp(() => ({ db, auth }));

  async function deliver(snapshot: FakeSubscription) {
    const payload = JSON.stringify({
      id: "evt_1",
      object: "event",
      type: "customer.subscription.updated",
      data: { object: snapshot },
    });
    const signature = await new Stripe(
      "sk_test",
    ).webhooks.generateTestHeaderStringAsync({
      payload,
      secret: env.STRIPE_WEBHOOK_SECRET!,
    });
    return app.request(
      `${env.APP_ORIGIN}/api/auth/stripe/webhook`,
      {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      },
      env,
    );
  }

  it("leaves Better Auth's schema check on", async () => {
    expect((await auth.$context).checkSchema).toBeDefined();
  });

  it("does not bring back an ended subscription", async () => {
    const stale = structuredClone(sub);
    await end();
    const ended = await findRow();
    fetchMock.mockClear();

    expect((await deliver(stale)).status).toBe(200);
    expect(await findRow()).toEqual(ended);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("updates one that is still live", async () => {
    await db.update(subscription).set({ cancelAtPeriodEnd: false });

    expect((await deliver(sub)).status).toBe(200);
    expect(await findRow()).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      endedAt: null,
    });
  });

  it("still lets the plugin reuse the row for another subscription", async () => {
    // As it does for one that names no row, such as one started in the Dashboard
    await db.update(subscription).set({ status: "canceled" });
    expect((await deliver(stripe.add("sub_2"))).status).toBe(200);
    expect(await findRow("sub_2")).toMatchObject({ status: "active" });
  });
});
