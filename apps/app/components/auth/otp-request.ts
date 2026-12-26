/**
 * @file The last request for a sign-in code, kept so that a reload returns to the
 * code step. Never the code itself.
 *
 * In `sessionStorage`, which ends with the tab. Not in the URL, which would put the
 * address in logs, and not in the history state, which stays in the entries the user
 * has left and cannot be cleared there.
 */

import { EMAIL_OTP_EXPIRES_IN_SECONDS } from "@repo/core";
import { z } from "zod";

export const RESEND_COOLDOWN_SECONDS = 30;

const STORAGE_KEY = "otp-request";

const otpRequestSchema = z.object({
  email: z.string(),
  /** When another email can be asked for, in ms since the epoch. */
  resendAt: z.number(),
  /**
   * When the code expires, by this device's clock. Until then, a reload or the same
   * address returns to the code step, and a resend is taken to renew the code.
   * Whether a code still works is for the API to say.
   */
  expiresAt: z.number(),
  /** At the current code. The API does not report its own count. */
  failedAttempts: z.number(),
});

export type OtpRequest = z.infer<typeof otpRequestSchema>;

const storedSchema = z.object({
  pageKey: z.string(),
  request: otpRequestSchema,
});

/**
 * The state after an accepted request. While the previous code is valid, a resend
 * renews its lifetime but not its attempts. Otherwise there is a new code.
 */
export function getNextOtpRequest(
  email: string,
  previous?: OtpRequest,
): OtpRequest {
  const now = Date.now();
  return {
    email,
    resendAt: now + RESEND_COOLDOWN_SECONDS * 1000,
    expiresAt: now + EMAIL_OTP_EXPIRES_IN_SECONDS * 1000,
    failedAttempts:
      previous && now < previous.expiresAt ? previous.failedAttempts : 0,
  };
}

/**
 * The state once the code is refused for good: nothing to return to, no email on its
 * way to wait for, and the next code starts with no failed attempts.
 */
export function endOtpRequest(request: OtpRequest): OtpRequest {
  const now = Date.now();
  // Longer than the form's own wait, so the API asked for it. If a shorter one is
  // cut, the next request only brings it back.
  const isServerWait = request.resendAt - now > RESEND_COOLDOWN_SECONDS * 1000;
  return {
    ...request,
    resendAt: isServerWait ? request.resendAt : now,
    expiresAt: now,
    failedAttempts: 0,
  };
}

/**
 * `pageKey` tells apart login, signup and where they return to: opening an invitation
 * must not show the code step of an earlier sign-in with another address.
 */
export function loadOtpRequest(pageKey: string): OtpRequest | null {
  try {
    const { pageKey: storedPageKey, request } = storedSchema.parse(
      JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null"),
    );
    if (request.expiresAt <= Date.now()) clearOtpRequest();
    else if (storedPageKey === pageKey) return request;
  } catch {
    // Absent, invalid, or the browser denies storage. The form then starts over.
  }
  return null;
}

export function saveOtpRequest(pageKey: string, request: OtpRequest) {
  if (request.expiresAt <= Date.now()) return clearOtpRequest();
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ pageKey, request }));
  } catch {
    // Best effort: the flow works without it until a reload.
  }
}

export function clearOtpRequest() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored either.
  }
}
