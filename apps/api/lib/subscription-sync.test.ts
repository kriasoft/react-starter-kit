/**
 * @file A Stripe webhook that fails is answered with an error, so that Stripe sends
 * it again. Whatever arrives, the row ends up as the subscription is in Stripe now.
 */

import {
  member,
  organization,
  subscription,
  user,
  type NewSubscription,
} from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { sql } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "./app";
import { createAuth, type AuthEnv } from "./auth";
import { findOrganizationPlan } from "./plans";
import { getSignInBody } from "./testing";

const { db, reset, close } = await createTestDatabase();

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>());

// Vitest loads Stripe's build for Node, which sends requests without `fetch`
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
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_annual",
};

const auth = createAuth(db, env);
const app = createApp(() => ({ db, auth }));

const PERIOD_START = 1_800_000_000;
const PERIOD_END = PERIOD_START + 30 * 24 * 60 * 60;

/** A subscription as Stripe has it. A checkout names the row it was started for. */
const fakeSubscription = (id: string, rowId?: string) => ({
  id,
  object: "subscription",
  customer: "cus_1",
  created: PERIOD_START,
  status: "active",
  cancel_at_period_end: false,
  cancel_at: null as number | null,
  canceled_at: null as number | null,
  ended_at: null as number | null,
  trial_start: null as number | null,
  trial_end: null as number | null,
  schedule: null as string | null,
  metadata: (rowId
    ? { subscriptionId: rowId, referenceId: organizationId }
    : {}) as Record<string, string>,
  items: {
    object: "list",
    data: [
      {
        id: "si_1",
        quantity: 1,
        current_period_start: PERIOD_START,
        current_period_end: PERIOD_END,
        price: { id: "price_pro", recurring: { interval: "month" } },
      },
    ],
  },
});

type FakeSubscription = ReturnType<typeof fakeSubscription>;

/** What Stripe has now, by ID. Events can carry an older copy. */
const inStripe = new Map<string, FakeSubscription>();
let organizationId: string;

afterAll(close);
beforeEach(async () => {
  await reset();
  inStripe.clear();
  fetchMock.mockReset().mockImplementation(async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const found = inStripe.get(pathname.replace("/v1/subscriptions/", ""));
    if (!found) throw new Error(`Unexpected request to Stripe: ${pathname}`);
    return Response.json(found);
  });
  [{ id: organizationId }] = await db
    .insert(organization)
    .values({ name: "Acme", slug: "acme", stripeCustomerId: "cus_1" })
    .returning();
});

function addToStripe(id: string, rowId?: string) {
  const sub = fakeSubscription(id, rowId);
  inStripe.set(id, sub);
  return sub;
}

async function insertRow(values: Partial<NewSubscription> = {}) {
  const [row] = await db
    .insert(subscription)
    .values({
      referenceId: organizationId,
      plan: "pro",
      stripeCustomerId: "cus_1",
      ...values,
    })
    .returning();
  return row;
}

const findRows = () =>
  db.select().from(subscription).orderBy(subscription.stripeSubscriptionId);

const EVENT_TYPES = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const;
type EventType = (typeof EVENT_TYPES)[number];

/** Sends a signed event to the endpoint, with the subscription as it was then. */
async function deliver(type: EventType, sub: FakeSubscription) {
  const object =
    type === "checkout.session.completed"
      ? {
          object: "checkout.session",
          mode: "subscription",
          customer: sub.customer,
          subscription: sub.id,
          client_reference_id: sub.metadata.referenceId,
          metadata: sub.metadata,
        }
      : sub;
  return send({ id: "evt_1", object: "event", type, data: { object } });
}

