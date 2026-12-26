import { OTPEmail } from "../templates/otp-email";

export default function OTPVerificationPreview() {
  return (
    <OTPEmail
      otp="789012"
      type="email-verification"
      expiresInMinutes={5}
      appName="React Starter Kit"
      appUrl="https://example.com"
    />
  );
}
