import { OTPEmail } from "../templates/otp-email";

export default function OTPPasswordResetPreview() {
  return (
    <OTPEmail
      otp="456789"
      type="forget-password"
      expiresInMinutes={5}
      appName="React Starter Kit"
      appUrl="https://example.com"
    />
  );
}
