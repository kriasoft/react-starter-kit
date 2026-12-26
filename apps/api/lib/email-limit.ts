/**
 * @file Caps on the emails that requests can trigger. Better Auth's limiter keys
 * on IP, so requests spread across IPs could otherwise flood an address, or guess
 * without end by asking for a new code whenever one is used up. See
 * docs/adr/0010-auth-email-limit.md.
 */

import { emailLimit, type Database } from "@repo/db";
import { and, inArray, lt, sql } from "drizzle-orm";

/**
 * Requests admitted per key in one window. Each kind has its own budget:
 * invitations must not use up the one for sign-in codes, or inviting someone
 * could lock them out.
 */
export const EMAIL_LIMITS = {
  /** Codes and links for auth, per lowercased address. */
  auth: 5,
  /** Invitations to one lowercased address, from anyone. */
  "invite-to": 5,
  /** Invitations by one user ID. Not per organization, as a user can own several. */
  "invite-from": 20,
} as const;

export type EmailLimitKind = keyof typeof EMAIL_LIMITS;

/** Fixed window, anchored at the first request after the previous one expired. */
export const EMAIL_LIMIT_WINDOW_SECONDS = 60 * 60;

/**
 * Better Auth endpoints that email a code or link to `body.email`. The ones for
 * passwords and verification links are off, but turning one on must not escape
 * the cap.
 *
 * Off, so uncovered: senders added by the OTP plugin's
 * `sendVerificationOnSignUp`, `changeEmail` and
 * `overrideDefaultEmailVerification`, by `emailVerification.sendOnSignUp` and
 * `sendOnSignIn`, and by `emailAndPassword.requireEmailVerification`. Some take
 * the recipient from the session, a token or `newEmail`, so enabling one means
 * gating the address actually mailed before issuance, not just listing a path.
 *
 * `/forget-password/email-otp` is deprecated by Better Auth, so it stays until
 * the plugin removes the route.
 */
export const AUTH_EMAIL_PATHS: ReadonlySet<string> = new Set([
  "/email-otp/send-verification-otp",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/request-password-reset",
  "/send-verification-email",
]);

export type EmailAdmission =
  | { admitted: true; windowOpened: boolean }
  | { admitted: false; retryAfterSeconds: number };

/**
 * `now() - window`; a window that started by then has expired. Parenthesized
 * to embed safely.
 */
const windowCutoff = () =>
  sql`(now() - make_interval(secs => ${EMAIL_LIMIT_WINDOW_SECONDS}))`;

/**
 * Counts one email request for `subject`, an already lowercased address or a user
 * ID, and reports whether it is within the limit of its kind.
 *
 * One upsert, so concurrent requests serialize on the row and cannot admit
 * more than the limit per window. Database time decides expiry, so
 * isolates with skewed clocks agree. A rejected request saturates the count at
 * the limit plus one instead of extending the window.
 *
 * Run it as its own statement: `now()` is fixed at transaction start.
 */
export async function admitEmail(
  db: Database,
  kind: EmailLimitKind,
  subject: string,
): Promise<EmailAdmission> {
  const limit = EMAIL_LIMITS[kind];
  const expired = sql`${emailLimit.windowStart} <= ${windowCutoff()}`;

  const [row] = await db
    .insert(emailLimit)
    .values({ key: `${kind}:${subject}`, count: 1, windowStart: sql`now()` })
    .onConflictDoUpdate({
      target: emailLimit.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE LEAST(${emailLimit.count} + 1, ${limit + 1}) END`,
        windowStart: sql`CASE WHEN ${expired} THEN now() ELSE ${emailLimit.windowStart} END`,
        updatedAt: sql`now()`,
      },
    })
    .returning({
      count: emailLimit.count,
      // Computed here, by the same clock that anchored the window.
      retryAfterSeconds: sql<number>`GREATEST(1, CEIL(EXTRACT(EPOCH FROM ${emailLimit.windowStart} - ${windowCutoff()})))::integer`,
    });

  return row.count <= limit
    ? { admitted: true, windowOpened: row.count === 1 }
    : { admitted: false, retryAfterSeconds: row.retryAfterSeconds };
}

/** Rows one `pruneEmailLimits` call deletes at most. */
export const EMAIL_LIMIT_PRUNE_BATCH = 100;

/**
 * Deletes up to `EMAIL_LIMIT_PRUNE_BATCH` rows whose window has expired; they
 * hold addresses of people who may never have signed up. Called when a window
 * opens, so retention is best effort: expired rows may remain during
 * inactivity or failures.
 */
export async function pruneEmailLimits(db: Database): Promise<void> {
  const expired = db
    .select({ key: emailLimit.key })
    .from(emailLimit)
    .where(lt(emailLimit.windowStart, windowCutoff()))
    .limit(EMAIL_LIMIT_PRUNE_BATCH);

  // Rechecked on the target: a window renewed after the subquery's snapshot
  // must survive.
  await db
    .delete(emailLimit)
    .where(
      and(
        inArray(emailLimit.key, expired),
        lt(emailLimit.windowStart, windowCutoff()),
      ),
    );
}