async function send(event: object) {
  const payload = JSON.stringify(event);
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

/** Every query of the table fails until the returned function is called. */
async function breakDatabase() {
  await db.execute(sql`alter table subscription rename to subscription_broken`);
  return () =>
    db.execute(sql`alter table subscription_broken rename to subscription`);
}

it.each<[EventType, "checkout" | "row" | "none", string]>([
  ["checkout.session.completed", "checkout", "active"],
  ["customer.subscription.created", "none", "active"],
  ["customer.subscription.updated", "row", "past_due"],
  ["customer.subscription.deleted", "row", "canceled"],
])("%s is retried after the database fails", async (type, before, status) => {
  let rowId: string | undefined;
  if (before === "checkout") rowId = (await insertRow()).id;
  if (before === "row") {
    await insertRow({ stripeSubscriptionId: "sub_1", status: "active" });
  }
  const sub = addToStripe("sub_1", rowId);
  sub.status = status;

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const repair = await breakDatabase();
  const failed = await deliver(type, sub);
  await repair();
  expect(failed.status).toBe(400);
  // For the operator: which event, and why
  expect(log.mock.lastCall?.join(" ")).toMatch(
    /Stripe webhook failed.*evt_1: [^]*Caused by: .*"subscription" does not exist/,
  );
  log.mockRestore();

  expect((await deliver(type, sub)).status).toBe(200);
  expect(await findRows()).toMatchObject([
    {
      stripeSubscriptionId: "sub_1",
      referenceId: organizationId,
      status,
      createdAt: new Date(sub.created * 1000),
    },
  ]);
});

it("is retried after Stripe fails", async () => {
  await insertRow({ stripeSubscriptionId: "sub_1", status: "active" });
  const sub = addToStripe("sub_1");
  sub.status = "canceled";
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: { type: "api_error" } }, { status: 500 }),
  );

  expect((await deliver("customer.subscription.updated", sub)).status).toBe(
    400,
  );
  expect(fetchMock).toHaveBeenCalledOnce(); // Holds a lock, so leaves it to Stripe

  expect((await deliver("customer.subscription.updated", sub)).status).toBe(
    200,
  );
  expect(await findRows()).toMatchObject([{ status: "canceled" }]);
});

it.each<EventType>([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
])("%s that arrives late brings back nothing old", async (type) => {
  const { id } = await insertRow({ stripeSubscriptionId: "sub_1" });
  const sub = addToStripe("sub_1", id);
  const stale = structuredClone(sub);
  sub.status = "canceled";
  sub.ended_at = PERIOD_START + 60;
  await deliver("customer.subscription.deleted", sub);

  expect((await deliver(type, stale)).status).toBe(200);
  expect(await findRows()).toMatchObject([
    { id, status: "canceled", endedAt: new Date(sub.ended_at * 1000) },
  ]);
});

it.each([
  // The plugin starts the second checkout from the row of the first
  ["of the same checkout row", true],
  ["of the same customer", false],
])(
  "a late event leaves the row %s to a newer subscription",
  async (_, isNamed) => {
    const { id } = await insertRow();
    const old = addToStripe("sub_1", isNamed ? id : undefined);
    old.status = "canceled";
    await deliver("checkout.session.completed", addToStripe("sub_2", id));

    expect((await deliver("customer.subscription.updated", old)).status).toBe(
      200,
    );
    expect(await findRows()).toMatchObject([
      { stripeSubscriptionId: "sub_1", status: "canceled" },
      { stripeSubscriptionId: "sub_2", status: "active", id },
    ]);
  },
);

it("takes only the pending row its checkout started from", async () => {
  const other = await insertRow();
  const { id } = await insertRow();
  const [{ id: otherOrganizationId }] = await db
    .insert(organization)
    .values({ name: "Globex", slug: "globex" })
    .returning();
  const foreign = await insertRow({ referenceId: otherOrganizationId });
  const sub = addToStripe("sub_2");
  sub.metadata.subscriptionId = foreign.id;

  await deliver("checkout.session.completed", addToStripe("sub_1", id));
  await deliver("customer.subscription.created", sub);

  const rows = await findRows();
  expect(rows).toHaveLength(4);
  expect(rows).toContainEqual(other);
  expect(rows).toContainEqual(foreign);
  expect(rows).toContainEqual(
    expect.objectContaining({ id, stripeSubscriptionId: "sub_1" }),
  );
});

it.each(["incomplete", "incomplete_expired"])(
  "a new subscription that is %s leaves the row of its checkout free",
  async (status) => {
    const row = await insertRow();
    const sub = addToStripe("sub_1", row.id);
    sub.status = status;

    const response = await deliver("customer.subscription.created", sub);
    expect(response.status).toBe(200);
    expect(await findRows()).toEqual([row]);
  },
);

