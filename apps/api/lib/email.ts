import {
  VerificationEmail,
  OTPEmail,
  PasswordResetEmail,
  InvitationEmail,
  renderEmailToHtml,
  renderEmailToText,
} from "@repo/email";
import { Resend } from "resend";
import { z } from "zod";

import type { Env } from "./env";

export interface EmailOptions {
  to: string | string[];
  subject: string;
  /** Required so every email has a plain-text alternative. */
  text: string;
  html?: string;
  from?: string;
}

type EmailEnv = Pick<Env, "RESEND_API_KEY" | "RESEND_EMAIL_FROM">;

type TemplateEnv = EmailEnv & Pick<Env, "APP_NAME" | "APP_ORIGIN">;

export async function sendEmail(env: EmailEnv, options: EmailOptions) {
  const emailSchema = z.email();

  const recipients = Array.isArray(options.to) ? options.to : [options.to];
  for (const email of recipients) {
    const result = emailSchema.safeParse(email);
    if (!result.success) {
      throw new Error("Invalid email address");
    }
  }

  if (!env.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY environment variable is required");
  }

  if (!env.RESEND_EMAIL_FROM) {
    throw new Error("RESEND_EMAIL_FROM environment variable is required");
  }

  // A fresh client per send: the Workers runtime reuses an isolate across
  // requests, and a module-level client would outlive the env it was built from.
  const resend = new Resend(env.RESEND_API_KEY);

  const { data, error } = await resend.emails.send({
    from: options.from || env.RESEND_EMAIL_FROM,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text,
  });

  if (error) {
    // Without the provider's message: this is logged, and the message can quote
    // the address or the content. Resend's dashboard has the details.
    throw new Error(
      `Failed to send email: ${error.name} (${error.statusCode ?? "no response"})`,
    );
  }

  return data;
}

/** `url` must carry a signed, time-limited token. */
export async function sendVerificationEmail(
  env: TemplateEnv,
  options: {
    user: { email: string; name?: string };
    url: string;
  },
) {
  const element = VerificationEmail({
    userName: options.user.name,
    verificationUrl: options.url,
    appName: env.APP_NAME,
    appUrl: env.APP_ORIGIN,
  });

  const html = await renderEmailToHtml(element);
  const text = await renderEmailToText(element);

  return sendEmail(env, {
    to: options.user.email,
    subject: "Verify your email address",
    html,
    text,
  });
}

/** `url` must carry a single-use, short-lived token. */
export async function sendPasswordResetEmail(
  env: TemplateEnv,
  options: {
    user: { email: string; name?: string };
    url: string;
  },
) {
  const element = PasswordResetEmail({
    userName: options.user.name,
    resetUrl: options.url,
    appName: env.APP_NAME,
    appUrl: env.APP_ORIGIN,
  });

  const html = await renderEmailToHtml(element);
  const text = await renderEmailToText(element);

  return sendEmail(env, {
    to: options.user.email,
    subject: "Reset your password",
    html,
    text,
  });
}

/** `otp` must be single-use and short-lived, and sending rate-limited. */
export async function sendOTPEmail(
  env: TemplateEnv & Pick<Env, "ENVIRONMENT">,
  options: {
    email: string;
    otp: string;
    type: "sign-in" | "email-verification" | "forget-password" | "change-email";
  },
) {
  if (env.ENVIRONMENT === "development") {
    console.log(`OTP code for ${options.email}: ${options.otp}`);
    // Only OTPs and invitation links are printed, so only they can skip it.
    if (!env.RESEND_API_KEY) return;
  }

  const element = OTPEmail({
    otp: options.otp,
    type: options.type,
    appName: env.APP_NAME,
    appUrl: env.APP_ORIGIN,
  });

  const html = await renderEmailToHtml(element);
  const text = await renderEmailToText(element);

  const typeLabels = {
    "sign-in": "Sign In",
    "email-verification": "Email Verification",
    "forget-password": "Password Reset",
    "change-email": "Email Change",
  };

  return sendEmail(env, {
    to: options.email,
    subject: `Your ${typeLabels[options.type]} code`,
    html,
    text,
  });
}

/**
 * Identifies the inviter only by their verified email: the display name is free
 * text, so it could claim to be anyone.
 */
export async function sendInvitationEmail(
  env: TemplateEnv & Pick<Env, "ENVIRONMENT">,
  options: {
    email: string;
    inviterEmail: string;
    organizationName: string;
    invitationId: string;
    expiresInDays: number;
  },
) {
  // Without the prefix, which the route in the app restores
  const path = `/invite/${options.invitationId.replace(/^inv_/, "")}`;

  if (env.ENVIRONMENT === "development") {
    // Without the origin: CodeQL reports logging any value from the environment.
    console.log(`Invitation link for ${options.email}: ${path}`);
    if (!env.RESEND_API_KEY) return;
  }

  const element = InvitationEmail({
    inviterEmail: options.inviterEmail,
    recipientEmail: options.email,
    organizationName: shortenName(options.organizationName),
    invitationUrl: env.APP_ORIGIN + path,
    expiresInDays: options.expiresInDays,
    appName: env.APP_NAME,
    appUrl: env.APP_ORIGIN,
  });

  const html = await renderEmailToHtml(element);
  const text = await renderEmailToText(element);

  return sendEmail(env, {
    to: options.email,
    subject: `${options.inviterEmail} invited you to ${env.APP_NAME}`,
    html,
    text,
  });
}

/** Unbounded user text sent to strangers must not take over the message. */
function shortenName(name: string) {
  const chars = Array.from(name.replace(/[\s\p{Cc}]+/gu, " ").trim());
  return chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : chars.join("");
}
