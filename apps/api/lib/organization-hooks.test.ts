/** @file Naming and deleting an organization, over a fake Stripe API. */

import { member, organization, subscription } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createApp } from "./app";
import { createAuth, type AuthEnv } from "./auth";
import { getSignInBody } from "./testing";

// Vitest loads Stripe's Node build, which would bypass the fake and reach the real
// API. Workers get the build that uses `fetch`.
vi.mock(import("stripe"), async (importOriginal) => {
  const original = await importOriginal();
  const Stripe = original.default;
  class FetchStripe extends Stripe {
    constructor(key: string, config?: ConstructorParameters<typeof Stripe>[1]) {
      super(key, {
        ...config,
        maxNetworkRetries: 0,
        httpClient: Stripe.createFetchHttpClient(fetch),
      });
    }
  }
  return { ...original, default: FetchStripe as typeof Stripe };
});

/** Runs between the plugin's check of a slug and its write. */
const race = vi.hoisted(() => ({ beforeWrite: async () => {} }));
vi.mock(import("./organization-hooks"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    organizationHooks: (...args) => {
      const hooks = original.organizationHooks(...args);
      return {
        ...hooks,
        beforeCreateOrganization: async (data) => {
          await hooks.beforeCreateOrganization(data);
          await race.beforeWrite();
        },
        beforeUpdateOrganization: async (data) => {
          await hooks.beforeUpdateOrganization(data);
          await race.beforeWrite();
        },
      };
    },
  };
});

const { db, reset, close } = await createTestDatabase();

/** What Stripe has for the customer. Completing a checkout creates a subscription. */
const stripe = {
  /** Expired ones stay, so that only the cursor leads to the next page */
  checkouts: [] as string[],
  subscriptions: [] as { id: string; status: string }[],
  /** Paid after it was listed, and before it could be expired */
  paidMeanwhile: undefined as string | undefined,
  isDown: false,
  calls: [] as string[],
};

const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname, searchParams } = new URL(
    input instanceof Request ? input.url : input,
  );
  const method = init?.method ?? "GET";
  stripe.calls.push(`${method} ${pathname}`);
  const error = (status: number) =>
    Response.json(
      { error: { type: "invalid_request_error", message: "Refused" } },
      { status, headers: { "stripe-should-retry": "false" } },
    );
  if (stripe.isDown) return error(500);
  if (pathname === "/v1/checkout/sessions") {
    expect(searchParams.get("customer")).toBe("cus_acme");
    expect(searchParams.get("status")).toBe("open");
    // One per page
    const after = searchParams.get("starting_after");
    const index = after ? stripe.checkouts.indexOf(after) + 1 : 0;
    return Response.json({
      object: "list",
      data: stripe.checkouts
        .slice(index, index + 1)
        .map((id) => ({ id, mode: "subscription" })),
      has_more: index + 1 < stripe.checkouts.length,
      url: pathname,
    });
  }
  if (pathname === "/v1/subscriptions") {
    expect(searchParams.get("customer")).toBe("cus_acme");
    return Response.json({
      object: "list",
      data: stripe.subscriptions.filter(({ status }) =>
        ["all", status].includes(searchParams.get("status")!),
      ),
      has_more: false,
      url: pathname,
    });
  }
  const id = pathname.match(/^\/v1\/checkout\/sessions\/(\w+)/)?.[1];
  if (id && method === "GET") {
    const isOpen = stripe.checkouts.includes(id);
    return Response.json({ id, status: isOpen ? "open" : "complete" });
  }
  if (!id) throw new Error(`Unexpected request: ${method} ${pathname}`);
  // Expired already
  if (stripe.calls.filter((call) => call === `POST ${pathname}`).length > 1)
    return error(400);
  if (id === stripe.paidMeanwhile) {
    stripe.checkouts = stripe.checkouts.filter((other) => other !== id);
    stripe.subscriptions = [{ id: "sub_1", status: "active" }];
    return error(400);
  }
  return Response.json({ id, status: "expired" });
};

afterAll(close);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
beforeEach(async () => {
  await reset();
  race.beforeWrite = async () => {};
  Object.assign(stripe, {
    checkouts: [],
    subscriptions: [],
    paidMeanwhile: undefined,
    isDown: false,
    calls: [],
  });
  vi.stubGlobal("fetch", fakeFetch);
});

const env: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  EMAIL_FROM: "noreply@example.com",
};
const billingEnv: AuthEnv = {
  ...env,
  STRIPE_SECRET_KEY: "sk_test",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_STARTER_PRICE_ID: "price_starter",
  STRIPE_PRO_MONTHLY_PRICE_ID: "price_pro",
};

