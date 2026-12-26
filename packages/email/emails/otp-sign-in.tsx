import { OTPEmail } from "../templates/otp-email";

export default function OTPSignInPreview() {
  return (
    <OTPEmail
      otp="123456"
      type="sign-in"
      expiresInMinutes={5}
      appName="Example"
      appUrl="https://example.com"
    />
  );
}
