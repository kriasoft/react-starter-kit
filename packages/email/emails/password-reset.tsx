import { PasswordResetEmail } from "../templates/password-reset-email";

export default function PasswordResetPreview() {
  return (
    <PasswordResetEmail
      userName="John Doe"
      resetUrl="https://example.com/reset?token=xyz789"
      appName="React Starter Kit"
      appUrl="https://example.com"
    />
  );
}
