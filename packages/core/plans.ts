/** @file What each plan includes. The API enforces it, and the pricing page lists it. */

// Subscriptions store these names, so renaming one needs a migration. Lowercase,
// because the Stripe plugin stores them that way.
export const planLimits = {
  free: { members: 2 }, // So that people can try working together before they pay
  starter: { members: 5 },
  pro: { members: 50 },
} satisfies Record<Lowercase<string>, { members: number }>;

export type PlanName = keyof typeof planLimits;

export const PRO_TRIAL_DAYS = 14;
