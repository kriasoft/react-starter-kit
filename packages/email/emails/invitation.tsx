import { InvitationEmail } from "../templates/invitation-email";

export default function InvitationPreview() {
  return (
    <InvitationEmail
      inviterEmail="jane@example.com"
      recipientEmail="john@example.com"
      organizationName="Acme Inc."
      invitationUrl="https://example.com/invite/abc123"
      expiresInDays={7}
      appName="Example"
      appUrl="https://example.com"
    />
  );
}
