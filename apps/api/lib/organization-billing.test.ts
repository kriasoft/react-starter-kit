/** @file Only organizations are billed, and each has a real owner (ADR-0013). */

import { member, organization, subscription, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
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

const { db, reset, close } = await createTestDatabase();

// The Stripe client uses it too
const fetchMock = vi.fn<typeof fetch>();

afterAll(close);
afterEach(() => vi.unstubAllGlobals());
beforeEach(async () => {
  await reset();
  fetchMock.mockReset().mockRejectedValue(new Error("No network in tests"));
  vi.stubGlobal("fetch", fetchMock);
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

const signUp = (email = "owner@example.com") =>
  signIn("/sign-up/email", { email, password: "test-password", name: "Alex" });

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
    path?.startsWith("/subscription/") && path !== "/subscription/success"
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
      "/subscription/cancel",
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

  it("lets Stripe return from checkout, whose URL has no customer type", async () => {
    const alex = await signUp();
    const response = await alex.request(
      "GET",
      "/subscription/success?callbackURL=%2Fsettings%2Fbilling",
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `${env.APP_ORIGIN}/settings/billing`,
    );
  });

  it("creates no Stripe customer for a new user", async () => {
    const alex = await signUp();
    expect(fetchMock).not.toHaveBeenCalled();
    const [row] = await db.select().from(user).where(eq(user.id, alex.id));
    expect(row.stripeCustomerId).toBeNull();
  });
});
