import { Heading, Text } from "react-email";

import { EmailLayout } from "../components/email-layout";
import { LinkButton } from "../components/link-button";
import { heading, paragraph } from "../components/styles";

interface InvitationEmailProps {
  inviterEmail: string;
  recipientEmail: string;
  organizationName: string;
  invitationUrl: string;
  expiresInDays: number;
  appName: string;
  appUrl: string;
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

      <LinkButton href={invitationUrl}>View invitation</LinkButton>

      <Text style={paragraph}>
        Log in or sign up as {recipientEmail}. The invitation works only for
        that address.
      </Text>

      <Text style={paragraph}>
        This invitation expires in {expiresInDays} days.
      </Text>
    </EmailLayout>
  );
}
