/**
 * @file Only organizations are billed, each has a real owner (ADR-0013), a checkout
 * for a second subscription is refused, and the portal confirms a switch (ADR-0026).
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
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { createApp } from "./app";
import { createAuth, type AuthEnv } from "./auth";
import { getSignInBody } from "./testing";

const { db, reset, close } = await createTestDatabase();

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>());
vi.stubGlobal("fetch", fetchMock);

// Vitest loads Stripe's build for Node, which sends requests without `fetch`.
// The one for Workers uses it, so tests must too, or they reach the network.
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

afterAll(close);
beforeEach(async () => {
  await reset();
  fetchMock.mockReset().mockRejectedValue(new Error("No network in tests"));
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
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_annual",
};

const auth = createAuth(db, env);
const app = createApp(() => ({ db, auth }));

async function signIn(path: string, body: object) {
  const send = (cookie: string, method: string, url: string, data?: object) =>
    app.request(
      `${env.APP_ORIGIN}/api/auth${url}`,
      {
        method,
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          cookie,
        },
        body: data && JSON.stringify(data),
      },
      env,
    );
  const response = await send("", "POST", path, body);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const { user } = (await response.json()) as { user: { id: string } };
  return {
    id: user.id,
    request: (method: string, url: string, data?: object) =>
      send(cookie, method, url, data),
  };
}

const signUp = async (email = "owner@example.com") =>
  signIn("/sign-in/email-otp", await getSignInBody(auth, email, "Alex"));

async function insertOrganizationWithMember(userId: string, role = "owner") {
  const [{ id }] = await db
    .insert(organization)
    .values({ name: "Acme", slug: "acme" })
    .returning();
  await db.insert(member).values({ organizationId: id, userId, role });
  return id;
}

describe("creating an organization", () => {
  const input = { name: "Acme", slug: "acme" };

  it("makes the creator its owner", async () => {
    const alex = await signUp();
    const response = await alex.request("POST", "/organization/create", input);
    expect(response.status).toBe(200);
    expect(await db.query.member.findMany()).toMatchObject([
      { userId: alex.id, role: "owner" },
    ]);
  });

  it("is refused for a guest, whose account is deleted on signing in", async () => {
    const guest = await signIn("/sign-in/anonymous", {});
    const response = await guest.request("POST", "/organization/create", input);
    expect(response.status).toBe(403);
    expect(await db.query.organization.findMany()).toEqual([]);
  });
});

describe("subscription endpoints", () => {
  // Read from the plugin, so that one it adds later is covered as well
  const endpoints = Object.values(
    auth.api as unknown as Record<
      string,
      { path?: string; options?: { method: string } }
    >,
  ).flatMap(({ path, options }) =>
    path?.startsWith("/subscription/") &&
    path !== "/subscription/success" &&
    path !== "/subscription/cancel" // Disabled, see below
      ? [{ path, method: String(options?.method) }]
      : [],
  );

  // Valid but for the customer type, for any of the endpoints
  const body = {
    plan: "pro",
    successUrl: "/",
    cancelUrl: "/",
    returnUrl: "/",
  };

  it("finds the endpoints", () => {
    expect(endpoints.map(({ path }) => path).toSorted()).toEqual([
      "/subscription/billing-portal",
      "/subscription/list",
      "/subscription/restore",
      "/subscription/upgrade",
    ]);
  });

  describe.each(endpoints)("$method $path", ({ method, path }) => {
    const call = (
      api: Awaited<ReturnType<typeof signIn>>,
      params: Record<string, string>,
      query: Record<string, string> = {},
    ) =>
      method === "GET"
        ? api.request(
            method,
            `${path}?${new URLSearchParams({ ...params, ...query })}`,
          )
        : api.request(method, `${path}?${new URLSearchParams(query)}`, {
            ...body,
            ...params,
          });

    it("refuses to bill the user", async () => {
      const alex = await signUp();
      await insertOrganizationWithMember(alex.id);
      const attempts: Record<string, string>[] = [
        {},
        { referenceId: alex.id },
        { customerType: "user" },
        { customerType: "user", referenceId: alex.id },
      ];
      for (const params of attempts) {
        const response = await call(alex, params);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          code: "ORGANIZATION_CUSTOMER_REQUIRED",
        });
      }
      // The user's own ID is not an organization either
      const disguised = await call(alex, {
        customerType: "organization",
        referenceId: alex.id,
      });
      expect(disguised.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("refuses a member who may not manage billing, and outsiders", async () => {
      const alex = await signUp();
      const referenceId = await insertOrganizationWithMember(alex.id, "member");
      const sam = await signUp("sam@example.com");
      for (const api of [alex, sam]) {
        const response = await call(api, {
          customerType: "organization",
          referenceId,
        });
        expect(response.status).toBe(401);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    if (method === "POST") {
      // The plugin reads the body first
      it("does not take the type from the query when the body has another", async () => {
        const alex = await signUp();
        const response = await call(
          alex,
          { customerType: "user" },
          { customerType: "organization" },
        );
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          code: "ORGANIZATION_CUSTOMER_REQUIRED",
        });
      });
    }
  });

  it("lists the organization's subscriptions for its owner", async () => {
    const alex = await signUp();
    const referenceId = await insertOrganizationWithMember(alex.id);
    await db.insert(subscription).values([
      { referenceId, plan: "pro", status: "active" },
      { referenceId: alex.id, plan: "starter", status: "active" },
    ]);
    const query = new URLSearchParams({
      customerType: "organization",
      referenceId,
    });
    const response = await alex.request("GET", `/subscription/list?${query}`);
    expect(await response.json()).toMatchObject([{ plan: "pro" }]);
  });

  it("does not serve the plugin's cancellation, which can delete the row", async () => {
    const alex = await signUp();
    const referenceId = await insertOrganizationWithMember(alex.id);
    await db.insert(subscription).values({
      referenceId,
      plan: "pro",
      status: "past_due",
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
    });
    fetchMock.mockImplementation(async () =>
      Response.json({ id: "sub_1", status: "past_due" }),
    );
    const response = await alex.request("POST", "/subscription/cancel", {
      customerType: "organization",
      referenceId,
      subscriptionId: "sub_1",
      returnUrl: "/",
    });
    expect(response.status).toBe(404);
    expect(await db.query.subscription.findMany()).toHaveLength(1);
  });

  it("lets Stripe return from checkout, whose URL has no customer type", async () => {
    const alex = await signUp();
    const response = await alex.request(
      "GET",
      "/subscription/success?callbackURL=%2Facme%2Fsettings%2Fbilling",
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `${env.APP_ORIGIN}/acme/settings/billing`,
    );
  });

  it("creates no Stripe customer for a new user", async () => {
    const alex = await signUp();
    expect(fetchMock).not.toHaveBeenCalled();
    const [row] = await db.select().from(user).where(eq(user.id, alex.id));
    expect(row.stripeCustomerId).toBeNull();
  });
});

it.each([
  ["plans", { STRIPE_PRO_PRICE_ID: env.STRIPE_STARTER_PRICE_ID }],
  ["intervals", { STRIPE_PRO_ANNUAL_PRICE_ID: env.STRIPE_PRO_PRICE_ID }],
])("refuses to start with the same price for two %s", (_, copied) => {
  expect(() => createAuth(db, { ...env, ...copied })).toThrow(
    "have the same value",
  );
});

describe("upgrading or switching plans", () => {
  /** Stripe with one customer, answering what the endpoint asks for. */
  function stubStripe(stripe: {
    subscriptions?: { id: string; status: string; price?: string }[];
    openSessions?: string[];
  }) {
    const requests: string[] = [];
    let open = stripe.openSessions ?? [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      // One item a page, as Stripe splits long lists
      const list = (data: { id: string }[]) => {
        const after = url.searchParams.get("starting_after");
        const start = data.findIndex(({ id }) => id === after) + 1;
        return Response.json({
          object: "list",
          url: url.pathname,
          data: data.slice(start, start + 1),
          has_more: start + 1 < data.length,
        });
      };
      const request = `${init?.method} ${url.pathname.replace("/v1", "")}`;
      requests.push(request);
      const expired = /^POST \/checkout\/sessions\/(\w+)\/expire$/.exec(
        request,
      );
      if (expired) {
        open = open.filter((id) => id !== expired[1]);
        return Response.json({ id: expired[1] });
      }
      // Another customer's subscriptions and checkouts are not this one's
      const isCustomer = url.searchParams.get("customer") === "cus_1";
      switch (request) {
        case "GET /subscriptions": {
          if (!isCustomer) return list([]);
          // Stripe leaves out canceled ones unless asked for
          const asked = url.searchParams.get("status");
          return list(
            (stripe.subscriptions ?? [])
              .filter(({ status }) =>
                asked
                  ? asked === "all" || asked === status
                  : status !== "canceled",
              )
              .map(({ price = "price_starter", ...subscription }) => ({
                ...subscription,
                items: { data: [{ id: "si_1", price: { id: price } }] },
              })),
          );
        }
        case "GET /checkout/sessions":
          return list(
            isCustomer && url.searchParams.get("status") === "open"
              ? open.map((id) => ({ id, mode: "subscription" }))
              : [],
          );
        case "POST /checkout/sessions":
          return Response.json({
            id: "cs_new",
            url: "https://stripe/checkout",
          });
        case "POST /billing_portal/sessions":
          return Response.json({ id: "bps_1", url: "https://stripe/portal" });
      }
      const price = /^GET \/prices\/(\w+)$/.exec(request);
      if (price) return Response.json({ id: price[1], recurring: {} });
      throw new Error(`Unexpected request to Stripe: ${request}`);
    });
    return requests;
  }

  async function setup(rows: Partial<NewSubscription>[] = []) {
    const alex = await signUp();
    // Other customers before and after, for a lookup that takes any organization
    const insertOther = (slug: string) =>
      db
        .insert(organization)
        .values({ name: slug, slug, stripeCustomerId: `cus_${slug}` });
    await insertOther("before");
    const referenceId = await insertOrganizationWithMember(alex.id);
    await db
      .update(organization)
      .set({ stripeCustomerId: "cus_1" })
      .where(eq(organization.id, referenceId));
    await insertOther("after");
    if (rows.length > 0) {
      await db.insert(subscription).values(
        rows.map((row) => ({
          referenceId,
          plan: "starter",
          stripeCustomerId: "cus_1",
          ...row,
        })),
      );
    }
    return (body: object = {}) =>
      alex.request("POST", "/subscription/upgrade", {
        plan: "pro",
        customerType: "organization",
        referenceId,
        ...body,
      });
  }

  it.each(["active", "trialing", "past_due", "unpaid", "paused", "incomplete"])(
    "is refused while Stripe has a subscription that is %s, whatever is stored",
    async (status) => {
      const requests = stubStripe({ subscriptions: [{ id: "sub_1", status }] });
      const upgrade = await setup();
      const response = await upgrade();
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        code: "SUBSCRIPTION_EXISTS",
      });
      expect(requests).not.toContain("POST /checkout/sessions");
    },
  );

  it("is refused for a named subscription, also of an earlier customer", async () => {
    const requests = stubStripe({});
    const upgrade = await setup([
      {
        stripeSubscriptionId: "sub_1",
        stripeCustomerId: "cus_old",
        status: "past_due",
      },
    ]);
    const response = await upgrade({ subscriptionId: "sub_1" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "SUBSCRIPTION_NOT_ACTIVE",
    });
    expect(requests).not.toContain("POST /checkout/sessions");
  });

  /** What the last POST to this path of Stripe sent. */
  const lastPostParams = (path: string) =>
    new URLSearchParams(
      String(
        fetchMock.mock.calls.findLast(
          ([input, init]) =>
            init?.method === "POST" && String(input).endsWith(path),
        )?.[1]?.body,
      ),
    );

  // The page offers the trial by the same rule
  it.each([
    ["pro", "with the first trial", {}, "14"],
    [
      "pro",
      "without a second trial",
      { trialStart: new Date("2026-01-01"), trialEnd: new Date("2026-01-15") },
      null,
    ],
    ["starter", "without a trial", {}, null],
  ])("checks out %s %s", async (plan, _, trial, days) => {
    stubStripe({});
    const upgrade = await setup([{ status: "canceled", ...trial }]);
    expect((await upgrade({ plan })).status).toBe(200);
    const params = lastPostParams("/checkout/sessions");
    expect(params.get("line_items[0][price]")).toBe(`price_${plan}`);
    expect(params.get("subscription_data[trial_period_days]")).toBe(days);
  });

  it("finds a subscription behind those that ended", async () => {
    stubStripe({
      subscriptions: [
        { id: "sub_1", status: "canceled" },
        { id: "sub_2", status: "past_due" },
      ],
    });
    const upgrade = await setup();
    expect((await upgrade()).status).toBe(409);
  });

  it("checks the organization's customer, not that of an abandoned checkout", async () => {
    stubStripe({ subscriptions: [{ id: "sub_1", status: "past_due" }] });
    const upgrade = await setup([
      { status: "incomplete", stripeCustomerId: "cus_old" },
    ]);
    expect((await upgrade()).status).toBe(409);
  });

  it.each([
    ["list the open checkouts", "GET", "/v1/checkout/sessions?"],
    ["expire one", "POST", "/expire"],
    // The plugin's own request has no status
    ["list the subscriptions", "GET", "status=all"],
  ])("is refused when Stripe does not %s", async (_, method, url) => {
    const upgrade = await setup([{ status: "incomplete" }]);
    const requests = stubStripe({ openSessions: ["cs_old"] });
    const answer = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === method && String(input).includes(url)
        ? Response.json({ error: { message: "Down" } }, { status: 400 })
        : answer!(input, init),
    );
    const response = await upgrade();
    expect(response.ok).toBe(false);
    expect(requests).not.toContain("POST /checkout/sessions");
  });

  it("works after the previous subscriptions ended", async () => {
    stubStripe({
      subscriptions: [
        { id: "sub_1", status: "canceled" },
        { id: "sub_2", status: "incomplete_expired" },
      ],
    });
    const upgrade = await setup([
      { stripeSubscriptionId: "sub_1", status: "canceled" },
    ]);
    const response = await upgrade();
    expect(await response.json()).toMatchObject({
      url: "https://stripe/checkout",
    });
  });

  it("replaces an abandoned checkout, which could otherwise still be paid", async () => {
    const requests = stubStripe({ openSessions: ["cs_old", "cs_older"] });
    const upgrade = await setup([{ status: "incomplete" }]);
    const response = await upgrade();
    expect(await response.json()).toMatchObject({
      url: "https://stripe/checkout",
    });
    expect(requests.filter((request) => request.startsWith("POST"))).toEqual([
      "POST /checkout/sessions/cs_old/expire",
      "POST /checkout/sessions/cs_older/expire",
      "POST /checkout/sessions",
    ]);
    // After the last one expired, so that one paid just now is found
    expect(requests.lastIndexOf("GET /subscriptions")).toBeGreaterThan(
      requests.indexOf("POST /checkout/sessions/cs_older/expire"),
    );
    // Resumed, not added
    const rows = await db.query.subscription.findMany();
    expect(rows).toMatchObject([{ plan: "pro", status: "incomplete" }]);
    // Webhooks find the organization and the row by these, see `subscription-sync.ts`
    const params = lastPostParams("/checkout/sessions");
    for (const metadata of ["metadata", "subscription_data[metadata]"]) {
      expect(params.get(`${metadata}[referenceId]`)).toBe(rows[0]!.referenceId);
      expect(params.get(`${metadata}[subscriptionId]`)).toBe(rows[0]!.id);
    }
  });

  it("checks out the annual price", async () => {
    stubStripe({});
    const upgrade = await setup();
    expect((await upgrade({ annual: true })).status).toBe(200);
    const params = lastPostParams("/checkout/sessions");
    expect(params.get("line_items[0][price]")).toBe("price_annual");
    expect(params.get("subscription_data[trial_period_days]")).toBe("14");
  });

  it.each([
    ["active", "starter", "price_pro", {}],
    ["trialing", "starter", "price_annual", { annual: true }],
    ["active", "pro", "price_annual", { annual: true }],
  ])(
    "has the portal confirm a switch while %s on %s to %s",
    async (status, plan, price, body) => {
      const requests = stubStripe({
        subscriptions: [{ id: "sub_1", status, price: `price_${plan}` }],
      });
      const upgrade = await setup([
        { stripeSubscriptionId: "sub_1", status, plan },
      ]);
      const response = await upgrade(body);
      expect(await response.json()).toMatchObject({
        url: "https://stripe/portal",
      });
      const params = lastPostParams("/billing_portal/sessions");
      const flow = "flow_data[subscription_update_confirm]";
      expect(params.get("flow_data[type]")).toBe("subscription_update_confirm");
      expect(params.get(`${flow}[subscription]`)).toBe("sub_1");
      expect(params.get(`${flow}[items][0][price]`)).toBe(price);
      // Nothing changes before the customer confirms
      expect(requests.filter((request) => request.startsWith("POST"))).toEqual([
        "POST /billing_portal/sessions",
      ]);
    },
  );

  // The billing page tells this refusal by its code, which is the plugin's
  it("refuses a switch to the current price", async () => {
    stubStripe({
      subscriptions: [{ id: "sub_1", status: "active", price: "price_pro" }],
    });
    const upgrade = await setup([
      {
        stripeSubscriptionId: "sub_1",
        status: "active",
        plan: "pro",
        seats: 1,
      },
    ]);
    const response = await upgrade();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "ALREADY_SUBSCRIBED_PLAN",
    });
  });

  it("refuses a switch scheduled for the end of the period", async () => {
    const requests = stubStripe({
      subscriptions: [{ id: "sub_1", status: "active" }],
    });
    const upgrade = await setup([
      { stripeSubscriptionId: "sub_1", status: "active" },
    ]);
    const response = await upgrade({ scheduleAtPeriodEnd: true });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "SCHEDULED_SWITCH_NOT_ALLOWED",
    });
    expect(requests).toEqual([]);
  });

  it.each([
    [undefined, "The subscription update feature is disabled"],
    ["resource_missing", "No such price: 'price_pro'"],
  ])(
    "hides Stripe's own error with code %s, but logs it",
    async (code, message) => {
      stubStripe({ subscriptions: [{ id: "sub_1", status: "active" }] });
      const answer = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input, init) =>
        String(input).endsWith("/billing_portal/sessions")
          ? Response.json(
              { error: { type: "invalid_request_error", code, message } },
              { status: 400 },
            )
          : answer(input, init),
      );
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      onTestFinished(() => log.mockRestore());
      const upgrade = await setup([
        { stripeSubscriptionId: "sub_1", status: "active" },
      ]);
      const response = await upgrade();
      expect(response.status).toBe(400);
      const body = await response.text();
      expect(JSON.parse(body)).toMatchObject({ code: "STRIPE_UPGRADE_FAILED" });
      expect(body).not.toContain(message);
      expect(log.mock.calls.flat().join(" ")).toContain(message);
    },
  );
});
