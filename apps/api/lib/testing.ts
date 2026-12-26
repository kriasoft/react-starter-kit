/** @file Helpers for tests that need a signed-in user. */

import type { Auth } from "./auth";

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
