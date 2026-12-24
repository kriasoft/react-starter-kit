import { member, organization, subscription, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { TRPCContext } from "../lib/context";
import { createCallerFactory } from "../lib/trpc";
import { billingRouter } from "./billing";

const createCaller = createCallerFactory(billingRouter);

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

async function insertUser(email = "test@example.com") {
  const [row] = await db
    .insert(user)
    .values({ name: "Test User", email, emailVerified: true })
    .returning();

  return row.id;
}

async function insertOrganization(slug: string) {
  const [row] = await db
    .insert(organization)
    .values({ name: slug, slug })
    .returning();

  return row.id;
}

async function insertOrganizationWithMember(userId: string, role = "owner") {
  const organizationId = await insertOrganization("acme");
  await db.insert(member).values({ userId, organizationId, role });
  return organizationId;
}

function testCtx({
  userId,
  activeOrgId,
  billingEnabled = true,
}: {
  userId: string;
  activeOrgId?: string;
  billingEnabled?: boolean;
}) {
  const ctx: TRPCContext = {
    req: new Request("http://localhost"),
    info: {} as TRPCContext["info"],
    session: {
      id: "ses_test",
      createdAt: new Date(),
      updatedAt: new Date(),
      userId,
      expiresAt: new Date(Date.now() + 60_000),
      token: "token",
      activeOrganizationId: activeOrgId,
    },
    user: {
      id: userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      email: "test@example.com",
      emailVerified: true,
      name: "Test User",
    },
    db,
    env: (billingEnabled
      ? {
          STRIPE_SECRET_KEY: "sk_test",
          STRIPE_WEBHOOK_SECRET: "whsec_test",
          STRIPE_STARTER_PRICE_ID: "price_starter",
          STRIPE_PRO_PRICE_ID: "price_pro",
        }
      : {}) as TRPCContext["env"],
  };

  return ctx;
}

describe("billing.subscription", () => {
  it("returns free plan defaults when no subscription exists", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toEqual({
      enabled: true,
      canManage: true,
      plan: "free",
      status: null,
      periodEnd: null,
      cancelAtPeriodEnd: false,
      limits: { members: 1 },
    });
  });

  it("returns the active subscription with its plan limits", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);
    const periodEnd = new Date("2025-03-01T00:00:00.000Z");

    await db.insert(subscription).values({
      referenceId: orgId,
      plan: "pro",
      status: "active",
      periodEnd,
      cancelAtPeriodEnd: false,
    });

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toEqual({
      enabled: true,
      canManage: true,
      plan: "pro",
      status: "active",
      periodEnd,
      cancelAtPeriodEnd: false,
      limits: { members: 50 },
    });
  });

  it("reports billing disabled without Stripe configuration", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);

    await db.insert(subscription).values({
      referenceId: orgId,
      plan: "pro",
      status: "active",
    });

    // The subscription exists; billing being off outranks it.
    await expect(
      createCaller(testCtx({ userId, billingEnabled: false })).subscription({
        organizationId: orgId,
      }),
    ).resolves.toMatchObject({
      enabled: false,
      canManage: false,
      plan: "free",
      limits: { members: 1 },
    });
  });

  it("treats a trialing subscription as active", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);

    await db.insert(subscription).values({
      referenceId: orgId,
      plan: "starter",
      status: "trialing",
    });

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({
      plan: "starter",
      status: "trialing",
      limits: { members: 5 },
    });
  });

  // Every other status means the subscription no longer grants anything, and
  // reading the plan off a canceled row would keep the limits alive after it.
  it.each(["canceled", "incomplete", "past_due", "unpaid"])(
    "ignores a %s subscription",
    async (status) => {
      const userId = await insertUser();
      const orgId = await insertOrganizationWithMember(userId);

      await db
        .insert(subscription)
        .values({ referenceId: orgId, plan: "pro", status });

      await expect(
        createCaller(testCtx({ userId })).subscription({
          organizationId: orgId,
        }),
      ).resolves.toMatchObject({ plan: "free", status: null });
    },
  );

  it("maps the cancelAtPeriodEnd flag", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);

    await db.insert(subscription).values({
      referenceId: orgId,
      plan: "pro",
      status: "active",
      cancelAtPeriodEnd: true,
    });

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({ cancelAtPeriodEnd: true });
  });

  // A plan Stripe knows about but `planLimits` does not would otherwise be
  // served as an unlimited one.
  it.each(["enterprise", "constructor"])(
    "throws on an unknown plan name (%s)",
    async (plan) => {
      const userId = await insertUser();
      const orgId = await insertOrganizationWithMember(userId);

      await db
        .insert(subscription)
        .values({ referenceId: orgId, plan, status: "active" });

      await expect(
        createCaller(testCtx({ userId })).subscription({
          organizationId: orgId,
        }),
      ).rejects.toThrow(`Unknown plan "${plan}"`);
    },
  );
});