it("a subscription with a row follows Stripe even to incomplete_expired", async () => {
  await insertRow({ stripeSubscriptionId: "sub_1" });
  const sub = addToStripe("sub_1");
  sub.status = "incomplete_expired";

  await deliver("customer.subscription.updated", sub);
  expect(await findRows()).toMatchObject([{ status: "incomplete_expired" }]);
});

// The test database has one connection, so this only shows that Stripe is asked inside
// the transaction, not that the lock makes another connection wait
it("of two events at once, the one with the older answer does not win", async () => {
  await insertRow({ stripeSubscriptionId: "sub_1", status: "active" });
  const sub = addToStripe("sub_1");
  fetchMock.mockImplementationOnce(async () => {
    const answer = Response.json(sub);
    sub.status = "canceled";
    // Time for the other to finish, if nothing made it wait
    await new Promise((resolve) => setTimeout(resolve, 200));
    return answer;
  });

  const responses = await Promise.all([
    deliver("customer.subscription.updated", sub),
    deliver("customer.subscription.deleted", sub),
  ]);

  expect(responses.map(({ status }) => status)).toEqual([200, 200]);
  expect(await findRows()).toMatchObject([{ status: "canceled" }]);
});

it("writes every field", async () => {
  const sub = addToStripe("sub_1");
  const [item] = sub.items.data;
  item!.price = { id: "price_annual", recurring: { interval: "year" } };
  item!.quantity = 3;
  // Such as an add-on, which is none of our plans
  const addOn = structuredClone(item!);
  addOn.price = { id: "price_other", recurring: { interval: "month" } };
  addOn.quantity = 1;
  sub.items.data.unshift(addOn);
  Object.assign(sub, {
    status: "trialing",
    trial_start: PERIOD_START + 1,
    trial_end: PERIOD_START + 2,
    cancel_at_period_end: true,
    cancel_at: PERIOD_START + 3,
    canceled_at: PERIOD_START + 4,
    ended_at: PERIOD_START + 5,
    schedule: "sub_sched_1",
  });

  await deliver("customer.subscription.created", sub);

  const at = (seconds: number) => new Date((PERIOD_START + seconds) * 1000);
  expect(await findRows()).toEqual([
    {
      id: expect.any(String),
      createdAt: at(0),
      updatedAt: expect.any(Date),
      referenceId: organizationId,
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      plan: "pro",
      billingInterval: "year",
      seats: 3,
      status: "trialing",
      periodStart: at(0),
      periodEnd: new Date(PERIOD_END * 1000),
      trialStart: at(1),
      trialEnd: at(2),
      cancelAtPeriodEnd: true,
      cancelAt: at(3),
      canceledAt: at(4),
      endedAt: at(5),
      stripeScheduleId: "sub_sched_1",
    },
  ]);
});

it("updates the plan and the cancellation of a live one", async () => {
  await insertRow({
    stripeSubscriptionId: "sub_1",
    status: "active",
    plan: "starter",
  });
  const sub = addToStripe("sub_1");
  const stale = structuredClone(sub);
  stale.items.data[0]!.price.id = "price_starter";
  sub.cancel_at_period_end = true;

  await deliver("customer.subscription.updated", stale);
  expect(await findRows()).toMatchObject([
    { plan: "pro", status: "active", cancelAtPeriodEnd: true },
  ]);
});

it("an older subscription that arrives late does not decide the plan", async () => {
  const older = addToStripe("sub_1");
  older.items.data[0]!.price.id = "price_starter";
  older.items.data[0]!.current_period_start += 120; // Renewed since
  const newer = addToStripe("sub_2");
  newer.created += 60;

  await deliver("customer.subscription.created", newer);
  await deliver("customer.subscription.created", older);
  expect(await findRows()).toHaveLength(2);
  expect(await findOrganizationPlan(db, organizationId)).toMatchObject({
    plan: "pro",
  });
});

