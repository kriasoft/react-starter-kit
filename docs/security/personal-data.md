# Personal Data

What the starter stores about people, who else receives it, and what stays in the browser. Use it to answer a privacy policy generator or a lawyer. It describes the code as shipped, not your deployment: add what you change, and check each provider's own terms.

## Stored in the Database

| Data | Table | Kept until |
| --- | --- | --- |
| Name, email address and picture | `user` | You delete the user |
| ID and tokens of a linked Google account | `account` | You delete the user |
| Public key, credential ID, authenticator model and name of each passkey | `passkey` | The passkey is removed, or you delete the user |
| IP address and browser (user agent) of each session | `session` | The person signs out, it expires, or you delete the user |
| Email address and encrypted code of a sign-in by email. State of a Google sign-in, or of adding or using a passkey | `verification` | Used or expired |
| Organization membership and role | `member` | The member leaves or is removed, or the organization or user is deleted |
| Name, slug and logo of an organization, which can name a person | `organization` | The organization is deleted |
| Email address of everyone invited, with or without an account, the inviter, the organization and the outcome | `invitation` | The organization or the inviter is deleted, not when the invitation expires |
| Email address that a code or an invitation was requested for, or user ID of the inviter, for the [limits](../auth/index.md#rate-limiting) | `email_limit` | About an hour |
| Email address and the kind of [optional email](../email.md#optional-emails) it turned off | `email_suppression` | The person undoes it |
| Plan and Stripe IDs of an organization | `subscription` | The organization is deleted |

No scheduled job deletes expired rows, so some remain for longer. The app cannot delete a user or export their data, so handle such requests yourself or build it.

## Shared with Providers

| Provider | Receives | When |
| --- | --- | --- |
| Cloudflare | All requests, with IP addresses, and the Workers' logs | Always |
| Neon | Everything in the database | Always |
| Resend | Recipient address and the content of each email | `RESEND_API_KEY` is set |
| Google Fonts | IP address and browser of everyone who opens the app | Always. Host the font yourself to stop it |
| Google | That the person signs in to your app. It returns their name, email address and picture | Someone signs in with Google |
| Stripe | Name and ID of the organization, user ID of whoever starts the checkout, and what the payer enters there | Someone starts a checkout, or renames the organization after one |

An invitation email also shows the inviter's email address to the recipient.

## Kept in the Browser

| Name | Where | Purpose |
| --- | --- | --- |
| `__Secure-better-auth.session_token` | Cookie, 7 days, renewed with use | Keeps the person signed in |
| `__Host-auth` | Cookie, until the browser closes | Tells the edge that `/` should open the app. See [ADR-0001](../adr/0001-auth-hint-cookie.md) |
| `theme` | `localStorage` | Light or dark theme |
| `last-organization:<user ID>` | `localStorage` and `sessionStorage` | The ID of the organization opened last, for `/`. It stays after sign-out. See [ADR-0020](../adr/0020-organization-urls.md) |
| `otp-request` | `sessionStorage`, until the tab closes | The address a sign-in code was sent to, so that a reload returns to the code |

These are the names over HTTPS. Better Auth also sets short-lived cookies during a Google or passkey sign-in. The starter has no analytics, advertising or tracking.