describe("billing.subscription scoping", () => {
  it("reads the organization's subscription for a current member", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");

    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });
    await db
      .insert(subscription)
      .values({ referenceId: orgId, plan: "pro", status: "active" });

    await expect(
      createCaller(testCtx({ userId })).subscription({
        organizationId: orgId,
      }),
    ).resolves.toMatchObject({ plan: "pro" });
  });

  // Membership is checked before billing is consulted, so turning billing off
  // does not open the organization's data to non-members.
  it("refuses a non-member while billing is disabled", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");

    await expect(
      createCaller(testCtx({ userId, billingEnabled: false })).subscription({
        organizationId: orgId,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  // Only an organization's subscription raises its limits.
  it("does not use a subscription under the caller's user ID", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);

    await db
      .insert(subscription)
      .values({ referenceId: userId, plan: "pro", status: "active" });

    await expect(
      createCaller(testCtx({ userId })).subscription({
        organizationId: orgId,
      }),
    ).resolves.toMatchObject({ plan: "free" });
  });

  it("refuses the caller's own ID as an organization", async () => {
    const userId = await insertUser();

    await db
      .insert(subscription)
      .values({ referenceId: userId, plan: "pro", status: "active" });

    await expect(
      createCaller(testCtx({ userId })).subscription({
        organizationId: userId,
      }),
    ).rejects.toThrow("Not a member of this organization");
  });

  it("ignores another organization's subscription", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    const otherOrgId = await insertOrganization("globex");

    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });
    await db
      .insert(subscription)
      .values({ referenceId: otherOrgId, plan: "pro", status: "active" });

    await expect(
      createCaller(testCtx({ userId })).subscription({
        organizationId: orgId,
      }),
    ).resolves.toMatchObject({ plan: "free" });
  });

  // A session outlives a membership removal, so an active organization is no
  // proof of access to it.
  it("refuses a non-member even while the organization is active", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");

    await db
      .insert(subscription)
      .values({ referenceId: orgId, plan: "pro", status: "active" });

    await expect(
      createCaller(testCtx({ userId, activeOrgId: orgId })).subscription({
        organizationId: orgId,
      }),
    ).rejects.toThrow("Not a member of this organization");
  });

  // The membership lookup has to match on both columns. Matching only the
  // organization would authorize anyone once a single member existed.
  it("refuses a caller who is a member of a different organization", async () => {
    const userId = await insertUser();
    const otherUserId = await insertUser("other@example.com");
    const orgId = await insertOrganization("acme");
    const otherOrgId = await insertOrganization("globex");

    await db.insert(member).values([
      { userId: otherUserId, organizationId: orgId, role: "owner" },
      { userId, organizationId: otherOrgId, role: "owner" },
    ]);

    await expect(
      createCaller(testCtx({ userId })).subscription({
        organizationId: orgId,
      }),
    ).rejects.toThrow("Not a member of this organization");
  });

  // Another tab can switch the session between the client choosing its cache key
  // and the request arriving.
  it("answers for the requested scope, not the session's active organization", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    const activeOrgId = await insertOrganization("globex");

    await db.insert(member).values([
      { userId, organizationId: orgId, role: "owner" },
      { userId, organizationId: activeOrgId, role: "owner" },
    ]);
    await db.insert(subscription).values([
      { referenceId: activeOrgId, plan: "starter", status: "active" },
      { referenceId: orgId, plan: "pro", status: "active" },
    ]);

    const caller = createCaller(testCtx({ userId, activeOrgId }));
    await expect(
      caller.subscription({ organizationId: activeOrgId }),
    ).resolves.toMatchObject({ plan: "starter" });
    await expect(
      caller.subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({ plan: "pro" });
  });

  // Better Auth rejects a plain member's checkout, so the answer has to reach
  // the UI before it offers the button.
  it.each([
    ["owner", true],
    ["admin", true],
    ["member", false],
  ] as const)("reports canManage %s -> %s", async (role, canManage) => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");

    await db.insert(member).values({ userId, organizationId: orgId, role });

    await expect(
      createCaller(testCtx({ userId })).subscription({
        organizationId: orgId,
      }),
    ).resolves.toMatchObject({ canManage });
  });
});
