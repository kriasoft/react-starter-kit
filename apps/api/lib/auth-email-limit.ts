/**
 * @file Per-address cap on auth email requests. Better Auth's limiter keys on
 * IP, so requests spread across IPs could otherwise flood an address and issue
 * unlimited OTPs, each with fresh guesses. See docs/adr/0010-auth-email-limit.md.
 */

import { authEmailLimit, type Database } from "@repo/db";
import { and, inArray, lt, sql } from "drizzle-orm";

/** Requests admitted per lowercased address in one window. */
export const AUTH_EMAIL_LIMIT = 5;

/** Fixed window, anchored at the first request after the previous one expired. */
export const AUTH_EMAIL_WINDOW_SECONDS = 60 * 60;

/**
 * Better Auth endpoints that email a code or link to `body.email`.
 *
 * Off, so uncovered: senders added by the OTP plugin's
 * `sendVerificationOnSignUp`, `changeEmail` and
 * `overrideDefaultEmailVerification`, by `emailVerification.sendOnSignUp` and
 * `sendOnSignIn`, and by `emailAndPassword.requireEmailVerification`. Some take
 * the recipient from the session, a token or `newEmail`, so enabling one means
 * gating the address actually mailed before issuance, not just listing a path.
 */
export const AUTH_EMAIL_PATHS: ReadonlySet<string> = new Set([
  "/email-otp/send-verification-otp",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/request-password-reset",
  "/send-verification-email",
]);

export type AuthEmailAdmission =
  | { admitted: true; windowOpened: boolean }
  | { admitted: false; retryAfterSeconds: number };

/**
 * `now() - window`; a window that started by then has expired. Parenthesized
 * to embed safely.
 */
const windowCutoff = () =>
  sql`(now() - make_interval(secs => ${AUTH_EMAIL_WINDOW_SECONDS}))`;

/**
 * Counts one email request for `email` (already lowercased) and reports whether
 * it is within the limit.
 *
 * One upsert, so concurrent requests serialize on the row and cannot admit
 * more than `AUTH_EMAIL_LIMIT` per window. Database time decides expiry, so
 * isolates with skewed clocks agree. A rejected request saturates the count at
 * `AUTH_EMAIL_LIMIT + 1` instead of extending the window.
 *
 * Run it as its own statement: `now()` is fixed at transaction start.
 */
export async function admitAuthEmail(
  db: Database,
  email: string,
): Promise<AuthEmailAdmission> {
  const expired = sql`${authEmailLimit.windowStart} <= ${windowCutoff()}`;

  const [row] = await db
    .insert(authEmailLimit)
    .values({ email, count: 1, windowStart: sql`now()` })
    .onConflictDoUpdate({
      target: authEmailLimit.email,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE LEAST(${authEmailLimit.count} + 1, ${AUTH_EMAIL_LIMIT + 1}) END`,
        windowStart: sql`CASE WHEN ${expired} THEN now() ELSE ${authEmailLimit.windowStart} END`,
        updatedAt: sql`now()`,
      },
    })
    .returning({
      count: authEmailLimit.count,
      // Computed here, by the same clock that anchored the window.
      retryAfterSeconds: sql<number>`GREATEST(1, CEIL(EXTRACT(EPOCH FROM ${authEmailLimit.windowStart} - ${windowCutoff()})))::integer`,
    });

  return row.count <= AUTH_EMAIL_LIMIT
    ? { admitted: true, windowOpened: row.count === 1 }
    : { admitted: false, retryAfterSeconds: row.retryAfterSeconds };
}

/** Rows one `pruneAuthEmailLimits` call deletes at most. */
export const AUTH_EMAIL_PRUNE_BATCH = 100;

/**
 * Deletes up to `AUTH_EMAIL_PRUNE_BATCH` rows whose window has expired; they
 * hold addresses of people who may never have signed up. Called when a window
 * opens, so retention is best effort: expired rows may remain during
 * inactivity or failures.
 */
export async function pruneAuthEmailLimits(db: Database): Promise<void> {
  const expired = db
    .select({ email: authEmailLimit.email })
    .from(authEmailLimit)
    .where(lt(authEmailLimit.windowStart, windowCutoff()))
    .limit(AUTH_EMAIL_PRUNE_BATCH);

  // Rechecked on the target: a window renewed after the subquery's snapshot
  // must survive.
  await db
    .delete(authEmailLimit)
    .where(
      and(
        inArray(authEmailLimit.email, expired),
        lt(authEmailLimit.windowStart, windowCutoff()),
      ),
    );
}
