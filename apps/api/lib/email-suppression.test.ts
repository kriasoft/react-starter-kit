/** @file Turning off invitation emails, from the invite to the next one. */

import {
  type EmailCategory,
  emailSuppression,
  invitation,
  member,
  organization,
} from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

import { createApp } from "./app";
import { createAuth, type AuthEnv } from "./auth";
import { sendInvitationEmail, sendOTPEmail } from "./email";
import { createUnsubscribeToken } from "./email-suppression";
import { getSignInBody } from "./testing";

vi.mock("./email", () => ({
  sendInvitationEmail: vi.fn(),
  sendOTPEmail: vi.fn(),
}));

const { db, reset, close } = await createTestDatabase();

const env: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  RESEND_API_KEY: "re_test",
  RESEND_EMAIL_FROM: "noreply@example.com",
};
const recipient = "jane@example.com";
const janesInvitations = { email: recipient, category: "invitation" } as const;
/** Not in the schema, so that adding a real category does not break these tests. */
const otherCategory: string = "test";

afterAll(close);
beforeEach(async () => {
  await reset();
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const auth = createAuth(db, env);
const app = createApp(() => ({ db, auth }));

/** The parts of the responses that these tests read. */
interface ApiBody {
  status?: string;
  user: { id: string };
  result: { data: { email: string; category: string; isSuppressed: boolean } };
}

async function request(path: string, body?: object, cookie = "") {
  const response = await app.request(
    `${env.APP_ORIGIN}/api${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: env.APP_ORIGIN,
        cookie,
      },
      body: JSON.stringify(body),
    },
    env,
  );
  const responseBody = (await response.json()) as ApiBody;
  return { response, status: response.status, body: responseBody };
}

/** An organization whose owner invites people. */
async function setup() {
  const { response, body } = await request(
    "/auth/sign-in/email-otp",
    await getSignInBody(auth, "owner@example.com", "Owner"),
  );
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.includes("session_token"))!
    .split(";")[0];
  const [{ id: organizationId }] = await db
    .insert(organization)
    .values({ name: "Acme", slug: "acme" })
    .returning();
  await db
    .insert(member)
    .values({ organizationId, userId: body.user.id, role: "owner" });

  return (email: string, resend = false) =>
    request(
      "/auth/organization/invite-member",
      { organizationId, email, role: "member", resend },
      cookie,
    );
}

const lastToken = () =>
  vi.mocked(sendInvitationEmail).mock.lastCall![1].unsubscribeToken;

// Without a cookie, as most recipients have no account
const getStatus = (token: string) =>
  request(
    `/trpc/emailSuppression.get?input=${encodeURIComponent(JSON.stringify({ token }))}`,
  );
const setSuppressed = (token: string, isSuppressed: boolean) =>
  request("/trpc/emailSuppression.set", { token, isSuppressed });

it("stops invitation emails to the address, and starts them again", async () => {
  const invite = await setup();
  await invite("Jane@Example.com");
  const token = lastToken();
  // Encrypted, not only encoded
  expect(Buffer.from(token, "hex").toString("latin1")).not.toContain("jane");

  // Opening the link changes nothing
  expect((await getStatus(token)).body.result.data).toEqual({
    ...janesInvitations,
    isSuppressed: false,
  });
  expect(await db.select().from(emailSuppression)).toEqual([]);

  // The page replaces the first answer with this one, so it has to be as complete
  expect((await setSuppressed(token, true)).body.result.data).toEqual({
    ...janesInvitations,
    isSuppressed: true,
  });
  expect((await setSuppressed(token, true)).status).toBe(200); // A repeat
  expect((await getStatus(token)).body.result.data.isSuppressed).toBe(true);

  vi.mocked(sendInvitationEmail).mockClear();
  await invite("JANE@example.com", true);
  expect(sendInvitationEmail).not.toHaveBeenCalled();
  await invite("someone-else@example.com");
  expect(sendInvitationEmail).toHaveBeenCalledOnce();

  expect((await setSuppressed(token, false)).body.result.data).toEqual({
    ...janesInvitations,
    isSuppressed: false,
  });
  expect(await db.select().from(emailSuppression)).toEqual([]);
  await invite(recipient, true);
  expect(sendInvitationEmail).toHaveBeenCalledTimes(2);
});

it("gives the inviter the same answer, and keeps the invitation", async () => {
  const invite = await setup();
  await db.insert(emailSuppression).values(janesInvitations);

  const hidden = await invite(recipient);
  const other = await invite("other@example.com");

  expect(sendInvitationEmail).toHaveBeenCalledOnce();
  expect(hidden.status).toBe(200);
  expect(Object.keys(hidden.body)).toEqual(Object.keys(other.body));
  expect(hidden.body.status).toBe(other.body.status);
  expect(
    await db.select().from(invitation).where(eq(invitation.email, recipient)),
  ).toHaveLength(1);
});

it("keeps categories and addresses apart", async () => {
  const invite = await setup();
  const others = [
    { email: recipient, category: otherCategory as EmailCategory },
    { email: "john@example.com", category: "invitation" as const },
  ];
  await db.insert(emailSuppression).values(others);
  const rows = () =>
    db
      .select({
        email: emailSuppression.email,
        category: emailSuppression.category,
      })
      .from(emailSuppression);

  await invite(recipient);
  expect(sendInvitationEmail).toHaveBeenCalledOnce();
  const token = lastToken();
  expect((await getStatus(token)).body.result.data.isSuppressed).toBe(false);

  // The token decides, whatever the client asks for
  await request("/trpc/emailSuppression.set", {
    token,
    isSuppressed: true,
    email: "john@example.com",
    category: otherCategory,
  });
  expect(await rows()).toHaveLength(3);
  expect(await rows()).toEqual(
    expect.arrayContaining([...others, janesInvitations]),
  );

  await setSuppressed(token, false);
  expect(await rows()).toHaveLength(2);
  expect(await rows()).toEqual(expect.arrayContaining(others));
});

it("still sends sign-in codes", async () => {
  await db.insert(emailSuppression).values(janesInvitations);
  await request("/auth/email-otp/send-verification-otp", {
    email: recipient,
    type: "sign-in",
  });
  expect(sendOTPEmail).toHaveBeenCalledOnce();
});

it("refuses anything but a token from an email it sent", async () => {
  const token = await createUnsubscribeToken(
    env.BETTER_AUTH_SECRET,
    janesInvitations,
  );
  const last = token.at(-1) === "0" ? "1" : "0";
  const refused = [
    "",
    recipient,
    "inv_ght4k2jxm7pqbv01", // Inviters can see the ID
    token.slice(0, -1) + last,
    await createUnsubscribeToken(
      "another-secret-that-is-long-enough",
      janesInvitations,
    ),
    // Another value that the API encrypts with the same secret
    await symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data: recipient }),
    await createUnsubscribeToken(env.BETTER_AUTH_SECRET, {
      email: recipient,
      category: otherCategory as EmailCategory, // Not one that this API sends
    }),
  ];

  for (const value of refused) {
    expect((await getStatus(value)).status, value).toBe(400);
    expect((await setSuppressed(value, true)).status, value).toBe(400);
  }
  expect(await db.select().from(emailSuppression)).toEqual([]);
});
