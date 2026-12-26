/** @file How long a code and its guesses last, against the real plugin. */

import { verification } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

import { createAuth } from "./auth";
import { sendOTPEmail } from "./email";

vi.mock("./email", () => ({
  sendInvitationEmail: vi.fn(),
  sendOTPEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
}));

const { db, reset, close } = await createTestDatabase();
// Development has no rate limits, which would refuse before the plugin does
const auth = createAuth(db, {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "http://localhost:5173",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  RESEND_EMAIL_FROM: "noreply@example.com",
});
const email = "a@example.com";

afterAll(close);
beforeEach(async () => {
  await reset();
  vi.clearAllMocks();
});

const post = (path: string, body: Record<string, string>) =>
  auth.handler(
    new Request(`http://localhost:5173/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

async function send() {
  vi.mocked(sendOTPEmail).mockClear();
  const response = await post("/email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });
  expect(response.status).toBe(200);
  expect(sendOTPEmail).toHaveBeenCalledOnce();
  return vi.mocked(sendOTPEmail).mock.calls[0][1].otp;
}

/** The error code of a sign-in, or `undefined` if it succeeds. */
async function signIn(otp: string): Promise<string | undefined> {
  const response = await post("/sign-in/email-otp", { email, otp });
  const { code }: { code?: string } = await response.json();
  expect(response.ok).toBe(code === undefined);
  return code;
}

const wrong = (otp: string) => (otp === "000000" ? "111111" : "000000");

/** Moves the expiry of the code, as if it were `seconds` older. */
const ageCode = (seconds: number) =>
  db.update(verification).set({
    expiresAt: sql`${verification.expiresAt} - make_interval(secs => ${seconds})`,
  });

it("resends the same code and renews its five minutes", async () => {
  const code = await send();
  await ageCode(290);
  expect(await send()).toBe(code);

  const rows = await db.select().from(verification);
  expect(rows).toHaveLength(1);
  const secondsLeft = (rows[0].expiresAt.getTime() - Date.now()) / 1000;
  expect(secondsLeft).toBeGreaterThan(290);
  expect(secondsLeft).toBeLessThanOrEqual(300);
  expect(await signIn(code)).toBeUndefined();
});

it("does not store the code in plain text", async () => {
  const code = await send();
  const [{ value }] = await db.select().from(verification);
  // Too long to be the code, and hex could contain its digits by chance
  expect(value).toMatch(/^[0-9a-f]{64,}:0$/);
  expect(await signIn(code)).toBeUndefined();
});

// ADR-0010 bounds the guesses by the sends, so a resend must not add any.
it("keeps the count of wrong guesses over a resend", async () => {
  const code = await send();
  expect(await signIn(wrong(code))).toBe("INVALID_OTP");
  expect(await signIn(wrong(code))).toBe("INVALID_OTP");
  expect(await send()).toBe(code);
  expect(await signIn(wrong(code))).toBe("INVALID_OTP");

  // Why the app counts for itself: the third answer does not say it was the last
  expect(await signIn(code)).toBe("TOO_MANY_ATTEMPTS");
  expect(await signIn(code)).toBe("INVALID_OTP");
});

it.each([
  [
    "three wrong guesses",
    async (code: string) => {
      for (let i = 0; i < 3; i++) await signIn(wrong(code));
    },
  ],
  ["its expiry", () => ageCode(301)],
  ["its use", signIn],
])("issues another code after %s", async (_, end) => {
  const code = await send();
  await end(code);
  // One in a million repeats by chance
  const next = await send();
  expect(next).not.toBe(code);
  expect(await signIn(next)).toBeUndefined();
});
