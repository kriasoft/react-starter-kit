/** @file What each plan includes. The API enforces it, and the pricing page lists it. */

// The names are stored with each subscription, by a plugin that lowercases them
export const planLimits = {
  free: { members: 2 }, // So that people can try working together before they pay
  starter: { members: 5 },
  pro: { members: 50 },
} satisfies Record<Lowercase<string>, { members: number }>;

export type PlanName = keyof typeof planLimits;

export const PRO_TRIAL_DAYS = 14;
