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

const STORAGE_KEY = "code-request";

const codeRequestSchema = z.object({
  email: z.string(),
  /** When another email can be asked for, in ms since the epoch. */
  resendAt: z.number(),
  /**
   * When the code expires, by this device's clock. Only decides whether a reload
   * returns to the code step: whether a code still works is for the API to say.
   */
  expiresAt: z.number(),
  /** At the current code. The API counts them too, but does not tell. */
  wrongGuesses: z.number(),
});

export type CodeRequest = z.infer<typeof codeRequestSchema>;

const storedSchema = codeRequestSchema.extend({ page: z.string() });

/**
 * The state after an accepted request. While the previous code is valid, a resend
 * renews its lifetime but not its guesses. Otherwise there is a new code.
 */
export function getNextCodeRequest(
  email: string,
  previous?: CodeRequest,
): CodeRequest {
  const now = Date.now();
  return {
    email,
    resendAt: now + RESEND_COOLDOWN_SECONDS * 1000,
    expiresAt: now + EMAIL_OTP_EXPIRES_IN_SECONDS * 1000,
    wrongGuesses:
      previous && now < previous.expiresAt ? previous.wrongGuesses : 0,
  };
}

/**
 * `page` tells apart login, signup and where they return to: opening an invitation
 * must not show the code step of an earlier sign-in with another address.
 */
export function loadCodeRequest(page: string): CodeRequest | null {
  try {
    const stored = storedSchema.parse(
      JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null"),
    );
    if (stored.expiresAt <= Date.now()) clearCodeRequest();
    else if (stored.page === page) return stored;
  } catch {
    // Absent, invalid, or the browser denies storage. The form then starts over.
  }
  return null;
}

export function saveCodeRequest(page: string, request: CodeRequest) {
  if (request.expiresAt <= Date.now()) return clearCodeRequest();
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...request, page }));
  } catch {
    // Best effort: the flow works without it until a reload.
  }
}

export function clearCodeRequest() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored either.
  }
}
