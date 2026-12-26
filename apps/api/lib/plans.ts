/** @file What plans include, and which one an organization is entitled to. */

import type { Database, Subscription } from "@repo/db";

/** What each plan includes. The paid ones are put up for sale in `stripe.ts`. */
export const planLimits = {
  free: { members: 2 }, // So that people can try working together before they pay
  starter: { members: 5 },
  pro: { members: 50 },
} satisfies Record<string, { members: number }>;

/**
 * Most members an organization can have, whatever its plan. The Members page loads
 * them all at once, so paginate it before raising this far.
 */
export const MAX_MEMBERS = 100;

export type PlanName = keyof typeof planLimits;

// `in` would also accept inherited keys such as "constructor".
function isPlanName(plan: string): plan is PlanName {
  return Object.hasOwn(planLimits, plan);
}

/**
 * Statuses of a subscription that exists in Stripe and has not ended. Of several
 * subscriptions, the one whose status comes first decides the plan. `incomplete`
 * is left out, because its first payment has not gone through.
 */
const LIVE_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
] as const;

type LiveStatus = (typeof LIVE_STATUSES)[number];

/**
 * The plan an organization is entitled to, and the subscription that decides
 * it, if any.
 *
 * `past_due` keeps the plan, because Stripe is still retrying the payment. With
 * `unpaid` it has given up, and while `paused` it bills nothing: the plan is
 * `free`, but the subscription is returned, as it still prevents another.
 *
 * Reads only the database, so without Stripe configured it still reports what
 * is stored.
 */
export async function findOrganizationPlan(
  db: Database,
  organizationId: string,
): Promise<{
  plan: PlanName;
  subscription: (Subscription & { status: LiveStatus }) | undefined;
}> {
  const rows = await db.query.subscription.findMany({
    where: (s, { and, eq, inArray }) =>
      and(eq(s.referenceId, organizationId), inArray(s.status, LIVE_STATUSES)),
    // The newest wins among equals; `id` breaks ties
    orderBy: (s, { desc }) => [desc(s.createdAt), desc(s.id)],
  });

  for (const status of LIVE_STATUSES) {
    const row = rows.find((r) => r.status === status);
    if (!row) continue;

    const subscription = { ...row, status };
    if (status === "unpaid" || status === "paused") {
      return { plan: "free", subscription };
    }
    if (!isPlanName(row.plan)) throw new Error(`Unknown plan "${row.plan}"`);
    return { plan: row.plan, subscription };
  }

  return { plan: "free", subscription: undefined };
}

/**
 * Whether the organization has ever had a trial, on any plan. The Stripe plugin
 * gives no second one; this is its own rule (`hasReferenceEverTrialed`), so the
 * page does not offer a trial that checkout would not grant.
 */
export async function hasUsedTrial(
  db: Database,
  organizationId: string,
): Promise<boolean> {
  const row = await db.query.subscription.findFirst({
    columns: { id: true },
    where: (s, { and, eq, isNotNull, or }) =>
      and(
        eq(s.referenceId, organizationId),
        or(
          isNotNull(s.trialStart),
          isNotNull(s.trialEnd),
          eq(s.status, "trialing"),
        ),
      ),
  });
  return row !== undefined;
}
