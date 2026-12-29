/**
 * @file Rules for emailed codes. The API enforces them, and the app follows them
 * on the code screen.
 */

/** Counted from the last send, because a resend renews the same code. */
export const EMAIL_OTP_EXPIRES_IN_SECONDS = 5 * 60;

/** Wrong guesses after which a code stops working. */
export const EMAIL_OTP_ALLOWED_ATTEMPTS = 3;
