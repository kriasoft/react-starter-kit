import { OTPEmail } from "../templates/otp-email";

export default function OTPSignInPreview() {
  return (
    <OTPEmail
      otp="123456"
      type="sign-in"
      expiresInMinutes={5}
      appName="React Starter Kit"
      appUrl="https://example.com"
    />
  );
}
