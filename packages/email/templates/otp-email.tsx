import { Heading, Section, Text } from "react-email";

import { EmailLayout, colors } from "../components/email-layout";

export type OTPEmailType =
  | "sign-in"
  | "email-verification"
  | "forget-password"
  | "change-email";

const copy: Record<OTPEmailType, { codeName: string; purpose: string }> = {
  "sign-in": { codeName: "code", purpose: "log in or sign up" },
  "email-verification": {
    codeName: "email verification code",
    purpose: "verify your email address",
  },
  "forget-password": {
    codeName: "password reset code",
    purpose: "reset your password",
  },
  "change-email": {
    codeName: "email change code",
    purpose: "confirm your new email address",
  },
};

interface OTPEmailProps {
  otp: string;
  type: OTPEmailType;
  expiresInMinutes: number;
  appName?: string;
  appUrl?: string;
}

/**
 * Starts with the code, so that mail clients do not group different codes into
 * one thread, where an old one is easily taken for the new one.
 */
export function getOTPEmailSubject({
  otp,
  type,
  appName,
}: {
  otp: string;
  type: OTPEmailType;
  appName: string;
}) {
  return `${otp} is your ${appName} ${copy[type].codeName}`;
}

export function OTPEmail({
  otp,
  type,
  expiresInMinutes,
  appName = "React Starter Kit",
  appUrl,
}: OTPEmailProps) {
  const { codeName, purpose } = copy[type];

  return (
    <EmailLayout
      preview={`It expires in ${expiresInMinutes} minutes. Never share this code.`}
      appName={appName}
      appUrl={appUrl}
    >
      <Heading style={heading}>Your {codeName}</Heading>

      <Text style={paragraph}>Enter this code to {purpose}:</Text>

      <Section style={otpContainer}>
        <Text style={otpText}>{otp}</Text>
      </Section>

      <Text style={paragraph}>
        <strong>It expires in {expiresInMinutes} minutes.</strong> Never share
        this code. We will never ask you for it.
      </Text>

      <Text style={paragraph}>
        If you didn't request this code, you can safely ignore this email.
      </Text>
    </EmailLayout>
  );
}

const heading = {
  fontSize: "24px",
  fontWeight: "600",
  color: colors.text,
  margin: "0 0 24px",
};

const paragraph = {
  fontSize: "16px",
  lineHeight: "24px",
  color: colors.textMuted,
  margin: "0 0 16px",
};

const otpContainer = {
  textAlign: "center" as const,
  margin: "32px 0",
  padding: "20px 12px",
  backgroundColor: "#f8f9fa",
  border: "2px solid #e9ecef",
  borderRadius: "8px",
};

const otpText = {
  fontSize: "32px",
  lineHeight: "40px",
  fontWeight: "bold",
  letterSpacing: "0.25em",
  // Balances the space after the last digit, which would push the code left.
  textIndent: "0.25em",
  color: colors.primary,
  fontFamily: "Monaco, Consolas, monospace",
  margin: "0",
  textAlign: "center" as const,
};
