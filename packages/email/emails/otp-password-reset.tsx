import { OTPEmail } from "../templates/otp-email";

export default function OTPPasswordResetPreview() {
  return (
    <OTPEmail
      otp="456789"
      type="forget-password"
      expiresInMinutes={5}
      appName="Example"
      appUrl="https://example.com"
    />
  );
}