it("does not forget a used trial", async () => {
  const trial = {
    trialStart: new Date(PERIOD_START * 1000),
    trialEnd: new Date(PERIOD_END * 1000),
  };
  await insertRow({ stripeSubscriptionId: "sub_1", ...trial });

  await deliver("customer.subscription.updated", addToStripe("sub_1"));
  expect(await findRows()).toMatchObject([{ status: "active", ...trial }]);
});

it("activates a checkout of a customer the organization did not keep", async () => {
  const { id } = await insertRow();
  const sub = addToStripe("sub_1", id);
  sub.customer = "cus_other";

  await deliver("checkout.session.completed", sub);
  expect(await findRows()).toMatchObject([{ id, status: "active" }]);
});

it("finds the organization by its customer if the metadata is not ours", async () => {
  await insertRow({ stripeSubscriptionId: "sub_1", status: "active" });
  const sub = addToStripe("sub_1");
  sub.metadata.referenceId = "invoice-123";
  sub.status = "canceled";

  await deliver("customer.subscription.deleted", sub);
  expect(await findRows()).toMatchObject([{ status: "canceled" }]);
});

it("refuses to choose between the customer's organization and another named in metadata", async () => {
  const [other] = await db
    .insert(organization)
    .values({ name: "Globex", slug: "globex" })
    .returning();
  const sub = addToStripe("sub_1");
  sub.metadata.referenceId = other.id;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = await deliver("customer.subscription.created", sub);
  log.mockRestore();
  expect(response.status).toBe(400);
  expect(await findRows()).toEqual([]);
});

it("rolls back a change to a subscription recorded for another organization", async () => {
  const [other] = await db
    .insert(organization)
    .values({ name: "Globex", slug: "globex" })
    .returning();
  const row = await insertRow({
    referenceId: other.id,
    stripeSubscriptionId: "sub_1",
    status: "active",
  });
  const sub = addToStripe("sub_1");
  sub.status = "canceled";
  const log = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = await deliver("customer.subscription.deleted", sub);
  log.mockRestore();
  expect(response.status).toBe(400);
  expect(await findRows()).toEqual([row]);
});

it("keeps the plan if its price is no longer offered", async () => {
  await insertRow({ stripeSubscriptionId: "sub_1", plan: "starter" });
  const sub = addToStripe("sub_1");
  sub.items.data[0]!.price.id = "price_old";
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  await deliver("customer.subscription.updated", sub);
  expect(await findRows()).toMatchObject([
    { plan: "starter", status: "active" },
  ]);
  // It can also be missing from the environment, and then the plan is wrong
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    `Subscription sub_1 of ${organizationId}: its price is none of our plans`,
  );
  warn.mockRestore();
});

it.each(EVENT_TYPES)(
  "%s is accepted, and ignored, if it is not for us",
  async (type) => {
    const deleted = addToStripe("sub_1", "sub_row");
    deleted.metadata.referenceId = "org_deleted";
    deleted.customer = "cus_deleted";
    expect((await deliver(type, deleted)).status).toBe(200);

    const otherCustomer = addToStripe("sub_2");
    otherCustomer.customer = "cus_other";
    expect((await deliver(type, otherCustomer)).status).toBe(200);

    const checkout = await insertRow();
    const otherPrice = addToStripe("sub_3", checkout.id);
    otherPrice.items.data[0]!.price.id = "price_other";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await deliver(type, otherPrice)).status).toBe(200);
    // It can be a price that somebody forgot to configure
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("sub_3"),
    );
    warn.mockRestore();

    expect(await findRows()).toEqual([checkout]);
  },
);

