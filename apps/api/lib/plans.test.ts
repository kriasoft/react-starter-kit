import { subscription, type NewSubscription } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { planLimits } from "@repo/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { findOrganizationPlan, hasUsedTrial, MAX_MEMBERS } from "./plans";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

const referenceId = "org_acme";

const insert = (...rows: Omit<NewSubscription, "referenceId">[]) =>
  db.insert(subscription).values(rows.map((row) => ({ referenceId, ...row })));

it.each(Object.entries(planLimits))(
  "%s includes no more members than any organization can have",
  (_, { members }) => {
    expect(members).toBeLessThanOrEqual(MAX_MEMBERS);
  },
);

describe("findOrganizationPlan", () => {
  it("is free without a subscription", async () => {
    expect(await findOrganizationPlan(db, referenceId)).toEqual({
      plan: "free",
      subscription: undefined,
    });
  });

  it.each(["active", "trialing", "past_due"])(
    "entitles to the plan while %s",
    async (status) => {
      await insert({ plan: "pro", status });
      expect(await findOrganizationPlan(db, referenceId)).toMatchObject({
        plan: "pro",
        subscription: { plan: "pro", status },
      });
    },
  );

  it.each(["unpaid", "paused"])(
    "is free while %s, and says which subscription is",
    async (status) => {
      await insert({ plan: "pro", status });
      expect(await findOrganizationPlan(db, referenceId)).toMatchObject({
        plan: "free",
        subscription: { plan: "pro", status },
      });
    },
  );

  it.each(["incomplete", "incomplete_expired", "canceled"])(
    "ignores a subscription that is %s",
    async (status) => {
      await insert({ plan: "pro", status });
      expect(await findOrganizationPlan(db, referenceId)).toEqual({
        plan: "free",
        subscription: undefined,
      });
    },
  );

  it("ignores another organization's subscription", async () => {
    await db
      .insert(subscription)
      .values({ referenceId: "org_globex", plan: "pro", status: "active" });
    expect(await findOrganizationPlan(db, referenceId)).toMatchObject({
      plan: "free",
    });
  });

  // From the deciding status down, each inserted later than the one it loses to
  it("prefers the subscription in the better status, whatever its age", async () => {
    const statuses = [
      "active",
      "trialing",
      "past_due",
      "unpaid",
      "paused",
      "incomplete",
      "canceled",
    ];
    await insert(
      ...statuses.map((status, i) => ({
        id: `sub_${status}`,
        plan: "starter",
        status,
        createdAt: new Date(2026, 0, 1 + i),
      })),
    );
    const winners: (string | undefined)[] = [];
    for (;;) {
      const { subscription: winner } = await findOrganizationPlan(
        db,
        referenceId,
      );
      winners.push(winner?.status);
      if (!winner) break;
      await db.delete(subscription).where(eq(subscription.id, winner.id));
    }
    expect(winners).toEqual([...statuses.slice(0, 5), undefined]);
  });

  it("prefers the newest among subscriptions in the same status", async () => {
    await insert(
      { plan: "starter", status: "active", createdAt: new Date("2026-02-01") },
      { plan: "pro", status: "active", createdAt: new Date("2026-03-01") },
      { plan: "starter", status: "active", createdAt: new Date("2026-01-01") },
    );
    expect(await findOrganizationPlan(db, referenceId)).toMatchObject({
      plan: "pro",
    });
  });

  it("breaks a tie in time by ID", async () => {
    const createdAt = new Date("2026-01-01");
    await insert(
      { id: "sub_a", plan: "starter", status: "active", createdAt },
      { id: "sub_b", plan: "pro", status: "active", createdAt },
    );
    expect(await findOrganizationPlan(db, referenceId)).toMatchObject({
      plan: "pro",
    });
  });

  // A plan that `planLimits` lacks would otherwise be served as an unlimited one
  it.each(["enterprise", "constructor"])(
    "throws on an unknown plan (%s)",
    async (plan) => {
      await insert({ plan, status: "active" });
      await expect(findOrganizationPlan(db, referenceId)).rejects.toThrow(
        `Unknown plan "${plan}"`,
      );
    },
  );
});

// Each is enough for the plugin to refuse another trial
describe("hasUsedTrial", () => {
  it.each([
    ["a start", { status: "canceled", trialStart: new Date("2026-01-01") }],
    ["an end", { status: "canceled", trialEnd: new Date("2026-01-15") }],
    ["only its status", { status: "trialing" }],
  ])("finds a trial stored with %s", async (_, row) => {
    await insert({ plan: "pro", ...row }, { plan: "pro", status: "active" });
    expect(await hasUsedTrial(db, referenceId)).toBe(true);
  });

  it("ignores another organization's trial", async () => {
    await db.insert(subscription).values({
      referenceId: "org_globex",
      plan: "pro",
      status: "trialing",
      trialStart: new Date("2026-01-01"),
      trialEnd: new Date("2026-01-15"),
    });
    expect(await hasUsedTrial(db, referenceId)).toBe(false);
  });

  it("finds none in a subscription without one", async () => {
    await insert({ plan: "pro", status: "canceled" });
    expect(await hasUsedTrial(db, referenceId)).toBe(false);
  });
});
