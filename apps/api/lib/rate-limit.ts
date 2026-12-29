/**
 * @file Request limits, counted in Postgres because Worker isolates and container
 * replicas share no memory: on the emails that requests can trigger
 * (docs/adr/0010-auth-email-limit.md), and per client on what anyone can do
 * without an account (docs/adr/0029-client-rate-limits.md).
 */

import { rateLimit, type Database } from "@repo/db";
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

export const EMAIL_LIMIT_WINDOW_SECONDS = 60 * 60;

/**
 * Requests admitted per client address and endpoint in one window: room for 30
 * people behind one address to sign in at once, with two tries each.
 */
export const CLIENT_LIMIT = 60;

/**
 * Long enough to slow a patient script, short enough that people who share its
 * address are not locked out for long.
 */
export const CLIENT_LIMIT_WINDOW_SECONDS = 10 * 60;

/**
 * Better Auth endpoints, as paths under `/api/auth`, that without a session send
 * email, create accounts, check a credential or write to the database. Add those of
 * a new sign-in method: nothing else limits them. Not `/callback/:id`, which needs
 * the state that `/sign-in/social` stores.
 */
export const CLIENT_LIMITED_PATHS: ReadonlySet<string> = new Set([
  "/email-otp/check-verification-otp",
  "/email-otp/send-verification-otp",
  "/email-otp/verify-email",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
  "/sign-in/anonymous",
  "/sign-in/email-otp",
  "/sign-in/social",
  // For passwords and verification links. Off, but turning one on must not leave it
  // open, and some use up the limit per email address even while off.
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  "/forget-password/email-otp",
  "/request-password-reset",
  "/send-verification-email",
  "/sign-in/email",
  "/sign-up/email",
]);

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

export type Admission =
  | { admitted: true; windowOpened: boolean }
  | { admitted: false; retryAfterSeconds: number };

/**
 * `now() - window`; a window that started by then has expired. Parenthesized
 * to embed safely.
 */
const windowCutoff = (windowSeconds: number) =>
  sql`(now() - make_interval(secs => ${windowSeconds}))`;

/**
 * Counts one request for `key` and reports whether it is within `max` per window.
 * Windows are fixed and start at the first request after the previous one expired.
 *
 * One upsert, so concurrent requests serialize on the row and cannot admit
 * more than the limit per window. Database time decides expiry, so
 * isolates with skewed clocks agree. A rejected request saturates the count at
 * the limit plus one instead of extending the window.
 *
 * Run it as its own statement: `now()` is fixed at transaction start.
 */
async function admit(
  db: Database,
  key: string,
  max: number,
  windowSeconds: number,
): Promise<Admission> {
  const cutoff = windowCutoff(windowSeconds);
  const expired = sql`${rateLimit.windowStart} <= ${cutoff}`;

  const [row] = await db
    .insert(rateLimit)
    .values({ key, count: 1, windowStart: sql`now()` })
    .onConflictDoUpdate({
      target: rateLimit.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE LEAST(${rateLimit.count} + 1, ${max + 1}) END`,
        windowStart: sql`CASE WHEN ${expired} THEN now() ELSE ${rateLimit.windowStart} END`,
        updatedAt: sql`now()`,
      },
    })
    .returning({
      count: rateLimit.count,
      // Computed here, by the same clock that anchored the window.
      retryAfterSeconds: sql<number>`GREATEST(1, CEIL(EXTRACT(EPOCH FROM ${rateLimit.windowStart} - ${cutoff})))::integer`,
    });

  return row.count <= max
    ? { admitted: true, windowOpened: row.count === 1 }
    : { admitted: false, retryAfterSeconds: row.retryAfterSeconds };
}

/**
 * Counts one email request for `subject`, an already lowercased address or a user
 * ID, against the limit of its kind.
 */
export const admitEmail = (
  db: Database,
  kind: EmailLimitKind,
  subject: string,
) =>
  admit(
    db,
    `${kind}:${subject}`,
    EMAIL_LIMITS[kind],
    EMAIL_LIMIT_WINDOW_SECONDS,
  );

/** Counts one request of `client`, an IP address or network, to a listed endpoint. */
export const admitClient = (db: Database, client: string, path: string) =>
  admit(
    db,
    `client:${client}:${path}`,
    CLIENT_LIMIT,
    CLIENT_LIMIT_WINDOW_SECONDS,
  );

/** Rows one `pruneRateLimits` call deletes at most. */
export const RATE_LIMIT_PRUNE_BATCH = 100;

/**
 * Deletes up to `RATE_LIMIT_PRUNE_BATCH` rows older than the longest window; they
 * hold email and IP addresses of people who may never have signed up. Called when a
 * window opens, so retention is best effort: expired rows may remain during
 * inactivity or failures.
 */
export async function pruneRateLimits(db: Database): Promise<void> {
  const isExpired = lt(
    rateLimit.windowStart,
    windowCutoff(EMAIL_LIMIT_WINDOW_SECONDS),
  );
  const expired = db
    .select({ key: rateLimit.key })
    .from(rateLimit)
    .where(isExpired)
    .limit(RATE_LIMIT_PRUNE_BATCH);

  // Rechecked on the target: a window renewed after the subquery's snapshot
  // must survive.
  await db
    .delete(rateLimit)
    .where(and(inArray(rateLimit.key, expired), isExpired));
}
