# Email Templates

Transactional email templates built with React Email.

[Documentation](https://reactstarter.com/email)

## Templates

- **OTPEmail** – codes for sign-in, email verification, password reset and email change
- **VerificationEmail** – link to verify an email address
- **PasswordResetEmail** – link to reset a password
- **InvitationEmail** – link to join an organization

## Development

```bash
# Start email preview development server
bun email:dev

# Export static email templates
bun email:export
```

The preview server runs at <http://localhost:3001>.

## Usage

```typescript
import { VerificationEmail, renderEmail } from "@repo/email";

const element = VerificationEmail({
  userName: "John Doe",
  verificationUrl: "https://example.com/verify?token=abc123",
  appName: "My App",
  appUrl: "https://example.com",
});

const { html, text } = await renderEmail(element);
```

## Structure

```bash
templates/        # React Email component templates
components/       # Shared layout, link button and styles
lib/              # Rendering utilities
emails/           # Preview files for development server
```