async function signUp(authEnv = billingEnv) {
  const auth = createAuth(db, authEnv);
  const app = createApp(() => ({ db, auth }));
  const post = (path: string, body: object, cookie = "") =>
    app.request(
      `${env.APP_ORIGIN}/api/auth${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          cookie,
        },
        body: JSON.stringify(body),
      },
      authEnv,
    );
  const response = await post(
    "/sign-in/email-otp",
    await getSignInBody(auth, "owner@example.com", "Alex"),
  );
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const { user } = (await response.json()) as { user: { id: string } };
  return {
    userId: user.id,
    post: (path: string, body: object) => post(path, body, cookie),
  };
}

/** Acme with a Stripe customer, a past checkout and another organization's plan. */
async function setUp({ role = "owner", authEnv = billingEnv } = {}) {
  const { userId, post } = await signUp(authEnv);
  const [acme, other] = await db
    .insert(organization)
    .values([
      { name: "Acme", slug: "acme", stripeCustomerId: "cus_acme" },
      { name: "Other", slug: "other" },
    ])
    .returning();
  await db.insert(member).values({ organizationId: acme.id, userId, role });
  await db.insert(subscription).values([
    { referenceId: acme.id, plan: "pro", status: "incomplete" },
    { referenceId: other.id, plan: "pro", status: "active" },
  ]);
  return {
    post,
    acmeId: acme.id,
    remove: () => post("/organization/delete", { organizationId: acme.id }),
  };
}

const slugs = async () =>
  (await db.query.organization.findMany()).map(({ slug }) => slug).toSorted();

describe("names", () => {
  it.each(["  ", " Acme", "Acme ", "x".repeat(101)])(
    "refuses %j on creation and rename",
    async (name) => {
      const { post, acmeId } = await setUp();
      const responses = [
        await post("/organization/create", { name, slug: "new" }),
        await post("/organization/update", {
          organizationId: acmeId,
          data: { name },
        }),
      ];
      for (const response of responses) {
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          code: "INVALID_ORGANIZATION_NAME",
        });
      }
      expect(await slugs()).toEqual(["acme", "other"]);
    },
  );

  it("accepts a rename, and an update of another field alone", async () => {
    const { post, acmeId } = await setUp({ authEnv: env });
    for (const data of [{ name: "x".repeat(100) }, { slug: "globex" }]) {
      const response = await post("/organization/update", {
        organizationId: acmeId,
        data,
      });
      expect(response.status).toBe(200);
    }
    const row = await db.query.organization.findFirst({
      where: { id: acmeId },
    });
    expect(row).toMatchObject({ name: "x".repeat(100), slug: "globex" });
  });
});

describe("slugs", () => {
  async function setUpSlugs() {
    const { userId, post } = await signUp(env);
    return {
      userId,
      create: (slug: string) =>
        post("/organization/create", { name: "Acme", slug }),
      update: (organizationId: string, data: object) =>
        post("/organization/update", { organizationId, data }),
    };
  }

  it.each([
    "acme",
    "ibm",
    "3m-labs",
    "a".repeat(50),
    // Slugs with a random suffix, which existing organizations can have
    `${"a".repeat(31)}--0123456789abcdef`,
    "org-0123456789abcdef",
  ])("accepts %s", async (slug) => {
    const { create } = await setUpSlugs();
    expect((await create(slug)).status).toBe(200);
    expect(await slugs()).toEqual([slug]);
  });

  it.each([
    "ac",
    "a".repeat(51),
    "Acme",
    "acme inc",
    " acme",
    "acme\n",
    "-acme",
    "acme-",
    "acme.html",
    "acme/settings",
    "..",
    "café",
    "login",
    "api",
  ])("refuses %j on create and on update", async (slug) => {
    const { create, update } = await setUpSlugs();
    const created = await create(slug);
    expect(created.status).toBe(400);
    expect(await created.json()).toMatchObject({
      code: ["login", "api"].includes(slug)
        ? "RESERVED_ORGANIZATION_SLUG"
        : "INVALID_ORGANIZATION_SLUG",
    });

    const { id } = (await (await create("acme")).json()) as { id: string };
    expect((await update(id, { slug })).status).toBe(400);
    expect(await slugs()).toEqual(["acme"]);
    expect((await update(id, { slug: "acme-labs" })).status).toBe(200);
    expect(await slugs()).toEqual(["acme-labs"]);
  });

  it("does not keep an organization whose stored slug breaks the rule from being renamed", async () => {
    const { userId, update } = await setUpSlugs();
    const [{ id }] = await db
      .insert(organization)
      .values({ name: "Acme", slug: "Login" })
      .returning();
    await db
      .insert(member)
      .values({ organizationId: id, userId, role: "owner" });
    expect((await update(id, { name: "Acme Labs" })).status).toBe(200);
  });

  it("says that the slug is taken when another request takes it after the check", async () => {
    const { create, update } = await setUpSlugs();
    const { id } = (await (await create("acme")).json()) as { id: string };
    for (const [slug, send] of [
      ["beta", () => create("beta")],
      ["gamma", () => update(id, { slug: "gamma" })],
    ] as const) {
      race.beforeWrite = async () => {
        await db.insert(organization).values({ name: "Other", slug });
      };
      const response = await send();
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "ORGANIZATION_SLUG_ALREADY_TAKEN",
      });
    }
    expect(await slugs()).toEqual(["acme", "beta", "gamma"]);
  });
});

describe("deletion", () => {
  it("expires open checkouts, then removes only this organization's subscriptions", async () => {
    stripe.checkouts = ["cs_1", "cs_2"];
    stripe.subscriptions = [{ id: "sub_old", status: "canceled" }];
    const { remove } = await setUp();
    expect((await remove()).status).toBe(200);
    const check = stripe.calls.indexOf("GET /v1/subscriptions");
    expect(stripe.calls.slice(0, check)).toEqual(
      expect.arrayContaining([
        "POST /v1/checkout/sessions/cs_1/expire",
        "POST /v1/checkout/sessions/cs_2/expire",
      ]),
    );
    expect(await slugs()).toEqual(["other"]);
    expect(await db.select().from(subscription)).toMatchObject([
      { status: "active" },
    ]);
  });

  it.each(["active", "trialing", "past_due", "unpaid", "paused"])(
    "is refused while a subscription is %s, and keeps its row",
    async (status) => {
      stripe.subscriptions = [{ id: "sub_1", status }];
      const { remove } = await setUp();
      const response = await remove();
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
      });
      expect(await slugs()).toEqual(["acme", "other"]);
      expect(await db.select().from(subscription)).toHaveLength(2);
    },
  );

  it("goes by Stripe, not by a row that missed the end of its subscription", async () => {
    stripe.subscriptions = [{ id: "sub_1", status: "canceled" }];
    const { remove, acmeId } = await setUp();
    await db
      .insert(subscription)
      .values({ referenceId: acmeId, plan: "pro", status: "active" });
    expect((await remove()).status).toBe(200);
    expect(await slugs()).toEqual(["other"]);
  });

  it("is refused while a first payment is pending, which Billing does not show", async () => {
    stripe.subscriptions = [{ id: "sub_1", status: "incomplete" }];
    const { remove } = await setUp();
    const response = await remove();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "SUBSCRIPTION_PAYMENT_PENDING",
    });
    expect(await slugs()).toEqual(["acme", "other"]);
  });

  it("finds the subscription of a checkout that is paid meanwhile", async () => {
    stripe.checkouts = ["cs_1"];
    stripe.paidMeanwhile = "cs_1";
    const { remove } = await setUp();
    expect(await (await remove()).json()).toMatchObject({
      code: "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
    });
    expect(await slugs()).toEqual(["acme", "other"]);
  });

  it("stops while Stripe cannot be reached", async () => {
    stripe.isDown = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { remove } = await setUp();
    expect((await remove()).status).toBe(500);
    expect(await slugs()).toEqual(["acme", "other"]);
  });

  it("does not touch Stripe for someone who may not delete", async () => {
    stripe.checkouts = ["cs_1"];
    const { remove } = await setUp({ role: "admin" });
    expect((await remove()).status).toBe(403);
    expect(stripe.calls).toEqual([]);
  });

  // The first keeps the paid plan, the second does not
  it.each(["past_due", "paused"])(
    "is refused while billing is off but a subscription is on record as %s",
    async (status) => {
      const { remove, acmeId } = await setUp({ authEnv: env });
      await db
        .insert(subscription)
        .values({ referenceId: acmeId, plan: "pro", status });
      const response = await remove();
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "BILLING_UNAVAILABLE",
      });
      expect(await slugs()).toEqual(["acme", "other"]);
    },
  );

  it("works without billing", async () => {
    const { remove } = await setUp({ authEnv: env });
    expect((await remove()).status).toBe(200);
    expect(stripe.calls).toEqual([]);
    expect(await slugs()).toEqual(["other"]);
    expect(await db.select().from(subscription)).toMatchObject([
      { status: "active" },
    ]);
  });
});
