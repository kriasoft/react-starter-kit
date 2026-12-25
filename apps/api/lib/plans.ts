import type { Database, Subscription } from "@repo/db";

// Single source of truth for plan limits.
// Referenced by auth plugin config (plan definitions) and tRPC router (query responses).

export const planLimits = {
  free: { members: 1 },
  starter: { members: 5 },
  pro: { members: 50 },
} as const;

/** Free trial of the Pro plan, once per organization. */
export const PRO_TRIAL_DAYS = 14;

export type PlanName = keyof typeof planLimits;

// `in` would also accept inherited keys such as "constructor".
export function isPlanName(plan: string): plan is PlanName {
  return Object.hasOwn(planLimits, plan);
}

/**
 * Statuses of a subscription that exists in Stripe and has not ended, the
 * deciding one first. Not `incomplete`: its first payment never went through.
 */
const LIVE_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
] as const;

export type LiveStatus = (typeof LIVE_STATUSES)[number];

/**
 * The plan an organization is entitled to, and the subscription that decides
 * it, if any.
 *
 * `past_due` keeps the plan, because Stripe is still retrying the payment. With
 * `unpaid` it has given up, and `paused` is a trial that ended without a payment
 * method: the plan is `free`, but the subscription is returned, since the
 * organization has to deal with it before it can start another.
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
