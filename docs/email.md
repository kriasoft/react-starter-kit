# Email

Transactional emails are built with [React Email](https://react.email/) and delivered through [Resend](https://resend.com/). The `packages/email/` workspace owns all templates and rendering – the API imports the templates and sends them via the Resend SDK.

## Workspace Structure

```bash
packages/email/
├── components/
│   ├── email-layout.tsx         # Shared header and footer
│   ├── link-button.tsx          # Button with its URL below
│   └── styles.ts                # Shared colors and text styles
├── templates/
│   ├── otp-email.tsx            # OTP codes (sign-in, verification, password reset, email change)
│   └── invitation-email.tsx     # Organization invitation
├── previews/                    # Previews that render the templates with sample props
├── lib/
│   └── render.ts                # renderEmail(): HTML and plain text
├── index.ts                     # Public exports
└── package.json
```

## Templates

Every template is wrapped in `EmailLayout`, which holds the branding: `APP_NAME` as a text header, because text shows where images are blocked and leaves no file to replace. If you add a logo, link to a hosted PNG: Gmail blocks SVG images and data URIs.

The layout is fluid from 320 px without media queries, which some Gmail apps drop. Keep text colors at a contrast of at least 4.5:1. The footer has no unsubscribe link, because people cannot turn off sign-in codes. An [optional email](#optional-emails), such as `InvitationEmail`, has one in its content.

| Template | Used By | Trigger |
| --- | --- | --- |
| `OTPEmail` | [Email & OTP](./auth/email-otp.md) auth flow | `emailOTP` plugin callback |
| `InvitationEmail` | Organization invitations | `sendInvitationEmail()` |

`OTPEmail` handles four types via a single `type` prop – `"sign-in"`, `"email-verification"`, `"forget-password"`, and `"change-email"` – each with its own copy, which also feeds `getOTPEmailSubject()`. The subject starts with the code, so that mail apps keep different codes in separate threads and show the code in the notification. The cost is that a locked phone and the mail provider's logs can show it too. The app uses only `"sign-in"`; [password sign-in](./recipes/password-sign-in.md) uses `"forget-password"`.

## Development

Preview templates locally with hot reload:

```bash
bun email:dev
```

This starts the React Email preview server at `http://localhost:3001`. Files in `previews/` provide sample data for each template – edit them to test different states.

## Sending Emails

The API sends emails through helper functions in `apps/api/lib/email.ts`. Each helper renders a template to both HTML and plain text, then sends via Resend:

```ts
// apps/api/lib/email.ts
import { EMAIL_OTP_EXPIRES_IN_SECONDS } from "@repo/shared";
import { getOTPEmailSubject, OTPEmail, renderEmail } from "@repo/email";

const element = OTPEmail({
  otp,
  type,
  expiresInMinutes: EMAIL_OTP_EXPIRES_IN_SECONDS / 60,
  appName: env.APP_NAME,
  appUrl: env.APP_ORIGIN,
});

await sendEmail(env, {
  to: email,
  subject: getOTPEmailSubject({ otp, type, appName: env.APP_NAME }),
  ...(await renderEmail(element)),
});
```

Available sender functions:

| Function | Purpose |
| --- | --- |
| `sendOTPEmail()` | OTP codes for all auth flows |
| `sendInvitationEmail()` | Organization invitation links |
| `sendEmail()` | Low-level sender (validates recipients, requires plain text fallback for HTML) |

> [!WARNING]
> `EmailOptions.text` is required and `html` is optional, so the compiler rejects an HTML-only send. `renderEmail()` returns both.

### Local Delivery

In development, `sendOTPEmail()` prints the code to the terminal, and `sendInvitationEmail()` prints the paths of its two links, to open on your `APP_ORIGIN`:

```txt
OTP code for user@example.com: 482901
Invitation link for user@example.com: /invite/ght4k2jxm7pqbv01
Unsubscribe link for user@example.com: /unsubscribe?token=9f2c…
```

Without `RESEND_API_KEY`, both skip the email.

To test delivery, set `RESEND_API_KEY` in `.env.local`. The default sender delivers only to your Resend account's address; to reach others, set `EMAIL_FROM` to a sender on a domain verified in Resend, such as `"Acme <hello@acme.dev>"`, with the quotes.

## Adding a Template

1. Create the template in `packages/email/templates/`:

```tsx
// packages/email/templates/welcome-email.tsx
import { Heading, Text } from "react-email";

import { EmailLayout } from "../components/email-layout";
import { LinkButton } from "../components/link-button";
import { heading, paragraph } from "../components/styles";

interface WelcomeEmailProps {
  userName: string;
  dashboardUrl: string;
  appName: string;
  appUrl: string;
}

export function WelcomeEmail({
  userName,
  dashboardUrl,
  appName,
  appUrl,
}: WelcomeEmailProps) {
  return (
    <EmailLayout
      preview="Your account is ready"
      appName={appName}
      appUrl={appUrl}
    >
      <Heading style={heading}>Welcome</Heading>
      <Text style={paragraph}>Hi {userName}, your account is ready.</Text>
      <LinkButton href={dashboardUrl}>Open Dashboard</LinkButton>
    </EmailLayout>
  );
}
```

2. Export it from `packages/email/index.ts`:

```ts
export { WelcomeEmail } from "./templates/welcome-email.js";
```

3. Add a preview file in `packages/email/previews/` that renders it with sample props. It needs a default export, or the dev server leaves it out.

4. Create a sender function in `apps/api/lib/email.ts` following the same render-then-send pattern.

## Optional Emails

Recipients can turn off optional emails, one category at a time. The kit has one category, [`invitation`](./auth/organizations.md#turning-off-invitation-emails). To add another, such as a digest:

1. Add the category to the `enum` in `packages/db/schema/email-suppression.ts`. It needs no migration.
2. Where the email is sent, return early if `isEmailSuppressed()`. Otherwise link to `/unsubscribe` with a token from `createUnsubscribeToken()`, in the email and in its `List-Unsubscribe` header, as `sendInvitationEmail()` does. Bulk email, such as a digest, also needs [one-click unsubscribe](./adr/0024-email-suppression.md#alternatives).
3. Give the category its text in `choices` in `apps/app/routes/unsubscribe.tsx`: until then, `bun typecheck` fails. Run `bun i18n:extract` after it. Take the form out of `InvitationChoice` to share it, and reword the notice for a visitor without a link, which names invitation emails.

Do not rename a category: its old links would stop working, and its emails would start again. A missing row is not consent to marketing. See [ADR-0024](./adr/0024-email-suppression.md).

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `RESEND_API_KEY` | Staging and production | Resend API key (`re_...`) |
| `EMAIL_FROM` | Yes | Sender: `hello@acme.dev`, or [with a name](./getting-started/environment-variables.md#email) `Acme <hello@acme.dev>` |
| `APP_NAME` | Yes | Used in email subject lines and branding |
| `APP_ORIGIN` | Yes | Used for invitation, unsubscribe and footer links |

On Cloudflare Workers, store `RESEND_API_KEY` as a secret and `EMAIL_FROM` as a Wrangler variable. See [Environment Variables](./getting-started/environment-variables.md).

## File Map

| Layer | Files |
| --- | --- |
| Templates | `packages/email/templates/*.tsx` |
| Shared layout and styles | `packages/email/components/` |
| Rendering | `packages/email/lib/render.ts` |
| Sending | `apps/api/lib/email.ts` |
| Auth integration | `emailOTP` and `organization` callbacks in `apps/api/lib/auth.ts` |
