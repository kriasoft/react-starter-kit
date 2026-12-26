import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  sendInvitationEmail,
  sendOTPEmail,
  sendPasswordResetEmail,
} from "./email";
import { formatError } from "./format-error";

const send = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ data: { id: "email" }, error: null }),
);

vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));

const env = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "http://localhost:5173",
  RESEND_EMAIL_FROM: "noreply@example.com",
} as const;

const message = {
  email: "user@example.com",
  otp: "123456",
  type: "sign-in",
} as const;

const log = vi.spyOn(console, "log").mockImplementation(() => {});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sendOTPEmail", () => {
  it("prints the code without sending email under the defaults in .env", async () => {
    const { RESEND_API_KEY } = parseEnv(
      readFileSync(join(import.meta.dirname, "../../../.env"), "utf8"),
    );

    await sendOTPEmail({ ...env, RESEND_API_KEY }, message);

    expect(log).toHaveBeenCalledWith("OTP code for user@example.com: 123456");
    expect(send).not.toHaveBeenCalled();
  });

  it("also sends the email in development with a key", async () => {
    await sendOTPEmail({ ...env, RESEND_API_KEY: "re_test" }, message);

    expect(log).toHaveBeenCalledWith("OTP code for user@example.com: 123456");
    expect(send).toHaveBeenCalledOnce();
  });

  it.each(["staging", "production"] as const)(
    "fails in %s without a key, and does not print the code",
    async (ENVIRONMENT) => {
      await expect(
        sendOTPEmail({ ...env, ENVIRONMENT }, message),
      ).rejects.toThrow("RESEND_API_KEY");

      expect(log).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["sign-in", "123456 is your Example code"],
    ["email-verification", "123456 is your Example email verification code"],
    ["forget-password", "123456 is your Example password reset code"],
    ["change-email", "123456 is your Example email change code"],
  ] as const)("writes the %s code email", async (type, subject) => {
    await sendOTPEmail(
      { ...env, RESEND_API_KEY: "re_test" },
      { ...message, type },
    );

    const email = send.mock.calls[0][0];
    expect(email.subject).toBe(subject);
    // The plain-text renderer wraps lines.
    const text = email.text.replace(/\s+/g, " ");
    expect(text).toContain("123456");
    expect(text).toContain("It expires in 5 minutes. Never share this code.");
    // The kit has no pages for these, and Gmail blocks images in data URIs.
    expect(email.html).not.toMatch(/unsubscribe|privacy|data:image/i);
  });
});

it("fails to send a password reset link in development without a key", async () => {
  await expect(
    sendPasswordResetEmail(env, {
      user: { email: message.email },
      url: "http://localhost:5173/reset",
    }),
  ).rejects.toThrow("RESEND_API_KEY");
});

describe("sendInvitationEmail", () => {
  const invitation = {
    email: "user@example.com",
    inviterEmail: "owner@example.com",
    organizationName: "Acme",
    invitationId: "inv_abc123",
    expiresInDays: 7,
  };
  const printed = "Invitation link for user@example.com: /invite/abc123";

  it("prints the link without sending email in development without a key", async () => {
    await sendInvitationEmail(env, invitation);

    expect(log).toHaveBeenCalledWith(printed);
    expect(send).not.toHaveBeenCalled();
  });

  it("also sends the email in development with a key", async () => {
    await sendInvitationEmail(
      { ...env, RESEND_API_KEY: "re_test" },
      invitation,
    );

    expect(log).toHaveBeenCalledWith(printed);
    expect(send).toHaveBeenCalledOnce();
    const { html, text } = send.mock.calls[0][0];
    expect(html).toContain('href="http://localhost:5173/invite/abc123"');
    expect(text).toContain("http://localhost:5173/invite/abc123");
  });

  it.each(["staging", "production"] as const)(
    "fails in %s without a key, and does not print the link",
    async (ENVIRONMENT) => {
      await expect(
        sendInvitationEmail({ ...env, ENVIRONMENT }, invitation),
      ).rejects.toThrow("RESEND_API_KEY");

      expect(log).not.toHaveBeenCalled();
    },
  );

  it("reports a failed delivery without quoting the provider", async () => {
    send.mockResolvedValueOnce({
      data: null,
      error: {
        name: "validation_error",
        statusCode: 422,
        message:
          "Blocked: user@example.com http://localhost:5173/invite/abc123",
      },
    });
    const error = await sendInvitationEmail(
      { ...env, ENVIRONMENT: "production", RESEND_API_KEY: "re_test" },
      invitation,
    ).catch((reason) => reason);

    const logged = formatError(error);
    expect(logged).toContain("Failed to send email: validation_error (422)");
    expect(logged).not.toMatch(/user@example|abc123/);
    expect(log).not.toHaveBeenCalled();
  });

  it("keeps the organization name out of the subject", async () => {
    await sendInvitationEmail(
      { ...env, RESEND_API_KEY: "re_test" },
      invitation,
    );

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "owner@example.com invited you to Example",
      }),
    );
  });

  it("collapses and cuts a long organization name", async () => {
    await sendInvitationEmail(
      { ...env, RESEND_API_KEY: "re_test" },
      { ...invitation, organizationName: ` Acme\r\n\n\t${"🚀".repeat(100)}` },
    );

    // The plain-text renderer wraps lines.
    const text = send.mock.calls[0][0].text.replace(/\s+/g, " ");
    expect(text).toContain(`join Acme ${"🚀".repeat(74)}… on Example.`);
  });
});
