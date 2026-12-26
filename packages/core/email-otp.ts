/**
 * @file Rules for emailed codes. The API enforces them. The emails and the app's
 * code screen state the lifetime, and the screen counts the guesses.
 */

/** Counted from the last send, because a resend renews the same code. */
export const EMAIL_OTP_EXPIRES_IN_SECONDS = 5 * 60;

/** Wrong guesses after which a code stops working. */
export const EMAIL_OTP_ALLOWED_ATTEMPTS = 3;
