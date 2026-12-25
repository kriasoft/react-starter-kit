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
      limits: { members: 1 },
      subscription: null,
      offers: [
        { plan: "starter", limits: { members: 5 }, trialDays: null },
        { plan: "pro", limits: { members: 50 }, trialDays: 14 },
      ],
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
    });

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toEqual({
      enabled: true,
      canManage: true,
      plan: "pro",
      limits: { members: 50 },
      subscription: {
        plan: "pro",
        status: "active",
        trialEnd: null,
        periodEnd,
        cancelAt: null,
      },
      offers: [],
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
      subscription: null,
      offers: [],
    });
  });

  // The page has to agree with whatever enforces the plan. The plan of each
  // status is covered with `findOrganizationPlan`.
  it.each([
    ["trialing", "pro", 50],
    ["past_due", "pro", 50],
    ["unpaid", "free", 1],
    ["paused", "free", 1],
  ])(
    "reports a %s subscription with plan %s, and offers no other",
    async (status, plan, members) => {
      const userId = await insertUser();
      const orgId = await insertOrganizationWithMember(userId);
      const trialEnd = new Date("2026-03-01T00:00:00.000Z");
      await db
        .insert(subscription)
        .values({ referenceId: orgId, plan: "pro", status, trialEnd });

      await expect(
        createCaller(testCtx({ userId })).subscription({
          organizationId: orgId,
        }),
      ).resolves.toMatchObject({
        plan,
        limits: { members },
        subscription: { plan: "pro", status, trialEnd },
        offers: [],
      });
    },
  );

  // `incomplete` is also what an abandoned checkout leaves
  it.each(["incomplete", "incomplete_expired", "canceled"])(
    "reports no subscription and offers the plans when it is %s",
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
      ).resolves.toMatchObject({
        plan: "free",
        subscription: null,
        offers: [{ plan: "starter" }, { plan: "pro", trialDays: 14 }],
      });
    },
  );

  it("offers nothing to a member who cannot buy it", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId, "member");

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({ canManage: false, plan: "free", offers: [] });
  });

  it("offers no second trial, but one to another organization", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);
    const otherOrgId = await insertOrganization("globex");
    await db
      .insert(member)
      .values({ userId, organizationId: otherOrgId, role: "owner" });
    await db.insert(subscription).values({
      referenceId: orgId,
      plan: "pro",
      status: "canceled",
      trialStart: new Date("2026-01-01"),
      trialEnd: new Date("2026-01-15"),
    });

    const caller = createCaller(testCtx({ userId }));
    await expect(
      caller.subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({
      offers: [{ plan: "starter" }, { plan: "pro", trialDays: null }],
    });
    await expect(
      caller.subscription({ organizationId: otherOrgId }),
    ).resolves.toMatchObject({
      offers: [{ plan: "starter" }, { plan: "pro", trialDays: 14 }],
    });
  });

  const periodEnd = new Date("2026-03-01T00:00:00.000Z");
  const customDate = new Date("2026-05-01T00:00:00.000Z");
  it.each([
    ["the period end", { cancelAtPeriodEnd: true }, periodEnd],
    ["a date", { cancelAt: customDate }, customDate],
    ["both", { cancelAtPeriodEnd: true, cancelAt: customDate }, customDate],
  ])("reports a cancellation set as %s", async (_, stored, cancelAt) => {
    const userId = await insertUser();
    const orgId = await insertOrganizationWithMember(userId);
    await db.insert(subscription).values({
      referenceId: orgId,
      plan: "pro",
      status: "active",
      periodEnd,
      ...stored,
    });

    await expect(
      createCaller(testCtx({ userId })).subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({ subscription: { cancelAt } });
  });
});

describe("billing.subscription scoping", () => {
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
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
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
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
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
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  // Another tab can switch the session between the client choosing its cache key
  // and the request arriving. The role must come from the requested organization,
  // so the caller is an owner in one and a plain member in the other.
  it("answers for the requested scope, not the session's active organization", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    const activeOrgId = await insertOrganization("globex");

    await db.insert(member).values([
      { userId, organizationId: orgId, role: "member" },
      { userId, organizationId: activeOrgId, role: "owner" },
    ]);
    await db.insert(subscription).values([
      { referenceId: activeOrgId, plan: "starter", status: "active" },
      { referenceId: orgId, plan: "pro", status: "active" },
    ]);

    const caller = createCaller(testCtx({ userId, activeOrgId }));
    await expect(
      caller.subscription({ organizationId: activeOrgId }),
    ).resolves.toMatchObject({ plan: "starter", canManage: true });
    await expect(
      caller.subscription({ organizationId: orgId }),
    ).resolves.toMatchObject({ plan: "pro", canManage: false });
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
