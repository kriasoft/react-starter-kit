import { Heading, Text } from "react-email";

import { EmailLayout } from "../components/email-layout";
import { LinkButton } from "../components/link-button";
import { heading, paragraph } from "../components/styles";

interface VerificationEmailProps {
  userName?: string;
  verificationUrl: string;
  appName: string;
  appUrl: string;
}

export function VerificationEmail({
  userName,
  verificationUrl,
  appName,
  appUrl,
}: VerificationEmailProps) {
  const preview = `Verify your email address for ${appName}`;

  return (
    <EmailLayout preview={preview} appName={appName} appUrl={appUrl}>
      <Heading style={heading}>Verify your email address</Heading>

      <Text style={paragraph}>Hi{userName ? ` ${userName}` : ""},</Text>

      <Text style={paragraph}>
        Thanks for signing up! Please click the button below to verify your
        email address and complete your account setup.
      </Text>

      <LinkButton href={verificationUrl}>Verify Email Address</LinkButton>

      {/* Better Auth's default for `emailVerification.expiresIn` */}
      <Text style={paragraph}>
        This verification link will expire in 1 hour for security reasons.
      </Text>
    </EmailLayout>
  );
}
