/** @file Helpers for tests that need a signed-in user. */

import type { Database } from "@repo/db";

import type { Auth } from "./auth";
import type { TRPCContext } from "./context";

/** The body for `/sign-in/email-otp`, which signs up a new address. */
export async function getSignInBody(auth: Auth, email: string, name: string) {
  // The plugin's server-only endpoint: it issues a code without an email. `Auth`
  // is widened, so its type has no plugin endpoints.
  const { createVerificationOTP } = auth.api as unknown as {
    createVerificationOTP(input: {
      body: { email: string; type: "sign-in" };
    }): Promise<string>;
  };
  const otp = await createVerificationOTP({ body: { email, type: "sign-in" } });
  return { email, otp, name };
}

/**
 * The context of a request by this user, for `createCallerFactory()`. Insert the
 * `user` and `member` rows yourself: the session proves no membership.
 */
export function createTestContext(db: Database, userId: string) {
  const now = new Date();
  return {
    req: new Request("http://localhost"),
    info: {} as TRPCContext["info"],
    session: {
      id: "ses_test",
      createdAt: now,
      updatedAt: now,
      userId,
      expiresAt: new Date(now.getTime() + 60_000),
      token: "token",
    },
    user: {
      id: userId,
      createdAt: now,
      updatedAt: now,
      email: "test@example.com",
      emailVerified: true,
      name: "Test User",
    },
    db,
    env: {} as TRPCContext["env"],
  } satisfies TRPCContext;
}
