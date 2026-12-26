import { VerificationEmail } from "../templates/verification-email";

export default function EmailVerificationPreview() {
  return (
    <VerificationEmail
      userName="John Doe"
      verificationUrl="https://example.com/verify?token=abc123"
      appName="Example"
      appUrl="https://example.com"
    />
  );
}