it("accepts events that are about no subscription", async () => {
  const payment = {
    object: "checkout.session",
    mode: "payment",
    customer: "cus_1",
  };
  for (const [type, object] of [
    ["checkout.session.completed", { ...payment, subscription: null }],
    ["invoice.paid", { object: "invoice", customer: "cus_1" }],
  ] as const) {
    const response = await send({
      id: "evt_1",
      object: "event",
      type,
      data: { object },
    });
    expect(response.status).toBe(200);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it("refuses an event that Stripe did not sign", async () => {
  await insertRow({ stripeSubscriptionId: "sub_1" });
  const sub = addToStripe("sub_1");
  const response = await app.request(
    `${env.APP_ORIGIN}/api/auth/stripe/webhook`,
    {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=forged" },
      body: JSON.stringify({
        id: "evt_1",
        object: "event",
        type: "customer.subscription.updated",
        data: { object: sub },
      }),
    },
    env,
  );
  expect(response.status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("the plugin's own writes", () => {
  async function signUp() {
    const response = await app.request(
      `${env.APP_ORIGIN}/api/auth/sign-in/email-otp`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
        },
        body: JSON.stringify(
          await getSignInBody(auth, "alex@example.com", "Alex"),
        ),
      },
      env,
    );
    const [{ id: userId }] = await db.select({ id: user.id }).from(user);
    await db.insert(member).values({ userId, organizationId, role: "owner" });
    return response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  }

  it("returning from checkout does not undo a webhook that came meanwhile", async () => {
    const cookie = await signUp();
    const { id } = await insertRow();
    const sub = addToStripe("sub_1", id);
    fetchMock.mockImplementationOnce(async () =>
      Response.json({
        id: "cs_1",
        subscription: "sub_1",
        payment_status: "paid",
        metadata: sub.metadata,
      }),
    );
    fetchMock.mockImplementationOnce(async () => {
      const answer = Response.json(sub);
      sub.status = "canceled";
      await deliver("customer.subscription.deleted", sub);
      return answer;
    });

    const response = await app.request(
      `${env.APP_ORIGIN}/api/auth/subscription/success?callbackURL=/acme&checkoutSessionId=cs_1`,
      { headers: { cookie } },
      env,
    );

    expect(response.status).toBe(302);
    expect(await findRows()).toMatchObject([{ id, status: "canceled" }]);
  });

  it("starting another checkout does not undo a webhook that came meanwhile", async () => {
    const cookie = await signUp();
    const { id } = await insertRow({ plan: "starter" });
    const sub = addToStripe("sub_1", id);
    sub.items.data[0]!.price.id = "price_starter";
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/v1/prices/"))
        return Response.json({ id: "price_pro" });
      if (url.includes("/v1/checkout/sessions")) {
        const checkout = {
          object: "checkout.session",
          id: "cs_new",
          customer: sub.customer,
          client_reference_id: organizationId,
          mode: "subscription",
        };
        return Response.json(
          init?.method === "POST"
            ? checkout
            : { object: "list", data: [checkout], has_more: false },
        );
      }
      if (!url.includes("/v1/subscriptions?")) return answer(input, init);
      // The plugin asks once it has read the row, and before it writes
      if (!url.includes("status=all")) {
        await deliver("checkout.session.completed", sub);
      }
      return Response.json({ object: "list", data: [sub], has_more: false });
    });

    const response = await app.request(
      `${env.APP_ORIGIN}/api/auth/subscription/upgrade`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          cookie,
        },
        body: JSON.stringify({
          plan: "pro",
          customerType: "organization",
          referenceId: organizationId,
          successUrl: "/acme",
          cancelUrl: "/acme",
        }),
      },
      env,
    );

    expect(response.status).toBe(409);
    expect(await findRows()).toMatchObject([
      { id, plan: "starter", status: "active" },
    ]);
  });

  it("returning from checkout activates it without a webhook", async () => {
    const cookie = await signUp();
    const { id } = await insertRow();
    const other = await insertRow();
    const sub = addToStripe("sub_1", id);
    fetchMock.mockImplementationOnce(async () =>
      Response.json({
        id: "cs_1",
        subscription: "sub_1",
        payment_status: "paid",
        metadata: sub.metadata,
      }),
    );

    await app.request(
      `${env.APP_ORIGIN}/api/auth/subscription/success?callbackURL=/acme&checkoutSessionId=cs_1`,
      { headers: { cookie } },
      env,
    );
    expect(await findRows()).toMatchObject([{ id, status: "active" }, other]);
  });

  it("leaves Better Auth's schema check on", async () => {
    expect((await auth.$context).checkSchema).toBeDefined();
  });
});
