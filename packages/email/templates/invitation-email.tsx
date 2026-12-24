import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout, colors } from "../components/email-layout";

interface InvitationEmailProps {
  inviterEmail: string;
  recipientEmail: string;
  organizationName: string;
  invitationUrl: string;
  expiresInDays: number;
  appName: string;
  appUrl?: string;
}

export function InvitationEmail({
  inviterEmail,
  recipientEmail,
  organizationName,
  invitationUrl,
  expiresInDays,
  appName,
  appUrl,
}: InvitationEmailProps) {
  // The organization name is free text, so keep it out of the inbox preview.
  const preview = `${inviterEmail} invited you to ${appName}`;

  return (
    <EmailLayout preview={preview} appName={appName} appUrl={appUrl}>
      <Heading style={heading}>You're invited</Heading>

      <Text style={paragraph}>
        {inviterEmail} invited you to join <strong>{organizationName}</strong>{" "}
        on {appName}.
      </Text>

      <Section style={buttonContainer}>
        <Button href={invitationUrl} style={button}>
          View invitation
        </Button>
      </Section>

      <Text style={paragraph}>
        Or copy and paste this URL into your browser:
      </Text>

      <Text style={linkText}>{invitationUrl}</Text>

      <Text style={paragraph}>
        Sign in or sign up as {recipientEmail}. The invitation works only for
        that address.
      </Text>

      <Text style={paragraph}>
        This invitation expires in {expiresInDays} days.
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

const buttonContainer = {
  textAlign: "center" as const,
  margin: "32px 0",
};

const button = {
  backgroundColor: colors.primary,
  borderRadius: "6px",
  color: colors.white,
  fontSize: "16px",
  fontWeight: "600",
  textDecoration: "none",
  textAlign: "center" as const,
  display: "inline-block",
  padding: "12px 24px",
  lineHeight: "20px",
};

const linkText = {
  fontSize: "14px",
  color: colors.textLight,
  wordBreak: "break-all" as const,
  margin: "0 0 16px",
  padding: "12px",
  backgroundColor: "#f8f9fa",
  borderRadius: "4px",
  border: "1px solid #e9ecef",
};
