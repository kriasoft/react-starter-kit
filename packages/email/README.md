# Email Templates

Transactional email templates built with React Email.

[Documentation](https://reactstarter.com/email)

## Templates

- **OTPEmail** – codes for sign-in, email verification, password reset and email change
- **InvitationEmail** – link to join an organization, and one to stop these emails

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
import { InvitationEmail, renderEmail } from "@repo/email";

const element = InvitationEmail({
  inviterEmail: "jane@example.com",
  recipientEmail: "john@example.com",
  organizationName: "Acme Inc.",
  invitationUrl: "https://example.com/invite/abc123",
  expiresInDays: 7,
  unsubscribeUrl: "https://example.com/unsubscribe?token=abc123",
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
