import { Heading, Text } from "react-email";

import { EmailLayout } from "../components/email-layout";
import { LinkButton } from "../components/link-button";
import { colors, heading, paragraph } from "../components/styles";

interface PasswordResetEmailProps {
  userName?: string;
  resetUrl: string;
  appName: string;
  appUrl: string;
}

export function PasswordResetEmail({
  userName,
  resetUrl,
  appName,
  appUrl,
}: PasswordResetEmailProps) {
  const preview = `Reset your password for ${appName}`;

  return (
    <EmailLayout preview={preview} appName={appName} appUrl={appUrl}>
      <Heading style={heading}>Reset your password</Heading>

      <Text style={paragraph}>Hi{userName ? ` ${userName}` : ""},</Text>

      <Text style={paragraph}>
        We received a request to reset your password. Click the button below to
        choose a new password.
      </Text>

      {/* Red, because a password reset is security-sensitive. */}
      <LinkButton href={resetUrl} color={colors.danger}>
        Reset Password
      </LinkButton>

      {/* Better Auth's default for `emailAndPassword.resetPasswordTokenExpiresIn` */}
      <Text style={paragraph}>
        <strong>This password reset link will expire in 1 hour</strong> for
        security reasons.
      </Text>

      <Text style={paragraph}>
        If you didn't request this, your password remains unchanged.
      </Text>

      <Text style={securityNote}>
        <strong>Security tip:</strong> Never share this reset link with anyone.
        Our support team will never ask for your password or login credentials.
      </Text>
    </EmailLayout>
  );
}

const securityNote = {
  fontSize: "14px",
  lineHeight: "20px",
  color: colors.textMuted,
  margin: "24px 0 0",
  padding: "16px",
  backgroundColor: colors.warning,
  borderRadius: "4px",
  border: `1px solid ${colors.warningBorder}`,
};
